from datetime import datetime, timezone, timedelta
from typing import Optional, List, Tuple, Any, Dict
from sqlalchemy import select, func, case, desc, update, or_
from sqlalchemy.orm import Session
from src.models.customer import Customer
from src.models.event import Event
from src.models.campaign_audience import CampaignAudience


class CustomerRepository:
    """Data access repository for Customer entity operations."""

    def __init__(self, db: Session):
        self.db = db

    def get_by_id(self, customer_id: int) -> Optional[Customer]:
        """Fetch customer by primary key."""
        stmt = select(Customer).where(Customer.id == customer_id)
        return self.db.execute(stmt).scalar_one_or_none()

    def get_by_email(self, email: str) -> Optional[Customer]:
        """Fetch customer by unique normalized email."""
        stmt = select(Customer).where(Customer.email == email.lower().strip())
        return self.db.execute(stmt).scalar_one_or_none()

    def list_customers(
        self,
        limit: int = 50,
        offset: int = 0,
        after_id: Optional[int] = None,
        search: Optional[str] = None,
        city: Optional[str] = None,
        consent_email: Optional[bool] = None,
    ) -> Tuple[int, List[Customer], Optional[int]]:
        """Fetches paginated customers with keyset cursor (after_id) and optional filters."""
        filters = []
        if consent_email is not None:
            filters.append(Customer.consent_email == consent_email)
        if city and city.strip():
            filters.append(func.lower(Customer.city) == city.strip().lower())
        if search and search.strip():
            term = f"%{search.strip().lower()}%"
            filters.append(
                or_(
                    func.lower(Customer.email).like(term),
                    func.lower(Customer.first_name).like(term),
                    func.lower(Customer.last_name).like(term),
                )
            )

        count_stmt = select(func.count(Customer.id))
        if filters:
            count_stmt = count_stmt.where(*filters)
        total_count = self.db.execute(count_stmt).scalar() or 0

        stmt = select(Customer)
        if filters:
            stmt = stmt.where(*filters)
        if after_id is not None:
            stmt = stmt.where(Customer.id > after_id)
        elif offset > 0:
            stmt = stmt.offset(offset)

        stmt = stmt.order_by(Customer.id).limit(limit + 1)
        rows = list(self.db.execute(stmt).scalars().all())

        has_more = len(rows) > limit
        items = rows[:limit]
        next_cursor = items[-1].id if has_more and items else None
        return total_count, items, next_cursor

    def create(self, customer: Customer) -> Customer:
        """Persist new customer record."""
        self.db.add(customer)
        self.db.flush()
        return customer

    def update(self, customer: Customer) -> Customer:
        """Mark modified customer record for persistence."""
        self.db.flush()
        return customer

    def suppress_qualified_audiences(self, customer_id: int) -> int:
        """
        Atomically suppresses all queued/qualified campaign_audience memberships
        when a customer revokes marketing email consent.
        """
        stmt = (
            update(CampaignAudience)
            .where(
                CampaignAudience.customer_id == customer_id,
                CampaignAudience.status == "qualified",
            )
            .values(status="suppressed")
        )
        result = self.db.execute(stmt)
        self.db.flush()
        return int(result.rowcount or 0)

    def get_rfm_aggregation_data(
        self,
        min_spend: Optional[float] = None,
        segment_filter: Optional[str] = None,
        limit: int = 100,
    ) -> Tuple[List[Any], Dict[str, int], float, int]:
        """
        Executes relational RFM aggregation using SQL CTEs so min_spend and segment filtering
        apply BEFORE LIMIT, and cohort summary metrics stay accurate regardless of LIMIT.
        """
        now = datetime.now(timezone.utc)
        cutoff_31d = now - timedelta(days=31)

        rfm_base = (
            select(
                Customer.id.label("customer_id"),
                Customer.first_name,
                Customer.last_name,
                Customer.email,
                Customer.city,
                Customer.country,
                Customer.consent_email,
                func.count(Event.id).label("total_events"),
                func.coalesce(
                    func.sum(
                        case(
                            (func.upper(Event.event_type) == "PURCHASE", Event.monetary_value),
                            else_=0,
                        )
                    ),
                    0,
                ).label("total_spend"),
                func.max(Event.event_timestamp).label("last_active_at"),
                func.max(
                    case(
                        (func.upper(Event.event_type) == "PURCHASE", Event.event_timestamp),
                        else_=None,
                    )
                ).label("last_purchase_at"),
            )
            .outerjoin(Event, Customer.id == Event.customer_id)
            .group_by(
                Customer.id,
                Customer.first_name,
                Customer.last_name,
                Customer.email,
                Customer.city,
                Customer.country,
                Customer.consent_email,
            )
            .cte("rfm_base")
        )

        is_recent = rfm_base.c.last_active_at > cutoff_31d
        segment_label_expr = case(
            (
                rfm_base.c.total_spend >= 100,
                case((is_recent, "Champion"), else_="At Risk"),
            ),
            (
                rfm_base.c.total_spend > 0,
                case((is_recent, "Recent Buyer"), else_="At Risk"),
            ),
            (
                rfm_base.c.total_events >= 2,
                case((is_recent, "Engaged Prospect"), else_="Dormant"),
            ),
            (
                rfm_base.c.total_events == 1,
                case((is_recent, "New Lead"), else_="Dormant"),
            ),
            else_="Dormant",
        ).label("segment_label")

        rfm_labeled = select(rfm_base, segment_label_expr).cte("rfm_labeled")

        filter_clauses = []
        if min_spend is not None:
            filter_clauses.append(rfm_labeled.c.total_spend >= min_spend)
        if segment_filter and segment_filter.strip():
            filter_clauses.append(
                func.lower(rfm_labeled.c.segment_label) == segment_filter.strip().lower()
            )

        rows_stmt = (
            select(rfm_labeled)
            .where(*filter_clauses)
            .order_by(
                desc(rfm_labeled.c.total_spend),
                desc(rfm_labeled.c.total_events),
                rfm_labeled.c.customer_id,
            )
            .limit(limit)
        )
        rows = list(self.db.execute(rows_stmt).all())

        summary_stmt = (
            select(
                rfm_labeled.c.segment_label,
                func.count().label("segment_count"),
                func.coalesce(func.sum(rfm_labeled.c.total_spend), 0).label("segment_revenue"),
            )
            .where(*filter_clauses)
            .group_by(rfm_labeled.c.segment_label)
        )
        summary_rows = self.db.execute(summary_stmt).all()

        cohort_counts: Dict[str, int] = {
            "Champion": 0,
            "Recent Buyer": 0,
            "At Risk": 0,
            "Engaged Prospect": 0,
            "New Lead": 0,
            "Dormant": 0,
        }
        total_customers = 0
        total_revenue = 0.0
        for s_row in summary_rows:
            cnt = int(s_row.segment_count or 0)
            rev = float(s_row.segment_revenue or 0.0)
            cohort_counts[s_row.segment_label] = cnt
            total_customers += cnt
            total_revenue += rev

        return rows, cohort_counts, round(total_revenue, 2), total_customers
