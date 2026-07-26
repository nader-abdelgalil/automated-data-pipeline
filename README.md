# Automated Operations & Data Pipeline (v1.0)

## Overview
This repository contains a high-performance, automated ETL (Extract, Transform, Load) pipeline engineered for Google Workspace. Operating as a state-driven architecture, the system is controlled by the **Operations Automation Engine (v1.0)**, a Google Apps Script backend designed to ingest high-frequency operational data, validate inputs, debounce state fluctuations, and route audited metrics to a daily archive. The framework eliminates 100% of manual data maintenance, saves up to 30 hours of manual labor monthly per employee, and features concurrent execution locking, automated HTML executive reporting (with dynamic scale-to-attachment routing), and secure monthly and quarterly archiving sealed with cryptographic integrity verification.

---

## 🏗️ System Architecture & Data Flow
The architecture is split into a three-tier spreadsheet system coordinated via a hybrid framework of advanced native formulas and a dedicated backend script engine to enforce strict separation of concerns (SoC):

[External Systems / Manual Inputs]
                   │
                   ▼ (Manual & API Ingestion)
┌────────────────────────────────────────┐
│ 1. Operations Ingress & Registry       │   <-- Tier 1: Target Thresholds, 
└──────────────────┬─────────────────────┘       Calculations, & Static Configurations
                   │
                   ▼ (Static Configuration Flow)
┌────────────────────────────────────────┐
│ 2. Performance Hub & Leaderboard       │   <-- Tier 2: Links KPIs with HR IDs, 
└──────────────────┬─────────────────────┘       Computes rankings, & Renders Leaderboard
                   │
                   ▼ (Aggregated Metrics Flow)
┌────────────────────────────────────────┐
│ 3. Operations Ingestion & Validation   │   <-- Tier 3: Staging & Buffer Layer
└────────────────────────────────────────┘       Prepares clean dataset for the engine
                   ▲
                   │ (Automation, State Control, and Routing)
┌────────────────────────────────────────┐
│  ✦ Operations Automation Engine (v1.0) │   <-- Backend Script (Apps Script Container)
└────────────────────────────────────────┘

### 1. Operations Ingress & Registry (Tier 1)
*   **Purpose:** 
    *   Contains the initial baseline metrics, operational target thresholds, and core config rules.
*   **Capabilities:** 
    *   Accommodates manual inputs from supervisors and is structurally optimized for direct synchronization with external HRIS or CRM platforms.
*   **Logic:**
    *   Serves as the static configuration layer of the pipeline, providing the mathematical boundaries for all performance evaluations.

### 2. Performance Hub & Leaderboard (Tier 2)
*   **Purpose:** 
    *   Serves as the real-time data aggregation hub.
    *   Combines all active metric streams into a single source of analysis.
*   **Capabilities:**
    *   Dynamically maps key performance indicators (KPIs) directly to unique employee HR IDs.
    *   Renders an interactive, real-time leaderboard using conditional formatting to classify and highlight performance tiers.
*   **Logic:** 
    *   Uses dynamic reference formulas to extract and centralize configuration boundaries from Tier 1.
    *   Executes relational lookups to bind incoming operational performance inputs to HR master records.
    *   Recalculates ranking hierarchies instantly using native array formulas without requiring manual calculation.

### 3. Operations Ingestion & Validation (Tier 3)
*   **Purpose:** 
    *   Acts as the staging, transactional logging, and automation execution layer of the pipeline.
    *   Transforms stabilized data into operational reports and historical archives.
*   **Capabilities:**
    *   **Temporal Debouncing:** Buffers incoming data to isolate anomalies in `ErrorLogSheet` and verify stability inside `Stability_Buffer`.
    *   **Validated Fluctuation Tracking:** Records every verified performance update per HR ID throughout the month inside `Metrics_Cache` to monitor active operational variance.
    *   **Multi-Parameter Auditing:** Runs instant search queries via `Audit_Trail` to filter transaction history by HR ID or Name, ordered chronologically.
    *   **State-at-Time Reporting:** Aggregates end-of-day performance states inside `Daily_Snapshot` to generate and dispatch the daily executive email report.
*   **Logic:**
    *   Moves stabilized records from `Live_Data` to `Metrics_Cache` once they exceed the stability time within `Stability_Buffer`.
    *   Runs dynamic queries in `Audit_Trail` by sorting matching results hierarchically by HR ID and Timestamp.
    *   Extracts the latest transaction state for each HR ID daily at 23:50, writing it to `Daily_Snapshot` for the HTML report trigger.
    *   Dispatches inline HTML body if records are <= 50, or automatically attaches a formatted `.xls` file if records exceed 50 to prevent email clipping.
    *   Executes automated maintenance routines: archives and clears `Metrics_Cache` monthly, and `Daily_Snapshot` quarterly, sealing each export with a SHA-256 cryptographic signature.

