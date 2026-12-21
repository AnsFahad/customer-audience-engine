from datetime import datetime, timedelta, timezone
import time
from typing import Any, Dict, Optional
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from src.analytics.pinot_client import pinot_client, sanitize_filter_value
from src.core.config import get_settings
from src.core.database import get_db
from src.models.customer import Customer
from src.models.event import Event
from src.models.saas import WarehouseJob
from src.repositories.segment_repository import SegmentRepository
from src.warehouse.client import get_warehouse_client
from src.warehouse.etl_pipeline import run_batch_scoring_pipeline

router = APIRouter()


class RealtimeAudienceCountRequest(BaseModel):
    """Segmentation payload evaluated in real-time via Pinot Theta Sketch + Star-Tree."""

    city: Optional[str] = Field(None, max_length=100)
    product_category: str = Field(..., min_length=1, max_length=100)
    activity_days: int = Field(default=30, ge=1, le=365)
    exclude_purchase_days: Optional[int] = Field(default=None, ge=1, le=365)


class RealtimeAudienceCountResponse(BaseModel):
    estimated_audience: int
    matching_events: int
    engine: str
    algorithm: str
    pinot_time_used_ms: int
    num_docs_scanned: int
    num_entries_scanned_in_filter: int


class RealtimeFunnelResponse(BaseModel):
    category: Optional[str] = None
    window_minutes: int
    counts: Dict[str, int]
    conversion_rates: Dict[str, float]
    ingestion_lag_ms: Optional[int] = None
    pinot_time_used_ms: int


class WarehouseBatchScoringResponse(BaseModel):
    rows_offloaded: int
    customers_scored: int
    compression_ratio: float
    raw_bytes: int
    parquet_bytes: int
    partition_count: int
    duration_ms: float
    warehouse_mode: str


class WarehouseStatusResponse(BaseModel):
    warehouse_mode: str
    partition_count: int
    total_archived_rows: int
    raw_bytes: int
    parquet_bytes: int
    compression_multiplier: float
    last_scored_at: Optional[str] = None
    last_customers_scored: int


@router.post(
    "/analytics/realtime/audience-count",
    response_model=RealtimeAudienceCountResponse,
    status_code=status.HTTP_200_OK,
    summary="Real-Time Audience Count via Apache Pinot Theta Sketch (with PostgreSQL Fallback)",
)
def realtime_audience_count(
    dto: RealtimeAudienceCountRequest,
    db: Session = Depends(get_db),
):
    """
    Evaluates real-time set-difference segmentation ('viewed/carted AND NOT purchased').
    Uses Apache Pinot DISTINCTCOUNTTHETASKETCH when PINOT_ENABLED=True, or exact
    relational SQL against PostgreSQL/SQLite when PINOT_ENABLED=False.
    """
    settings = get_settings()
    try:
        cat_clean = sanitize_filter_value(dto.product_category, "product_category").lower()
        city_clean = (
            sanitize_filter_value(dto.city, "city").lower()
            if dto.city is not None and dto.city.strip()
            else None
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))

    if not settings.PINOT_ENABLED:
        t0 = time.perf_counter()
        repo = SegmentRepository(db)
        conditions = repo._build_segment_conditions(
            product_category=cat_clean,
            activity_days=dto.activity_days,
            city=city_clean,
            exclude_purchase_days=dto.exclude_purchase_days,
            require_marketing_consent=False,
        )
        estimated_audience = int(db.execute(select(func.count(Customer.id)).where(*conditions)).scalar() or 0)

        now = datetime.now(timezone.utc)
        min_days = (
            max(dto.activity_days, dto.exclude_purchase_days)
            if dto.exclude_purchase_days is not None
            else dto.activity_days
        )
        min_cutoff = now - timedelta(days=min_days)
        ev_stmt = select(func.count(Event.id)).where(
            func.upper(Event.event_type).in_(["VIEW_PRODUCT", "ADD_TO_CART", "PURCHASE"]),
            Event.event_timestamp >= min_cutoff,
            func.lower(Event.event_payload["category"].as_string()) == cat_clean,
        )
        if city_clean is not None:
            ev_stmt = ev_stmt.join(Customer, Customer.id == Event.customer_id).where(
                func.lower(Customer.city) == city_clean
            )
        matching_events = int(db.execute(ev_stmt).scalar() or 0)
        elapsed_ms = max(1, round((time.perf_counter() - t0) * 1000))
        dialect_name = db.bind.dialect.name if db.bind is not None else "sql"
        return RealtimeAudienceCountResponse(
            estimated_audience=estimated_audience,
            matching_events=matching_events,
            engine=f"{dialect_name}_fallback",
            algorithm="exact_sql_set_diff",
            pinot_time_used_ms=elapsed_ms,
            num_docs_scanned=matching_events,
            num_entries_scanned_in_filter=matching_events,
        )

    try:
        return pinot_client.get_realtime_audience_count(
            product_category=dto.product_category,
            activity_days=dto.activity_days,
            city=dto.city,
            exclude_purchase_days=dto.exclude_purchase_days,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))


