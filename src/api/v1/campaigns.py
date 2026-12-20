from typing import Optional
from fastapi import APIRouter, BackgroundTasks, Depends, status, Query
from sqlalchemy.orm import Session, sessionmaker
from src.core.database import get_db
from src.schemas.campaign import (
    CampaignCreate,
    CampaignListResponse,
    CampaignResponse,
    CampaignStatusUpdate,
    CampaignAudienceListResponse,
)
from src.services.campaign_service import (
    CampaignService,
    run_campaign_materialization_task,
)

router = APIRouter()


@router.get(
    "/campaigns",
    response_model=CampaignListResponse,
    status_code=status.HTTP_200_OK,
    summary="List Campaigns",
)
def list_campaigns(
    limit: int = Query(default=20, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    after_id: Optional[int] = Query(default=None, ge=0, description="Keyset cursor campaign ID"),
    status_filter: Optional[str] = Query(default=None, alias="status", description="Optional status filter"),
    db: Session = Depends(get_db),
):
    """Lists campaigns newest-first with aggregated audience counts."""
    service = CampaignService(db)
    return service.list_campaigns(
        limit=limit,
        offset=offset,
        after_id=after_id,
        status_filter=status_filter,
    )


@router.patch(
    "/campaigns/{campaign_id}/status",
    response_model=CampaignResponse,
    status_code=status.HTTP_200_OK,
    summary="Pause or Resume Campaign",
)
def update_campaign_status(
    campaign_id: int,
    dto: CampaignStatusUpdate,
    db: Session = Depends(get_db),
):
    """Transitions an active/paused campaign between active and paused states."""
    service = CampaignService(db)
    return service.update_campaign_status(campaign_id, dto.status)


@router.post(
    "/campaigns",
    response_model=CampaignResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create Campaign & Materialize Audience Atomically",
)
def create_campaign(
    dto: CampaignCreate,
    db: Session = Depends(get_db),
):
    """
    Creates a new campaign, queries its audience, and materializes all matching customers
    into campaign_audience within a single atomic database transaction.
    Rolls back completely if any failure occurs.
    """
    service = CampaignService(db)
    return service.create_campaign_with_audience(dto)


@router.post(
    "/campaigns/async",
    response_model=CampaignResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue Campaign Creation & Materialize Audience Asynchronously",
)
def create_campaign_async(
    dto: CampaignCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """
    Creates a campaign immediately with status='queued' (202 Accepted) and executes
    audience materialization in a background task with its own isolated database session.
    """
    service = CampaignService(db)
    response = service.queue_campaign_creation(dto)
    session_factory = sessionmaker(autocommit=False, autoflush=False, bind=db.get_bind())
    background_tasks.add_task(run_campaign_materialization_task, response.id, session_factory)
    return response


@router.get(
    "/campaigns/{campaign_id}",
    response_model=CampaignResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Campaign Status & Summary",
)
def get_campaign(
    campaign_id: int,
    db: Session = Depends(get_db),
):
    """Retrieves campaign metadata, status, and materialized audience count."""
    service = CampaignService(db)
    return service.get_campaign_by_id(campaign_id)


@router.get(
    "/campaigns/{campaign_id}/audience",
    response_model=CampaignAudienceListResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Materialized Campaign Audience",
)
def get_campaign_audience(
    campaign_id: int,
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    after_id: Optional[int] = Query(default=None, ge=0, description="Cursor customer_id for keyset pagination"),
    db: Session = Depends(get_db),
):
    """Retrieves paginated audience members for a campaign (supports cursor and offset)."""
    service = CampaignService(db)
    return service.get_campaign_audience(
        campaign_id=campaign_id,
        limit=limit,
        offset=offset,
        after_id=after_id,
    )
