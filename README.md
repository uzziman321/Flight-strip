# HAAB Electronic Flight Strip (EFS) Prototype

Electronic flight progress strip prototype replacing the manual paper strip workflow at **Addis Ababa Bole International Airport (`HAAB`)**. Built for requirements validation, controller training, and shadow-mode trials alongside paper strips. **Not a certified operational ATC system.**

## Features
- **Positions & Frequencies**: Delivery (`123.7`), Ground (`121.9`), Tower (`118.1`), Approach (configurable, initialized to `97 (TBD)`), and read-only Supervisor.
- **Paper-Authentic Strip Grids**: Departure (`A–O`), Arrival (`A–N`), and Local (`A–N`) boxes with split diagonal request/issue time cells and fixed dark ink on physical strip colours in both light and dark UI themes.
- **Dual Colour Schemes**: Switch between **Unit deck** (yellow dep, green arr, red local) and **Briefing** (blue West, yellow East, red local) with configurable SID/STAR/route rules.
- **Rack Visibility & Warnings**: Two side-by-side racks (Departures & Arrivals) plus Local rack. All strips remain visible without hidden scrollbars, showing count vs. the 12-strip paper-holder limit with overload warnings.
- **State Machine & Guards**: Transactional handover with optimistic concurrency (`expectedState`, `expectedOwner`, `expectedVersion`), Tower-only squawk entry (4 octal digits, unique among open strips, emergency warnings for `7500`/`7600`/`7700`), closed runway rejection (`07R`/`25L`), and controlled "correct last step" recovery.
- **Level Coordination Board**: Tower requests departure levels at Taxi/Holding/Line-up; Approach confirms or rejects. Schema includes an extension slot (`scope: 'APPROACH_ACC'`) for future Approach-to-Area coordination.
- **FDP / LIDO Import Adapter**: Paste or upload CSV/JSON with automatic IATA→ICAO conversion (`ADD→HAAB`, `NBO→HKJK`, `JIB→HDAM`, `LOS→DNMM`, etc.) and manual-review flags for unknown codes.
- **Immutable Audit Log & CSV Export**: Append-only event log enforced by Firestore security rules (no update, no delete).
- **Replaceable Storage Adapter**: `StripRepository` interface implemented by `FirestoreStripRepository` (production real-time sync) and `MemoryStripRepository` (automated tests).

## Commands
- `npm run dev` — Start development server on port 3000.
- `npm run build` — Production Vite build.
- `npm run lint` — TypeScript type check (`tsc --noEmit`).
- `npx vitest run` — Run all 8 acceptance tests.
- `npx eslint firestore.rules` — Security rules static analysis.

## Open Questions for Unit Confirmation
1. Which colour scheme is current, and what exactly do West and East mean?
2. What is the Approach frequency or sector?
3. Should the system replace paper strips or run in parallel?
4. Is there an API or file export from the FDP, or only screen access?
5. Who approves changes to ATC tools in the unit?
