# Milestone 12.0 - FastAPI Backend Service, PyTorch Churn Inference Bridge & Progressive Next.js Integration

**Version:** 12.0.0.4  
**Date Created:** 2026-12-01  
**Date Started:** 2026-12-01  
**Date Completed:** 2026-12-01  
**Status:** Complete  
**Based on:** User Specification & Approved Plan (`fastapi_integration_plan.md`) — Expose Prime Seat's Pydantic v2 schemas, `AdversarialInputSanitizer`, PyTorch `SeatChurnClassifier`, and Redis alert/telemetry state through a production FastAPI backend with OpenAPI `/docs` and non-breaking Next.js progressive integration.

---

## Version Information

**Current Version (at milestone start):**
- **prime-seat (web):** `11.0.0.5`

**Target Version (after milestone completion):**
- **prime-seat (web):** `12.0.0.4`

**Task-Level Versioning:**
Each task completion increments the BUILD number (4th digit) by 1:
- Task 0 complete: `12.0.0.0` (Milestone Initialization & Dependency Setup)
- Task 1 complete: `12.0.0.1` (PyTorch Baseline Weights & FastAPI Schemas / Dependency Injection)
- Task 2 complete: `12.0.0.2` (FastAPI Versioned Routers & ASGI App Factory)
- Task 3 complete: `12.0.0.3` (Progressive Next.js `FASTAPI_URL` Proxy + Vercel Fallback & Launcher)
- Task 4 complete: `12.0.0.4` (FastAPI `TestClient` Suite, Full Regression & Build Verification)

**Git Branch:**
- **prime-seat:** `vishnu-120126-12.0-fastapi-backend`

---

## Progress Summary

**Completion:** 5 of 5 tasks complete (100%)

| Task | Priority | Status | Version | Deployed / Verified |
| :--- | :--- | :--- | :--- | :--- |
| **Task 0: Milestone Initialization & Dependency Setup** | SETUP | ✅ Complete | `12.0.0.0` | 2026-12-01 |
| **Task 1: PyTorch Baseline Weights & FastAPI Schemas / DI** | HIGH | ✅ Complete | `12.0.0.1` | 2026-12-01 |
| **Task 2: FastAPI Routers & ASGI App Factory** | CRITICAL | ✅ Complete | `12.0.0.2` | 2026-12-01 |
| **Task 3: Progressive Next.js Proxy & Launcher** | HIGH | ✅ Complete | `12.0.0.3` | 2026-12-01 |
| **Task 4: Automated Verification Suite & Smoke Check** | CRITICAL | ✅ Complete | `12.0.0.4` | 2026-12-01 |

**Status Legend:**
- ⏳ Pending: not started
- 🚧 In Progress: currently being worked on
- 🔍 Verifying: running verification gates
- ✅ Complete: implementation finished and verified

---

## Overview

**Objective:**
Bridge the gap between `apps/api`'s Python ML/security/validation modules and `apps/web`'s Next.js UI by introducing a modular FastAPI service (`apps/api/src/api/`) that runs cleanly alongside the autonomous Playwright scraping daemon (`live_redis_daemon.py`).

**Scope:**
- Install `fastapi` and `uvicorn[standard]` in `apps/api/.venv` and record them in `apps/api/requirements.txt`.
- Generate/save deterministic baseline weights for `SeatChurnClassifier` (`apps/api/models/churn_baseline.pt`) calibrated on domain heuristics (center-line prime seats, proximity to showtime, and theater fill ratio).
- Implement `apps/api/src/api/` (`deps.py`, `schemas.py`, `routers/health.py`, `routers/alerts.py`, `routers/seats.py`, `main.py`) with `Depends(get_redis)`, lifespan-managed PyTorch inference, `AdversarialInputSanitizer` validation, CORS, and OpenAPI `/docs`.
- Update Next.js API routes (`alerts`, `seats/live`, `seats/ingest`) with `FASTAPI_URL` proxying and seamless fallback to direct Redis when FastAPI is unavailable (zero Vercel disruption).
- Verify everything with `pytest` + FastAPI `TestClient`, Vitest, and `next build`.

**Estimated Effort:** ~1 hour  
**Dependencies:** Milestone 11.0 (`11.0.0.5`), `apps/api/src/sentinel/schema.py`, `apps/api/src/analytics/model.py`, `apps/api/src/security/sanitizer.py`

---

## Task 0: Milestone Initialization & Dependency Setup (SETUP)
**Status:** ✅ Complete (`12.0.0.0`)
- Scaffolded `tasks/Milestone12.0.md`, updated `TASKS.md` & session state.
- Added `fastapi>=0.115.0`, `uvicorn[standard]>=0.30.0`, and `redis>=5.0.0` to `apps/api/requirements.txt` and `apps/api/.venv`.

---

## Task 1: PyTorch Baseline Weights & FastAPI Schemas / DI (HIGH)
**Status:** 🚧 In Progress (`12.0.0.1`)
- Add domain-calibrated deterministic baseline trainer/loader + `apps/api/models/churn_baseline.pt` so `SeatChurnClassifier` produces reproducible, physically sensible drop probabilities (`[0.0, 1.0]`).
- Build `apps/api/src/api/deps.py` (`get_redis`, `get_churn_model`, `get_settings`) and `apps/api/src/api/schemas.py` (Pydantic v2 contracts).

---

## Task 2: FastAPI Routers & ASGI App Factory (CRITICAL)
**Status:** ⏳ Pending (`12.0.0.2`)
- `GET /health` & `GET /api/v1/daemon/status` (`routers/health.py`)
- `GET / POST / DELETE /api/v1/alerts` (`routers/alerts.py`)
- `GET /api/v1/seats/{showtime_id}`, `POST /api/v1/seats/{showtime_id}/refresh`, `POST /api/v1/seats/ingest`, `POST /api/v1/analytics/churn` (`routers/seats.py`)
- `apps/api/src/api/main.py` app factory with lifespan & CORS.

---

## Task 3: Progressive Next.js Proxy & Launcher (HIGH)
**Status:** ⏳ Pending (`12.0.0.3`)
- Create `apps/web/src/lib/fastapi.ts` (`proxyToFastApi`) and `scripts/start_fastapi.ps1`.
- Wire `seats/live/route.ts` (real PyTorch churn scoring), `alerts/route.ts`, and `seats/ingest/route.ts` with zero-downtime Redis fallback.

---

## Task 4: Automated Verification Suite & Smoke Check (CRITICAL)
**Status:** ⏳ Pending (`12.0.0.4`)
- Add `apps/api/tests/test_fastapi_app.py` (`TestClient` + `dependency_overrides`).
- Run Python `pytest`, `npm test`, and `npm run build`, plus live local `/health` + `/docs` verification.
