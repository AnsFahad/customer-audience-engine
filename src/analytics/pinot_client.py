import re
import time
from typing import Any, Dict, Optional

import httpx

from src.core.config import get_settings

SAFE_FILTER_RE = re.compile(r"^[A-Za-z0-9 _.-]{1,100}$")


def sanitize_filter_value(value: str, field_name: str = "filter") -> str:
    """
    Validates filter inputs against a strict allowlist to block SQL injection characters
    before interpolation into Pinot broker SQL.
    """
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string.")
    cleaned = value.strip()
    if not SAFE_FILTER_RE.fullmatch(cleaned):
        raise ValueError(
            f"Invalid characters in {field_name}: '{value}'. "
            "Allowed characters: alphanumeric, space, '_', '.', '-' (1-100 chars)."
        )
    return cleaned


def validate_int_bounds(value: int, field_name: str, min_val: int, max_val: int) -> int:
    """Validates bounded integer parameters."""
    if not isinstance(value, int) or isinstance(value, bool) or not (min_val <= value <= max_val):
        raise ValueError(f"{field_name} must be an integer between {min_val} and {max_val}.")
    return value


class PinotClient:
    """HTTP client querying Apache Pinot Broker SQL API with strict SQL sanitization."""

    def __init__(self, broker_url: Optional[str] = None, timeout: float = 10.0) -> None:
        self._explicit_broker_url = broker_url
        self._timeout = timeout

    @property
    def broker_url(self) -> str:
        url = self._explicit_broker_url or get_settings().PINOT_BROKER_URL
        return url.rstrip("/")

    def query_sql(self, sql: str) -> Dict[str, Any]:
        """Executes a SQL query against POST {PINOT_BROKER_URL}/query/sql."""
        settings = get_settings()
        if not settings.PINOT_ENABLED and self._explicit_broker_url is None:
            raise RuntimeError("Apache Pinot queries are disabled (PINOT_ENABLED=False).")

        with httpx.Client(timeout=self._timeout) as client:
            res = client.post(
                f"{self.broker_url}/query/sql",
                json={"sql": sql, "trace": False},
            )
            res.raise_for_status()
            data = res.json()

        exceptions = data.get("exceptions") or []
        if exceptions:
            raise RuntimeError(f"Pinot query returned error(s): {exceptions}")
        return data

    def get_realtime_audience_count(
        self,
        product_category: str,
        activity_days: int = 30,
        city: Optional[str] = None,
        exclude_purchase_days: Optional[int] = None,
    ) -> Dict[str, Any]:
        """
        Computes approximate unique customer reach using Pinot Theta Sketch SET_DIFF($1, $2)
        alongside Star-Tree event count.
        """
        cat_clean = sanitize_filter_value(product_category, "product_category").lower()
        act_days = validate_int_bounds(activity_days, "activity_days", 1, 365)

        city_clause = ""
        if city is not None and city.strip():
            city_clean = sanitize_filter_value(city, "city").lower()
            city_clause = f" AND city = '{city_clean}'"

        now_ms = int(time.time() * 1000)
        act_cutoff_ms = now_ms - act_days * 86_400_000

        activity_pred = (
            f"event_type IN ('VIEW_PRODUCT', 'ADD_TO_CART') "
            f"AND category = '{cat_clean}' "
            f"AND event_timestamp_ms >= {act_cutoff_ms}"
            f"{city_clause}"
        )

        if exclude_purchase_days is not None:
            pur_days = validate_int_bounds(exclude_purchase_days, "exclude_purchase_days", 1, 365)
            pur_cutoff_ms = now_ms - pur_days * 86_400_000
            purchase_pred = (
                f"event_type = 'PURCHASE' "
                f"AND category = '{cat_clean}' "
                f"AND event_timestamp_ms >= {pur_cutoff_ms}"
                f"{city_clause}"
            )
            min_cutoff_ms = min(act_cutoff_ms, pur_cutoff_ms)
        else:
            purchase_pred = "event_type = 'PURCHASE' AND event_timestamp_ms < 0"
            min_cutoff_ms = act_cutoff_ms

        esc_act = activity_pred.replace("'", "''")
        esc_pur = purchase_pred.replace("'", "''")

        theta_sql = (
            f"SELECT "
            f"DISTINCTCOUNTTHETASKETCH(customer_id, '', '{esc_act}', '{esc_pur}', 'SET_DIFF($1, $2)') "
            f"AS estimated_audience "
            f"FROM events_realtime "
            f"WHERE category = '{cat_clean}' AND event_timestamp_ms >= {min_cutoff_ms}{city_clause}"
        )
        events_sql = (
            f"SELECT COUNT(*) AS matching_events "
            f"FROM events_realtime "
            f"WHERE {activity_pred}"
        )

        theta_res = self.query_sql(theta_sql)
        events_res = self.query_sql(events_sql)

        theta_rows = (theta_res.get("resultTable") or {}).get("rows") or [[0]]
        events_rows = (events_res.get("resultTable") or {}).get("rows") or [[0]]

        estimated_audience = int(round(float(theta_rows[0][0] or 0)))
        matching_events = int(events_rows[0][0] or 0)

        return {
            "estimated_audience": estimated_audience,
            "matching_events": matching_events,
            "engine": "apache_pinot",
            "algorithm": "theta_sketch_set_diff",
            "pinot_time_used_ms": int(theta_res.get("timeUsedMs", 0)) + int(events_res.get("timeUsedMs", 0)),
            "num_docs_scanned": int(theta_res.get("numDocsScanned", 0)),
            "num_entries_scanned_in_filter": int(theta_res.get("numEntriesScannedInFilter", 0)),
        }

    def get_realtime_funnel(
        self,
        category: Optional[str] = None,
        window_minutes: int = 60,
    ) -> Dict[str, Any]:
        """Computes live VIEW_PRODUCT -> ADD_TO_CART -> PURCHASE funnel and ingestion lag from Pinot."""
        win_mins = validate_int_bounds(window_minutes, "window_minutes", 1, 10080)
        now_ms = int(time.time() * 1000)
        window_start_ms = now_ms - win_mins * 60_000

        where_parts = [f"event_timestamp_ms >= {window_start_ms}"]
        cleaned_cat: Optional[str] = None
        if category is not None and category.strip():
            cleaned_cat = sanitize_filter_value(category, "category").lower()
            where_parts.append(f"category = '{cleaned_cat}'")

        sql = (
            "SELECT event_type, COUNT(*) AS event_count, MAX(event_timestamp_ms) AS max_ts_ms "
            f"FROM events_realtime WHERE {' AND '.join(where_parts)} "
            "GROUP BY event_type"
        )
        res = self.query_sql(sql)
        rows = (res.get("resultTable") or {}).get("rows") or []

        counts = {"VIEW_PRODUCT": 0, "ADD_TO_CART": 0, "PURCHASE": 0, "EMAIL_OPEN": 0}
        max_ts_ms: Optional[int] = None
        for row in rows:
            etype = str(row[0])
            cnt = int(row[1] or 0)
            row_max = int(row[2]) if len(row) > 2 and row[2] is not None else None
            if etype in counts:
                counts[etype] = cnt
            if row_max is not None and row_max > 0:
                max_ts_ms = row_max if max_ts_ms is None else max(max_ts_ms, row_max)

        views = counts["VIEW_PRODUCT"]
        carts = counts["ADD_TO_CART"]
        purchases = counts["PURCHASE"]

        lag_ms = max(0, now_ms - max_ts_ms) if max_ts_ms is not None else None

        return {
            "category": cleaned_cat,
            "window_minutes": win_mins,
            "counts": {
                "VIEW_PRODUCT": views,
                "ADD_TO_CART": carts,
                "PURCHASE": purchases,
            },
            "conversion_rates": {
                "view_to_cart": round(carts / views, 4) if views > 0 else 0.0,
                "cart_to_purchase": round(purchases / carts, 4) if carts > 0 else 0.0,
                "view_to_purchase": round(purchases / views, 4) if views > 0 else 0.0,
            },
            "ingestion_lag_ms": lag_ms,
            "pinot_time_used_ms": int(res.get("timeUsedMs", 0)),
        }

    def get_ingestion_lag_ms(self) -> Optional[int]:
        """Returns current ingestion lag in milliseconds from latest event_timestamp_ms in Pinot."""
        now_ms = int(time.time() * 1000)
        res = self.query_sql("SELECT MAX(event_timestamp_ms) AS max_ts FROM events_realtime")
        rows = (res.get("resultTable") or {}).get("rows") or []
        if not rows or rows[0][0] is None:
            return None
        max_ts = int(rows[0][0])
        if max_ts <= 0:
            return None
        return max(0, now_ms - max_ts)


pinot_client = PinotClient()
