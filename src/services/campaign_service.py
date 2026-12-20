from typing import Callable, Optional
from fastapi import HTTPException, status
from sqlalchemy.orm import Session
from src.core.database import SessionLocal
from src.repositories.campaign_repository import CampaignRepository
from src.repositories.segment_repository import SegmentRepository
from src.models.campaign import Campaign
from src.schemas.campaign import (
    CampaignCreate,
    CampaignListResponse,
    CampaignResponse,
    CampaignAudienceMemberResponse,
    CampaignAudienceListResponse,
)
from src.schemas.segment import SegmentPreviewRequest
from src.core.logging import logger


class CampaignService:
    """Service layer orchestrating transactional campaign creation and audience materialization."""

    def __init__(self, db: Session):
        self.db = db
        self.campaign_repo = CampaignRepository(db)
        self.segment_repo = SegmentRepository(db)

    def create_campaign_with_audience(self, dto: CampaignCreate) -> CampaignResponse:
        """
        Executes atomic multi-table campaign creation using server-side INSERT ... SELECT:
        1. Inserts and flushes Campaign record (status='active').
        2. Builds shared relational segmentation predicates.
        3. Materializes matching customers via INSERT INTO campaign_audience SELECT ... in O(1) RAM.
        4. Commits transaction atomically, rolling back completely on any error.
        """
        try:
            campaign = Campaign(
                name=dto.name.strip(),
                description=dto.description.strip() if dto.description else None,
                status="active",
                segment_rules=dto.segment_rules.model_dump(),
            )
            self.campaign_repo.create(campaign)

            rules = dto.segment_rules
            conditions = self.segment_repo._build_segment_conditions(
                product_category=rules.product_category,
                activity_days=rules.activity_days,
                city=rules.city,
                exclude_purchase_days=rules.exclude_purchase_days,
                require_marketing_consent=rules.require_marketing_consent,
            )

            inserted_count = self.campaign_repo.materialize_audience_from_select(
                campaign_id=campaign.id,
                conditions=conditions,
            )

            self.db.commit()
            self.db.refresh(campaign)

            logger.info(
                f"Transaction committed: Campaign '{campaign.name}' (ID: {campaign.id}) "
                f"created with {inserted_count} materialized audience members."
            )

            return CampaignResponse(
                id=campaign.id,
                name=campaign.name,
                description=campaign.description,
                status=campaign.status,
                segment_rules=campaign.segment_rules,
                audience_count=inserted_count,
                created_at=campaign.created_at,
                updated_at=campaign.updated_at,
            )

        except Exception as exc:
            self.db.rollback()
            logger.error(
                f"Transaction failed during campaign creation: {exc}. Rolling back changes."
            )
            raise

    def queue_campaign_creation(self, dto: CampaignCreate) -> CampaignResponse:
        """Creates a campaign in 'queued' status for asynchronous background materialization."""
        try:
            campaign = Campaign(
                name=dto.name.strip(),
                description=dto.description.strip() if dto.description else None,
                status="queued",
                segment_rules=dto.segment_rules.model_dump(),
            )
            self.campaign_repo.create(campaign)
            self.db.commit()
            self.db.refresh(campaign)

            logger.info(
                f"Queued campaign '{campaign.name}' (ID: {campaign.id}) for async audience materialization."
            )
            return CampaignResponse(
                id=campaign.id,
                name=campaign.name,
                description=campaign.description,
                status=campaign.status,
                segment_rules=campaign.segment_rules,
                audience_count=0,
                created_at=campaign.created_at,
                updated_at=campaign.updated_at,
            )
        except Exception as exc:
            self.db.rollback()
            logger.error(f"Failed to queue campaign creation: {exc}")
            raise

    def materialize_existing_campaign(self, campaign_id: int) -> None:
        """Materializes audience for an existing queued campaign and updates status to active or failed."""
        try:
            campaign = self.campaign_repo.get_by_id(campaign_id)
            if not campaign:
                logger.error(f"Async materialization skipped: Campaign {campaign_id} not found.")
                return

            rules = SegmentPreviewRequest.model_validate(campaign.segment_rules)
            conditions = self.segment_repo._build_segment_conditions(
                product_category=rules.product_category,
                activity_days=rules.activity_days,
                city=rules.city,
                exclude_purchase_days=rules.exclude_purchase_days,
                require_marketing_consent=rules.require_marketing_consent,
            )
            inserted_count = self.campaign_repo.materialize_audience_from_select(
                campaign_id=campaign.id,
                conditions=conditions,
            )
            campaign.status = "active"
            self.db.commit()
            logger.info(
                f"Async materialization completed: Campaign ID {campaign.id} -> active ({inserted_count} members)."
            )
        except Exception as exc:
            self.db.rollback()
            logger.error(f"Async materialization failed for campaign {campaign_id}: {exc}")
            try:
                failed_campaign = self.campaign_repo.get_by_id(campaign_id)
                if failed_campaign:
                    failed_campaign.status = "failed"
                    self.db.commit()
            except Exception as inner_exc:
                self.db.rollback()
                logger.error(f"Failed to mark campaign {campaign_id} as failed: {inner_exc}")

    def get_campaign_by_id(self, campaign_id: int) -> CampaignResponse:
        """Retrieves campaign metadata, status, and materialized audience count."""
        campaign = self.campaign_repo.get_by_id(campaign_id)
        if not campaign:
            logger.warning(f"Campaign ID {campaign_id} not found.")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Campaign with ID {campaign_id} not found.",
            )
        audience_count = self.campaign_repo.get_audience_count(campaign_id)
        return CampaignResponse(
            id=campaign.id,
            name=campaign.name,
            description=campaign.description,
            status=campaign.status,
            segment_rules=campaign.segment_rules,
            audience_count=audience_count,
            created_at=campaign.created_at,
            updated_at=campaign.updated_at,
        )

    def list_campaigns(
        self,
        limit: int = 20,
        offset: int = 0,
        after_id: Optional[int] = None,
        status_filter: Optional[str] = None,
    ) -> CampaignListResponse:
        """Lists campaigns newest-first with aggregated audience counts."""
        total_count, rows, next_cursor = self.campaign_repo.list_campaigns(
            limit=limit,
            offset=offset,
            after_id=after_id,
            status_filter=status_filter,
        )
        items = [
            CampaignResponse(
                id=c.id,
                name=c.name,
                description=c.description,
                status=c.status,
                segment_rules=c.segment_rules,
                audience_count=cnt,
                created_at=c.created_at,
                updated_at=c.updated_at,
            )
            for c, cnt in rows
        ]
        return CampaignListResponse(
            total_count=total_count,
            limit=limit,
            offset=0 if after_id is not None else offset,
            next_cursor=next_cursor,
            campaigns=items,
        )

    def update_campaign_status(self, campaign_id: int, new_status: str) -> CampaignResponse:
        """Pauses or resumes an active campaign."""
        campaign = self.campaign_repo.get_by_id(campaign_id)
        if not campaign:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Campaign with ID {campaign_id} not found.",
            )
        if campaign.status not in ("active", "paused"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot transition campaign from status '{campaign.status}' to '{new_status}'.",
            )
        campaign.status = new_status
        self.db.commit()
        self.db.refresh(campaign)
        audience_count = self.campaign_repo.get_audience_count(campaign_id)
        return CampaignResponse(
            id=campaign.id,
            name=campaign.name,
            description=campaign.description,
            status=campaign.status,
            segment_rules=campaign.segment_rules,
            audience_count=audience_count,
            created_at=campaign.created_at,
            updated_at=campaign.updated_at,
        )

    def get_campaign_audience(
        self,
        campaign_id: int,
        limit: int = 50,
        offset: int = 0,
        after_id: Optional[int] = None,
    ) -> CampaignAudienceListResponse:
        """Retrieves paginated materialized audience members for a campaign."""
        campaign = self.campaign_repo.get_by_id(campaign_id)
        if not campaign:
            logger.warning(f"Campaign ID {campaign_id} not found.")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Campaign with ID {campaign_id} not found.",
            )

        total_count = self.campaign_repo.get_audience_count(campaign_id)
        rows, next_cursor = self.campaign_repo.get_paginated_audience(
            campaign_id=campaign_id,
            limit=limit,
            offset=offset,
            after_id=after_id,
        )

        members = [
            CampaignAudienceMemberResponse(
                customer_id=cust.id,
                email=cust.email,
                first_name=cust.first_name,
                last_name=cust.last_name,
                city=cust.city,
                country=cust.country,
                matched_at=membership.matched_at,
                status=membership.status,
            )
            for cust, membership in rows
        ]

        return CampaignAudienceListResponse(
            campaign_id=campaign.id,
            campaign_name=campaign.name,
            total_audience_count=total_count,
            limit=limit,
            offset=0 if after_id is not None else offset,
            next_cursor=next_cursor,
            members=members,
        )


def run_campaign_materialization_task(
    campaign_id: int,
    session_factory: Callable[[], Session] = SessionLocal,
) -> None:
    """Background task entrypoint creating its own isolated DB session."""
    db: Session = session_factory()
    try:
        service = CampaignService(db)
        service.materialize_existing_campaign(campaign_id)
    finally:
        db.close()
