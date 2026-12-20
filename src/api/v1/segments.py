from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session
from src.core.database import get_db
from src.schemas.segment import SegmentPreviewRequest, SegmentPreviewResponse
from src.services.segment_service import SegmentService

router = APIRouter()


@router.post(
    "/segments/preview",
    response_model=SegmentPreviewResponse,
    status_code=status.HTTP_200_OK,
    summary="Preview Dynamic Audience Segment",
)
def preview_segment(
    dto: SegmentPreviewRequest,
    response: Response,
    bypass_cache: bool = Query(default=False, description="Bypass Redis cache for direct DB benchmarking"),
    db: Session = Depends(get_db),
):
    """
    Evaluates dynamic audience criteria using database-level EXISTS and NOT EXISTS:
    1. Matches optional City.
    2. Must have VIEW_PRODUCT or ADD_TO_CART activity within activity_days.
    3. Excludes customers with PURCHASE activity within exclude_purchase_days (if provided).
    4. Enforces marketing_consent = true when require_marketing_consent is set.
    """
    service = SegmentService(db)
    result, cache_status, elapsed_ms = service.preview_segment(dto, bypass_cache=bypass_cache)
    response.headers["X-Cache"] = cache_status
    response.headers["X-Query-Time-Ms"] = f"{elapsed_ms:.2f}"
    return result
