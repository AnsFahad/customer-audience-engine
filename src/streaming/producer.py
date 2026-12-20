import json
from typing import Any, Dict, Optional

from confluent_kafka import Producer

from src.core.config import get_settings
from src.core.logging import logger


class KafkaProducerClient:
    """Thread-safe confluent-kafka JSON producer with delivery verification."""

    def __init__(self) -> None:
        self._producer: Optional[Producer] = None
        self._servers: Optional[str] = None

    def _get_producer(self) -> Producer:
        settings = get_settings()
        if not settings.KAFKA_ENABLED:
            raise RuntimeError("Kafka producer requested while KAFKA_ENABLED=False.")
        if self._producer is None or self._servers != settings.KAFKA_BOOTSTRAP_SERVERS:
            self._producer = Producer(
                {
                    "bootstrap.servers": settings.KAFKA_BOOTSTRAP_SERVERS,
                    "acks": "all",
                    "enable.idempotence": True,
                    "retries": 3,
                }
            )
            self._servers = settings.KAFKA_BOOTSTRAP_SERVERS
        return self._producer

    def reset_producer(self) -> None:
        self._producer = None
        self._servers = None

    def produce_json(
        self,
        topic: str,
        key: str,
        value: Dict[str, Any],
        flush: bool = True,
    ) -> None:
        """Serializes a JSON message to Kafka keyed by partition key and waits for broker ack if flush=True."""
        producer = self._get_producer()
        delivery_errors: list[str] = []

        def _delivery_cb(err, _msg) -> None:
            if err is not None:
                delivery_errors.append(str(err))

        encoded_value = json.dumps(value, sort_keys=True, default=str).encode("utf-8")
        encoded_key = key.encode("utf-8")
        producer.produce(
            topic=topic,
            key=encoded_key,
            value=encoded_value,
            on_delivery=_delivery_cb,
        )
        if flush:
            remaining = producer.flush(timeout=10.0)
            if delivery_errors:
                raise RuntimeError(f"Kafka delivery failed: {delivery_errors[0]}")
            if remaining > 0:
                raise RuntimeError(f"Kafka flush timed out with {remaining} undelivered message(s).")


kafka_producer = KafkaProducerClient()
