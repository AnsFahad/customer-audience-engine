from datetime import datetime, timezone
from decimal import Decimal
import secrets
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Response, status
from pydantic import AliasChoices, BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from src.core.auth import authenticate_api_key, get_or_create_default_sandbox_workspace
from src.core.database import get_db
from src.models.customer import Customer
from src.models.event import Event
from src.models.saas import Workspace
from src.schemas.customer import CustomerCreate
from src.schemas.event import EventCreate
from src.services.customer_service import CustomerService
from src.services.event_service import EventService

router = APIRouter()

SDK_JS_SOURCE = """(function(){
  var s = document.currentScript;
  var writeKey = (s && s.getAttribute('data-write-key')) || '';
  var endpoint = (s && s.getAttribute('data-endpoint')) || '/api/v1/collect/track';
  window.pulsestack = {
    track: function(eventType, payload, user) {
      return fetch(endpoint, {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', 'X-API-Key': writeKey },
        body: JSON.stringify({
          write_key: writeKey,
          event_type: eventType,
          event_payload: payload || {},
          email: user && user.email,
          first_name: user && user.first_name,
          last_name: user && user.last_name,
          city: user && user.city,
          country: (user && user.country) || 'IN',
          consent_email: user && typeof user.consent_email === 'boolean' ? user.consent_email : true
        })
      }).then(function(r){ return r.json(); });
    }
  };
})();
"""


class ClientTrackRequest(BaseModel):
    write_key: Optional[str] = Field(None, max_length=120)
    event_key: Optional[str] = Field(None, max_length=100)
    customer_id: Optional[int] = Field(None, gt=0)
    email: Optional[EmailStr] = None
    first_name: Optional[str] = Field(default="Visitor", max_length=100)
    last_name: Optional[str] = Field(default="User", max_length=100)
    city: Optional[str] = Field(None, max_length=100)
    country: str = Field(default="IN", min_length=2, max_length=2)
    consent_email: bool = True
    event_type: str = Field(..., min_length=1, max_length=40)
    monetary_value: Decimal = Field(default=Decimal("0.00"), ge=0)
    event_payload: Dict[str, Any] = Field(default_factory=dict)


class EcommerceOrderWebhook(BaseModel):
    order_id: str = Field(..., min_length=1, max_length=80)
    email: EmailStr
    first_name: str = Field(default="Store", min_length=1, max_length=100)
    last_name: str = Field(default="Customer", min_length=1, max_length=100)
    city: Optional[str] = Field(None, max_length=100)
    country: str = Field(default="IN", min_length=2, max_length=2)
    consent_email: bool = True
    total_price: Decimal = Field(
        ...,
        ge=0,
        validation_alias=AliasChoices("total_price", "total_amount"),
    )
    category: str = Field(default="electronics", min_length=1, max_length=100)
    sku: Optional[str] = Field(None, max_length=60)
    event_timestamp: Optional[datetime] = None


class CollectAckResponse(BaseModel):
    status: str
    workspace: str
    customer_id: int
    event_id: int
    event_key: str
    event_type: str


def _resolve_ingest_workspace(db: Session, provided_key: Optional[str]) -> Workspace:
    # Ensure default sandbox key exists so initial sandbox snippet works out-of-the-box
    get_or_create_default_sandbox_workspace(db)
    ws = authenticate_api_key(db, provided_key)
    if not ws:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing ingestion API key (supply X-API-Key or write_key).",
        )
    return ws


def _resolve_or_upsert_customer(
    db: Session,
    *,
    customer_id: Optional[int],
    email: Optional[str],
    first_name: str,
    last_name: str,
    city: Optional[str],
    country: str,
    consent_email: bool,
) -> Customer:
    if customer_id is not None:
        cust = db.execute(select(Customer).where(Customer.id == customer_id)).scalar_one_or_none()
        if cust:
            return cust
    if not email:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Supply either an existing customer_id or customer email.",
        )

    email_norm = email.lower().strip()
    existing = db.execute(select(Customer).where(Customer.email == email_norm)).scalar_one_or_none()
    if existing:
        return existing

    cust_svc = CustomerService(db)
    return cust_svc.create_customer(
        CustomerCreate(
            email=email_norm,
            first_name=first_name,
            last_name=last_name,
            country=country,
            city=city,
            consent_email=consent_email,
            consent_sms=False,
        )
    )


