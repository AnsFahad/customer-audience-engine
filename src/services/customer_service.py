from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional
from fastapi import HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from src.core.cache import invalidate_segment_cache
from src.core.config import get_settings
from src.core.logging import logger
from src.models.customer import Customer
from src.models.outbox import OutboxEvent
from src.repositories.customer_repository import CustomerRepository
from src.schemas.customer import (
    CustomerCreate,
    CustomerUpdate,
    CustomerResponse,
    CustomerListResponse,
)


def _build_customer_outbox_event(customer: Customer) -> OutboxEvent:
    """Builds a customer profile/consent snapshot outbox record for cdp.customers.updates."""
    updated_at = customer.updated_at or datetime.now(timezone.utc)
    updated_utc = (
        updated_at.replace(tzinfo=timezone.utc)
        if updated_at.tzinfo is None
        else updated_at.astimezone(timezone.utc)
    )
    snapshot = {
        "customer_id": customer.id,
        "city": customer.city.strip().lower() if customer.city else "",
        "country": customer.country,
        "consent_email": bool(customer.consent_email),
        "consent_sms": bool(customer.consent_sms),
        "buy_score": float(customer.buy_score or Decimal("0.0000")),
        "churn_risk": float(customer.churn_risk or Decimal("0.0000")),
        "updated_at_ms": int(updated_utc.timestamp() * 1000),
    }
    return OutboxEvent(
        topic=get_settings().KAFKA_CUSTOMERS_TOPIC,
        partition_key=str(customer.id),
        payload=snapshot,
    )


class CustomerService:
    """Business logic orchestrator for Customer operations."""

    def __init__(self, db: Session):
        self.db = db
        self.repo = CustomerRepository(db)

    def create_customer(self, dto: CustomerCreate) -> Customer:
        """Creates a new customer profile ensuring email uniqueness and emits an outbox snapshot."""
        normalized_email = dto.email.lower().strip()
        existing = self.repo.get_by_email(normalized_email)
        if existing:
            logger.warning(f"Registration conflict: Customer email '{normalized_email}' already exists.")
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Customer with email '{normalized_email}' already exists.",
            )

        customer = Customer(
            email=normalized_email,
            first_name=dto.first_name.strip(),
            last_name=dto.last_name.strip(),
            country=dto.country.upper().strip(),
            city=dto.city.strip() if dto.city else None,
            consent_email=dto.consent_email,
            consent_sms=dto.consent_sms,
        )

        try:
            self.repo.create(customer)
            self.db.add(_build_customer_outbox_event(customer))
            self.db.commit()
            self.db.refresh(customer)
            invalidate_segment_cache()
            logger.info(f"Created customer ID {customer.id} [{customer.email}]")
            return customer
        except IntegrityError as exc:
            self.db.rollback()
            logger.warning(f"Concurrent registration conflict for email '{normalized_email}': {exc}")
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Customer with email '{normalized_email}' already exists.",
            )
        except Exception as exc:
            self.db.rollback()
            logger.error(f"Failed to create customer: {exc}")
            raise

    def list_customers(
        self,
        limit: int = 50,
        offset: int = 0,
        after_id: Optional[int] = None,
        search: Optional[str] = None,
        city: Optional[str] = None,
        consent_email: Optional[bool] = None,
    ) -> CustomerListResponse:
        """Returns paginated customer profiles with Reverse-ETL score fields."""
        total_count, items, next_cursor = self.repo.list_customers(
            limit=limit,
            offset=offset,
            after_id=after_id,
            search=search,
            city=city,
            consent_email=consent_email,
        )
        return CustomerListResponse(
            total_count=total_count,
            limit=limit,
            offset=0 if after_id is not None else offset,
            next_cursor=next_cursor,
            customers=[CustomerResponse.model_validate(c) for c in items],
        )

    def get_customer_by_id(self, customer_id: int) -> Customer:
        """Retrieves customer by primary key or raises 404."""
        customer = self.repo.get_by_id(customer_id)
        if not customer:
            logger.warning(f"Customer ID {customer_id} not found.")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Customer with ID {customer_id} not found.",
            )
        return customer

    def update_customer(self, customer_id: int, dto: CustomerUpdate) -> Customer:
        """
        Updates mutable customer profile fields and consent flags.
        Atomically suppresses qualified campaign_audience memberships if consent_email flips True -> False,
        and emits a customer snapshot into outbox_events in the same transaction.
        """
        customer = self.get_customer_by_id(customer_id)

        update_data = dto.model_dump(exclude_unset=True)
        if not update_data:
            return customer

        previous_consent_email = customer.consent_email

        if "first_name" in update_data and update_data["first_name"]:
            customer.first_name = update_data["first_name"].strip()
        if "last_name" in update_data and update_data["last_name"]:
            customer.last_name = update_data["last_name"].strip()
        if "city" in update_data:
            customer.city = update_data["city"].strip() if update_data["city"] else None
        if "consent_email" in update_data:
            customer.consent_email = update_data["consent_email"]
        if "consent_sms" in update_data:
            customer.consent_sms = update_data["consent_sms"]

        consent_revoked = previous_consent_email is True and customer.consent_email is False

        try:
            self.repo.update(customer)
            suppressed_count = 0
            if consent_revoked:
                suppressed_count = self.repo.suppress_qualified_audiences(customer.id)
            self.db.add(_build_customer_outbox_event(customer))
            self.db.commit()
            self.db.refresh(customer)
            invalidate_segment_cache()
            logger.info(
                f"Updated customer ID {customer.id}"
                + (f" (suppressed {suppressed_count} qualified campaign memberships)" if consent_revoked else "")
            )
            return customer
        except Exception as exc:
            self.db.rollback()
            logger.error(f"Failed to update customer {customer_id}: {exc}")
            raise
