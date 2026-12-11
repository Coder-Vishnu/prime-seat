# Milestone 12.0.1.0 - Manual Consecutive-Seats Group Alert Mode

**Version:** 12.0.1.0 (starting version, from package.json PATCH +1, BUILD reset to 0)  
**Date Created:** 2026-12-11  
**Date Started:** 2026-12-11  
**Date Completed:** YYYY-MM-DD (when all tasks complete)  
**Status:** In Progress  
**Based on:** User feature request — preserve default Any-Seat / single + automatic group highlight alerts, and add an explicit manual Consecutive-Seats-Only group alert mode requiring `N+` (default `2+`, selectable `2`, `3`, `4`, `5`, `6+`) physically adjacent side-by-side seats to open together before notifying.

Adds an opt-in **Consecutive Seats Only** group alert mode alongside the existing default **Any Seat** watchlist behavior, letting users arm alerts that stay silent on isolated single-seat drops and notify only when at least `N` (`2+`) physically consecutive seats open next to each other.

---

## Version Information

**Current Version (at milestone start):**
- **prime-seat (web):** `12.0.0.4`

**Target Version (after milestone completion):**
- **prime-seat (web):** `12.0.1.4`

**Task-Level Versioning:**
Each task completion increments the BUILD number (4th digit) by 1:
- Task 0 complete: `12.0.1.0` (Milestone Initialization)
- Task 1 complete: `12.0.1.1` (Alert Schema Contract & Consecutive-Run Matching Engine)
- Task 2 complete: `12.0.1.2` (UI Mode Toggle, Group Size Selector & Saved Alerts Badges)
- Task 3 complete: `12.0.1.3` (Backend Immediate Check, Poller & Daemon Group Suppression/Rearm)
- Task 4 complete: `12.0.1.4` (Vitest, Pytest, Type Check & Production Build Verification)

**Git Branch:**
- **prime-seat:** `vishnu-121126-12.0.1.0-consecutive-group-alerts`

---

## Progress Summary

**Completion:** 4 of 5 tasks complete (80%)

| Task | Priority | Status | Version | Deployed / Verified |
| :--- | :--- | :--- | :--- | :--- |
| Task 0: Milestone Initialization | SETUP | ✅ Complete | `12.0.1.0` | 2026-12-11 |
| Task 1: Alert Schema Contract & Consecutive-Run Matching Engine | HIGH | ✅ Complete | `12.0.1.1` | 2026-12-11 |
| Task 2: UI Mode Toggle, Group Size Selector & Saved Alerts Badges | HIGH | ✅ Complete | `12.0.1.2` | 2026-12-11 |
| Task 3: Backend Immediate Check, Poller & Daemon Group Suppression/Rearm | CRITICAL | ✅ Complete | `12.0.1.3` | 2026-12-11 |
| Task 4: Automated Verification Suite & Build Check | CRITICAL | Pending | `12.0.1.4` | - |

**Status Legend:**
- ⏳ Pending: not started
- 🚧 In Progress: currently being worked on
- 🔍 Verifying: running verification gates
- ✅ Complete: implementation finished and verified

---

## Overview

**Objective:**  
Keep the current default seat alert behavior unchanged—notifying when a single watched seat opens, when multiple scattered watched seats open, or when pairs/groups of 2+ happen to open together—while adding a manual **Consecutive Seats Only** (`CONSECUTIVE_GROUP`) alert mode where users can select a pool of target seats and choose a minimum consecutive group size (`2+` default, or `3`, `4`, `5`, `6+`) so notifications fire **only** when at least `N` physically adjacent seats in the same row (respecting aisle gaps) are open simultaneously.

**Scope:**
- Extend alert contracts (`AlertRecord`, `AlertCreateRequest`, `AlertRecordModel`) with backward-compatible `alertMode` (`'ANY_SEAT' | 'CONSECUTIVE_GROUP'`, default `'ANY_SEAT'`), `minGroupSize` (`>= 2`, default `2`), and `groupId` (`string | undefined`).
- Add physical consecutive-run matching helpers that filter open seats against `minGroupSize` and seatmap layout coordinates (preventing false adjacency across aisles).
- Add manual mode selection (`Any Seat (Default)` vs `Consecutive Seats Only` + minimum consecutive count `2`, `3`, `4`, `5`, `6+`) to `SeatAlertModal.tsx` and the multi-seat watchlist dock in `page.tsx`, plus clear mode/size badges and group controls in `SavedAlertsDrawer.tsx`.
- Update Next.js API routes (`/api/alerts`, `/api/cron/poll`), FastAPI alerts router (`/api/v1/alerts`), and the Python scraping daemon (`live_redis_daemon.py`) so `CONSECUTIVE_GROUP` alerts suppress isolated single-seat drops, notify only when a contiguous `N+` run is open, and auto-rearm if a seat in the matched run is re-booked and breaks contiguity.
- Add full Vitest and Pytest coverage for consecutive-only triggering, suppression of single/non-adjacent seats, aisle-gap awareness, and zero regressions to default `ANY_SEAT` alerts.