@router.get(
    "/sdk.js",
    status_code=status.HTTP_200_OK,
    summary="Serve Lightweight Client JavaScript Tracking SDK",
)
def serve_tracking_sdk():
    """Returns zero-dependency JavaScript tracker snippet for client websites."""
    return Response(content=SDK_JS_SOURCE, media_type="application/javascript")


@router.post(
    "/collect/track",
    response_model=CollectAckResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Collect Live Browser / App Tracking Event",
)
def collect_client_event(
    dto: ClientTrackRequest,
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    db: Session = Depends(get_db),
):
    """Ingests website/SDK tracking events authenticated by scoped publishable/secret key."""
    ws = _resolve_ingest_workspace(db, x_api_key or dto.write_key)
    cust = _resolve_or_upsert_customer(
        db,
        customer_id=dto.customer_id,
        email=str(dto.email) if dto.email else None,
        first_name=dto.first_name or "Visitor",
        last_name=dto.last_name or "User",
        city=dto.city,
        country=dto.country,
        consent_email=dto.consent_email,
    )

    event_key = dto.event_key or f"sdk_{ws.slug}_{secrets.token_hex(8)}"
    ev_svc = EventService(db)
    event, _is_new = ev_svc.ingest_event(
        EventCreate(
            event_key=event_key,
            customer_id=cust.id,
            event_type=dto.event_type,
            event_timestamp=datetime.now(timezone.utc),
            monetary_value=dto.monetary_value,
            event_payload={**dto.event_payload, "_source": "sdk", "_workspace": ws.slug},
        ),
        emit_outbox=True,
    )
    return CollectAckResponse(
        status="accepted",
        workspace=ws.slug,
        customer_id=cust.id,
        event_id=event.id,
        event_key=event.event_key,
        event_type=event.event_type,
    )


@router.post(
    "/webhooks/ecommerce",
    response_model=CollectAckResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Ingest Shopify / Stripe Checkout Order Webhook",
)
def ingest_ecommerce_webhook(
    dto: EcommerceOrderWebhook,
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    db: Session = Depends(get_db),
):
    """Idempotent webhook receiver mapping store orders into unified customer profiles + PURCHASE events."""
    ws = _resolve_ingest_workspace(db, x_api_key)
    cust = _resolve_or_upsert_customer(
        db,
        customer_id=None,
        email=str(dto.email),
        first_name=dto.first_name,
        last_name=dto.last_name,
        city=dto.city,
        country=dto.country,
        consent_email=dto.consent_email,
    )

    event_key = f"webhook_{ws.slug}_order_{dto.order_id.strip()}"
    if dto.event_timestamp is None:
        existing_evt = db.execute(select(Event).where(Event.event_key == event_key)).scalar_one_or_none()
        if existing_evt is not None:
            if (
                existing_evt.customer_id == cust.id
                and Decimal(str(existing_evt.monetary_value)) == dto.total_price
            ):
                return CollectAckResponse(
                    status="accepted",
                    workspace=ws.slug,
                    customer_id=cust.id,
                    event_id=existing_evt.id,
                    event_key=existing_evt.event_key,
                    event_type=existing_evt.event_type,
                )

    ev_svc = EventService(db)
    event, _is_new = ev_svc.ingest_event(
        EventCreate(
            event_key=event_key,
            customer_id=cust.id,
            event_type="PURCHASE",
            event_timestamp=dto.event_timestamp or datetime.now(timezone.utc),
            monetary_value=dto.total_price,
            event_payload={
                "category": dto.category.strip().lower(),
                "sku": dto.sku or f"{dto.category[:3].upper()}-ORDER",
                "order_id": dto.order_id,
                "_source": "ecommerce_webhook",
            },
        ),
        emit_outbox=True,
    )
    return CollectAckResponse(
        status="accepted",
        workspace=ws.slug,
        customer_id=cust.id,
        event_id=event.id,
        event_key=event.event_key,
        event_type=event.event_type,
    )
