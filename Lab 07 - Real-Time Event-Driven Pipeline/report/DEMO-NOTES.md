# Lab 07 demo and discussion

1. Follow the [README](../README.md) to install, build and start the headed recovery demo. Only the local broker and task processes are started. The dashboard shows the synthetic event label, WebSocket state, complete event count and per-service results.
2. At the Analytics interruption, the connection stays alive but paired updates pause. Alerts still processes its own copy. Show the recorded process transitions and broker queue depth. After restart the same Analytics queue drains, and paired updates return.
3. Explain the durability boundary. A result is committed in the consumer's local journal, then published persistently and positively confirmed before input acknowledgement. Redelivery can produce another result attempt for the same event, so the gateway pairs and deduplicates by original ID and consumer.
4. Explain why unique pipeline completions are counted only once per event. The dashboard receives one update with both outputs. Source timestamps and browser receipt share a clock basis. The reported latency does not include visual rendering.
5. Compare steady-window completions and recovery lag. The measured scenario stops one consumer gracefully. It leaves the broker and gateway running, so it does not establish broker restart, host failure or exactly-once delivery behavior.