@router.get(
    "/analytics/realtime/funnel",
    response_model=RealtimeFunnelResponse,
    status_code=status.HTTP_200_OK,
    summary="Real-Time Conversion Funnel & Ingestion Lag (with PostgreSQL Fallback)",
)
def realtime_funnel(
    category: Optional[str] = Query(default=None, max_length=100),
    window_minutes: int = Query(default=60, ge=1, le=10080),
    db: Session = Depends(get_db),
):
    """
    Returns live VIEW_PRODUCT -> ADD_TO_CART -> PURCHASE funnel counts and latest event age.
    Uses Apache Pinot when PINOT_ENABLED=True, or relational SQL fallback when PINOT_ENABLED=False.
    """
    settings = get_settings()
    try:
        cat_clean = (
            sanitize_filter_value(category, "category").lower()
            if category is not None and category.strip()
            else None
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))

    if not settings.PINOT_ENABLED:
        t0 = time.perf_counter()
        now = datetime.now(timezone.utc)
        cutoff = now - timedelta(minutes=window_minutes)
        filters = [
            Event.event_timestamp >= cutoff,
            func.upper(Event.event_type).in_(["VIEW_PRODUCT", "ADD_TO_CART", "PURCHASE"]),
        ]
        if cat_clean is not None:
            filters.append(func.lower(Event.event_payload["category"].as_string()) == cat_clean)

        rows = db.execute(
            select(
                func.upper(Event.event_type),
                func.count(Event.id),
                func.max(Event.event_timestamp),
            )
            .where(*filters)
            .group_by(func.upper(Event.event_type))
        ).all()

        counts: Dict[str, int] = {"VIEW_PRODUCT": 0, "ADD_TO_CART": 0, "PURCHASE": 0}
        max_ts = None
        for etype, cnt, row_max in rows:
            if etype in counts:
                counts[etype] = int(cnt or 0)
            if row_max is not None and (max_ts is None or row_max > max_ts):
                max_ts = row_max

        if max_ts is None:
            max_ts = db.execute(select(func.max(Event.event_timestamp))).scalar()

        ingestion_lag_ms: Optional[int] = None
        if max_ts is not None:
            max_ts_utc = (
                max_ts.replace(tzinfo=timezone.utc)
                if max_ts.tzinfo is None
                else max_ts.astimezone(timezone.utc)
            )
            ingestion_lag_ms = max(0, int((now - max_ts_utc).total_seconds() * 1000))

        views = counts["VIEW_PRODUCT"]
        cart = counts["ADD_TO_CART"]
        purchases = counts["PURCHASE"]
        elapsed_ms = max(1, round((time.perf_counter() - t0) * 1000))
        return RealtimeFunnelResponse(
            category=cat_clean,
            window_minutes=window_minutes,
            counts=counts,
            conversion_rates={
                "view_to_cart": round(cart / views, 4) if views > 0 else 0.0,
                "cart_to_purchase": round(purchases / cart, 4) if cart > 0 else 0.0,
                "view_to_purchase": round(purchases / views, 4) if views > 0 else 0.0,
            },
            ingestion_lag_ms=ingestion_lag_ms,
            pinot_time_used_ms=elapsed_ms,
        )

    try:
        return pinot_client.get_realtime_funnel(
            category=category,
            window_minutes=window_minutes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))


