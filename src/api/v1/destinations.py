from datetime import datetime
from typing import Any, Dict, List, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from src.core.auth import get_current_workspace
from src.core.database import get_db
from src.models.campaign import Campaign
from src.models.campaign_audience import CampaignAudience
from src.models.customer import Customer
from src.models.saas import ActivationDelivery, Destination, Workspace

router = APIRouter()


class DestinationCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    kind: Literal["webhook", "slack", "email_resend", "meta_capi"]
    endpoint_url: str = Field(..., min_length=5, max_length=500)
    config: Dict[str, Any] = Field(default_factory=dict)


class DestinationResponse(BaseModel):
    id: int
    name: str
    kind: str
    endpoint_url: str
    is_active: bool
    config: Dict[str, Any]
    created_at: datetime


class CampaignSyncRequest(BaseModel):
    destination_id: int
    batch_limit: int = Field(default=500, ge=1, le=5000)


class ActivationDeliveryResponse(BaseModel):
    id: int
    campaign_id: int
    destination_id: int
    delivered_count: int
    suppressed_skipped: int
    failed_count: int
    status: str
    response_summary: str
    created_at: datetime


@router.get(
    "/destinations",
    response_model=List[DestinationResponse],
    status_code=status.HTTP_200_OK,
    summary="List Configured Activation Destinations",
)
def list_destinations(
    ws: Workspace = Depends(get_current_workspace),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        select(Destination).where(Destination.workspace_id == ws.id).order_by(Destination.id.desc())
    ).scalars().all()
    return [
        DestinationResponse(
            id=r.id,
            name=r.name,
            kind=r.kind,
            endpoint_url=r.endpoint_url,
            is_active=r.is_active,
            config=r.config,
            created_at=r.created_at,
        )
        for r in rows
    ]


@router.post(
    "/destinations",
    response_model=DestinationResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create Outbound Activation Destination",
)
def create_destination(
    dto: DestinationCreateRequest,
    ws: Workspace = Depends(get_current_workspace),
    db: Session = Depends(get_db),
):
    url = dto.endpoint_url.strip()
    if not (url.startswith("https://") or url.startswith("http://") or url.startswith("mock://")):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="endpoint_url must begin with https://, http://, or mock://",
        )
    dest = Destination(
        workspace_id=ws.id,
        name=dto.name.strip(),
        kind=dto.kind,
        endpoint_url=url,
        is_active=True,
        config=dto.config,
    )
    db.add(dest)
    db.commit()
    db.refresh(dest)
    return DestinationResponse(
        id=dest.id,
        name=dest.name,
        kind=dest.kind,
        endpoint_url=dest.endpoint_url,
        is_active=dest.is_active,
        config=dest.config,
        created_at=dest.created_at,
    )


@router.delete(
    "/destinations/{destination_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete Activation Destination",
)
def delete_destination(
    destination_id: int,
    ws: Workspace = Depends(get_current_workspace),
    db: Session = Depends(get_db),
):
    row = db.execute(
        select(Destination).where(
            Destination.id == destination_id, Destination.workspace_id == ws.id
        )
    ).scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Destination not found.")
    db.delete(row)
    db.commit()


