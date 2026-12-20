# HAAB EFS — Ethiopian Airlines IT-Handover Scenario Test Matrix

All **55 fictitious Ethiopian Airlines (`ETH`) flights** use unique 4-digit octal squawks (no collisions between starter and QA decks) and never overwrite existing open strips.

- **IT QA Scenario Suite (`ETH9101`–`ETH9147`)**: 47 flights balanced with **20 Departures and 20 Arrivals** across **every active phase**, plus 5 Overflights and 2 Local training circuits; **Area → Approach transfers across every level band** (`A130`, `F190`, `F220`, `F240`, `F260`, `F280`, `F320`, `F380`); all 4 wake categories (`L`, `M`, `H`, `J`); all 3 emergency squawks (`7500`, `7600`, `7700`); domestic, regional, international, cargo/freighter, ultra-long-haul, and VFR training flights; all 4 neighbouring FIR corridors (`HHAA`, `HSSS`, `HKNA`, `MOGADISHU_TBD`) plus the Djibouti (`HDAM`) FIR-internal rule.
- **Starter Set (`ETH9001`–`ETH9008`)**: 8 quick smoke-test flights kept backwards-compatible.

Load inside the app via **Load IT QA Suite (47 ET Flights)** on the empty rack board or inside **Create Flight Card → IT QA Scenario Suite (47)** (filterable by category, including **Area → APP Levels** and **Overflights**).

---

## Automated Verification

- `tests/acceptance.test.ts`: 17 core acceptance tests (unchanged).
- `tests/etScenarios.test.ts`: schema validation, unique callsigns/squawks, equal 20 DEP / 20 ARR balance, coverage checks for every enum state, wake category, emergency squawk, Area → Approach level transfers, overflights, briefing colours, request-board RBAC, and end-to-end transitions for `ETH9101`–`ETH9147`.

---

## Area → Approach Level Transfer Suite

| ID | Callsign | Type / Wake | Route / FIR | State (Owner) | Level (Req / Clr) | Squawk | What It Verifies |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| QA-19 | `ETH9119` | ARR `DH8D` (M) | `HABD→HAAB` (Domestic) | `FIR_ENTRY` (`AREA`) | `A130` (non-RVSM) | `3611` | Low-level below-transition domestic transfer `AREA → APPROACH`. |
| QA-20 | `ETH9120` | ARR `B738` (M) | `HAJM→HAAB` (Domestic) | `FIR_ENTRY` (`AREA`) | `F190` | `3612` | Mid / transition-band transfer `AREA → APPROACH` (`CPL`). |
| QA-24 | `ETH9124` | ARR `B38M` (M) | `HUEN→HAAB` | `DESCENT_COORD` (`APP`) | `F220` | `3616` | Already handed to Approach; advances `DESCENT_COORD → INBOUND`. |
| QA-10 | `ETH9109` | ARR `B738` (M) | `HDAM→HAAB` (no ext FIR) | `FIR_ENTRY` (`AREA`) | `F240` | `3602` | Djibouti (`HDAM`) inside Addis Ababa FIR (`externalFirCode` blank). |
| QA-21 | `ETH9121` | ARR `B788` (H) | `HSSK→HAAB` (`HSSS`) | `FIR_ENTRY` (`AREA`) | `F260` | `3613` | Upper pre-RVSM boundary transfer from Khartoum ACC via `DENOT`. |
| QA-09 | `ETH9108` | ARR `B737` (M) | `HHAS→HAAB` (`HHAA`) | `PREDICTED_INBOUND` (`AREA`) | `F280` | `3601` | Asmara ACC boundary acceptance (`ACP`) → `DESCENT_COORD`. |
| QA-22 | `ETH9122` | ARR `A359` (H) | `HKJK→HAAB` (`HKNA`) | `FIR_ENTRY` (`AREA`) | `F320 / F240` | `3614` | RVSM cruise step-down transfer from Nairobi ACC via `LUGUR`. |
| QA-23 | `ETH9123` | ARR `B77L` (H) | `FMMI→HAAB` (`MOGADISHU_TBD`) | `FIR_ENTRY` (`AREA`) | `F380 / F280` | `3615` | High RVSM transfer preserving Mogadishu placeholder via `DIROK`. |

---

## Complete Overflight Suite (`AREA` / `EXTERNAL_ACC` Only)

