# TASKS.md: prime-seat Milestone Dashboard

> High-level project tracker and milestone dashboard for prime-seat (Prime Seat).  
> All low-level task execution details live inside `./tasks/Milestone*.md`.

**Current Version**: `12.0.1.4`  
**Last Updated**: `2026-12-11`  
**Active Milestone**: None (Milestone 12.0.1.0 Complete)

---

## Active & In-Progress Milestones

| Milestone | Priority | Status | Target Date | Description |
| :--- | :--- | :--- | :--- | :--- |
| None | - | - | - | All current milestones complete |

---

## Planned / Pending Milestones

| Milestone | Priority | Status | Dependencies | Description |
| :--- | :--- | :--- | :--- | :--- |
| None | - | - | - | - |

---

## Completed Milestones

| Milestone | Date Completed | Final Version | Tasks Count | Deliverables & PR Links |
| :--- | :--- | :--- | :--- | :--- |
| [Milestone 12.0.1.0](./tasks/Milestone12.0.1.0.md) | 2026-12-11 | `12.0.1.4` | 5 / 5 | Manual Consecutive-Seats Group Alert Mode (`CONSECUTIVE_GROUP` `2+..6+`, aisle-aware matching, UI mode toggle & Saved Alerts badges, Next.js/FastAPI/daemon suppression & auto-rearm, 87 Vitest + 71 Pytest gates) ([#12.0.1.0](./tasks/Milestone12.0.1.0.md)) |
| [Milestone 12.0](./tasks/Milestone12.0.md) | 2026-12-01 | `12.0.0.4` | 5 / 5 | FastAPI ASGI Backend, Calibrated PyTorch Churn Endpoint, Pydantic v2 + Sanitizer Validation, Next.js `FASTAPI_URL` Proxy & Swagger `/docs` ([#12](./tasks/Milestone12.0.md)) |
| [Milestone 11.0](./tasks/Milestone11.0.md) | 2026-11-30 | `11.0.0.5` | 6 / 6 | User Identity & Account Activation, Cloud Redis Saved Alerts API, In-App Saved Alerts Drawer Dashboard, Live Alert Dispatcher & Behemoth E9 Drop Verification ([#11](./tasks/Milestone11.0.md)) |
| [Milestone 10.0](./tasks/Milestone10.0.md) | 2026-11-19 | `10.0.0.5` | 6 / 6 | Multi-Week AMC Schedule Sync (Nov 19 – Dec 26, 1,560 showtimes), Multi-Week Calendar Navigation, Live AMC Seat Hydration & GitHub Actions 24/7 Rolling Sync ([#10](./tasks/Milestone10.0.md)) |
| [Milestone 9.0](./tasks/Milestone9.0.md) | 2026-11-19 | `9.0.0.8` | 9 / 9 | AMC Tysons Scope, Exact PLF Seatmaps, Playwright Stealth Ingress, Live Occupancy & Vectorized Diff Bridge ([#9](./tasks/Milestone9.0.md)) |
| [Milestone 8.0](./tasks/Milestone8.0.md) | 2026-11-14 | `8.0.0.4` | 5 / 5 | AMC Theatre Discovery, Interactive Monthly Calendar, PLF Format Showtime Matrix, Physical Seatmaps & 4/4 Integration Gates ([#8](./tasks/Milestone8.0.md)) |
| [Milestone 7.0](./tasks/Milestone7.0.md) | 2026-11-06 | `7.0.0.4` | 5 / 5 | Next.js 15 / React 19 PWA Auditorium Canvas, SVG Seatmap, Live SSE Stream Hook, ML Heatmap Overlay & 5/5 Vitest Gates ([#7](./tasks/Milestone7.0.md)) |
| [Milestone 6.0](./tasks/Milestone6.0.md) | 2026-10-20 | `6.0.0.3` | 4 / 4 | Adaptive Polling Policy, Stochastic Jitter, SSE Broadcast, Urgent ntfy.sh Webhook & 2/2 Pytest Gates ([#6](./tasks/Milestone6.0.md)) |
| [Milestone 5.0](./tasks/Milestone5.0.md) | 2026-10-20 | `5.0.0.3` | 4 / 4 | Adversarial Boundary Sanitization, Hardware Bounds Gating, Replay Defense, Anomaly Rate-of-Change Limiter & 5/5 Pytest Gates ([#5](./tasks/Milestone5.0.md)) |
| [Milestone 4.0](./tasks/Milestone4.0.md) | 2026-10-20 | `4.0.0.3` | 4 / 4 | PyTorch Deep Learning Churn Predictor, 16-Dim Feature Builder, Weighted BCE Loss (45:1), TorchScript Exporter & 5/5 Pytest Gates ([#4](./tasks/Milestone4.0.md)) |
| [Milestone 3.0](./tasks/Milestone3.0.md) | 2026-10-19 | `3.0.0.3` | 4 / 4 | Columnar Parquet Telemetry, Hive Partitioning, pgvector HNSW Schema & 3/3 Pytest Gates ([#3](./tasks/Milestone3.0.md)) |
| [Milestone 2.0](./tasks/Milestone2.0.md) | 2026-10-12 | `2.0.0.3` | 4 / 4 | Vectorized 2D NumPy State Diff Engine, Sentinel Masking & 0.015ms Latency SLA Verified ([#2](./tasks/Milestone2.0.md)) |
| [Milestone 1.0](./tasks/Milestone1.0.md) | 2026-10-12 | `1.0.0.3` | 4 / 4 | Ingestion Contracts, Pydantic v2 Models & 8/8 Pytest Verification Gates ([#1](./tasks/Milestone1.0.md)) |

---

## Versioning Rules Quick Reference
- **BUILD bump** (`1.0.0.0` -> `1.0.0.1`): Automatically bumped on each task completion via `/task-complete`.
- **PATCH bump** (`1.0.0.x` -> `1.0.1.0`): Bumped on patch releases.
- **MINOR bump** (`1.0.x.x` -> `1.1.0.0`): Milestone completion across major subsystems.
- **MAJOR bump** (`1.x.x.x` -> `2.0.0.0`): Production release.

