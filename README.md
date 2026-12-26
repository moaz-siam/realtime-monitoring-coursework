# Real-Time Distributed Monitoring & Analytics Platform

Five standalone coursework labs and the Relay integration bonus. The projects progress from browser communication and content delivery to frontend federation, event processing and fault-tolerant clients. Relay combines these concepts and reports generation-to-browser latency, throughput under load, and recovery after controlled faults.

| Coursework | Run instructions | Report | Evidence |
| --- | --- | --- | --- |
| [Lab 02 - Web Communication Paradigms](Lab%2002%20-%20Web%20Communication%20Paradigms/) | [README](Lab%2002%20-%20Web%20Communication%20Paradigms/README.md) | [PDF (2 pages)](Lab%2002%20-%20Web%20Communication%20Paradigms/report/Lab-02-Report.pdf) | [Results](Lab%2002%20-%20Web%20Communication%20Paradigms/results/) · [Summary CSV](Lab%2002%20-%20Web%20Communication%20Paradigms/results/processed/transport-comparison.csv) · [Figures](Lab%2002%20-%20Web%20Communication%20Paradigms/figures/) |
| [Lab 03 - CDN and Edge vs Single Server](Lab%2003%20-%20CDN%20and%20Edge%20vs%20Single%20Server/) | [README](Lab%2003%20-%20CDN%20and%20Edge%20vs%20Single%20Server/README.md) | [PDF (2 pages)](Lab%2003%20-%20CDN%20and%20Edge%20vs%20Single%20Server/report/Lab-03-Report.pdf) | [Results](Lab%2003%20-%20CDN%20and%20Edge%20vs%20Single%20Server/results/) · [Summary CSV](Lab%2003%20-%20CDN%20and%20Edge%20vs%20Single%20Server/results/processed/summary.csv) · [Figures](Lab%2003%20-%20CDN%20and%20Edge%20vs%20Single%20Server/figures/) |
| [Lab 04 - Micro-Frontends](Lab%2004%20-%20Micro-Frontends/) | [README](Lab%2004%20-%20Micro-Frontends/README.md) | [PDF (2 pages)](Lab%2004%20-%20Micro-Frontends/report/Lab-04-Report.pdf) | [Results](Lab%2004%20-%20Micro-Frontends/results/) · [Summary CSV](Lab%2004%20-%20Micro-Frontends/results/processed/build-load-comparison.csv) · [Figures](Lab%2004%20-%20Micro-Frontends/figures/) |
| [Lab 07 - Real-Time Event-Driven Pipeline](Lab%2007%20-%20Real-Time%20Event-Driven%20Pipeline/) | [README](Lab%2007%20-%20Real-Time%20Event-Driven%20Pipeline/README.md) | [PDF (2 pages)](Lab%2007%20-%20Real-Time%20Event-Driven%20Pipeline/report/Lab-07-Report.pdf) | [Results](Lab%2007%20-%20Real-Time%20Event-Driven%20Pipeline/results/) · [Summary CSV](Lab%2007%20-%20Real-Time%20Event-Driven%20Pipeline/results/processed/pipeline-summary.csv) · [Figures](Lab%2007%20-%20Real-Time%20Event-Driven%20Pipeline/figures/) |
| [Lab 08 - Timeouts, Retries, and Fallback](Lab%2008%20-%20Timeouts%2C%20Retries%2C%20and%20Fallback/) | [README](Lab%2008%20-%20Timeouts%2C%20Retries%2C%20and%20Fallback/README.md) | [PDF (2 pages)](Lab%2008%20-%20Timeouts%2C%20Retries%2C%20and%20Fallback/report/Lab-08-Report.pdf) | [Results](Lab%2008%20-%20Timeouts%2C%20Retries%2C%20and%20Fallback/results/) · [Summary CSV](Lab%2008%20-%20Timeouts%2C%20Retries%2C%20and%20Fallback/results/processed/reliability-comparison.csv) · [Figures](Lab%2008%20-%20Timeouts%2C%20Retries%2C%20and%20Fallback/figures/) |
| [Integrated Monitoring System](Integrated%20Monitoring%20System/) | [README](Integrated%20Monitoring%20System/README.md) | [PDF (5 pages)](Integrated%20Monitoring%20System/report/Integration-Report.pdf) | [Results](Integrated%20Monitoring%20System/results/) · [Summary CSV](Integrated%20Monitoring%20System/results/processed/task009-latency-throughput.csv) · [Figures](Integrated%20Monitoring%20System/figures/) |

## Run locally

Use Node.js 24, npm and Chrome. Lab 07 and Relay also use local Docker Engine with Compose and the RabbitMQ image specified in their configuration. The applications use TypeScript, React, Vite and NestJS. Lab 04 and Relay use Vite Module Federation.

Open the relevant README above for exact build, test and launch commands. For Relay, run the following from the repository root:

```bash
cd "Integrated Monitoring System/source"
npm ci
npm run build
npm start
```

Open the Relay dashboard at http://127.0.0.1:4370/ and enter `quit` in the launcher terminal to stop. Lab 03 can regenerate the saved comparison locally. Fresh measurements require a separately authorized direct origin.

## Relay integration

[Architecture](Integrated%20Monitoring%20System/report/ARCHITECTURE.md) · [Measurement protocol](Integrated%20Monitoring%20System/report/TASK-009-MEASUREMENT-NOTES.md) · [Demonstration guide](Integrated%20Monitoring%20System/report/DEMO-NOTES.md)

Raw and processed records are separated by module. Telemetry and controlled faults are simulated; timings and delivery outcomes are measured.