**Estimated Effort:** 4–6 hours  
**Actual Effort:** [Track actual time spent]  

**Dependencies:**
- Milestone 12.0 (`12.0.0.4`)
- Existing adjacency helpers in `apps/web/src/lib/ntfy.ts` (`findAdjacentSeatRuns`) and `apps/api/src/scraper/live_redis_daemon.py` (`find_adjacent_seat_groups`)

---

## Git Workflow Policy

**CRITICAL: The agent must NOT commit or push code directly to main.**

**Antigravity Agent Responsibilities:**
- Write and modify code files using targeted tools
- Run type checks, linting, and tests to verify changes
- Prepare clean diffs and code for developer review
- Create feature branches ONLY (`git checkout -b`, `git push -u origin`)

**Developer Responsibilities:**
- Review code changes in their preferred git client
- Create commits with appropriate messages
- Push commits to feature branch
- Create and merge pull requests
- Deploy to environments

---

## Task 0: Milestone Initialization (SETUP)

**Purpose:** Initialize milestone by checking current version, creating feature branch, and updating milestone state.  
**Estimated Time:** 5-10 minutes  
**Status:** ✅ Complete  

### Step 0.1: Check Current Version
Read `apps/web/package.json` to verify starting version matches expectations (`12.0.0.4`).

### Step 0.2: Create Feature Branch
Confirm with the developer whether to work on a clean branch from `main` or reconcile existing uncommitted work on `vishnu-120426-12.0.1.0-prime-seat`, then run:
```bash
git checkout main
git pull origin main
git checkout -b vishnu-121126-12.0.1.0-consecutive-group-alerts
git push -u origin vishnu-121126-12.0.1.0-consecutive-group-alerts
```

### Step 0.3: Update Milestone Header
Update this document with confirmed version, record `Date Started`, and update `TASKS.md` active milestone state.

### Verification Gate
- [x] Feature branch created and tracked upstream
- [x] Milestone document header and `TASKS.md` updated

---

## Task 1: Alert Schema Contract & Consecutive-Run Matching Engine (HIGH)

**Estimated Time:** 1 hour  
**Actual Time:** [Fill in when complete]  
**Status:** ✅ Complete  
**Version:** `12.0.1.1`  
**Dependencies:** Task 0  

### Description
Define backward-compatible alert mode metadata (`alertMode`, `minGroupSize`, `groupId`) across TypeScript and Python contracts so existing `ANY_SEAT` alerts remain untouched, and implement pure consecutive-run matching functions that account for minimum group size (`2..6+`) and physical seatmap layout (aisle gaps).

### Affected Files
- `apps/web/src/app/api/alerts/route.ts` (`AlertRecord` interface)
- `apps/web/src/components/SeatAlertModal.tsx` (`SavedAlert` interface)
- `apps/web/src/lib/ntfy.ts` (consecutive-group matching & payload builder support)
- `apps/api/src/api/schemas.py` (`AlertRecordModel`, `AlertCreateRequest`)
- `apps/api/src/scraper/live_redis_daemon.py` (contiguous run filtering with `min_group_size` & `parsed_seats` aisle awareness)

### Implementation Steps
1. Add optional fields `alertMode?: 'ANY_SEAT' | 'CONSECUTIVE_GROUP'` (default `'ANY_SEAT'`), `minGroupSize?: number` (validated `>= 2`, default `2`), and `groupId?: string` to `AlertRecord`, `SavedAlert`, `AlertRecordModel`, and `AlertCreateRequest`.
2. Add `findConsecutiveSeatGroups(seatKeys, minGroupSize, layoutSeats?)` in `apps/web/src/lib/ntfy.ts` that reuses/extends row-and-coordinate adjacency checks and returns only runs of length `>= minGroupSize`.
3. Add matching Python helper `filter_consecutive_runs(open_seat_keys, min_group_size=2, parsed_seats=None)` wrapping `find_adjacent_seat_groups` in `apps/api/src/scraper/live_redis_daemon.py`.
4. Ensure `buildNtfyAlertPayload` and `build_seat_highlight_notification` clearly label triggered consecutive-only group alerts (e.g., `CONSECUTIVE GROUP (2+ together)`).

