# Automated Data Pipeline
![Version](https://img.shields.io/badge/version-1.0.0-blue)

## Overview
This repository contains a high-performance, automated ETL (Extract, Transform, Load) pipeline engineered for Google Workspace. Operating as a state-driven architecture, the system is controlled by the **Operations Automation Engine (v1.0.0)**, a Google Apps Script backend designed to ingest high-frequency operational data, validate inputs, debounce state fluctuations, and route audited metrics to a daily archive. The framework eliminates manual data aggregation and archival, saves up to 30 hours of manual labor monthly per employee, and features concurrent execution locking, automated HTML executive reporting (with dynamic scale-to-attachment routing), and secure monthly and quarterly archiving with SHA-256 cryptographic checksums.

---

## 📁 Directory Structure

```text
automated-data-pipeline/
├── data/
│   ├── tier1_operations_registry/
│   │   ├── HC.csv
│   │   ├── LOB_AAA.csv
│   │   ├── MTD_QA.csv
│   │   ├── MTD_CSAT.csv
│   │   ├── MTD_ETA.csv
│   │   └── MTD_AHT.csv
│   ├── tier2_performance_hub/
│   │   ├── Ref_LOB_AAA.csv
│   │   ├── Ref_QA.csv
│   │   ├── Ref_CSAT.csv
│   │   ├── Ref_ETA.csv
│   │   ├── Ref_AHT.csv
│   │   ├── Data_Hub.csv
│   │   └── Leaderboard.csv
│   └── tier3_operations_staging/
│       ├── Live_Data.csv
│       ├── Error_Log.csv
│       ├── Stability_Buffer.csv
│       ├── Metrics_Cache.csv
│       ├── Daily_Snapshot.csv
│       └── Audit_Trail.csv
├── .clasp.json.sample
├── .gitignore
├── appsscript.json
├── Code.js
├── LICENSE
└── README.md
```

---

## 🏗️ System Architecture & Data Flow
The architecture is split into a three-tier spreadsheet system coordinated via a hybrid framework of advanced native formulas and a dedicated backend script engine to enforce strict separation of concerns (SoC).

```text
[External Systems / Manual Inputs]
                   │
                   ▼ (Manual & API Ingestion)
┌────────────────────────────────────────┐
│ 1. Operations Registry                 │   <-- Tier 1: Target Thresholds, 
└──────────────────┬─────────────────────┘       Calculations, & Static Configurations
                   │
                   ▼ (Static Configuration Flow)
┌────────────────────────────────────────┐
│ 2. Performance Hub                     │   <-- Tier 2: Links KPIs with HR IDs, 
└──────────────────┬─────────────────────┘       Computes rankings, & Renders Leaderboard
                   │
                   ▼ (Aggregated Metrics Flow)
┌────────────────────────────────────────┐       ┌──────────────────────────────────────────┐
│ 3. Operations Staging                  │◄─────►│ ✦ Operations Automation Engine (v1.0.0)  │
└────────────────────────────────────────┘       └──────────────────────────────────────────┘
  (Tier 3: Staging & Buffer Layer)                 (Lateral Automation & State Controller)
  Prepares clean dataset for the engine            Executes Debouncing, Routing, & Archiving
```

### Tier 1: Operations Registry
* **Role:** Master Data Ingestion & Target Boundary Layer.
* **Key Tabs:**
  * `HC` - Master headcount roster (Single source of truth for HR IDs).
  * `MTD_QA` / `MTD_CSAT` / `MTD_ETA` / `MTD_AHT` - Performance target tracking sheets executing `ARRAYFORMULA()` and automated status evaluation (`Achieved` / `Not Achieved`).
* **Schema Samples:** [`data/tier1_operations_registry/`](./data/tier1_operations_registry/)

---

### Tier 2: Performance Hub
* **Role:** Central Data Mirroring, KPI Aggregation, & Weighted Ranking Engine.
* **Key Tabs:**
  * `Ref_LOB_AAA` to `Ref_AHT` - Data mirroring layer pulling dynamically from Tier 1 via `IMPORTRANGE()`.
  * `Data_Hub` - Central computation engine unifying metrics via `XLOOKUP()`, computing weighted multi-parameter performance scores via `LET()` formulas, and ranking HR IDs with `RANK.EQ()`.
  * `Leaderboard` - Dynamic display view filtering top performers per team lead using `REGEXMATCH()` and conditional formatting.
* **Schema Samples:** [`data/tier2_performance_hub/`](./data/tier2_performance_hub/)

---

### Tier 3: Operations Staging (Apps Script Engine Container)
* **Role:** Transactional Staging, Temporal Debouncing, and Automation Execution.
* **Key Tabs:**
  * `Live_Data` - Active ingestion target for raw performance strings.
  * `Stability_Buffer` - Holds concatenated KPI signals (`SignalValue`) with `SENT`, `PENDING`, or `INVALID` states to enforce temporal stability debouncing.
  * `Error_Log` - Non-blocking exception quarantine layer.
  * `Metrics_Cache` - Active state storage for verified transactional updates.
  * `Daily_Snapshot` - Committal layer for daily end-of-day HTML report dispatches.
  * `Audit_Trail` - Chronological search engine filtered by HR ID and Timestamp.
* **Schema Samples:** [`data/tier3_operations_staging/`](./data/tier3_operations_staging/)

---

## ⚙️ Key Features of Operations Automation Engine (v1.0.0)

### 1. Concurrency Control & State Debouncing
* Utilizes the `LockService` API via strict script-level isolation `getScriptLock()` with a 60,000ms wait threshold to block concurrent execution collisions during overlapping cloud updates.
* Monitors specific data changes selectively under designated column indexes (`WATCHED_INDEXES = [0, 8, 12, 18, 22]`) to eliminate execution overhead.
* Evaluates the elapsed idle time of buffered records against the programmatic threshold (`STABILITY_TIME_MS = 10 * 60 * 1000`), executing the database commit routine only when the record's delta since the last modification exceeds this limit.

### 2. Guardrails & Validation Logic
* Enforces strict structural integrity checks; if the source grid dimensions fall below minimum parameters (`MIN_ROWS = 2` and `MIN_COLS = 26`), execution is gracefully terminated immediately to prevent partial data ingestion.
* Flags non-compliant row records with specific error codes (such as `INVALID_HRID` or `INVALID_DATA`) and isolates them without halting the main execution pipeline.
* Diverts flagged anomalies directly into `Error_Log` alongside execution timestamps and diagnostic failure logs, ensuring the engine successfully processes all remaining valid data blocks.

### 3. Dynamic Executive Reporting & Routing
* Aggregates operational averages daily to dispatch a clean, styled HTML report directly to stakeholders.
* Bypasses inline HTML rendering if snapshot volume exceeds 50 rows to prevent email interface clipping.
* Converts the compiled dataset into a styled HTML-based Excel stream (`.xls`) when limits are exceeded, circumventing cloud-based email client CSS stripping while preserving conditional formatting for seamless viewing.

### 4. Tamper-Evident Archiving & Cryptographic Hashing
* Executes automated monthly and quarterly lifecycle maintenance, exporting active data ranges as secure CSV blobs using OAuth tokens via `UrlFetchApp`, then clearing source sheets to reset operational capacity.
* Generates a `SHA-256` checksum for each archived payload to establish an immutable verification baseline.
* Dispatches an automated email containing the Archive Manifest (file name, row counts, scope, and checksum) to serve as verified historical audit data.

---

## 🛠️ Deployment & Configuration

### Local Setup & Deployment
1. Clone the repository.
2. Create your own Google Apps Script project using `clasp create` or copy `.clasp.json.sample` to `.clasp.json` and insert your own `scriptId`.
3. Run `clasp push` to deploy code to your Apps Script environment.

---

### Global System Configuration
Primary execution parameters are located at the top of the codebase to allow rapid environmental adaptation without altering core logic:

```javascript
// ==========================================
// SYSTEM CONFIGURATION & ENVIRONMENT FLAGS
// ==========================================

const SYSTEM_CONTROLS = {
    ENABLE_TRIGGERS: 1,             // Toggles execution of time-based triggers
    ENABLE_MONTHLY_ARCHIVE: 1,      // Toggles monthly archiving and purging for Metrics_Cache
    ENABLE_QUARTERLY_ARCHIVE: 1     // Toggles quarterly archiving and purging for Daily_Snapshot
};

const EMAIL_CONFIG = {
    TO: "admin@example.com",       // Target enterprise routing (Replace with actual recipient)
    CC: "manager.cc@example.com", 
    BCC: "audit.bcc@example.com" 
};
```

---

### Execution & Trigger Deployments

The engine features a self-managing trigger lifecycle, eliminating the need for manual configuration in the Google Apps Script dashboard. Executing the `deploySystemTriggers()` setup function once programmatically registers the following automated schedules:

* **15-Minute Sync Intervals:** Executes `updateDataCache()` to monitor `WATCHED_INDEXES` and process incoming operational metrics.
* **End-of-Day Dispatch (Daily at 23:50):** Commits the final daily performance snapshots, generates the formatted HTML tables, and routes the report.
* **Monthly & Quarterly Maintenance (1st of Period at 01:00 AM / 02:00 AM):** Launches the archiving pipeline to export active data ranges as secure CSV blobs, generates `SHA-256` checksums for verification, and clears the source sheets.

---

> ⚠️ **Structural Dependency Note:** The validation logic `MIN_COLS` and execution listeners `WATCHED_INDEXES` are bound directly to the column layout of the source sheets. Any planned structural alterations—such as inserting, deleting, or reordering columns—must be mirrored by updating these software constants to prevent unexpected pipeline halting.

---

## 🚀 System Scalability & Future Roadmap (v2.0.0)

### Current Architecture Constraints (v1.0.0)
The current architecture is optimized for standard enterprise workflows, utilizing an inline buffer validation loop and a single-row overwrite schema to guarantee data deduplication. However, under extreme high-frequency live data streams (e.g., concurrent source updates under 3 minutes combined with Google V8 Engine Trigger Jitter), the state machine may experience cloud server processing latencies, potentially leading to race conditions.

### Planned v2.0 Refactoring & Upgrades
* **Decouple Ingestion & Committal:** Isolate the real-time ingestion engine from the batch committal framework to eliminate execution bottlenecks and prevent overlapping execution collisions.
* **Implement an Append-Only Event Queue:** Transition the stability buffer to an append-only transaction architecture, eliminating destructive overwrite commands to achieve absolute resilience.
* **Secure Environment Storage (`PropertiesService`):** Migrate sensitive routing configurations (such as `EMAIL_CONFIG`) and access credentials out of the codebase and into Google Apps Script's secure Script Properties.
* **Deploy Dynamic Control Flags:** Develop a lightweight web UI or spreadsheet admin panel to toggle system runtime controls dynamically without opening the Google Apps Script editor.

---

## 📄 License

Distributed under the MIT License. See [`LICENSE`](./LICENSE) for more information.

---

> **System Owner:** Nader Abdelgalil