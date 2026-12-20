from datetime import datetime, timezone
from typing import Optional, List
from sqlalchemy.orm import Session
from src.repositories.customer_repository import CustomerRepository
from src.schemas.analytics import CustomerRFMMetrics, RFMAnalyticsResponse


class AnalyticsService:
    """Domain service for customer analytics, RFM evaluation, and cohort segmentation."""

    def __init__(self, db: Session):
        self.db = db
        self.customer_repo = CustomerRepository(db)

    def calculate_rfm_analytics(
        self,
        min_spend: Optional[float] = None,
        segment_filter: Optional[str] = None,
        limit: int = 100,
    ) -> RFMAnalyticsResponse:
        """
        Calculates Recency, Frequency, and Monetary scores for customer cohort analysis.
        Filters apply in SQL prior to LIMIT so cohort counts, revenue, and filtered rows stay accurate.
        """
        rows, cohort_counts, total_revenue, total_customers = (
            self.customer_repo.get_rfm_aggregation_data(
                min_spend=min_spend,
                segment_filter=segment_filter,
                limit=limit,
            )
        )
        now = datetime.now(timezone.utc)

        customer_metrics: List[CustomerRFMMetrics] = []
        for row in rows:
            total_events = int(row.total_events or 0)
            total_spend = float(row.total_spend or 0.0)
            last_active_at = row.last_active_at
            last_purchase_at = row.last_purchase_at

            recency_days: Optional[int] = None
            if last_active_at:
                if last_active_at.tzinfo is None:
                    last_active_at = last_active_at.replace(tzinfo=timezone.utc)
                delta = now - last_active_at
                recency_days = max(0, delta.days)

            if last_purchase_at and last_purchase_at.tzinfo is None:
                last_purchase_at = last_purchase_at.replace(tzinfo=timezone.utc)

            customer_metrics.append(
                CustomerRFMMetrics(
                    customer_id=row.customer_id,
                    name=f"{row.first_name} {row.last_name}".strip(),
                    email=row.email,
                    city=row.city,
                    country=row.country,
                    consent_email=row.consent_email,
                    total_events=total_events,
                    total_spend=round(total_spend, 2),
                    last_active_at=last_active_at,
                    recency_days=recency_days,
                    last_purchase_at=last_purchase_at,
                    segment_label=row.segment_label,
                )
            )

        return RFMAnalyticsResponse(
            total_customers=total_customers,
            cohort_breakdown=cohort_counts,
            total_revenue=total_revenue,
            customers=customer_metrics,
        )
