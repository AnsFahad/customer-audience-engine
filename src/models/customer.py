from datetime import datetime, timezone
from decimal import Decimal
from typing import List, Optional
from sqlalchemy import String, Boolean, DateTime, Numeric, CheckConstraint, Index, func
from sqlalchemy.orm import Mapped, mapped_column, relationship
from src.models.base import Base, BigIntID


class Customer(Base):
    """Customer profile dimension entity representing unified consumer identity and consent."""

    __tablename__ = "customers"

    id: Mapped[int] = mapped_column(BigIntID, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    first_name: Mapped[str] = mapped_column(String(100), nullable=False)
    last_name: Mapped[str] = mapped_column(String(100), nullable=False)
    country: Mapped[str] = mapped_column(String(2), nullable=False)
    city: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    consent_email: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    consent_sms: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    buy_score: Mapped[Decimal] = mapped_column(
        Numeric(5, 4),
        nullable=False,
        default=Decimal("0.0000"),
        server_default="0.0000",
    )
    churn_risk: Mapped[Decimal] = mapped_column(
        Numeric(5, 4),
        nullable=False,
        default=Decimal("0.0000"),
        server_default="0.0000",
    )
    scores_updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    # Relationships
    events: Mapped[List["Event"]] = relationship(
        "Event",
        back_populates="customer",
        cascade="all, delete-orphan",
    )
    campaign_memberships: Mapped[List["CampaignAudience"]] = relationship(
        "CampaignAudience",
        back_populates="customer",
        cascade="all, delete-orphan",
    )

    __table_args__ = (
        CheckConstraint("length(country) = 2", name="chk_customers_country_length"),
        Index("ix_customers_consent_country", "consent_email", "country"),
        Index("ix_customers_consent_lower_city", consent_email, func.lower(city)),
    )

    def __repr__(self) -> str:
        return f"<Customer(id={self.id}, email='{self.email}', country='{self.country}', consent_email={self.consent_email})>"
