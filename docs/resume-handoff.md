# Resume Handoff Context: `prime-seat` & `antigravity-docs`

> **Purpose:** Complete, source-code-verified briefing for syncing Vishnu Venkatesan's resume via Work Claude Code (which scans cloned GitHub repositories and commit history).  
> **Target Opportunity:** Python / Cybersecurity Engineering Internship (Naj Husain's cybersecurity firm, referred by Don Anderson — who specifically emphasized **Python + FastAPI**, **AI-assisted engineering workflow via `claude-docs` / `antigravity-docs`**, **GCP/Thesus experience**, and live technical walkthrough readiness).  
> **Source-of-Truth Rule:** Where earlier PDF design specs differ from the live codebase, **trust the GitHub source code and commit history below only** (see Section 6).

---

## 1. Candidate Context & Target Framing (Why This Matters for This Role)

* **Referral Context (Don Anderson -> Naj Husain):**
  * Don Anderson (former manager/colleague at Thesus Health, now founder at Growth Protocol) is passing Vishnu's resume to Naj Husain for a **Cyber Security internship**.
  * Don's explicit guidance:
    1. *"They're a Python shop, so if you have any experience with that, add it."*
    2. *"Go create a FastAPI for a backend and familiarize yourself with it and add that to your resume."*
    3. *"Be able to explain the AI-aided coding you've been doing (`claude-docs`, etc.), and if you used that to do the FastAPI project you'd be able to show and explain how it works. That would be a great demo."*
    4. Don also reminded Vishnu to highlight **Thesus Health** backend/frontend work and **GCP** skills alongside this.
* **Positioning Strategy for Cybersecurity + Python Shop:**
  * Frame `prime-seat` **NOT** as a "ticket scraper", but as a **defensive-by-design Python/FastAPI backend, adversarial input boundary, real-time state differential engine, and full-stack Next.js PWA** engineered under strict **fail-closed security invariants** and **deterministic spec-driven AI orchestration (`antigravity-docs`)**.
  * Legal/ethical boundary already established in [README.md](../README.md#L268-L269) & [resume-cybersecurity-guide.md](./resume-cybersecurity-guide.md): strictly read-only public seat availability telemetry + user alerts linking to official checkout (zero auto-checkout, zero inventory hoarding, zero CAPTCHA/WAF circumvention).

---

## 2. Primary Highlight #1: Python + FastAPI Backend & PyTorch Inference (`apps/api`)

This directly answers Don's #1 and #2 recommendations. FastAPI is **not** a toy stub — it is wired end-to-end into the live production Vercel web app over an authenticated Cloudflare HTTPS tunnel with graceful failover.

### 2.1 Production Architecture (`apps/api/src/api/`)
* **ASGI App Factory & Lifespan Management ([main.py](../apps/api/src/api/main.py)):**
  * Initializes a shared Upstash HTTPS REST Redis client (`UpstashRestRedis`) and loads the persisted PyTorch model checkpoint (`apps/api/models/churn_baseline.pt`) once at startup via `lifespan`.
  * Exposes interactive OpenAPI / Swagger UI at `/docs` and `/openapi.json`.
* **Shared-Secret Zero-Trust Middleware (`verify_shared_api_key` in [main.py](../apps/api/src/api/main.py#L69-L90)):**
  * Protects `/api/v1/*` routes using constant-time HMAC comparison (`hmac.compare_digest`) against `FASTAPI_API_KEY` via `X-PrimeSeat-Key` or `Authorization: Bearer` headers, while leaving `/health` open for uptime checks.
* **Dependency Injection ([deps.py](../apps/api/src/api/deps.py)):**
  * FastAPI `Depends(...)` providers (`get_redis`, `get_optional_redis`, `get_churn_model`, `get_settings`) supporting clean `app.dependency_overrides` test isolation.
* **Versioned REST Routers:**
  * `GET /health` & `GET /api/v1/daemon/status` ([routers/health.py](../apps/api/src/api/routers/health.py)) — Redis health, loaded model check, daemon heartbeat & watched showtime telemetry.
  * `GET / POST / DELETE /api/v1/alerts` ([routers/alerts.py](../apps/api/src/api/routers/alerts.py)) — Pydantic v2 typed watchlist CRUD + Redis index management (`prime-seat:alert:*`, `prime-seat:watchers:*`, `prime-seat:user:*:alerts`).
  * `POST /api/v1/analytics/churn`, `GET /api/v1/seats/{showtime_id}`, `POST /api/v1/seats/{showtime_id}/refresh`, `POST /api/v1/seats/ingest` ([routers/seats.py](../apps/api/src/api/routers/seats.py)) — real-time PyTorch inference & fail-closed telemetry ingestion.

### 2.2 Cybersecurity & Defensive Engineering Highlights (Strong Match for Naj's Firm)
* **Fail-Closed Ingestion & Replay Defense ([security/sanitizer.py](../apps/api/src/security/sanitizer.py)):**
  * `AdversarialInputSanitizer` enforces hard auditorium bounds (`MAX_ROWS=30`, `MAX_COLS=40`, `MAX_CAPACITY=450`), blocks malformed row regex / out-of-range coordinates via Pydantic v2 strict contracts ([sentinel/schema.py](../apps/api/src/sentinel/schema.py)), rejects stale/forward-dated replay payloads beyond `300.0s` clock drift, and suppresses anomalous `>15%` simultaneous drop spikes to prevent alert storms.
* **WAF Behavior Analysis & Rate-Limit Hygiene ([scraper/stealth_engine.py](../apps/api/src/scraper/stealth_engine.py), [scraper/live_redis_daemon.py](../apps/api/src/scraper/live_redis_daemon.py)):**
  * Fail-closed HTTP `429`/`403`/`503` & Cloudflare challenge detection with escalating per-showtime backoff (`900s -> 1800s -> 3600s` + `Retry-After` honoring).
  * Horizon-aware adaptive polling (`90s` `<3h`, `120s` `<24h`, `180s` `<72h`, `300s` `3-7d`, `720s` `>7d`, `600s+` overnight drain) + Playwright `page.route` filtering stripping images/fonts/media/third-party trackers while keeping core API & Cloudflare challenge traffic untouched.
* **Authenticated Cloud-to-Local Bridge ([apps/web/src/lib/fastapi.ts](../apps/web/src/lib/fastapi.ts), [scripts/start_fastapi_tunnel.ps1](../scripts/start_fastapi_tunnel.ps1)):**
  * Vercel production (`apps/web`) proxies `/api/alerts`, `/api/seats/live`, and `/api/seats/ingest` to FastAPI via a Cloudflare HTTPS Tunnel (`cloudflared`), sending `X-PrimeSeat-Key` with a `3000ms` timeout and automatic direct-Redis fallback if the tunnel is offline.

### 2.3 Quantitative Systems & Deep Learning Core (`apps/api/src/`)
* **2D Vectorized NumPy Bitmask Diff Engine ([sentinel/diff_engine.py](../apps/api/src/sentinel/diff_engine.py)):**
  * Maps auditorium seating (`row`, `number`) onto 2D `int8` binary matrices with sentinel masking (`-1` for aisles/gaps) and computes reclamation drops (`D_t = M_(t-1) & (1 - M_t)`) in `< 2ms` SLA.
* **PyTorch Imbalanced Churn Predictor ([analytics/model.py](../apps/api/src/analytics/model.py), [analytics/baseline.py](../apps/api/src/analytics/baseline.py)):**
  * `SeatChurnClassifier` MLP (`16 -> 64 -> 32 -> 1` with `BatchNorm1d`, `Dropout(0.2)`, `ReLU`) + `FeatureVectorBuilder` extracting 16 normalized spatial, temporal, format, and density features.
  * Addresses extreme class scarcity with weighted `BCEWithLogitsLoss` (verified at `pos_weight=45.0` gradient scaling in `test_model.py`; baseline checkpoint calibrated cleanly on CPU and persisted to `churn_baseline.pt`), scoring 300-seat auditoriums under a `< 5.0ms` CPU forward-pass SLA.
* **Hybrid Full-Stack UI & Group-Aware Alert Engine (`apps/web`, `live_redis_daemon.py`):**
  * **Singles + Group Highlights:** Consolidated alert engine (`find_adjacent_seat_groups`, `build_seat_highlight_notification`) detecting single drops, 2–10 scattered seats open across a user's watchlist, and 2–10 physically side-by-side seats (using DOM pixel `x` spacing to split aisles like Row L accurately), plus automatic re-arming (`ARMED -> DROPPED -> ARMED` when re-booked) and `ntfy.sh` mobile push notifications.
  * **Next.js 15 / React 19 PWA:** Interactive SVG auditorium canvas with ML Heatmap toggle, live `🧠 PyTorch Live (SeatChurnClassifier-v1)` badge when scored by FastAPI, multi-week schedule explorer (1,560+ showtimes / 35+ dates), and firewall-safe Upstash HTTPS REST persistence (`port 443`).

---

## 3. Primary Highlight #2: AI-Aided Engineering Workflow (`claude-docs` -> `antigravity-docs`)

This directly answers Don's second major question (*"be able to explain the AI-aided coding you've been doing, Claude-docs, etc. ... show and explain how it works"*).

* **What `antigravity-docs` Is (`Coder-Vishnu/antigravity-docs`):**
  * Reverse-engineered and adapted from Don Anderson's **`claude-docs`** framework (explicitly credited in [antigravity-docs/README.md](../../antigravity-docs/README.md)) to bring deterministic, spec-driven AI pair programming to Google Antigravity CLI/IDE and Windows PowerShell workflows.
* **How the Workflow Eliminates Context Amnesia & Vibe-Coding Bugs:**
  1. **Externalized Persistent State:** Instead of keeping architecture and progress in ephemeral chat history, every project maintains lean governance specs (`ARCHITECTURE.md`, `PRD.md`, `TASKS.md`, `tasks/Milestone*.md`) on disk.
  2. **13 Slash-Command Skills (`~/.gemini/config/skills`):** Automates the full SDLC lifecycle (`/session-start`, `/session-save`, `/session-resume`, `/milestone-new`, `/milestone-start`, `/task-complete`, `/milestone-complete`, `/bug-add`, `/bug-fixed`, `/project-new`, etc.) via `install.ps1` / `install.sh`.
  3. **4-Part Semantic Versioning (`MAJOR.MINOR.PATCH.BUILD`):** Every verified task bumps `BUILD` (e.g., Milestone 12.0 walked cleanly from `11.0.0.5` -> `12.0.0.0` .. `12.0.0.4`), creating auditable checkpoints.
  4. **Mandatory Verification Gates:** No task closes without concrete automated checks (`pytest`, `Vitest`, `next build`, live smoke tests).
* **How FastAPI (`Milestone 12.0`) Was Built as a Walkthrough Demo:**
  * Authored structured implementation plan -> scaffolded `tasks/Milestone12.0.md` (Tasks 0–4) -> built schemas, DI, PyTorch baseline checkpoint, routers, and Next.js proxy incrementally -> verified `TestClient` + live `uvicorn` `/health` & `/docs` + `next build` -> merged cleanly via PRs and secured with `X-PrimeSeat-Key` over Cloudflare Tunnel.

---

## 4. Repository & Verification Inventory (Verified on `main` / Current Branch)

| Item | Verified Value (Source Code) |
| :--- | :--- |
| **Main App Repository** | `Coder-Vishnu/prime-seat` (monorepo: `apps/api` + `apps/web`, 99 commits, version `12.0.0.4`) |
| **Workflow Engine Repo** | `Coder-Vishnu/antigravity-docs` (13 skills, templates, PowerShell/Bash installers, commit `2edec5e`) |
| **Milestones Completed** | **12 Milestones (`1.0` through `12.0`)**, all tasks verified complete in `TASKS.md` |
| **Backend Tests (`pytest`)** | **62 passed** across FastAPI `TestClient`, PyTorch model gates, NumPy diff SLA, Pydantic schema, `AdversarialInputSanitizer`, daemon alerts, dispatcher, harvester, telemetry, and Upstash REST *(deselected 2 live/persistent browser tests; 1 pre-existing date-stale check in `test_multi_week_sync.py`)* |
| **Frontend Tests (`Vitest`)** | **13 test files, 69 tests passed** (API proxy, LiveSeats capacity inference, SeatAlertModal, SavedAlertsDrawer, AuditoriumCanvas `<50ms` re-render SLA, multi-week calendar) |
| **Production Build** | `next build` exits `0` cleanly (TypeScript check + ESLint + 10 App Router routes) |
| **Live Production Deployment** | Vercel (`apps/web`) + Upstash Redis (`HTTPS REST`) + local Playwright daemon + authenticated `cloudflared` tunnel serving live FastAPI/PyTorch (`GET /api/v1/alerts ... 200 OK`) |

---

## 5. Tailored Resume Bullets & Framing Angles for Work Claude

### Recommended Project Title & Stack Line
* **Project:** `Prime Seat — Real-Time Anomaly/Vacancy Detection API, PyTorch Churn Engine & Event-Driven PWA`
* **Tech Stack:** `Python 3.11`, `FastAPI`, `Pydantic v2`, `PyTorch`, `NumPy`, `Playwright`, `Redis (Upstash REST)`, `TypeScript`, `Next.js 15`, `Cloudflare Tunnel`, `Pytest`, `Vitest`
* **Companion Tooling Entry / Workflow Bullet:** `antigravity-docs` (`Spec-Driven AI Engineering Harness`, inspired by `claude-docs`)

### Suggested Focus Areas (Prioritized for a Python + Cybersecurity Internship)
1. **Python / FastAPI & Zero-Trust API Design:** Architected a modular FastAPI service (`uvicorn`, Pydantic v2, `Depends` DI, OpenAPI `/docs`) protected by constant-time `hmac.compare_digest` shared-key middleware (`X-PrimeSeat-Key`) behind an authenticated Cloudflare HTTPS tunnel, with automatic direct-Redis failover for Vercel edge routes.
2. **Adversarial Input Hardening & Fail-Closed Boundaries:** Built `AdversarialInputSanitizer` validating physical grid bounds, coordinate regexes, clock-drift replay limits (`300s`), and anomalous batch-drop spikes (`>15%`) prior to NumPy/PyTorch tensor evaluation.
3. **Resilient Telemetry Collection & Rate-Limit Defense:** Engineered an async Playwright ingestion daemon with HTTP `429`/WAF challenge fail-closed backoff (`15m–60m`), `page.route` asset stripping, horizon-based adaptive polling, Redis outage survival, and grouped seat-drop notifications (`Singles + 2–10 Adjacent/Scattered Highlights`) over `ntfy.sh`.
4. **High-Throughput Vectorized State & PyTorch Inference:** Combined contiguous 2D NumPy bitmask diffing (`<2ms`) with a `SeatChurnClassifier` PyTorch MLP (`BatchNorm1d`, weighted `BCEWithLogitsLoss`) serving live seat-drop probabilities (`<5ms` CPU SLA on 300-seat grids).
5. **Spec-Driven AI Workflow (`antigravity-docs`):** Reverse-engineered `claude-docs` into a 13-skill Antigravity governance system enforcing externalized milestone specs (`12` milestones, 4-part semver) and automated `pytest`/`Vitest` verification gates across 99+ commits.

---

## 6. Source-of-Truth Corrections (Where Old PDFs Differ from Current GitHub Code)

Work Claude MUST follow **actual GitHub code** over the two historical PDF manuals:

| Early PDF Manual Claim | Actual Verified GitHub Implementation (Use This) |
| :--- | :--- |
| *"0.862 PR-AUC on imbalanced test set"* | **Do NOT claim `0.862 PR-AUC`.** No real-world PR-AUC benchmark is recorded in git; actual verified gates in `test_model.py` are `<5.0ms` CPU forward-pass SLA (300 seats), `[0, 1]` probability bounds, `45x` weighted-BCE gradient scaling, and TorchScript export parity, with deterministic synthetic baseline calibration in `baseline.py`. |
| *"Strict single-user / zero multi-user accounts; Dolby & Aud 1 IMAX only"* | **Upgraded in Milestones 8–11:** Multi-user identity (`userId` + Upstash Redis per-user alert sets), full AMC Tysons 16 multi-week schedule sync (`1,560+` showtimes), capacity fingerprinting across Dolby (`Aud 9`/`11`), IMAX (`Aud 3`), 4DX, Prime, and Laser screens. |
| *"Telegram bot + DevTools manual XHR / 30s burst polling"* | **Upgraded in Milestones 6–12:** Async Playwright Stealth collector + `ntfy.sh` push alerts + Upstash HTTPS REST (`port 443`) + fail-closed `900s–3600s` 429 cooldowns and `90s–720s` adaptive horizon polling (not Telegram, not 30s unthrottled bursts). |
| *"Standalone local modules (01–07)"* | **Upgraded in Milestone 12.0 + post-12.0:** Now includes a live FastAPI ASGI microservice (`apps/api/src/api/`), `X-PrimeSeat-Key` shared auth, Cloudflare HTTPS Tunnel (`scripts/start_fastapi_tunnel.ps1`), Next.js `FASTAPI_URL` proxy with live `🧠 PyTorch Live` UI badge, and grouped `2–10` seat-drop highlighting. |
| *"Python 3.12"* | Local venv runs **Python 3.11** (Windows); requirements & typing target Python 3.10+. |
