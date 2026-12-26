# Lab 07 architecture

```mermaid
flowchart LR
    P["Independent NestJS producer · deterministic telemetry"] -->|"Persistent mandatory publish / confirm"| F["RabbitMQ durable fanout exchange"]
    F --> A["Durable Analytics input queue"]
    F --> B["Durable Alerts input queue"]
    A --> X["Analytics process · stopped and restarted"]
    B --> Y["Alerts process · remains active"]
    X --> AX["Analytics fsync journal"]
    Y --> AY["Alerts fsync journal"]
    AX -->|"Confirmed persistent result → input ack"| R["Durable result queue"]
    AY -->|"Confirmed persistent result → input ack"| R
    R --> G["Independent NestJS gateway · audited result consumer and ID pairing"]
    G -->|"Native WebSocket · both outputs"| W["React dashboard · actual receipt log"]
```

The producer supplies one event and each fanout binding receives its own input copy. Consumer journals are keyed by run and original event ID. Each consumer waits for positive confirmation of the correlated result before acknowledging its input. After redelivery it can reuse the durable journal record and publish the same logical result. The gateway deduplicates consumer outputs, pairs by original event ID, emits one update and acknowledges the result after auditing it. Its live pairing state is bounded and in memory. Browser callbacks log what actually arrived. No browser acknowledgment or replay was measured.

The stop scenario keeps RabbitMQ, Alerts, gateway, producer and browser running. A graceful Analytics shutdown cancels its subscription and closes AMQP. Unacknowledged deliveries may be requeued. The replacement process uses the same queue and journal. The pipeline uses a durable result queue for the handoff, whereas the design draft initially proposed direct HTTP forwarding. A broker confirm covers acceptance by RabbitMQ, and exact ID reconciliation covers the tested downstream outcome.