| ID | Callsign | Type / Wake | Route / FIR | State (Owner) | Level | Squawk | What It Verifies |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| QA-25 | `ETH9125` | OVF `A359` (H) | `OMDB→FAOR` (`MOGADISHU_TBD`) | `PREDICTED_OVERFLIGHT` (`AREA`) | `F360` | `4611` | Boundary estimate entry; zero actions on APP/TWR/GND. |
| QA-26 | `ETH9126` | OVF `B789` (H) | `HSSK→HTDA` (`HSSS`) | `FIR_ENTRY` (`AREA`) | `F350` | `4612` | Khartoum→Nairobi corridor `FIR_ENTRY → EN_ROUTE`. |
| QA-15 | `ETH9114` | OVF `B77W` (H) | `HECA→HKJK` (`HKNA`) | `EN_ROUTE` (`AREA`) | `F390` | `4605` | Violet strip isolation; closes only on `EXTERNAL_ACC` `ACP`. |
| QA-28 | `ETH9128` | OVF `DH8D` (M) | `HHAS→HJJJ` (`HSSS`) | `EN_ROUTE` (`AREA`) | `F210` (non-RVSM) | `4614` | Regional non-RVSM turboprop overflight Asmara→Juba. |
| QA-27 | `ETH9127` | OVF `A388` (J) | `LFPG→FIMP` (`MOGADISHU_TBD`) | `COORDINATE_OUT` (`AREA`) | `F410` | `4613` | Super Wake (`J`) high-level overflight; 10 min **CPL late warning**. |

---

## Departures, Arrivals, Local, Emergencies, Guards & Edge Cases

