from datetime import datetime, timezone
from typing import Any, Dict, Optional
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from src.analytics.pinot_client import pinot_client
from src.core.config import get_settings
from src.core.database import get_db
from src.models.saas import WarehouseJob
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
    summary="Real-Time Audience Count via Apache Pinot Theta Sketch",
)
def realtime_audience_count(dto: RealtimeAudienceCountRequest):
    """
    Evaluates real-time set-difference segmentation ('viewed/carted AND NOT purchased')
    using Pinot DISTINCTCOUNTTHETASKETCH and Star-Tree event aggregation.
    """
    settings = get_settings()
    if not settings.PINOT_ENABLED:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Real-time Pinot analytics disabled (PINOT_ENABLED=False).",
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
    summary="Real-Time Conversion Funnel & Ingestion Lag",
)
def realtime_funnel(
    category: Optional[str] = Query(default=None, max_length=100),
    window_minutes: int = Query(default=60, ge=1, le=10080),
):
    """Returns live VIEW_PRODUCT -> ADD_TO_CART -> PURCHASE funnel counts and Pinot ingestion lag."""
    settings = get_settings()
    if not settings.PINOT_ENABLED:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Real-time Pinot analytics disabled (PINOT_ENABLED=False).",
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