### Verification Gates & Testing
- [x] TypeScript compiles cleanly with backward compatibility for legacy alerts lacking `alertMode`
- [x] Pydantic v2 validates `alertMode` and `minGroupSize >= 2` bounds cleanly
- [x] Unit tests verify `minGroupSize` filtering (`2`, `3`, `4`, `6+`) and aisle-gap splitting

### Success Criteria
- Legacy/default alerts omit or default to `ANY_SEAT` with zero behavioral change
- Consecutive-run helpers return `[]` when only isolated seats or shorter runs (`< minGroupSize`) are open

---

## Task 2: UI Mode Toggle, Group Size Selector & Saved Alerts Badges (HIGH)

**Estimated Time:** 1.5 hours  
**Actual Time:** [Fill in when complete]  
**Status:** ✅ Complete  
**Version:** `12.0.1.2`  
**Dependencies:** Task 1  

### Description
Expose a clear manual toggle in the seat alert modal and multi-seat watchlist dock so users can keep the default **Any Seat** behavior or switch to **Consecutive Seats Only** and pick their minimum adjacent seat count (`2+`, `3+`, `4+`, `5+`, `6+`), and display those rules in the Saved Alerts drawer.

### Affected Files
- `apps/web/src/components/SeatAlertModal.tsx`
- `apps/web/src/app/page.tsx`
- `apps/web/src/components/SavedAlertsDrawer.tsx`

### Implementation Steps
1. In `SeatAlertModal.tsx` (when 2+ seats are targeted), add an Alert Mode selector defaulting to **Any Seat (Default)** with a manual **Consecutive Seats Only** option and a minimum consecutive seats picker (`2+`, `3+`, `4+`, `5+`, `6+`, default `2+`).
2. Update modal copy and summary card so **Consecutive Seats Only** explains that isolated single seats are ignored and alerts trigger only when `N+` adjacent side-by-side seats open together.
3. Update `page.tsx` multi-seat watchlist dock / edit-saved-alert flow to preserve and allow updating `alertMode`, `minGroupSize`, and `groupId` when saving or editing a showtime watchlist.
4. Update `SavedAlertsDrawer.tsx` to display a distinct badge for `CONSECUTIVE_GROUP` alerts (e.g., `CONSECUTIVE 2+ ONLY` / `CONSECUTIVE 3+ ONLY`) and reflect group trigger status (`ARMED & WATCHING` vs `🔥 N+ TOGETHER DROPPED`).

### Verification Gates & Testing
- [x] Static type check passes with 0 errors
- [x] `SeatAlertModal` defaults to `ANY_SEAT` and sends `alertMode: 'CONSECUTIVE_GROUP'`, `minGroupSize`, and `groupId` when selected
- [x] `SavedAlertsDrawer` renders consecutive-group badges and handles disarming cleanly

### Success Criteria
- Single-seat modal and default multi-seat watchlist flow remain identical unless the user manually selects Consecutive Seats Only
- Users can select any minimum consecutive threshold (`2`, `3`, `4`, `5`, `6+`) and inspect/edit/disarm it from the Saved Alerts drawer

---

## Task 3: Backend Immediate Check, Poller & Daemon Group Suppression/Rearm (CRITICAL)

**Estimated Time:** 1.5–2 hours  
**Actual Time:** [Fill in when complete]  
**Status:** ✅ Complete  
**Version:** `12.0.1.3`  
**Dependencies:** Task 1, Task 2  

### Description
Enforce `CONSECUTIVE_GROUP` semantics across every backend evaluation path—initial save in `/api/alerts` and FastAPI `/api/v1/alerts`, scheduled `/api/cron/poll`, and the live Playwright daemon (`live_redis_daemon.py`)—so isolated single seats never falsely trigger a consecutive-only group alert.

### Affected Files
- `apps/web/src/app/api/alerts/route.ts`
- `apps/web/src/app/api/cron/poll/route.ts`
- `apps/api/src/api/routers/alerts.py`
- `apps/api/src/api/redis_utils.py`
- `apps/api/src/scraper/live_redis_daemon.py`

### Implementation Steps
1. Update `POST /api/alerts` (`route.ts`) and FastAPI `create_alerts` (`routers/alerts.py`) immediate live-snapshot evaluation:
   - Keep `ANY_SEAT` alerts checking each seat individually.
   - For `CONSECUTIVE_GROUP` alerts sharing a `groupId` (or user+showtime group), compute currently available seats in that watched pool and mark `DROPPED` + notify `ntfy.sh` **only** if a physically contiguous run of length `>= minGroupSize` exists; otherwise keep all seats in that group `ARMED`.