| ID | Callsign | Kind / Wake | Route | State (Owner) | RWY / Squawk | What It Verifies |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| QA-01 | `ETH9101` | DEP (H) | `HAAB→EGLL` | `PLANNED` (`DEL`) | `07L` / — | Missing cleared level blocks `PLANNED→CLEARED`; closed `07R` rejected. |
| QA-02 | `ETH9102` | DEP (M) | `HAAB→OERK` | `START_UP` (`GND`) | `07L` / — | Blank stand/taxi warnings; `TAXI → RETURN_TO_STAND`. |
| QA-03 | `ETH9103` | DEP (M) | `HAAB→HADR` | `HOLDING` (`TWR`) | `07L` / — | Non-Tower squawk edit blocked; blank squawk blocks `LINE_UP`. |
| QA-04 | `ETH9104` | DEP (H) | `HAAB→LFPG` | `LINE_UP` (`TWR`) | `07L` / `4601` | Coord `REQUESTED` blocks `AIRBORNE`; occupies `07L` vs `ETH9111`; Rejected Takeoff. |
| QA-05 | `ETH9105` | DEP (H) | `HAAB→ZBAA` | `DEPARTURE_CLIMB` (`APP`) | `07L` / `4602` | `APP→AREA` `CPL`; never closes directly from Approach. |
| QA-06 | `ETH9111` | ARR (H) | `KJFK→HAAB` | `HANDOVER_TO_TOWER` (`TWR`) | `07L` / `3604` | Tower-only `CLEARED_TO_LAND` blocked while `ETH9104` holds `07L`. |
| QA-07 | `ETH9106` | DEP (H) | `HAAB→HKJK` | `COORDINATE_OUT` (`AREA`) | `07L` / `4603` | Nairobi `HKNA` 8 min lead time → **CPL LATE WARNING**; closes on `ACP`. |
| QA-08 | `ETH9107` | DEP (H) | `HAAB→EDDF` | `EN_ROUTE` (`AREA`) | `25R` / `4604` | Khartoum `HSSS` 35 min lead time → **no** late warning. |
| QA-11 | `ETH9110` | ARR (H) | `OMDB→HAAB` | `APPROACH_CLEARED` (`APP`) | `25R` / `3603` | `MISSED_APPROACH → DIVERTED → AREA` (`CDN`), alt `HADR`. |
| QA-12 | `ETH9112` | ARR (H) | `FAOR→HAAB` | `CLEARED_TO_LAND` (`TWR`) | `25R` / `3605` | `CLEARED_TO_LAND → GO_AROUND` (`CDN` to Approach). |
| QA-13 | `ETH9118` | LOC (M) | `HAAB→HAAB` | `AIRBORNE` (`TWR`) | `07L` / `0422` | Red training strip backdated 14 min for live elapsed clock. |
| QA-14 | `ETH9113` | ARR (M) | `HTDA→HAAB` | `VACATED` (`GND`) | `07L` / `3606` | Stand `C04` turnaround linkage test. |
| QA-16 | `ETH9115` | ARR (H) | `EGLL→HAAB` | `INBOUND` (`APP`) | `25R` / `7700` | General Emergency (`7700`) banner across all roles. |
| QA-17 | `ETH9116` | ARR (M) | `HAJM→HAAB` | `INBOUND` (`APP`) | `25R` / `7600` | Radio Failure (`7600`) + `degradedVoiceCoord: true`. |
| QA-18 | `ETH9117` | DEP (L) | `HAAB→ZZZX` | `PLANNED` (`DEL`) | `07L` / — | Light `C172` (L), non-RVSM, blank SID toggle, `adesUnknown` warning. |
| QA-29 | `ETH9129` | ARR (M) | `HADR→HAAB` | `LANDED` (`TWR`) | `25R` / `3617` | Domestic `DH8D` occupying `25R`; hands `VACATED → GND`. |
| QA-30 | `ETH9130` | ARR (H) | `LTFM→HAAB` | `TAXI_IN` (`GND`) | `07L` / `3620` | Cargo `B77L` freighter (`CARGO-1`); closes `PARKED`. |
| QA-31 | `ETH9131` | ARR (M) | `HRYR→HAAB` | `GO_AROUND` (`APP`) | `25R` / `3621` | Regional arrival re-sequenced `GO_AROUND → INBOUND`. |
| QA-32 | `ETH9132` | ARR (H) | `VABB→HAAB` | `DIVERTED` (`AREA`) | `07L` / `3622` | Diverted arrival (alt `HDAM`) transferred `AREA → EXTERNAL_ACC`. |
| QA-33 | `ETH9133` | ARR (H) | `LIRF→HAAB` | `INBOUND` (`APP`) | `25R` / `7500` | Unlawful Interference (`7500`) completing all 3 ICAO emergency codes. |
| QA-34 | `ETH9134` | DEP (H) | `HAAB→ZGGG` | `TO_ACC` (`AREA`) | `07L` / `4615` | `TO_ACC → EN_ROUTE` handover acceptance on Area. |
| QA-35 | `ETH9135` | DEP (M) | `HAAB→HABD` | `TAXI` (`GND`) | `25R` / — | Low-level (`F160` non-RVSM) domestic turboprop taxiing with stand/route. |
| QA-36 | `ETH9136` | DEP (H) | `HAAB→EBBR` | `RETURN_TO_STAND` (`GND`) | `07L` / `4616` | Cargo `B77L` (`CARGO-2`) re-cleared `RETURN_TO_STAND → START_UP`. |
| QA-37 | `ETH9137` | DEP (M) | `HAAB→HKMO` | `CLEARED` (`GND`) | `25R` / — | Regional `B38M` ready for pushback/start-up (stand `B05`). |
| QA-38 | `ETH9138` | DEP (H) | `HAAB→SBGR` | `AIRBORNE` (`APP`) | `25R` / `4617` | Ultra-long-haul `B789` climbing `AIRBORNE → DEPARTURE_CLIMB → TO_ACC`. |
| QA-39 | `ETH9139` | ARR (M) | `HAGN→HAAB` | `MISSED_APPROACH` (`APP`) | `07L` / `3623` | Holding in missed approach; offers both Re-Sequence & Divert (alt `HABD`). |
| QA-40 | `ETH9140` | LOC (L) | `HAAB→HAAB` | `PLANNED` (`TWR`) | `25R` / `0423` | Light Wake (`L`) VFR training circuit on `25R`; starts elapsed timer. |
| QA-41 | `ETH9141` | DEP (H) | `HAAB→DNMM` | `START_UP` (`GND`) | `25R` / — | Westbound (Blue) heavy departure in `START_UP` (stand `A03`). |
| QA-42 | `ETH9142` | DEP (M) | `HAAB→OMDB` | `TAXI` (`GND`) | `07L` / — | Eastbound (Yellow) departure taxiing via intersection `A2`. |
| QA-43 | `ETH9143` | DEP (H) | `HAAB→HKJK` | `HOLDING` (`TWR`) | `25R` / `4621` | Eastbound heavy holding short of `25R` (pos `B`); ready for line-up/coord. |
| QA-44 | `ETH9144` | DEP (M) | `HAAB→HADR` | `AIRBORNE` (`APP`) | `07L` / `4622` | Domestic non-RVSM `DH8D` (`F150`) airborne under Approach. |
| QA-45 | `ETH9145` | DEP (H) | `HAAB→KIAD` | `DEPARTURE_CLIMB` (`APP`) | `25R` / `4623` | Westbound heavy climbing (`F380`); ready for `APP → AREA` request board. |
| QA-46 | `ETH9146` | DEP (H) | `HAAB→LFPG` | `TO_ACC` (`AREA`) | `25R` / `4624` | Westbound heavy (`F390`) in `TO_ACC` under Area Control (`HSSS`). |
| QA-47 | `ETH9147` | DEP (H) | `HAAB→VABB` | `EN_ROUTE` (`AREA`) | `07L` / `4625` | Eastbound heavy (`F390`) en-route under Area Control (`MOGADISHU_TBD`). |