@router.post(
    "/analytics/warehouse/run-batch-scoring",
    response_model=WarehouseBatchScoringResponse,
    status_code=status.HTTP_200_OK,
    summary="Run Warehouse Offload, Batch ML Scoring, and Reverse-ETL",
)
def run_warehouse_batch_scoring(
    emit_outbox: bool = Query(default=False, description="Emit updated customer scores to outbox_events"),
    db: Session = Depends(get_db),
):
    """Offloads events to warehouse, computes buy_score & churn_risk, and Reverse-ETLs to Postgres."""
    return run_batch_scoring_pipeline(db=db, emit_outbox=emit_outbox)


@router.get(
    "/analytics/warehouse/status",
    response_model=WarehouseStatusResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Historical Warehouse Partition & Compression Status",
)
def get_warehouse_status():
    """Returns active warehouse mode, partition count, archived row count, and compression stats."""
    wh = get_warehouse_client()
    return wh.get_status()


class WarehouseJobResponse(BaseModel):
    id: int
    status: str
    emit_outbox: bool
    rows_offloaded: int
    customers_scored: int
    compression_ratio: float
    duration_ms: float
    error_message: Optional[str] = None
    created_at: datetime
    completed_at: Optional[datetime] = None


def _execute_warehouse_job(job_id: int, session_factory: sessionmaker) -> None:
    db = session_factory()
    try:
        job = db.execute(select(WarehouseJob).where(WarehouseJob.id == job_id)).scalar_one_or_none()
        if not job:
            return
        job.status = "running"
        db.commit()

        summary = run_batch_scoring_pipeline(db=db, emit_outbox=job.emit_outbox)
        job.status = "completed"
        job.rows_offloaded = int(summary["rows_offloaded"])
        job.customers_scored = int(summary["customers_scored"])
        job.compression_ratio = float(summary["compression_ratio"])
        job.duration_ms = float(summary["duration_ms"])
        job.completed_at = datetime.now(timezone.utc)
        db.commit()
    except Exception as exc:
        db.rollback()
        failed_job = db.execute(select(WarehouseJob).where(WarehouseJob.id == job_id)).scalar_one_or_none()
        if failed_job:
            failed_job.status = "failed"
            failed_job.error_message = str(exc)
            failed_job.completed_at = datetime.now(timezone.utc)
            db.commit()
    finally:
        db.close()


@router.post(
    "/analytics/warehouse/run-batch-scoring-async",
    response_model=WarehouseJobResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue Asynchronous Warehouse Offload, ML Scoring & Reverse-ETL",
)
def run_warehouse_batch_scoring_async(
    background_tasks: BackgroundTasks,
    emit_outbox: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    """Queues batch ML scoring in background to avoid gateway timeouts at 10M+ scale."""
    job = WarehouseJob(status="queued", emit_outbox=emit_outbox)
    db.add(job)
    db.commit()
    db.refresh(job)

    session_factory = sessionmaker(autocommit=False, autoflush=False, bind=db.get_bind())
    background_tasks.add_task(_execute_warehouse_job, job.id, session_factory)

    return WarehouseJobResponse(
        id=job.id,
        status=job.status,
        emit_outbox=job.emit_outbox,
        rows_offloaded=job.rows_offloaded,
        customers_scored=job.customers_scored,
        compression_ratio=job.compression_ratio,
        duration_ms=job.duration_ms,
        error_message=job.error_message,
        created_at=job.created_at,
        completed_at=job.completed_at,
    )


@router.get(
    "/analytics/warehouse/jobs/{job_id}",
    response_model=WarehouseJobResponse,
    status_code=status.HTTP_200_OK,
    summary="Poll Asynchronous Warehouse Scoring Job Status",
)
def get_warehouse_job(job_id: int, db: Session = Depends(get_db)):
    job = db.execute(select(WarehouseJob).where(WarehouseJob.id == job_id)).scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Warehouse job not found.")
    return WarehouseJobResponse(
        id=job.id,
        status=job.status,
        emit_outbox=job.emit_outbox,
        rows_offloaded=job.rows_offloaded,
        customers_scored=job.customers_scored,
        compression_ratio=job.compression_ratio,
        duration_ms=job.duration_ms,
        error_message=job.error_message,
        created_at=job.created_at,
        completed_at=job.completed_at,
    )