2. Update `apps/web/src/app/api/cron/poll/route.ts` to evaluate `CONSECUTIVE_GROUP` watcher entries as a group against live seat snapshots (using auditorium layout / seat coordinates) before marking `DROPPED` or dispatching `ntfy.sh`.
3. Update `live_redis_daemon.py` `evaluate_dropped_seats`:
   - Separate `ANY_SEAT` watchers (unchanged behavior) from `CONSECUTIVE_GROUP` watchers.
   - For each `CONSECUTIVE_GROUP` `(userId, showtimeId, groupId)`, inspect all currently open seats belonging to that watched group (`newly_dropped` + already-open seats in the pool) using `find_adjacent_seat_groups(..., parsed_seats=parsed_seats)`.
   - Only transition the matched run's alerts to `DROPPED`, disarm matched watchers, and dispatch `ntfy.sh` when at least one run has length `>= minGroupSize`; keep non-qualifying single-seat drops `ARMED` with zero push notification.
4. Update `rearm_occupied_alerts` in `live_redis_daemon.py` so if a seat in a previously `DROPPED` consecutive group is re-booked and the remaining open seats no longer satisfy `>= minGroupSize`, the group alerts cleanly re-arm.

### Verification Gates & Testing
- [x] Isolated single-seat drop in a `CONSECUTIVE_GROUP` (`minGroupSize=2`) stays `ARMED` and sends 0 `ntfy.sh` notifications
- [x] Two non-adjacent seats (e.g., `E5` and `E9`, or `E6` and `E7` separated by an aisle gap) stay `ARMED` and send 0 `ntfy.sh` notifications
- [x] Opening `E8` when `E9` is already open (or both `E8` + `E9` opening together) satisfies `minGroupSize=2` and dispatches the consecutive group alert
- [x] Default `ANY_SEAT` alerts continue firing immediately on single seats and scattered seats

### Success Criteria
- Zero false-positive single-seat notifications for `CONSECUTIVE_GROUP` alerts across API save, cron poll, and Playwright daemon
- Zero regressions to default `ANY_SEAT` behavior

---

## Task 4: Automated Verification Suite & Build Check (CRITICAL)

**Estimated Time:** 1 hour  
**Actual Time:** [Fill in when complete]  
**Status:** Pending  
**Version:** `12.0.1.4`  
**Dependencies:** Task 3  

### Description
Add unit and integration test cases covering all UI, Next.js API, FastAPI, and daemon behaviors for consecutive-only group alerts, then run the full web and Python test suites, TypeScript check, and production Next.js build.

### Affected Files
- `apps/web/tests/SeatAlertModal.test.tsx`
- `apps/web/tests/SavedAlertsDrawer.test.tsx`
- `apps/web/tests/AlertsApi.test.ts`
- `apps/api/tests/test_daemon_alerts.py`
- `apps/api/tests/test_fastapi_app.py`

### Implementation Steps
1. Add Vitest specs covering:
   - Default `ANY_SEAT` mode unchanged vs manual `CONSECUTIVE_GROUP` mode with selectable `minGroupSize` (`2`, `3`, `4`, `6+`) in `SeatAlertModal.tsx`.
   - `SavedAlertsDrawer.tsx` rendering of consecutive-group badges and group disarm.
   - `/api/alerts` immediate-drop suppression when only 1 seat is open vs trigger when `>= minGroupSize` adjacent seats are open.
2. Add Pytest specs covering:
   - `test_fastapi_app.py`: Pydantic validation and `/api/v1/alerts` immediate check for `CONSECUTIVE_GROUP` vs `ANY_SEAT`.
   - `test_daemon_alerts.py`: single-seat suppression, aisle-gap rejection, cumulative adjacency (one seat opens first, neighbor opens later -> triggers), `minGroupSize=3` rejection of a 2-seat pair, and auto-rearm on re-booking.
3. Run full test suites, type checking, lint, and `next build`.

### Verification Gates & Testing
- [ ] `cd apps/web && npx tsc --noEmit` passes with 0 errors
- [ ] `cd apps/web && npm test` passes 100%
- [ ] `cd apps/web && npm run build` succeeds cleanly
- [ ] `cd apps/api && pytest` passes 100%

### Success Criteria
- All new and existing Vitest and Pytest suites pass with 0 skipped/relaxed assertions
- Ready for developer review and PR merge

---

**End of Milestone 12.0.1.0 Specification**