---

## ⚙️ Key Features of Operations Automation Engine (v1.0)

### 1. Concurrency Control & State Debouncing
*   Utilizes the `LockService` API with a strict 60,000ms wait threshold to block concurrent execution collisions during overlapping cloud updates.
*   Monitors specific data changes selectively under designated column indexes (`WATCHED_INDEXES = [0, 8, 12, 18, 22]`) to eliminate execution overhead.
*   Evaluates the elapsed idle time of buffered records against the programmatic threshold (`STABILITY_TIME_MS = 10 * 60 * 1000`), executing the database commit routine only when the record's delta since the last modification exceeds this limit.

### 2. Guardrails & Validation Logic
*   Enforces strict structural integrity checks; if the source grid dimensions fall below minimum parameters (`MIN_ROWS = 2` and `MIN_COLS = 26`), execution is gracefully terminated immediately to prevent partial data ingestion.
*   Flags non-compliant row records with specific error codes (such as `INVALID_HRID` or `INVALID_DATA`) and isolates them without halting the main execution pipeline.
*   Diverts flagged anomalies directly into `ErrorLogSheet` alongside execution timestamps and diagnostic failure logs, ensuring the engine successfully processes all remaining valid data blocks.

### 3. Dynamic Executive Reporting & Routing
*   Aggregates operational averages daily to dispatch a clean, styled HTML report directly to stakeholders.
*   Bypasses inline HTML rendering if snapshot volume exceeds 50 rows to prevent email interface clipping.
*   Converts the compiled dataset into a standardized HTML-based Excel MIME stream (`.xls`) when limits are exceeded; this preserves CSS and conditional formatting for seamless viewing.

### 4. Tamper-Proof Archiving & Cryptographic Signing
*   Executes automated monthly and quarterly lifecycle maintenance, exporting active data ranges as secure CSV blobs using OAuth tokens via `UrlFetchApp`, then clearing the source sheets to reset operational capacity.
*   Generates a `SHA-256` cryptographic signature for each archived payload to establish an immutable verification baseline.
*   Dispatches an automated email containing the Archive Manifest (file name, row counts, scope, and checksum) to serve as verified historical data.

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
    TO: "admin@example.com",     // Target enterprise routing (Replace with actual recipient)
    CC: "manager.cc@example.com", 
    BCC: "audit.bcc@example.com" 
};
```

---

### 🚀 Execution & Trigger Deployments

The engine features a self-managing trigger lifecycle, eliminating the need for manual configuration in the Google Apps Script dashboard. Executing the `deploySystemTriggers()` setup function once programmatically registers the following automated schedules:

*   **15-Minute Sync Intervals:** Executes `updateDataCache()` to monitor `WATCHED_INDEXES` and process incoming operational metrics.
*   **End-of-Day Dispatch (Daily at 23:50):** Commits the final daily performance snapshots, generates the formatted HTML tables, and routes the report.
*   **Monthly & Quarterly Maintenance (1st of Period at 01:00 AM / 02:00 AM):** Launches the archiving pipeline to export active data ranges as secure CSV blobs, signs them with `SHA-256` checksums, and clears the source sheets.

---

## 🚀 System Scalability & Future Roadmap (v2.0)

### Current Architecture Constraints (v1.0)
The current architecture is optimized for standard enterprise workflows, utilizing an inline buffer validation loop and a single-row overwrite schema to guarantee data deduplication. However, under extreme high-frequency live data streams (e.g., concurrent source updates under 3 minutes combined with Google V8 Engine Trigger Jitter), the state machine may experience cloud server processing latencies, potentially leading to race conditions.

### Planned v2.0 Refactoring & Upgrades
*   **Decouple Ingestion & Committal:** Isolate the real-time ingestion engine from the batch committal framework to eliminate execution bottlenecks and prevent overlapping execution collisions.
*   **Implement an Append-Only Event Queue:** Transition the stability buffer to an append-only transaction architecture, eliminating destructive overwrite commands to achieve absolute resilience.
*   **Secure Environment Storage (`PropertiesService`):** Migrate sensitive routing configurations (such as `EMAIL_CONFIG`) and access credentials out of the codebase and into Google Apps Script's encrypted Script Properties.
*   **Deploy Dynamic Control Flags:** Develop a lightweight web UI or spreadsheet admin panel to toggle system runtime controls dynamically without opening the Google Apps Script editor.

---
**System Owner:** Nader Abdelgalil