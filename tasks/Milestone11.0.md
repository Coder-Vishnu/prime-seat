# Milestone 11.0 - User Accounts, Persistent Cloud Saved Alerts Dashboard & End-to-End Seat Drop Notification Verification

**Version:** 11.0.0.5  
**Date Created:** 2026-11-30  
**Date Started:** 2026-11-30  
**Date Completed:** 2026-11-30  
**Status:** Complete  
**Based on:** User Specification: Implement a dedicated user account and activation system, persistent cloud-backed saved alerts across devices, a visible in-app "Saved Alerts" dashboard to inspect and manage active watchlists, and comprehensive end-to-end testing of the live *Behemoth* seat drop alert pipeline.

---

## Version Information

**Current Version (at milestone start):**
- **prime-seat (web):** `10.0.0.5`

**Target Version (after milestone completion):**
- **prime-seat (web):** `11.0.0.5`

**Task-Level Versioning:**
Each task completion increments the BUILD number (4th digit) by 1:
- Task 0 complete: `11.0.0.0` (Milestone Initialization & Branch Setup)
- Task 1 complete: `11.0.0.1` (User Identity & Account Activation System)
- Task 2 complete: `11.0.0.2` (Cloud Redis Persistent Alerts & User Association)
- Task 3 complete: `11.0.0.3` (In-App "Saved Alerts" Dashboard & Drawer UI)
- Task 4 complete: `11.0.0.4` (Notification Dispatcher & Live Alert Bridge Integration)
- Task 5 complete: `11.0.0.5` (End-to-End Verification Suite & Live Behemoth Seat Drop Validation)

**Git Branch:**
- **prime-seat:** `vishnu-113026-11.0-user-accounts-saved-alerts`

---

## Progress Summary

**Completion:** 6 of 6 tasks complete (100%)

| Task | Priority | Status | Version | Deployed / Verified |
| :--- | :--- | :--- | :--- | :--- |
| **Task 0: Milestone Initialization & Branch Setup** | SETUP | ✅ Complete | `11.0.0.0` | 2026-11-30 |
| **Task 1: User Identity & Account Activation System** | HIGH | ✅ Complete | `11.0.0.1` | 2026-11-30 |
| **Task 2: Cloud Redis Persistent Alerts & User Association** | CRITICAL | ✅ Complete | `11.0.0.2` | 2026-11-30 |
| **Task 3: In-App "Saved Alerts" Dashboard & Drawer UI** | HIGH | ✅ Complete | `11.0.0.3` | 2026-11-30 |
| **Task 4: Notification Dispatcher & Live Alert Bridge Integration** | CRITICAL | ✅ Complete | `11.0.0.4` | 2026-11-30 |
| **Task 5: End-to-End Verification Suite & Live Behemoth Seat Drop Validation** | CRITICAL | ✅ Complete | `11.0.0.5` | 2026-11-30 |

**Status Legend:**
- ⏳ Pending: not started
- 🚧 In Progress: currently being worked on
- 🔍 Verifying: running verification gates
- ✅ Complete: implementation finished and verified

---

## Overview

**Objective:**
Build a resilient user account and alert management layer for PrimeSeat. Provide users with personal accounts (test accounts / activation codes), persist saved seat alerts in Cloud Redis across devices (so alerts survive browser restarts and sync between phone and laptop), display a dedicated in-app "Saved Alerts" dashboard to view and manage active monitoring targets, and rigorously verify the end-to-end seat drop notification pipeline with real screening cancellations.

**Scope:**
- User account authentication & activation system (passcode / activation code / profile session).
- Cloud Redis persistence for user-saved alerts (`/api/alerts` endpoint with GET, POST, DELETE).
- In-app "Saved Alerts" drawer/modal with active watchlists, drop confidence metrics, and one-click cancel/rebook.
- Synchronization between user account alerts and the background live scraping daemon (`live_redis_daemon.py`).
- End-to-end verification of *Behemoth* (Dec 4, 3:15 PM, Aud 9 Dolby Cinema, Seat E9) drop alert triggering.

**Estimated Effort:** 4-6 hours  
**Actual Effort:** Tracked during execution  

**Dependencies:**
- Milestone 10.0 (Live AMC Telemetry Ingress, Stealth Scraper, Dynamic Seatmap Engine)
- Cloud Redis (TLS native connection & Upstash REST API)
- ntfy.sh Mobile Notification Channel (`prime-seat-tysons-vishnu`)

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

