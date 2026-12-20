from datetime import datetime, timezone
from typing import Any, Optional, List, Tuple
from sqlalchemy import select, func, insert, literal, DateTime, String
from sqlalchemy.orm import Session
from src.models.base import BigIntID
from src.models.campaign import Campaign
from src.models.campaign_audience import CampaignAudience
from src.models.customer import Customer


class CampaignRepository:
    """Data access repository for Campaigns and Materialized Campaign Audiences."""

    def __init__(self, db: Session):
        self.db = db

    def create(self, campaign: Campaign) -> Campaign:
        """Adds a new campaign record to the session (flushed, not yet committed)."""
        self.db.add(campaign)
        self.db.flush()
        return campaign

    def get_by_id(self, campaign_id: int) -> Optional[Campaign]:
        """Fetches campaign by primary key."""
        stmt = select(Campaign).where(Campaign.id == campaign_id)
        return self.db.execute(stmt).scalar_one_or_none()

    def list_campaigns(
        self,
        limit: int = 20,
        offset: int = 0,
        after_id: Optional[int] = None,
        status_filter: Optional[str] = None,
    ) -> Tuple[int, List[Tuple[Campaign, int]], Optional[int]]:
        """Lists campaigns newest-first with aggregated audience counts and keyset cursor."""
        filters = []
        if status_filter:
            filters.append(Campaign.status == status_filter.strip().lower())

        count_stmt = select(func.count(Campaign.id))
        if filters:
            count_stmt = count_stmt.where(*filters)
        total_count = self.db.execute(count_stmt).scalar() or 0

        stmt = select(Campaign)
        if filters:
            stmt = stmt.where(*filters)
        if after_id is not None:
            stmt = stmt.where(Campaign.id < after_id)
        elif offset > 0:
            stmt = stmt.offset(offset)

        stmt = stmt.order_by(Campaign.id.desc()).limit(limit + 1)
        rows = list(self.db.execute(stmt).scalars().all())
        has_more = len(rows) > limit
        items = rows[:limit]
        next_cursor = items[-1].id if has_more and items else None

        if not items:
            return total_count, [], None

        camp_ids = [c.id for c in items]
        counts_rows = self.db.execute(
            select(CampaignAudience.campaign_id, func.count(CampaignAudience.customer_id))
            .where(CampaignAudience.campaign_id.in_(camp_ids))
            .group_by(CampaignAudience.campaign_id)
        ).all()
        counts_by_id = {int(cid): int(cnt) for cid, cnt in counts_rows}
        return total_count, [(c, counts_by_id.get(c.id, 0)) for c in items], next_cursor

    def materialize_audience_from_select(
        self,
        campaign_id: int,
        conditions: List[Any],
    ) -> int:
        """
        Executes server-side INSERT INTO campaign_audience SELECT ... FROM customers
        in O(1) Python RAM inside the active ACID transaction.
        """
        now = datetime.now(timezone.utc)
        select_stmt = select(
            literal(campaign_id, type_=BigIntID).label("campaign_id"),
            Customer.id.label("customer_id"),
            literal(now, type_=DateTime(timezone=True)).label("matched_at"),
            literal("qualified", type_=String(30)).label("status"),
        ).where(*conditions)

        stmt = insert(CampaignAudience).from_select(
            ["campaign_id", "customer_id", "matched_at", "status"],
            select_stmt,
        )
        result = self.db.execute(stmt)
        self.db.flush()
        if result.rowcount is not None and result.rowcount >= 0:
            return int(result.rowcount)
        return self.get_audience_count(campaign_id)

    def bulk_insert_audience(
        self,
        campaign_id: int,
        customer_ids: List[int],
    ) -> int:
        """
        Inserts materialized customer memberships into campaign_audience.
        Composite primary key (campaign_id, customer_id) enforces uniqueness.
        """
        if not customer_ids:
            return 0

        now = datetime.now(timezone.utc)
        memberships = [
            CampaignAudience(
                campaign_id=campaign_id,
                customer_id=cid,
                matched_at=now,
                status="qualified",
            )
            for cid in customer_ids
        ]
        self.db.add_all(memberships)
        self.db.flush()
        return len(memberships)

    def get_audience_count(self, campaign_id: int) -> int:
        """Counts total materialized audience members for a campaign."""
        stmt = select(func.count(CampaignAudience.customer_id)).where(
            CampaignAudience.campaign_id == campaign_id
        )
        return self.db.execute(stmt).scalar() or 0

    def get_paginated_audience(
        self,
        campaign_id: int,
        limit: int = 50,
        offset: int = 0,
        after_id: Optional[int] = None,
    ) -> Tuple[List[Tuple[Customer, CampaignAudience]], Optional[int]]:
        """
        Fetches paginated audience members joined with customer profiles.
        Supports keyset cursor pagination (after_id) and legacy offset pagination.
        """
        stmt = (
            select(Customer, CampaignAudience)
            .join(CampaignAudience, Customer.id == CampaignAudience.customer_id)
            .where(CampaignAudience.campaign_id == campaign_id)
        )

        if after_id is not None:
            stmt = stmt.where(Customer.id > after_id)
        elif offset > 0:
            stmt = stmt.offset(offset)

        stmt = stmt.order_by(Customer.id).limit(limit + 1)
        results = self.db.execute(stmt).all()

        has_more = len(results) > limit
        page_rows = [(row[0], row[1]) for row in results[:limit]]
        next_cursor = page_rows[-1][0].id if has_more and page_rows else None
        return page_rows, next_cursor
