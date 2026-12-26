# Lab 04 production architecture

```mermaid
flowchart LR
    B["Chrome on Fedora"] --> S["React shell :4310"]
    B --> X["React monolith :4314"]
    S -->|"Runtime ESM entry and chunks"| M["Monitoring :4311"]
    S -->|"Runtime ESM entry and chunks"| A["Analytics :4312"]
    S -->|"Runtime ESM entry and chunks"| L["Alerts :4313"]
    F["Same typed fixture, filter and acknowledgement logic"] -.-> S
    F -.-> X
    X --> C["Monitoring + Analytics + Alerts compiled in one artifact"]
    S --> R["Federation React share scope"]
    R -.-> M
    R -.-> A
    R -.-> L
```

All five builds run in separate loopback static processes. The shell uses a fixed runtime entry address for each remote. The three remote builds expose their own React panel and revision. A deploy can replace the remote entry and hashed chunks while preserving the shell build. React, React DOM and JSX runtime use singleton sharing. The build still includes federation runtime and fallback chunks, and actual delivered bytes were measured at their real URLs.

Each panel reads `PanelProps` and signals its commit using the same layout effect in both variants. The common dashboard marks readiness in the next animation-frame callback after all three commits. When one remote is unavailable, its error boundary shows its error and the remaining two modules can commit. The full dashboard readiness marker stays unset.