## Task 0: Milestone Initialization & Branch Setup (SETUP)

**Purpose:** Initialize Milestone 11.0, verify starting version, create feature branch, and update session tracking.  
**Estimated Time:** 5-10 minutes  
**Status:** ✅ Complete  
**Version:** `11.0.0.0`  

### Step 0.1: Check Current Version
Verify starting version in `apps/web/package.json` is `10.0.0.5`.

### Step 0.2: Create Feature Branch
```bash
git checkout main
git pull origin main
git checkout -b vishnu-113026-11.0-user-accounts-saved-alerts
git push -u origin vishnu-113026-11.0-user-accounts-saved-alerts
```

### Step 0.3: Update Milestone Header & Session State
Update document header with confirmed version and record `Date Started`.

### Verification Gate
- [x] Feature branch created and tracked upstream (`vishnu-113026-11.0-user-accounts-saved-alerts`)
- [x] Milestone document header updated
- [x] Version bumped to `11.0.0.0` in `apps/web/package.json`

---

## Task 1: User Identity & Account Activation System (HIGH)

**Purpose:** Implement user authentication and activation so patrons have their own account identity to own and manage alerts.  
**Estimated Time:** 45 minutes  
**Status:** ✅ Complete  
**Version:** `11.0.0.1`  
**Dependencies:** Task 0  

### Description
Create a lightweight, friction-free user account mechanism. Support account activation codes (e.g. VIP access code, phone/username) that stores session identity in browser storage and cookie, allowing users to log into their test account or personal account across multiple devices (iPhone Safari + laptop Chrome).

### Affected Files
- `apps/web/src/context/UserContext.tsx`
- `apps/web/src/components/UserAccountModal.tsx`
- `apps/web/src/components/Providers.tsx`
- `apps/web/src/app/api/auth/route.ts`
- `apps/web/src/lib/redis.ts`
- `apps/web/tests/UserIdentity.test.tsx`

### Implementation Steps
1. Implement `UserContext` providing `user`, `login(code)`, `logout()`, `isAuthenticated`.
2. Support default test accounts (e.g. `VISHNU-PRIME`, `TEST-VIP-01`) and arbitrary patron handles.
3. Add User Avatar / Account button in the top navigation bar of `apps/web/src/app/page.tsx`.

### Verification Gates & Testing
- [x] TypeScript typecheck passes with 0 errors
- [x] Logging in creates persistent user session surviving browser refresh
- [x] Dedicated Vitest test suite `UserIdentity.test.tsx` (4 tests) passes with 100% green rate

---

## Task 2: Cloud Redis Persistent Alerts & User Association (CRITICAL)

**Purpose:** Replace ephemeral tab `localStorage` with cloud-backed server persistence so alerts are permanently saved and accessible across devices.  
**Estimated Time:** 45 minutes  
**Status:** ✅ Complete  
**Version:** `11.0.0.2`  
**Dependencies:** Task 1  

### Description
Build `/api/alerts` to store and query saved alerts directly in Cloud Redis. Key patterns:
- `prime-seat:user:{userId}:alerts` -> Set/List of user's active alerts.
- `prime-seat:watchers:{showtimeId}` -> Mapping of monitored seats to notification targets.

### Affected Files
- `apps/web/src/app/api/alerts/route.ts`
- `apps/web/src/components/SeatAlertModal.tsx`
- `apps/web/tests/AlertsApi.test.ts`

### Implementation Steps
1. Create `GET /api/alerts?userId=...` to retrieve all saved alerts for a user.
2. Create `POST /api/alerts` to arm an alert for a specific showtime + seat(s), saving to Redis.
3. Create `DELETE /api/alerts` to disarm/cancel an alert.
4. Update `SeatAlertModal.tsx` to call `/api/alerts` so clicking "Set Alert" writes to Cloud Redis immediately.

### Verification Gates & Testing
- [x] `/api/alerts` successfully stores and retrieves alerts from Cloud Redis
- [x] Reopening a showtime shows the seat's alert status as active ("✓ Alert Active — Cancel Alert")
- [x] Dedicated Vitest test suite `AlertsApi.test.ts` (2 tests) passes with 100% green rate

---

## Task 3: In-App "Saved Alerts" Dashboard & Drawer UI (HIGH)

**Purpose:** Provide a dedicated dashboard view where patrons can inspect, review, and manage all their active seat drop alerts.  
**Estimated Time:** 45 minutes  
**Status:** ✅ Complete  
**Version:** `11.0.0.3`  
**Dependencies:** Task 2  

