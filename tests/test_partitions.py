from datetime import datetime, timezone
from unittest.mock import MagicMock
import pytest

from scripts.manage_partitions import (
    compute_upcoming_partitions,
    create_partitions,
    drop_old_partitions,
)


def test_compute_upcoming_partitions_year_rollover():
    """Verifies month arithmetic across December -> January rollover."""
    ref = datetime(2026, 11, 15, tzinfo=timezone.utc)
    specs = compute_upcoming_partitions(months_ahead=3, reference_date=ref)
    assert [name for name, _, _ in specs] == [
        "events_2026_11",
        "events_2026_12",
        "events_2027_01",
        "events_2027_02",
    ]
    assert specs[0][1] == "2026-11-01T00:00:00+00:00"
    assert specs[0][2] == "2026-12-01T00:00:00+00:00"


def test_create_partitions_executes_idempotent_ddl_on_postgresql():
    """Verifies create_partitions issues CREATE TABLE IF NOT EXISTS ... PARTITION OF events."""
    mock_conn = MagicMock()
    mock_conn.dialect.name = "postgresql"
    ref = datetime(2026, 12, 16, tzinfo=timezone.utc)

    created = create_partitions(mock_conn, months_ahead=2, reference_date=ref)
    assert created == ["events_2026_12", "events_2027_01", "events_2027_02"]
    assert mock_conn.execute.call_count == 3
    first_sql = str(mock_conn.execute.call_args_list[0].args[0])
    assert "CREATE TABLE IF NOT EXISTS events_2026_12 PARTITION OF events" in first_sql
    mock_conn.commit.assert_called_once()


def test_drop_old_partitions_drops_only_expired_monthly_tables():
    """Verifies drop_old_partitions drops strictly expired YYYY_MM partitions and preserves default/active."""
    mock_conn = MagicMock()
    mock_conn.dialect.name = "postgresql"
    mock_conn.execute.return_value.scalars.return_value.all.return_value = [
        "events_2026_05",
        "events_2026_08",
        "events_2026_09",
        "events_2026_12",
        "events_default",
    ]
    ref = datetime(2026, 12, 16, tzinfo=timezone.utc)

    dropped = drop_old_partitions(mock_conn, keep_months=3, reference_date=ref)
    # Cutoff for keep_months=3 in Dec 2026 is Sep 2026: May and Aug expire; Sep, Dec, default stay.
    assert dropped == ["events_2026_05", "events_2026_08"]
    executed_sqls = [str(call.args[0]) for call in mock_conn.execute.call_args_list[1:]]
    assert executed_sqls == [
        "DROP TABLE IF EXISTS events_2026_05",
        "DROP TABLE IF EXISTS events_2026_08",
    ]
    mock_conn.commit.assert_called_once()


def test_partition_cli_rejects_non_postgresql():
    """Verifies partition commands guard cleanly against SQLite connections."""
    mock_conn = MagicMock()
    mock_conn.dialect.name = "sqlite"
    with pytest.raises(RuntimeError, match="PostgreSQL"):
        create_partitions(mock_conn, months_ahead=1)
    with pytest.raises(RuntimeError, match="PostgreSQL"):
        drop_old_partitions(mock_conn, keep_months=1)
