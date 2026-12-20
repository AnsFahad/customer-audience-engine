import abc
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq

from src.core.config import get_settings
from src.core.logging import logger


class WarehouseClient(abc.ABC):
    """Abstract interface for historical event archiving and batch ML scoring."""

    mode: str

    @abc.abstractmethod
    def offload_events(self, events: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Offloads behavioral events into columnar storage and returns compression telemetry."""

    @abc.abstractmethod
    def compute_customer_ml_scores(self) -> List[Dict[str, Any]]:
        """Computes per-customer buy_score and churn_risk inside the warehouse."""

    @abc.abstractmethod
    def get_status(self) -> Dict[str, Any]:
        """Returns warehouse mode, partition counts, archive size, and last scoring stats."""

    def record_scoring_run(self, customers_scored: int, scored_at: datetime) -> None:
        """Optional hook to persist latest scoring run telemetry."""


class LocalParquetWarehouseClient(WarehouseClient):
    """Local columnar warehouse powered by DuckDB and Hive-partitioned ZSTD Parquet files."""

    mode = "local_parquet"

    def __init__(self, base_dir: Optional[str] = None) -> None:
        resolved = base_dir or get_settings().LOCAL_WAREHOUSE_DIR
        self.base_dir = Path(resolved)
        self.events_dir = self.base_dir / "events"
        self.meta_path = self.base_dir / "_metadata.json"

    def _load_meta(self) -> Dict[str, Any]:
        if self.meta_path.exists():
            try:
                return json.loads(self.meta_path.read_text(encoding="utf-8"))
            except Exception:
                pass
        return {
            "raw_bytes": 0,
            "raw_bytes_by_file": {},
            "last_scored_at": None,
            "last_customers_scored": 0,
        }

    def _save_meta(self, meta: Dict[str, Any]) -> None:
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self.meta_path.write_text(json.dumps(meta, indent=2, default=str), encoding="utf-8")

    @staticmethod
    def _parquet_schema() -> pa.Schema:
        return pa.schema(
            [
                ("event_key", pa.string()),
                ("customer_id", pa.int64()),
                ("event_type", pa.string()),
                ("event_timestamp", pa.timestamp("us")),
                ("category", pa.string()),
                ("monetary_value", pa.float64()),
                ("event_payload_json", pa.string()),
            ]
        )

    def _list_parquet_files(self) -> List[Path]:
        if not self.events_dir.exists():
            return []
        return sorted(self.events_dir.glob("dt=*/*.parquet"))

    def offload_events(self, events: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Writes events into dt=YYYY-MM-DD/part-000.parquet files deduplicated by event_key."""
        self.events_dir.mkdir(parents=True, exist_ok=True)
        meta = self._load_meta()
        raw_by_file: Dict[str, int] = dict(meta.get("raw_bytes_by_file") or {})

        if not events:
            status = self.get_status()
            return {
                "rows_offloaded": 0,
                "total_archived_rows": status["total_archived_rows"],
                "partition_count": status["partition_count"],
                "raw_bytes": status["raw_bytes"],
                "parquet_bytes": status["parquet_bytes"],
                "compression_ratio": status["compression_multiplier"],
            }

        grouped: Dict[str, List[Dict[str, Any]]] = {}
        for item in events:
            ts = item["event_timestamp"]
            if isinstance(ts, str):
                ts = datetime.fromisoformat(ts)
            if ts.tzinfo is None:
                ts_utc = ts
            else:
                ts_utc = ts.astimezone(timezone.utc).replace(tzinfo=None)

            dt_str = ts_utc.strftime("%Y-%m-%d")
            normalized = {
                "event_key": str(item["event_key"]),
                "customer_id": int(item["customer_id"]),
                "event_type": str(item["event_type"]),
                "event_timestamp": ts_utc,
                "category": str(item.get("category") or "").strip().lower(),
                "monetary_value": float(item.get("monetary_value") or 0.0),
                "event_payload_json": str(item.get("event_payload_json") or "{}"),
            }
            grouped.setdefault(dt_str, []).append(normalized)

        schema = self._parquet_schema()
        rows_written = 0

        for dt_str, rows in grouped.items():
            part_dir = self.events_dir / f"dt={dt_str}"
            part_dir.mkdir(parents=True, exist_ok=True)
            part_file = part_dir / "part-000.parquet"
            rel_key = f"dt={dt_str}/part-000.parquet"

            merged: Dict[str, Dict[str, Any]] = {}
            if part_file.exists():
                existing_table = pq.read_table(part_file)
                for row in existing_table.to_pylist():
                    merged[row["event_key"]] = row

            for row in rows:
                merged[row["event_key"]] = row

            deduped_rows = list(merged.values())
            rows_written += len(rows)
            cols = {
                "event_key": [r["event_key"] for r in deduped_rows],
                "customer_id": [r["customer_id"] for r in deduped_rows],
                "event_type": [r["event_type"] for r in deduped_rows],
                "event_timestamp": [r["event_timestamp"] for r in deduped_rows],
                "category": [r["category"] for r in deduped_rows],
                "monetary_value": [r["monetary_value"] for r in deduped_rows],
                "event_payload_json": [r["event_payload_json"] for r in deduped_rows],
            }
            table = pa.Table.from_pydict(cols, schema=schema)
            pq.write_table(table, part_file, compression="zstd")

            raw_by_file[rel_key] = sum(
                len(json.dumps(r, default=str).encode("utf-8")) for r in deduped_rows
            )

        # Aggregate archive-wide stats in O(files) via Parquet footers + per-file raw byte map
        parquet_files = self._list_parquet_files()
        parquet_bytes = sum(p.stat().st_size for p in parquet_files)
        total_rows = sum(pq.read_metadata(p).num_rows for p in parquet_files)

        active_keys = {f"{pf.parent.name}/{pf.name}" for pf in parquet_files}
        raw_by_file = {k: v for k, v in raw_by_file.items() if k in active_keys}
        raw_bytes = sum(raw_by_file.values()) if raw_by_file else int(meta.get("raw_bytes") or 0)

        meta["raw_bytes_by_file"] = raw_by_file
        meta["raw_bytes"] = raw_bytes
        self._save_meta(meta)

        compression_ratio = round(raw_bytes / parquet_bytes, 2) if parquet_bytes > 0 else 1.0
        return {
            "rows_offloaded": rows_written,
            "total_archived_rows": total_rows,
            "partition_count": len(list(self.events_dir.glob("dt=*"))),
            "raw_bytes": raw_bytes,
            "parquet_bytes": parquet_bytes,
            "compression_ratio": compression_ratio,
        }

    def compute_customer_ml_scores(self) -> List[Dict[str, Any]]:
        """Runs vectorized DuckDB columnar SQL across Hive-partitioned Parquet files."""
        parquet_files = self._list_parquet_files()
        if not parquet_files:
            return []

        glob_pattern = str((self.events_dir / "dt=*" / "*.parquet").as_posix())
        conn = duckdb.connect(database=":memory:")
        try:
            mem_limit = get_settings().DUCKDB_MEMORY_LIMIT or "2GB"
            conn.execute(f"PRAGMA memory_limit='{mem_limit}';")
            sql = f"""
            WITH events_src AS (
                SELECT
                    customer_id,
                    UPPER(event_type) AS event_type,
                    CAST(event_timestamp AS TIMESTAMP) AS event_ts,
                    CAST(monetary_value AS DOUBLE) AS monetary_value
                FROM read_parquet('{glob_pattern}', hive_partitioning=true)
            ),
            agg AS (
                SELECT
                    customer_id,
                    GREATEST(0, DATE_DIFF('day', MAX(event_ts), CURRENT_TIMESTAMP)) AS recency_days,
                    COUNT(*) FILTER (WHERE event_ts >= CURRENT_TIMESTAMP - INTERVAL '90 days') AS frequency_90d,
                    COALESCE(
                        SUM(CASE WHEN event_type = 'PURCHASE' AND event_ts >= CURRENT_TIMESTAMP - INTERVAL '90 days' THEN monetary_value ELSE 0 END),
                        0.0
                    ) AS monetary_90d,
                    LEAST(
                        1.0,
                        SUM(
                            CASE
                                WHEN event_type = 'ADD_TO_CART' AND event_ts >= CURRENT_TIMESTAMP - INTERVAL '14 days' THEN 0.35
                                WHEN event_type = 'VIEW_PRODUCT' AND event_ts >= CURRENT_TIMESTAMP - INTERVAL '14 days' THEN 0.20
                                WHEN event_type = 'PURCHASE' AND event_ts >= CURRENT_TIMESTAMP - INTERVAL '14 days' THEN 0.35
                                ELSE 0.0
                            END
                        )
                    ) AS recent_intent,
                    CASE
                        WHEN COUNT(*) > 0 THEN
                            LEAST(1.0, CAST(SUM(CASE WHEN event_type = 'PURCHASE' THEN 1 ELSE 0 END) AS DOUBLE) / COUNT(*))
                        ELSE 0.0
                    END AS conv_rate
                FROM events_src
                GROUP BY customer_id
            )
            SELECT
                customer_id,
                recency_days,
                frequency_90d,
                ROUND(monetary_90d, 2) AS monetary_90d,
                ROUND(LEAST(1.0, GREATEST(0.0, 0.75 * recent_intent + 0.25 * conv_rate)), 4) AS buy_score,
                ROUND(LEAST(1.0, GREATEST(0.0, 1.0 - EXP(-CAST(recency_days AS DOUBLE) / 30.0))), 4) AS churn_risk
            FROM agg
            ORDER BY customer_id
            """
            rows = conn.execute(sql).fetchall()
        finally:
            conn.close()

        now = datetime.now(timezone.utc)
        return [
            {
                "customer_id": int(r[0]),
                "recency_days": int(r[1]),
                "frequency_90d": int(r[2]),
                "monetary_90d": float(r[3]),
                "buy_score": float(r[4]),
                "churn_risk": float(r[5]),
                "scored_at": now,
            }
            for r in rows
        ]

    def record_scoring_run(self, customers_scored: int, scored_at: datetime) -> None:
        meta = self._load_meta()
        meta["last_scored_at"] = scored_at.isoformat()
        meta["last_customers_scored"] = customers_scored
        self._save_meta(meta)

    def get_status(self) -> Dict[str, Any]:
        parquet_files = self._list_parquet_files()
        parquet_bytes = sum(p.stat().st_size for p in parquet_files)
        total_rows = sum(pq.read_metadata(p).num_rows for p in parquet_files)
        meta = self._load_meta()
        raw_bytes = int(meta.get("raw_bytes") or 0)
        compression_multiplier = (
            round(raw_bytes / parquet_bytes, 2) if parquet_bytes > 0 and raw_bytes > 0 else 1.0
        )
        partitions = len(list(self.events_dir.glob("dt=*"))) if self.events_dir.exists() else 0

        return {
            "warehouse_mode": self.mode,
            "partition_count": partitions,
            "total_archived_rows": total_rows,
            "raw_bytes": raw_bytes,
            "parquet_bytes": parquet_bytes,
            "compression_multiplier": compression_multiplier,
            "last_scored_at": meta.get("last_scored_at"),
            "last_customers_scored": int(meta.get("last_customers_scored") or 0),
        }


class SnowflakeWarehouseClient(WarehouseClient):
    """Snowflake warehouse client loading EVENTS_HISTORICAL and computing CUSTOMER_ML_SCORES."""

    mode = "snowflake"

    def _connect(self):
        try:
            import snowflake.connector  # type: ignore
        except ImportError as exc:
            raise RuntimeError(
                "snowflake-connector-python is not installed. "
                "Install optional Snowflake support with: pip install -r requirements-snowflake.txt"
            ) from exc

        settings = get_settings()
        missing = [
            name
            for name, val in [
                ("SNOWFLAKE_ACCOUNT", settings.SNOWFLAKE_ACCOUNT),
                ("SNOWFLAKE_USER", settings.SNOWFLAKE_USER),
                ("SNOWFLAKE_PASSWORD", settings.SNOWFLAKE_PASSWORD),
                ("SNOWFLAKE_DATABASE", settings.SNOWFLAKE_DATABASE),
            ]
            if not val
        ]
        if missing:
            raise RuntimeError(f"Missing required Snowflake settings: {', '.join(missing)}")

        return snowflake.connector.connect(
            account=settings.SNOWFLAKE_ACCOUNT,
            user=settings.SNOWFLAKE_USER,
            password=settings.SNOWFLAKE_PASSWORD,
            warehouse=settings.SNOWFLAKE_WAREHOUSE,
            database=settings.SNOWFLAKE_DATABASE,
            schema=settings.SNOWFLAKE_SCHEMA,
        )

    def _suspend_warehouse(self, cur, warehouse_name: str) -> None:
        try:
            cur.execute(f"ALTER WAREHOUSE IF EXISTS {warehouse_name} SUSPEND")
        except Exception as exc:
            logger.debug(f"Snowflake auto-suspend hook skipped: {exc}")

    def offload_events(self, events: List[Dict[str, Any]]) -> Dict[str, Any]:
        settings = get_settings()
        raw_bytes = sum(len(json.dumps(e, default=str).encode("utf-8")) for e in events)
        if not events:
            return {
                "rows_offloaded": 0,
                "total_archived_rows": 0,
                "partition_count": 0,
                "raw_bytes": 0,
                "parquet_bytes": 0,
                "compression_ratio": 1.0,
            }

        conn = self._connect()
        cur = conn.cursor()
        try:
            cur.execute(f"USE WAREHOUSE {settings.SNOWFLAKE_WAREHOUSE}")
            for item in events:
                ts = item["event_timestamp"]
                ts_iso = ts.isoformat() if isinstance(ts, datetime) else str(ts)
                cur.execute(
                    """
                    MERGE INTO EVENTS_HISTORICAL tgt
                    USING (SELECT %s AS event_key, %s AS customer_id, %s AS event_type,
                                  TO_TIMESTAMP_TZ(%s) AS event_timestamp,
                                  TO_DATE(%s) AS event_date,
                                  %s AS category, %s AS monetary_value,
                                  PARSE_JSON(%s) AS event_payload) src
                    ON tgt.event_key = src.event_key
                    WHEN NOT MATCHED THEN INSERT (
                        event_key, customer_id, event_type, event_timestamp,
                        event_date, category, monetary_value, event_payload
                    ) VALUES (
                        src.event_key, src.customer_id, src.event_type, src.event_timestamp,
                        src.event_date, src.category, src.monetary_value, src.event_payload
                    )
                    """,
                    (
                        str(item["event_key"]),
                        int(item["customer_id"]),
                        str(item["event_type"]),
                        ts_iso,
                        ts_iso[:10],
                        str(item.get("category") or "").strip().lower(),
                        float(item.get("monetary_value") or 0.0),
                        str(item.get("event_payload_json") or "{}"),
                    ),
                )
            conn.commit()
            cur.execute("SELECT COUNT(*), COUNT(DISTINCT event_date) FROM EVENTS_HISTORICAL")
            total_rows, part_count = cur.fetchone()
        finally:
            self._suspend_warehouse(cur, settings.SNOWFLAKE_WAREHOUSE)
            cur.close()
            conn.close()

        return {
            "rows_offloaded": len(events),
            "total_archived_rows": int(total_rows or 0),
            "partition_count": int(part_count or 0),
            "raw_bytes": raw_bytes,
            "parquet_bytes": raw_bytes,
            "compression_ratio": 1.0,
        }

    def compute_customer_ml_scores(self) -> List[Dict[str, Any]]:
        settings = get_settings()
        conn = self._connect()
        cur = conn.cursor()
        try:
            cur.execute(f"USE WAREHOUSE {settings.SNOWFLAKE_WAREHOUSE}")
            cur.execute(
                """
                MERGE INTO CUSTOMER_ML_SCORES tgt
                USING (
                    WITH agg AS (
                        SELECT
                            customer_id,
                            GREATEST(0, DATEDIFF('day', MAX(event_timestamp), CURRENT_TIMESTAMP())) AS recency_days,
                            COUNT_IF(event_timestamp >= DATEADD('day', -90, CURRENT_TIMESTAMP())) AS frequency_90d,
                            COALESCE(SUM(CASE WHEN UPPER(event_type) = 'PURCHASE' AND event_timestamp >= DATEADD('day', -90, CURRENT_TIMESTAMP()) THEN monetary_value ELSE 0 END), 0.0) AS monetary_90d,
                            LEAST(1.0, SUM(CASE WHEN UPPER(event_type) = 'ADD_TO_CART' AND event_timestamp >= DATEADD('day', -14, CURRENT_TIMESTAMP()) THEN 0.35 WHEN UPPER(event_type) = 'VIEW_PRODUCT' AND event_timestamp >= DATEADD('day', -14, CURRENT_TIMESTAMP()) THEN 0.20 WHEN UPPER(event_type) = 'PURCHASE' AND event_timestamp >= DATEADD('day', -14, CURRENT_TIMESTAMP()) THEN 0.35 ELSE 0.0 END)) AS recent_intent,
                            CASE WHEN COUNT(*) > 0 THEN LEAST(1.0, SUM(CASE WHEN UPPER(event_type) = 'PURCHASE' THEN 1 ELSE 0 END) / COUNT(*)) ELSE 0.0 END AS conv_rate
                        FROM EVENTS_HISTORICAL
                        GROUP BY customer_id
                    )
                    SELECT
                        customer_id,
                        recency_days,
                        frequency_90d,
                        ROUND(monetary_90d, 2) AS monetary_90d,
                        ROUND(LEAST(1.0, GREATEST(0.0, 0.75 * recent_intent + 0.25 * conv_rate)), 4) AS buy_score,
                        ROUND(LEAST(1.0, GREATEST(0.0, 1.0 - EXP(-recency_days / 30.0))), 4) AS churn_risk,
                        CURRENT_TIMESTAMP() AS scored_at
                    FROM agg
                ) src
                ON tgt.customer_id = src.customer_id
                WHEN MATCHED THEN UPDATE SET
                    recency_days = src.recency_days,
                    frequency_90d = src.frequency_90d,
                    monetary_90d = src.monetary_90d,
                    buy_score = src.buy_score,
                    churn_risk = src.churn_risk,
                    scored_at = src.scored_at
                WHEN NOT MATCHED THEN INSERT (
                    customer_id, recency_days, frequency_90d, monetary_90d, buy_score, churn_risk, scored_at
                ) VALUES (
                    src.customer_id, src.recency_days, src.frequency_90d, src.monetary_90d, src.buy_score, src.churn_risk, src.scored_at
                )
                """
            )
            conn.commit()
            cur.execute(
                "SELECT customer_id, recency_days, frequency_90d, monetary_90d, buy_score, churn_risk, scored_at FROM CUSTOMER_ML_SCORES"
            )
            rows = cur.fetchall()
        finally:
            self._suspend_warehouse(cur, settings.SNOWFLAKE_WAREHOUSE)
            cur.close()
            conn.close()

        return [
            {
                "customer_id": int(r[0]),
                "recency_days": int(r[1]),
                "frequency_90d": int(r[2]),
                "monetary_90d": float(r[3]),
                "buy_score": float(r[4]),
                "churn_risk": float(r[5]),
                "scored_at": r[6] if isinstance(r[6], datetime) else datetime.now(timezone.utc),
            }
            for r in rows
        ]

    def get_status(self) -> Dict[str, Any]:
        settings = get_settings()
        conn = self._connect()
        cur = conn.cursor()
        try:
            cur.execute(f"USE WAREHOUSE {settings.SNOWFLAKE_WAREHOUSE}")
            cur.execute("SELECT COUNT(*), COUNT(DISTINCT event_date) FROM EVENTS_HISTORICAL")
            total_rows, part_count = cur.fetchone()
            cur.execute("SELECT COUNT(*), MAX(scored_at) FROM CUSTOMER_ML_SCORES")
            scored_cnt, last_scored = cur.fetchone()
        finally:
            self._suspend_warehouse(cur, settings.SNOWFLAKE_WAREHOUSE)
            cur.close()
            conn.close()

        return {
            "warehouse_mode": self.mode,
            "partition_count": int(part_count or 0),
            "total_archived_rows": int(total_rows or 0),
            "raw_bytes": 0,
            "parquet_bytes": 0,
            "compression_multiplier": 1.0,
            "last_scored_at": last_scored.isoformat() if last_scored else None,
            "last_customers_scored": int(scored_cnt or 0),
        }


def get_warehouse_client() -> WarehouseClient:
    """Returns the configured historical warehouse client (Local DuckDB/Parquet or Snowflake)."""
    settings = get_settings()
    if settings.WAREHOUSE_MODE == "snowflake":
        return SnowflakeWarehouseClient()
    return LocalParquetWarehouseClient(base_dir=settings.LOCAL_WAREHOUSE_DIR)