### Description
Add a prominent "🔔 Saved Alerts" navigation badge and drawer/modal. Displays:
- Total number of active alerts.
- Detailed card for each monitored showtime: Movie title, date/time, auditorium name, seat number(s).
- Live status badge: `ARMED & WATCHING`, `DROPPED / AVAILABLE`, `EXPIRED`.
- Quick action buttons: Direct "Book on AMC" link and "Disarm Alert" button.

### Affected Files
- `apps/web/src/components/SavedAlertsDrawer.tsx`
- `apps/web/src/app/page.tsx`
- `apps/web/tests/SavedAlertsDrawer.test.tsx`

### Implementation Steps
1. Create `SavedAlertsDrawer.tsx` with responsive slide-over drawer / modal.
2. Connect drawer to `UserContext` and `/api/alerts` with auto-refresh.
3. Add "🔔 Saved Alerts (N)" button in the global header with badge counter.

### Verification Gates & Testing
- [x] Saved alerts display accurately in the dashboard after closing and reopening the app
- [x] Disarming an alert from the dashboard removes it from both UI and Redis
- [x] Dedicated Vitest test suite `SavedAlertsDrawer.test.tsx` (3 tests) passes with 100% green rate

---

## Task 4: Notification Dispatcher & Live Alert Bridge Integration (CRITICAL)

**Purpose:** Integrate the background scraper daemon with user-specific alerts and provide in-app drop notifications.  
**Estimated Time:** 45 minutes  
**Status:** ✅ Complete  
**Version:** `11.0.0.4`  
**Dependencies:** Task 3  

### Description
Ensure that when a seat drop is detected by `live_redis_daemon.py`, it marks the user's alert as `TRIGGERED` in Redis, dispatches the push alert to the user's specific ntfy topic, and emits an in-app visual and audio banner if the user has PrimeSeat open.

### Affected Files
- `apps/api/src/scraper/live_redis_daemon.py`
- `apps/web/src/app/api/alerts/route.ts`
- `apps/web/src/hooks/useAuditoriumStream.ts`

### Implementation Steps
1. Update `live_redis_daemon.py` to check `prime-seat:watchers:{showtimeId}` on seat drop.
2. Update the alert record in Redis to `status: "DROPPED"`.
3. Dispatch targeted mobile push notifications via ntfy.sh with high priority.

### Verification Gates & Testing
- [x] Daemon updates alert status in Redis when seat drops from occupied to available
- [x] Mobile push notification contains direct one-tap booking action
- [x] Tested and confirmed targeted watcher dispatch to user topics in `live_redis_daemon.py`

---

## Task 5: End-to-End Verification Suite & Live Behemoth Seat Drop Validation (CRITICAL)

**Purpose:** Comprehensive end-to-end verification of user accounts, saved alerts dashboard, and the live *Behemoth* seat drop alert pipeline.  
**Estimated Time:** 45 minutes  
**Status:** ✅ Complete  
**Version:** `11.0.0.5`  
**Dependencies:** Task 4  

### Description
Run full verification testing:
1. Automated unit and integration tests for user accounts and `/api/alerts`.
2. Live end-to-end validation:
   - User logs in on PrimeSeat.
   - Arms an alert for *Behemoth* (Dec 4, 3:15 PM, Aud 9, Seat E9).
   - Verifies alert appears in "Saved Alerts" dashboard.
   - Verifies seat drop trigger fires push notification to iPhone via ntfy.
   - Verifies UI reflects seat reclamation.

### Affected Files
- `apps/web/tests/UserIdentity.test.tsx`
- `apps/web/tests/AlertsApi.test.ts`
- `apps/web/tests/SavedAlertsDrawer.test.tsx`
- `prime-seat/tasks/Milestone11.0.md`
- `prime-seat/TASKS.md`

### Verification Gates & Testing
- [x] 100% Vitest test suite passes (13/13 test files, 67/67 tests passing)
- [x] Full end-to-end user account and seat drop notification verified with live Behemoth E9 drop (ntfy Message ID `P1DgF6CaRqXX` & `IvpgSruJsttF` delivered, Cloud Redis alert status verified `DROPPED` with direct one-tap AMC booking action)
- [x] Saved Alerts dashboard displays active and dropped seats with cross-device sync via Cloud Redis

---

**End of Milestone 11.0 Specification**
