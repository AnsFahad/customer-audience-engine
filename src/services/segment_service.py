import time
from typing import Tuple
from sqlalchemy.orm import Session
from src.core.cache import build_segment_preview_key, cache_client
from src.core.config import get_settings
from src.repositories.segment_repository import SegmentRepository
from src.schemas.segment import (
    SegmentPreviewRequest,
    SegmentPreviewResponse,
    SegmentFilterSummary,
    SegmentCustomerSample,
)
from src.core.logging import logger


class SegmentService:
    """Service layer orchestrating audience cohort evaluations, cache-aside lookup, and filter summaries."""

    def __init__(self, db: Session):
        self.db = db
        self.repo = SegmentRepository(db)

    def preview_segment(
        self,
        dto: SegmentPreviewRequest,
        bypass_cache: bool = False,
    ) -> Tuple[SegmentPreviewResponse, str, float]:
        """
        Evaluates segment filter criteria with Redis cache-aside lookup.
        Returns (response_dto, cache_status ['HIT'|'MISS'|'BYPASS'], elapsed_ms).
        """
        start = time.perf_counter()
        settings = get_settings()
        cache_key = build_segment_preview_key(dto)

        if not bypass_cache:
            cached_data = cache_client.get_json(cache_key)
            if cached_data is not None:
                elapsed_ms = (time.perf_counter() - start) * 1000.0
                logger.info(f"Segment preview cache HIT [{cache_key}] in {elapsed_ms:.2f} ms")
                return SegmentPreviewResponse.model_validate(cached_data), "HIT", elapsed_ms

        logger.info(
            f"Evaluating segment preview: category='{dto.product_category}', "
            f"city={dto.city}, activity_days={dto.activity_days}, "
            f"exclude_purchase_days={dto.exclude_purchase_days}, consent={dto.require_marketing_consent}"
        )

        total_count, sample_records = self.repo.preview_segment(
            product_category=dto.product_category,
            activity_days=dto.activity_days,
            city=dto.city,
            exclude_purchase_days=dto.exclude_purchase_days,
            require_marketing_consent=dto.require_marketing_consent,
            limit=20,
        )

        sample_dtos = [SegmentCustomerSample.model_validate(c) for c in sample_records]

        filter_summary = SegmentFilterSummary(
            city=dto.city,
            product_category=dto.product_category,
            activity_days=dto.activity_days,
            exclude_purchase_days=dto.exclude_purchase_days,
            require_marketing_consent=dto.require_marketing_consent,
        )

        result = SegmentPreviewResponse(
            matching_count=total_count,
            sample_customers=sample_dtos,
            applied_filters=filter_summary,
        )

        cache_status = "BYPASS" if bypass_cache else "MISS"
        if not bypass_cache:
            cache_client.set_json(
                cache_key,
                result.model_dump(mode="json"),
                ttl_seconds=settings.SEGMENT_CACHE_TTL_SECONDS,
            )

        elapsed_ms = (time.perf_counter() - start) * 1000.0
        return result, cache_status, elapsed_ms
