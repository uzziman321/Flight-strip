# Security Specification — HAAB Electronic Flight Strip

## 1. Data Invariants
1. **No Deletions**: Documents in `/strips`, `/auditEvents`, and `/coordinationRequests` cannot be deleted by any client.
2. **Immutable Audit Log**: Documents in `/auditEvents` cannot be updated after creation, and `actorUid` must equal `request.auth.uid`.
3. **Role-Enforced Handovers**: Only a verified user whose `/users/{uid}.positionRole` matches `existing().owner` may transition a strip to its next state. `SUPERVISOR` is strictly read-only.
4. **Tower-Only Squawk**: Only `TOWER` may update the `squawk` field, which must match `^$|^[0-7]{4}$`.
5. **Monotonic Versioning**: Every strip update must increment `version` by exactly `1` (preventing blind overwrites during concurrent handovers).
6. **PII Isolation**: `/users/{uid}` contains `email` and is readable strictly by `uid == request.auth.uid` or verified admin.
7. **Admin Privilege Integrity**: Users cannot set `isAdmin: true` unless their verified token email matches the bootstrapped admin (`eyoabgebreyesus@gmail.com`).
8. **Closed Terminal Strips**: Strips with `owner == 'CLOSED'` cannot receive field edits or forward transitions (only controlled "correct last step" or admin override).
9. **Facility Scoping**: All list queries must evaluate `resource.data.facility == 'HAAB'` and require an enrolled controller profile.
10. **Strict Server Timestamps**: `serverTime == request.time` is enforced on creates and updates.

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated read** of `/strips` without Firebase Auth token.
2. **Delete strip** (`DELETE /strips/seed_dep_01`) by any user including admin.
3. **Delete audit event** (`DELETE /auditEvents/ev_1`) or update its `detail` field.
4. **Self-assign admin** (`CREATE /users/u1` with `{ isAdmin: true }` from non-admin email).
5. **Email spoof admin** (matching admin email string with `email_verified: false`).
6. **Supervisor mutation** (`UPDATE /strips/seed_dep_01` when user `positionRole == 'SUPERVISOR'`).
7. **Non-Tower squawk edit** (`UPDATE /strips/seed_dep_01` changing `squawk` as `GROUND` or `DELIVERY`).
8. **Invalid squawk digits** (`squawk: "4892"` containing 8 or 9).
9. **Shadow / ghost field injection** (`UPDATE /strips/seed_dep_01` adding `hacked: true`).
10. **Wrong-owner handover** (`GROUND` transitioning a strip currently owned by `TOWER`).
11. **Stale / non-incremented version write** (`version: 1` when existing doc is `version: 2`).
12. **PII cross-user read** (`GET /users/otherUid` by a non-admin controller).
