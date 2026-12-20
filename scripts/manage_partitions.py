"""PostgreSQL monthly range partition management CLI for the events table."""

import argparse
import re
import sys
from datetime import datetime, timezone
from typing import List, Optional, Tuple
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection
from sqlalchemy.pool import NullPool

from src.core.config import get_settings

PARTITION_NAME_RE = re.compile(r"^events_(\d{4})_(\d{2})$")


def _shift_month(year: int, month: int, delta_months: int) -> Tuple[int, int]:
    """Shifts a calendar (year, month) tuple by delta_months."""
    total = year * 12 + (month - 1) + delta_months
    return total // 12, (total % 12) + 1


def compute_upcoming_partitions(
    months_ahead: int,
    reference_date: Optional[datetime] = None,
) -> List[Tuple[str, str, str]]:
    """Computes (partition_name, start_iso, end_iso) for current month through months_ahead."""
    if months_ahead < 0:
        raise ValueError("months_ahead must be non-negative")

    now = reference_date or datetime.now(timezone.utc)
    partitions: List[Tuple[str, str, str]] = []
    for delta in range(0, months_ahead + 1):
        p_year, p_month = _shift_month(now.year, now.month, delta)
        n_year, n_month = _shift_month(now.year, now.month, delta + 1)
        start_iso = datetime(p_year, p_month, 1, tzinfo=timezone.utc).isoformat()
        end_iso = datetime(n_year, n_month, 1, tzinfo=timezone.utc).isoformat()
        partitions.append((f"events_{p_year:04d}_{p_month:02d}", start_iso, end_iso))
    return partitions


def create_partitions(
    conn: Connection,
    months_ahead: int = 3,
    reference_date: Optional[datetime] = None,
) -> List[str]:
    """Idempotently creates monthly range partitions on events for current + upcoming months."""
    if conn.dialect.name != "postgresql":
        raise RuntimeError("create-partitions is only supported on PostgreSQL.")

    specs = compute_upcoming_partitions(months_ahead=months_ahead, reference_date=reference_date)
    created: List[str] = []
    for name, start_iso, end_iso in specs:
        if not PARTITION_NAME_RE.fullmatch(name):
            raise ValueError(f"Invalid partition name: {name}")
        ddl = (
            f"CREATE TABLE IF NOT EXISTS {name} "
            f"PARTITION OF events "
            f"FOR VALUES FROM ('{start_iso}') TO ('{end_iso}')"
        )
        conn.execute(text(ddl))
        created.append(name)
        print(f"Ensured partition: {name} [{start_iso} .. {end_iso})")

    conn.commit()
    return created


def drop_old_partitions(
    conn: Connection,
    keep_months: int = 3,
    reference_date: Optional[datetime] = None,
) -> List[str]:
    """Drops expired monthly events partitions strictly older than keep_months via instant DDL."""
    if conn.dialect.name != "postgresql":
        raise RuntimeError("drop-old-partitions is only supported on PostgreSQL.")
    if keep_months < 0:
        raise ValueError("keep_months must be non-negative")

    now = reference_date or datetime.now(timezone.utc)
    cutoff_ym = _shift_month(now.year, now.month, -keep_months)

    rows = conn.execute(
        text(
            """
            SELECT c.relname
            FROM pg_inherits i
            JOIN pg_class p ON i.inhparent = p.oid
            JOIN pg_class c ON i.inhrelid = c.oid
            WHERE p.relname = 'events'
            ORDER BY c.relname
            """
        )
    ).scalars().all()

    dropped: List[str] = []
    for relname in rows:
        match = PARTITION_NAME_RE.fullmatch(relname)
        if not match:
            continue
        p_ym = (int(match.group(1)), int(match.group(2)))
        if p_ym < cutoff_ym:
            conn.execute(text(f"DROP TABLE IF EXISTS {relname}"))
            dropped.append(relname)
            print(f"Dropped expired partition: {relname}")

    conn.commit()
    if not dropped:
        print("No expired partitions to drop.")
    return dropped


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Manage PostgreSQL monthly range partitions for the events table."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    create_cmd = subparsers.add_parser(
        "create-partitions",
        help="Idempotently create upcoming monthly partitions (events_YYYY_MM).",
    )
    create_cmd.add_argument(
        "--months-ahead",
        type=int,
        default=3,
        help="Number of future months ahead to pre-create (default: 3).",
    )

    drop_cmd = subparsers.add_parser(
        "drop-old-partitions",
        help="Drop expired monthly partitions older than keep-months via DROP TABLE.",
    )
    drop_cmd.add_argument(
        "--keep-months",
        type=int,
        default=3,
        help="Number of past months to retain in addition to the current month (default: 3).",
    )
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    settings = get_settings()
    db_url = settings.DIRECT_DATABASE_URL or settings.DATABASE_URL
    engine = create_engine(db_url, poolclass=NullPool)

    try:
        with engine.connect() as conn:
            if args.command == "create-partitions":
                create_partitions(conn, months_ahead=args.months_ahead)
            elif args.command == "drop-old-partitions":
                drop_old_partitions(conn, keep_months=args.keep_months)
    finally:
        engine.dispose()

    return 0


if __name__ == "__main__":
    sys.exit(main())