@router.post(
    "/campaigns/{campaign_id}/sync",
    response_model=ActivationDeliveryResponse,
    status_code=status.HTTP_200_OK,
    summary="Push Qualified Campaign Audience to Destination",
)
def sync_campaign_to_destination(
    campaign_id: int,
    dto: CampaignSyncRequest,
    ws: Workspace = Depends(get_current_workspace),
    db: Session = Depends(get_db),
):
    """Pushes non-suppressed campaign audience batch to the configured Webhook/Slack/Email destination."""
    campaign = db.execute(select(Campaign).where(Campaign.id == campaign_id)).scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Campaign not found.")
    if campaign.status == "paused":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot sync a paused campaign. Resume it first.",
        )

    dest = db.execute(
        select(Destination).where(
            Destination.id == dto.destination_id,
            Destination.workspace_id == ws.id,
            Destination.is_active.is_(True),
        )
    ).scalar_one_or_none()
    if not dest:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Active destination not found.")

    suppressed_count = (
        db.execute(
            select(func.count(CampaignAudience.customer_id)).where(
                CampaignAudience.campaign_id == campaign_id,
                CampaignAudience.status != "qualified",
            )
        ).scalar()
        or 0
    )

    qualified_rows = db.execute(
        select(Customer)
        .join(CampaignAudience, Customer.id == CampaignAudience.customer_id)
        .where(
            CampaignAudience.campaign_id == campaign_id,
            CampaignAudience.status == "qualified",
        )
        .order_by(Customer.id)
        .limit(dto.batch_limit)
    ).scalars().all()

    payload = {
        "campaign_id": campaign.id,
        "campaign_name": campaign.name,
        "destination_kind": dest.kind,
        "qualified_count": len(qualified_rows),
        "suppressed_skipped": int(suppressed_count),
        "members": [
            {
                "customer_id": c.id,
                "email": c.email,
                "first_name": c.first_name,
                "last_name": c.last_name,
                "city": c.city,
                "buy_score": float(c.buy_score),
                "churn_risk": float(c.churn_risk),
            }
            for c in qualified_rows
        ],
    }

    delivered = 0
    failed = 0
    delivery_status = "completed"
    summary = ""

    if dest.endpoint_url.startswith("mock://"):
        delivered = len(qualified_rows)
        summary = f"Sandbox test delivery succeeded to {dest.endpoint_url} ({delivered} profiles)."
    else:
        try:
            body_to_send: Dict[str, Any] = payload
            if dest.kind == "slack":
                body_to_send = {
                    "text": (
                        f"*PulseStack Sync*: Campaign #{campaign.id} ({campaign.name}) "
                        f"dispatched {len(qualified_rows)} qualified profiles ({suppressed_count} opted-out skipped)."
                    )
                }
            res = httpx.post(dest.endpoint_url, json=body_to_send, timeout=8.0)
            if 200 <= res.status_code < 300:
                delivered = len(qualified_rows)
                summary = f"HTTP {res.status_code} delivered {delivered} profiles."
            else:
                failed = len(qualified_rows)
                delivery_status = "failed"
                summary = f"Destination returned HTTP {res.status_code}."
        except httpx.HTTPError as exc:
            failed = len(qualified_rows)
            delivery_status = "failed"
            summary = f"Delivery network error: {exc}"

    delivery = ActivationDelivery(
        workspace_id=ws.id,
        campaign_id=campaign.id,
        destination_id=dest.id,
        delivered_count=delivered,
        suppressed_skipped=int(suppressed_count),
        failed_count=failed,
        status=delivery_status,
        response_summary=summary,
    )
    db.add(delivery)
    db.commit()
    db.refresh(delivery)

    return ActivationDeliveryResponse(
        id=delivery.id,
        campaign_id=delivery.campaign_id,
        destination_id=delivery.destination_id,
        delivered_count=delivery.delivered_count,
        suppressed_skipped=delivery.suppressed_skipped,
        failed_count=delivery.failed_count,
        status=delivery.status,
        response_summary=delivery.response_summary,
        created_at=delivery.created_at,
    )


@router.get(
    "/campaigns/{campaign_id}/deliveries",
    response_model=List[ActivationDeliveryResponse],
    status_code=status.HTTP_200_OK,
    summary="List Campaign Sync Deliveries",
)
def list_campaign_deliveries(
    campaign_id: int,
    ws: Workspace = Depends(get_current_workspace),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        select(ActivationDelivery)
        .where(
            ActivationDelivery.campaign_id == campaign_id,
            ActivationDelivery.workspace_id == ws.id,
        )
        .order_by(ActivationDelivery.id.desc())
    ).scalars().all()
    return [
        ActivationDeliveryResponse(
            id=r.id,
            campaign_id=r.campaign_id,
            destination_id=r.destination_id,
            delivered_count=r.delivered_count,
            suppressed_skipped=r.suppressed_skipped,
            failed_count=r.failed_count,
            status=r.status,
            response_summary=r.response_summary,
            created_at=r.created_at,
        )
        for r in rows
    ]
