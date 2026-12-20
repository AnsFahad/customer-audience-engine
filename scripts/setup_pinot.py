"""Idempotent Apache Pinot cluster bootstrapper for events_realtime and customers_realtime."""

import json
import sys
import time
from pathlib import Path
from typing import Dict, Any, Tuple

import httpx

from src.core.config import get_settings

PINOT_CONFIG_DIR = Path(__file__).resolve().parent.parent / "infra" / "pinot"


def wait_for_pinot(
    client: httpx.Client,
    controller_url: str,
    broker_url: str,
    timeout_seconds: float = 90.0,
) -> None:
    """Polls Pinot Controller and Broker health endpoints until both respond HTTP 200."""
    deadline = time.monotonic() + timeout_seconds
    controller_ok = False
    broker_ok = False

    while time.monotonic() < deadline:
        try:
            if not controller_ok:
                c_res = client.get(f"{controller_url}/health", timeout=3.0)
                if c_res.status_code == 200:
                    controller_ok = True
            if not broker_ok:
                b_res = client.get(f"{broker_url}/health", timeout=3.0)
                if b_res.status_code == 200:
                    broker_ok = True
            if controller_ok and broker_ok:
                print(f"Pinot Controller ({controller_url}) and Broker ({broker_url}) are healthy.")
                return
        except httpx.HTTPError:
            pass
        time.sleep(2.0)

    raise TimeoutError(
        f"Timed out waiting for Pinot readiness (controller={controller_ok}, broker={broker_ok})."
    )


def upsert_schema(client: httpx.Client, controller_url: str, schema_path: Path) -> str:
    """Idempotently creates or updates a Pinot schema via POST /schemas?override=true."""
    schema_obj: Dict[str, Any] = json.loads(schema_path.read_text(encoding="utf-8"))
    schema_name = schema_obj["schemaName"]
    res = client.post(
        f"{controller_url}/schemas",
        params={"override": "true"},
        json=schema_obj,
        timeout=10.0,
    )
    if res.status_code not in (200, 201):
        raise RuntimeError(f"Failed to upsert schema '{schema_name}': {res.status_code} {res.text}")
    print(f"Upserted Pinot schema: {schema_name}")
    return schema_name


def upsert_table(client: httpx.Client, controller_url: str, table_path: Path) -> str:
    """Idempotently creates or updates a Pinot REALTIME table via REST API."""
    table_obj: Dict[str, Any] = json.loads(table_path.read_text(encoding="utf-8"))
    table_name = table_obj["tableName"]

    get_res = client.get(f"{controller_url}/tables/{table_name}", timeout=10.0)
    if get_res.status_code == 200 and get_res.json().get("REALTIME"):
        put_res = client.put(
            f"{controller_url}/tables/{table_name}",
            json=table_obj,
            timeout=10.0,
        )
        if put_res.status_code not in (200, 201):
            raise RuntimeError(
                f"Failed to update table '{table_name}': {put_res.status_code} {put_res.text}"
            )
        print(f"Updated Pinot table: {table_name}")
    else:
        post_res = client.post(
            f"{controller_url}/tables",
            json=table_obj,
            timeout=10.0,
        )
        if post_res.status_code not in (200, 201):
            raise RuntimeError(
                f"Failed to create table '{table_name}': {post_res.status_code} {post_res.text}"
            )
        print(f"Created Pinot table: {table_name}")

    return table_name


def verify_table_external_view(
    client: httpx.Client,
    controller_url: str,
    table_name: str,
    timeout_seconds: float = 45.0,
) -> str:
    """Verifies Pinot external view converges with active CONSUMING/ONLINE segments and no ERRORs."""
    deadline = time.monotonic() + timeout_seconds
    last_state: Any = None

    while time.monotonic() < deadline:
        ev_res = client.get(f"{controller_url}/tables/{table_name}/externalview", timeout=5.0)
        is_res = client.get(f"{controller_url}/tables/{table_name}/idealstate", timeout=5.0)
        if ev_res.status_code == 200:
            ev_data = ev_res.json().get("REALTIME") or {}
            is_data = (is_res.json().get("REALTIME") or {}) if is_res.status_code == 200 else ev_data
            last_state = ev_data
            if ev_data:
                states = {
                    srv_state
                    for seg_map in ev_data.values()
                    for srv_state in seg_map.values()
                }
                converged = set(ev_data.keys()) >= set(is_data.keys())
                if (
                    converged
                    and states
                    and "ERROR" not in states
                    and states.issubset({"CONSUMING", "ONLINE"})
                ):
                    status_res = client.get(
                        f"{controller_url}/tables/{table_name}/status",
                        params={"type": "realtime"},
                        timeout=5.0,
                    )
                    ingestion_state = "HEALTHY"
                    if status_res.status_code == 200:
                        ingestion_state = (
                            (status_res.json().get("ingestionStatus") or {}).get("ingestionState")
                            or "HEALTHY"
                        )
                    if ingestion_state == "HEALTHY":
                        print(
                            f"Verified table '{table_name}' external view: state=GOOD, "
                            f"ingestion={ingestion_state}, segments={len(ev_data)}, states={sorted(states)}"
                        )
                        return "GOOD"
        time.sleep(2.0)

    raise RuntimeError(
        f"Pinot table '{table_name}' did not reach GOOD external view within {timeout_seconds}s: {last_state}"
    )


def bootstrap_pinot(
    controller_url: str | None = None,
    broker_url: str | None = None,
    config_dir: Path = PINOT_CONFIG_DIR,
) -> Tuple[str, str]:
    """Bootstraps schemas, tables, and external view health for all Pinot CDP tables."""
    settings = get_settings()
    ctrl = (controller_url or settings.PINOT_CONTROLLER_URL).rstrip("/")
    brkr = (broker_url or settings.PINOT_BROKER_URL).rstrip("/")

    pairs = [
        (config_dir / "events_schema.json", config_dir / "events_realtime_table.json"),
        (config_dir / "customers_schema.json", config_dir / "customers_realtime_table.json"),
    ]

    with httpx.Client() as client:
        wait_for_pinot(client, ctrl, brkr)
        states = []
        for schema_path, table_path in pairs:
            upsert_schema(client, ctrl, schema_path)
            t_name = upsert_table(client, ctrl, table_path)
            states.append(verify_table_external_view(client, ctrl, t_name))

    return states[0], states[1]


if __name__ == "__main__":
    bootstrap_pinot()
    sys.exit(0)
