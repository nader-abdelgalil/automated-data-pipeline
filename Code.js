/**
 * =========================================================================
 * UNIFIED CONFIGURATION & SYSTEM CONSTANTS
 * =========================================================================
 * @fileoverview System configuration variables and schema mappings for the 
 * Google Apps Script automation and data auditing system.
 */

// --- System Execution Flags (0 = OFF | 1 = ON) ---
const SYSTEM_CONTROLS = {
    ENABLE_TRIGGERS: 1,             // Toggles execution of time-based triggers
    ENABLE_MONTHLY_ARCHIVE: 1,      // Toggles monthly archiving and purging for Metrics_Cache
    ENABLE_QUARTERLY_ARCHIVE: 1     // Toggles quarterly archiving and purging for Daily_Snapshot
};

// --- Core Sheet Identifiers ---
const DATA_SHEET        = "Live_Data";            // Source sheet containing real-time operational entries
const BUFFER_SHEET      = "Stability_Buffer";     // Temporary storage sheet to verify record stability before migration
const CACHE_SHEET       = "Metrics_Cache";        // Destination sheet for verified data
const ERROR_SHEET       = "Error_Log";            // Log sheet capturing corrupted or invalid data entries
const SNAPSHOT_SHEET    = "Daily_Snapshot";       // Destination sheet for daily deduplicated records

// --- Sheet Dimension Constraints ---
const MIN_ROWS          = 2;      // Minimum required rows to initiate processing
const MIN_COLS          = 26;     // Minimum required columns to initiate processing
const BUFFER_COLS       = 4;      // Total columns allocated for the Stability_Buffer schema
const START_ROW         = 3;      // Data region starting row (excluding headers)

// --- Data Stability Validation ---
const WATCHED_INDEXES   = [0, 8, 12, 18, 22];     // Monitored columns for stability checking and Signal Value generation
const STABILITY_TIME_MS = 10 * 60 * 1000;         // Time threshold (in milliseconds) required before moving buffered data to Metrics_Cache

// --- Stability Buffer Column Schema ---
const BUF_COL = { 
    TIME: 0,    // Timestamp
    ID: 1,      // Unique Identifier
    SIG: 2,     // Signal Value
    STATUS: 3   // Execution status
};

// --- Daily Snapshot Column Mapping ---
const SNAP_IDX = { 
    QA: 9, QA_ST: 10,        // Quality Assurance score and status
    CSAT: 13, CSAT_ST: 14,   // Customer Satisfaction score and status
    ETA: 19, ETA_ST: 20,     // Estimated Time of Arrival and status
    AHT: 23, AHT_ST: 24,     // Average Handling Time and status
    RANK: 26                 // Final performance rank
};

// --- Email Notification Settings  ---
const EMAIL_CONFIG = {
    TO: "",     // Primary recipient (comma-separated string)
    CC: "",     // Secondary recipients (comma-separated string)
    BCC: ""     // Hidden recipients (comma-separated string)
};

/**
 * =========================================================================
 * SYSTEM TRIGGER DEPLOYMENT
 * =========================================================================
 */

/**
 * Deploys time-based triggers for the project after clearing existing ones.
 * Verifies system controls and instantiates required recurrent schedules.
 * 
 * @returns {boolean} True if all triggers are successfully deployed; otherwise, false.
 */
function deploySystemTriggers() {
    try {
        // Clear all pre-existing project triggers to prevent duplication
        const existingTriggers = ScriptApp.getProjectTriggers();
        existingTriggers.forEach(trigger => ScriptApp.deleteTrigger(trigger));

        // Safety check: Exit if trigger deployment is deactivated
        if (SYSTEM_CONTROLS.ENABLE_TRIGGERS === 0) {
            console.warn("Notice: Trigger deployment is disabled via SYSTEM_CONTROLS.");
            return false;
        }

        // 15-Minute recurrent trigger for data cache synchronization
        ScriptApp.newTrigger("updateDataCache")
                 .timeBased()
                 .everyMinutes(15)
                 .create();

        // Daily trigger for end of day snapshot and reporting at 23:50
        ScriptApp.newTrigger("executeEndOfDayRoutine")
                 .timeBased()
                 .everyDays(1)
                 .atHour(23)
                 .nearMinute(50)
                 .create();

        // Monthly trigger for metrics archive (Runs on the 1st day of each month at 01:00 AM)
        ScriptApp.newTrigger("processMonthlyArchive")
                 .timeBased()
                 .onMonthDay(1)
                 .atHour(1)
                 .create();

        // Quarterly trigger hook (Runs on the 1st day of each month at 02:00 AM)
        ScriptApp.newTrigger("quarterlyHook")
                 .timeBased()
                 .onMonthDay(1)
                 .atHour(2)
                 .create();
                 
        console.log("Success: All system time-based triggers deployed into production.");
        return true;

    } catch (error) {
        console.error(`Critical Failure in deploySystemTriggers: ` + error.message);
        return false;
    }
}

/**
 * =========================================================================
 * QUARTERLY ARCHIVE TRIGGER
 * =========================================================================
 */

/**
 * Conditional trigger that executes the quarterly archive only on fiscal milestones.
 * Checks if the current month matches the quarter start intervals (Jan, Apr, Jul, Oct).
 * 
 * @returns {boolean} True if the archive is triggered and succeeds; otherwise, false.
 */
function quarterlyHook() {
    try {
        const month = new Date().getMonth();
        
        // Target months: January (0), April (3), July (6), October (9)
        if (month % 3 === 0) {
            return processQuarterlyArchive();
        }
        
        return false;

    } catch (error) {
        console.error(`Critical Failure in quarterlyHook: ` + error.message);
        return false;
    }
}

/**
 * =========================================================================
 * DAILY REPORT ROUTINE CONTROLLER
 * =========================================================================
 */

/**
 * Orchestrates the end-of-day routine.
 * Verifies execution controls, executes the daily snapshot, and 
 * dispatches the performance report upon a successful snapshot commit.
 *
 * @returns {boolean} True if both snapshot and email dispatch succeed; otherwise, false.
 */
function executeEndOfDayRoutine() {
    try {
        // Safety check: Exit if automated triggers are deactivated
        if (SYSTEM_CONTROLS.ENABLE_TRIGGERS === 0) {
            console.warn("Execution Stopped: Triggers are disabled via SYSTEM_CONTROLS.");
            return false;
        }
        
        // Step 1: Execute historical data snapshot
        const isSnapshotSuccessful = takeDailySnapshot();
        if (!isSnapshotSuccessful) {
            console.warn("Failure: Snapshot execution failed or returned no data.");
            return false;
        }
        
        // Step 2: Trigger email dispatch only if the snapshot operation succeeds
        const isEmailSuccessful = sendDailyEmailReport();
        if (!isEmailSuccessful) {
            console.warn("Failure: Email report dispatch failed.");
            return false;
        }
        
        console.log("Success: End-of-day operations completed successfully.");
        return true;
        
    } catch (e) {
        console.error("Critical Failure: Operational controller failed execution. Context: " + e.message);
        return false;
    }
}

/**
 * =========================================================================
 * CORE BUFFER AND CACHE PROCESSING
 * =========================================================================
 */

/**
 * Processes source data updates, evaluates record stability thresholds, 
 * and logs structural anomalies to the error registry.
 *
 * @returns {boolean} True if the tracking states and entries are written successfully.
 * @throws {Error} If required sheets are missing or data dimensions violate criteria.
 */
function updateDataCache() {
  const lock = LockService.getScriptLock();
  const now = new Date();
  const nowTime = now.getTime();
  const timestampStr = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss"); 

  try { 
    lock.waitLock(60000); 
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sourceSheet = ss.getSheetByName(DATA_SHEET);
    
    if (!sourceSheet) {
        throw new Error("Sheet '" + DATA_SHEET + "' not found.");
    }

    if (sourceSheet.getLastRow() === 0) {
        throw new Error("Validation Failed: Sheet '" + DATA_SHEET + "' exists but contains no data.");
    }
    
    const cacheSheet  = ensureSheetExists(ss, CACHE_SHEET);
    const bufferSheet = ensureSheetExists(ss, BUFFER_SHEET);
    const errorSheet  = ensureSheetExists(ss, ERROR_SHEET);
    
    // Hide background processing sheets from user view
    [cacheSheet, bufferSheet, errorSheet].forEach(sheet => { if (!sheet.isSheetHidden()) sheet.hideSheet(); });
    
    // Determine source sheet row and column dimensions
    const lastCol = sourceSheet.getLastColumn();
    const dataRange = sourceSheet.getRange(1,1,sourceSheet.getLastRow(),lastCol).getDisplayValues();
    const lastRow = getLastActiveRowIndex(dataRange);
    let cacheLastRow = cacheSheet.getLastRow();
    let bufferLastRow = bufferSheet.getLastRow();
    let errorLastRow = errorSheet.getLastRow();

    if (lastRow <= MIN_ROWS || lastCol < MIN_COLS) 
        throw new Error("Validation Failed: Data constraints not met.");
    
    const sourceHeaders = sourceSheet.getRange(1, 1, 2, lastCol).getValues();

    // Initialize sheet schemas and headers
    if (cacheLastRow === 0) {
        cacheSheet.getRange(1, 1, 2, lastCol + 1).setValues([["", ...sourceHeaders[0]], ["Timestamp", ...sourceHeaders[1]]]);
        cacheLastRow = 2;
    }

    if (bufferLastRow === 0) { 
        bufferSheet.getRange(1, 1, 1, BUFFER_COLS).setValues([["Timestamp", "Identifier", "SignalValue", "Status"]]);
        bufferLastRow = 1; 
    }

    if (errorLastRow === 0) {
        errorSheet.getRange(1, 1, 2, lastCol + 2).setValues([["", ...sourceHeaders[0], ""], ["Timestamp", ...sourceHeaders[1], "Logs"]]);
        errorLastRow = 2; 
    }

    const sourceDisplayValues = sourceSheet.getRange(START_ROW, 1, lastRow - (START_ROW - 1), lastCol).getDisplayValues();
    const bufferDataMap = {};
    
    // Map existing buffer records by ID for fast lookup
    if (bufferLastRow >= 2) {
        const bVals = bufferSheet.getRange(2, 1, bufferLastRow - 1, BUFFER_COLS).getValues();
        bVals.forEach(row => {
            const hrid = String(row[BUF_COL.ID]).trim();
            if (hrid) bufferDataMap[hrid] = { sig: row[BUF_COL.SIG], time: row[BUF_COL.TIME], status: row[BUF_COL.STATUS] };
        });
    }

    const newBufferToSave = []; 
    const rowsToAppend    = [];
    const errorEntries    = [];
    
    // Loop through live data rows to validate structure and evaluate stability
    sourceDisplayValues.forEach(rawRow => {
        // Convert the row identifier (HRID) into a standardized trimmed string
        let HRID = (rawRow[0] !== undefined && rawRow[0] !== null) ? String(rawRow[0]).trim() : "";
        const saved = bufferDataMap[HRID] || { sig: "", time: nowTime, status: "PENDING" };

        // Validate data and structural integrity
        let errType = null;
        if (HRID === "" || HRID.includes("-") || HRID.includes("#")) {
            errType = "INVALID_HRID";
        } else {
            const isCorrupted = WATCHED_INDEXES.some(idx => {
                const val = (rawRow[idx] !== undefined && rawRow[idx] !== null) ? String(rawRow[idx]).trim() : "";
                return (val === "" || val.includes("#") || val.includes("-"));
            });
            if (isCorrupted) errType = "INVALID_DATA";
        }

        if (errType) {
            // Log unique errors and flag identity state as invalid
            if (saved.status !== "INVALID" || saved.sig !== errType) {
                errorEntries.push([timestampStr, ...rawRow, "Error: " + errType]);
            }
            
            const row = new Array(BUFFER_COLS);
            row[BUF_COL.TIME]   = nowTime; 
            row[BUF_COL.ID]     = HRID; 
            row[BUF_COL.SIG]    = errType; 
            row[BUF_COL.STATUS] = "INVALID"; 
            
            newBufferToSave.push(row);
            return;
        }
        
        // Compute data Signal Value and check stability duration (Debounce logic)
        const watchedValues = WATCHED_INDEXES.map(idx => String(rawRow[idx]).trim());
        const currentSig = watchedValues.join("|");
        
        if (currentSig === saved.sig && saved.sig !== "") {
            if (saved.status === "SENT") {
                // Record already processed and migrated; retain SENT state
                const row           = new Array(BUFFER_COLS);
                row[BUF_COL.TIME]   = saved.time;
                row[BUF_COL.ID]     = HRID;
                row[BUF_COL.SIG]    = saved.sig;
                row[BUF_COL.STATUS] = "SENT";
                newBufferToSave.push(row);
                
            } else if ((nowTime - saved.time) >= STABILITY_TIME_MS) {
                // Stability threshold passed; queue for cache migration and mark as SENT
                rowsToAppend.push([timestampStr, ...rawRow.map(c => String(c).trim() === "" ? "--" : c)]);
                const row           = new Array(BUFFER_COLS);
                row[BUF_COL.TIME]   = saved.time; 
                row[BUF_COL.ID]     = HRID; 
                row[BUF_COL.SIG]    = currentSig; 
                row[BUF_COL.STATUS] = "SENT";
                newBufferToSave.push(row);
                
            } else {
                // Data matches but duration is below threshold; maintain PENDING state
                const row = new Array(BUFFER_COLS);
                row[BUF_COL.TIME]   = saved.time; 
                row[BUF_COL.ID]     = HRID; 
                row[BUF_COL.SIG]    = saved.sig; 
                row[BUF_COL.STATUS] = "PENDING";
                newBufferToSave.push(row);
            }
            
        } else {
            // New entry or data modification detected; initialize state and reset timer
            const row = new Array(BUFFER_COLS);
            row[BUF_COL.TIME]       = nowTime; 
            row[BUF_COL.ID]         = HRID; 
            row[BUF_COL.SIG]        = currentSig; 
            row[BUF_COL.STATUS]     = "PENDING";
            newBufferToSave.push(row);
        }
        
    }); 

    // Write finalized changes to target sheets
    if (rowsToAppend.length > 0) {
        ensureRowsExist(cacheSheet, cacheLastRow + 1, rowsToAppend.length);
        cacheSheet.getRange(cacheLastRow + 1, 1, rowsToAppend.length, rowsToAppend[0].length).setValues(rowsToAppend);
    }
    
    if (errorEntries.length > 0) {
        ensureRowsExist(errorSheet, errorLastRow + 1, errorEntries.length);
        errorSheet.getRange(errorLastRow + 1, 1, errorEntries.length, errorEntries[0].length).setValues(errorEntries);
    }
    
    if (newBufferToSave.length > 0) {
        bufferSheet.getRange(2, 1, newBufferToSave.length, BUFFER_COLS).setValues(newBufferToSave);
        
        // Clear remaining old rows below the newly written data
        if (bufferLastRow > (1 + newBufferToSave.length)) {
            bufferSheet.getRange(newBufferToSave.length + 2, 1, bufferLastRow - (1 + newBufferToSave.length), BUFFER_COLS).clearContent();
        }
    }
    
    console.log(
      `[Cache Update Success] Cached Rows Appended: ${rowsToAppend.length} | ` +
      `Errors Logged: ${errorEntries.length} | ` +
      `Active Buffer Payload: ${newBufferToSave.length}`
    );
    return true;
  } catch (e) { 
      console.error("Error in updateDataCache: " + e.message); 
      throw e; 
  } finally { 
      lock.releaseLock(); 
  }
}

/**
 * =========================================================================
 * MONTHLY ARCHIVE PROCESS
 * =========================================================================
 */

/**
 * Executes the monthly archive and cleanup process for the metrics cache.
 * Verifies system controls, generates the dated filename, and triggers the export.
 * 
 * @returns {boolean} True if the monthly archive operation succeeds; otherwise, false.
 */
function processMonthlyArchive() {
    try {
        // Safety check: Exit if monthly archive trigger is deactivated
        if (SYSTEM_CONTROLS.ENABLE_MONTHLY_ARCHIVE === 0) {
            console.warn("Notice: Monthly archive is disabled via SYSTEM_CONTROLS.");
            return false;
        }
        
        const dateStr  = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM");
        const fileName = `Metrics_Cache_${dateStr}`;
        
        // Execute export and verify dependency execution status
        const isArchiveSuccessful = exportAndClearSheet("Metrics_Cache", "MONTHLY", fileName, BUFFER_SHEET);
        if (!isArchiveSuccessful) {
            return false;
        }
        
        console.log(`Success: Monthly archive completed for [Metrics_Cache] (${dateStr}).`);
        return true;
        
    } catch (error) {
        console.error(`Critical Failure in processMonthlyArchive: ` + error.message);
        return false;
    }
}

/**
 * =========================================================================
 * QUARTERLY ARCHIVE PROCESS
 * =========================================================================
 */

/**
 * Executes the quarterly archive and cleanup process for the daily snapshot.
 * Verifies system controls, generates the quarter identifier, and triggers the export.
 * 
 * @returns {boolean} True if the quarterly archive operation succeeds; otherwise, false.
 */
function processQuarterlyArchive() {
    try {
        // Safety check: Exit if quarterly archive trigger is deactivated
        if (SYSTEM_CONTROLS.ENABLE_QUARTERLY_ARCHIVE === 0) {
            console.warn("Notice: Quarterly archive is disabled via SYSTEM_CONTROLS.");
            return false;
        }
        
        const d = new Date();
        const quarter    = Math.floor((d.getMonth() / 3)) + 1;
        const year       = d.getFullYear();
        const identifier = `Q${quarter}_${year}`;
        const fileName   = `Daily_Snapshot_${identifier}`;
        
        // Execute export and verify dependency execution status
        const isArchiveSuccessful = exportAndClearSheet("Daily_Snapshot", "QUARTERLY", fileName, null);
        if (!isArchiveSuccessful) {
            return false;
        }
        
        console.log(`Success: Quarterly archive completed for [Daily_Snapshot] (${identifier}).`);
        return true;

    } catch (error) {
        console.error(`Critical Failure in processQuarterlyArchive: ` + error.message);
        return false;
    }
}

/**
 * =========================================================================
 * DAILY SNAPSHOT AGGREGATION
 * =========================================================================
 */

/**
 * Processes today's cached data, then records the final daily state into 
 * the historical snapshot registry.
 *
 * @returns {boolean} False if the cache sheet is missing or empty; otherwise true.
 * @throws {Error} If execution fails during sheet operations or data writes.
 */
function takeDailySnapshot() {
    const lock         = LockService.getScriptLock();
    const now          = new Date();
    const todayDate    = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM-dd");
    const timestampStr = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss");

    try {
        lock.waitLock(60000);        
        const ss         = SpreadsheetApp.getActiveSpreadsheet();
        const cacheSheet = ss.getSheetByName(CACHE_SHEET);

        if (!cacheSheet) {
             console.warn(`Snapshot Aborted: Target cache sheet "${CACHE_SHEET}" does not exist.`);
             return false;
        }
        
        // Determine cache sheet row and column dimensions  
        const cacheDataRange = cacheSheet.getDataRange().getDisplayValues();
        const cacheLastRow   = getLastActiveRowIndex(cacheDataRange);
        const cacheLastCol   = cacheSheet.getLastColumn();

        if (cacheLastRow <= MIN_ROWS) {
            console.warn(`Snapshot Aborted: Cache contains no actionable data records.`);
            return false;
        }
        
        const snapshotSheet = ensureSheetExists(ss, SNAPSHOT_SHEET);
        let snapshotLastRow = snapshotSheet.getLastRow();
        
        // Initialize sheet schemas and headers        
        if (snapshotLastRow === 0) {
            const cacheHeaders = cacheSheet.getRange(1, 2, 2, cacheLastCol - 1).getValues();
            snapshotSheet.getRange(1, 1, 2, cacheLastCol).setValues([["", ...cacheHeaders[0]], ["Timestamp", ...cacheHeaders[1]]]);
            snapshotLastRow = 2; 
        }
        
        // Remove today's existing snapshot records to prevent duplication on script re-run
        const snapshotDisplayRange = snapshotSheet.getDataRange().getDisplayValues();
        if (snapshotLastRow > MIN_ROWS) {
            const historicalData = snapshotDisplayRange.slice(2, snapshotLastRow).filter(row => !String(row[0]).trim().startsWith(todayDate));
            const maxRowsInSheet = snapshotSheet.getLastRow();
            
            if (maxRowsInSheet > MIN_ROWS) {
                snapshotSheet.getRange(START_ROW, 1, maxRowsInSheet - MIN_ROWS, snapshotSheet.getLastColumn()).clearContent();
            }
            if (historicalData.length > 0) {
                snapshotSheet.getRange(START_ROW, 1, historicalData.length, historicalData[0].length).setValues(historicalData);
            }
        }

        // Filter today's cache records and retain only the latest state per HRID
        const cacheDisplayValues = cacheSheet.getRange(START_ROW, 1, cacheLastRow - (START_ROW - 1), cacheLastCol).getDisplayValues();
        const latestDataMap      = new Map();
        
        cacheDisplayValues.forEach(row => {
            const recordDate = row[0] ? String(row[0]).trim() : ""; 
            const HRID       = row[1] ? String(row[1]).trim() : "";       
            if (recordDate.startsWith(todayDate) && HRID && HRID !== "-") {
                latestDataMap.set(HRID, row.slice(1));
            }
        });

        // Append finalized unique daily records to the Snapshot sheet
        if (latestDataMap.size > 0) {
            const rowsToAppend = [];
            latestDataMap.forEach(dataRow => rowsToAppend.push([timestampStr, ...dataRow]));

            const updatedSnapshotData  = snapshotSheet.getDataRange().getDisplayValues();
            const finalSnapshotLastRow = getLastActiveRowIndex(updatedSnapshotData);
            let targetRow              = finalSnapshotLastRow + 1;
            if (targetRow < START_ROW) targetRow = START_ROW; 
            
            ensureRowsExist(snapshotSheet, targetRow, rowsToAppend.length);
            snapshotSheet.getRange(targetRow, 1, rowsToAppend.length, rowsToAppend[0].length).setValues(rowsToAppend);
            
            console.log(`[Snapshot Success] Appended ${rowsToAppend.length} unique records to the Snapshot sheet.`);
        } else {
            console.log("[Snapshot Idle] No new records found in Cache for today.");
        }

        return true;
    } catch (e) {
        console.error("Error in takeDailySnapshot: " + e.message);
        throw e;
    } finally {
        lock.releaseLock();
    }
}

/**
 * =========================================================================
 * DATA ARCHIVE & CLEANUP UTILITIES
 * =========================================================================
 */

/**
 * Exports a specific sheet's data as a CSV file, sends it via email,
 * and clears the data rows while preserving the header structure.
 * 
 * @param {string} sheetName - Name of the target sheet to export and clear.
 * @param {string} archiveType - Archive category type ("MONTHLY" | "QUARTERLY").
 * @param {string} fileName - Name for the generated CSV file.
 * @param {string|null} [bufferSheetName=null] - Optional secondary buffer sheet name to clear.
 * @returns {boolean} True if the export and cleanup operations succeed; otherwise, false.
 */
function exportAndClearSheet(sheetName, archiveType, fileName, bufferSheetName = null) {
    const lock = LockService.getScriptLock();
    try {
        lock.waitLock(60000);
        const ss    = SpreadsheetApp.getActiveSpreadsheet();
        const sheet = ss.getSheetByName(sheetName);
        
        // Verify target sheet existence
        if (!sheet) {
            console.error(`Failure: Sheet "${sheetName}" does not exist.`);
            return false;
        }

        const lastRow = sheet.getLastRow();
        if (lastRow < START_ROW) {
            console.warn(`Notice: Sheet "${sheetName}" contains no data rows to process.`);
            return false;
        }

        // Calculate total data rows excluding the headers
        const rowCount = lastRow - (START_ROW - 1); 

        // Fetch sheet data as a CSV file via Google Export API
        const url      = `https://docs.google.com/spreadsheets/d/${ss.getId()}/export?format=csv&gid=${sheet.getSheetId()}`;
        const token    = ScriptApp.getOAuthToken();
        const response = UrlFetchApp.fetch(url, {
            headers: { 'Authorization': 'Bearer ' + token },
            muteHttpExceptions: true
        });
        
        if (response.getResponseCode() !== 200) {
            throw new Error(`Google Export API responded with HTTP Status: ${response.getResponseCode()}`);
        }
        
        const csvBlob = response.getBlob().setName(fileName + ".csv");

        // Forward the generated CSV to the notification function
        sendArchiveEmailNotification(archiveType, rowCount, fileName + ".csv", csvBlob);

        // Clear data content from the target sheet rows below headers
        sheet.getRange(START_ROW, 1, rowCount, sheet.getLastColumn()).clearContent();

        // Clear secondary buffer sheet if specified
        let bufferCleared  = false;
        if (bufferSheetName) {
            const bSheet = ss.getSheetByName(bufferSheetName);
            if (bSheet && bSheet.getLastRow() > 1) {
                bSheet.getRange(2, 1, bSheet.getLastRow() - 1, bSheet.getLastColumn()).clearContent();
                bufferCleared = true;
            }
        }

        console.log(`Success: Archive completed for [${sheetName}] (${rowCount} rows).` + (bufferCleared ? ` Buffer sheet [${bufferSheetName}] cleared.` : ''));
        return true;

    } catch (e) {
       console.error(`Critical Failure in exportAndClearSheet [${sheetName}]: ` + e.message);
        return false;
    } finally {
        lock.releaseLock();
    }
}

/**
 * =========================================================================
 * DAILY PERFORMANCE REPORT DISPATCH
 * =========================================================================
 */

/**
 * Compiles historical snapshot entries, computes KPI averages, and transmits the consolidated report
 * via HTML email or file attachment if the payload exceeds specific limits.
 *
 * @returns {boolean} True if the email dispatch process completes successfully; otherwise, false.
 */
function sendDailyEmailReport() {
    const lock         = LockService.getScriptLock();
    const now          = new Date();
    const todayStr     = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM-dd");
    const timestampStr = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss");
    const recipient    = EMAIL_CONFIG.TO;

    try {
        lock.waitLock(60000);
        const ss    = SpreadsheetApp.getActiveSpreadsheet();
        const sheet = ss.getSheetByName(SNAPSHOT_SHEET);
        if (!sheet) {
            console.warn(`[Dispatch Abort] Snapshot sheet "${SNAPSHOT_SHEET}" not found.`);
            return false;
        }

        // Fetch sheet payload and evaluate row limits
        const allData      = sheet.getDataRange().getValues();
        const lastRowIndex = getLastActiveRowIndex(allData);
        const lastCol      = sheet.getLastColumn();
        if (lastRowIndex < START_ROW) {
            console.log("[Dispatch Idle] No historical data found to process.");
            return false;
        }

        const numRows     = lastRowIndex - (START_ROW - 1);
        const rawData     = sheet.getRange(START_ROW, 1, numRows, lastCol).getValues();
        const displayData = sheet.getRange(START_ROW, 1, numRows, lastCol).getDisplayValues();

        const reportRows = [];
        let totalQA         = 0, totalCSAT     = 0, totalETA = 0;
        let countQA         = 0, countCSAT     = 0, countETA = 0;
        let totalAHTSeconds = 0, validAHTCount = 0;

        // Filter today's entries and aggregate core KPI scores
        for (let i = 0; i < rawData.length; i++) {
            let rowDate = rawData[i][0];
            let dateStr = (rowDate instanceof Date) ? Utilities.formatDate(rowDate, Session.getScriptTimeZone(), "yyyy-MM-dd") : String(rowDate).trim().split(' ')[0];
            
            if (dateStr === todayStr) {
                reportRows.push({ raw: rawData[i], display: displayData[i] });
                
                // Extract KPI values using schema indexes
                const qaVal = parseFloat(rawData[i][SNAP_IDX.QA]);
                if (!isNaN(qaVal)) { totalQA += qaVal; countQA++; }

                const csatVal = parseFloat(rawData[i][SNAP_IDX.CSAT]);
                if (!isNaN(csatVal)) { totalCSAT += csatVal; countCSAT++; }

                const etaVal = parseFloat(rawData[i][SNAP_IDX.ETA]);
                if (!isNaN(etaVal)) { totalETA += etaVal; countETA++; }
                
                // Convert AHT duration string to seconds for numeric averaging
                const ahtStr = displayData[i][SNAP_IDX.AHT];
                const ahtSec = parseTimeToSeconds(ahtStr);
                if (ahtSec > 0) {
                    totalAHTSeconds += ahtSec;
                    validAHTCount++;
                }
            }
        }

        if (reportRows.length === 0) {
            console.log(`[Dispatch Idle] No snapshot records found for today's date (${todayStr}).`);
            return false;
        }
        
        // Sort filtered rows by performance rank
        reportRows.sort((a, b) => (parseInt(a.raw[SNAP_IDX.RANK]) || 999) - (parseInt(b.raw[SNAP_IDX.RANK]) || 999));

        // Calculate average metrics for summary cards
        const parseAvgMetric = (total, count) => {
            if (count === 0) return "0.0%";
            let avg = total / count;
            if (avg > 1) avg = avg / 100; 
            return (avg * 100).toFixed(1) + "%";
        };

        const avgQA     = parseAvgMetric(totalQA, countQA);
        const avgCSAT   = parseAvgMetric(totalCSAT, countCSAT);
        const avgETA    = parseAvgMetric(totalETA, countETA);
        
        const avgAHTSec = validAHTCount > 0 ? Math.round(totalAHTSeconds / validAHTCount) : 0;
        const avgAHTStr = formatSecondsToTime(avgAHTSec);

        // UI Layout Configuration (Inline CSS Stylesheets)
        const stOk      = 'background-color:#d1fae5; color:#065f46; font-weight:bold; border-radius:4px; padding:2px 6px;';
        const stNg      = 'background-color:#fee2e2; color:#991b1b; font-weight:bold; border-radius:4px; padding:2px 6px;';
        const cellBase  = 'padding:10px 8px; text-align:center; vertical-align:middle; border-bottom:1px solid #e2e8f0; font-size:11px;';
        const fitStyle  = cellBase + ' white-space:nowrap;'; 

        // Generate HTML header and KPI summary layout
        let bodyHtml = `
        <div style="font-family:'Segoe UI',Arial,sans-serif; max-width:1200px; margin:0 auto; color:#1e293b; background-color:#f8fafc; padding:20px; border-radius:8px;">
            <div style="background:linear-gradient(135deg, #0f172a 0%, #1e293b 100%); padding:24px; color:#ffffff; border-radius:8px 8px 0 0; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1);">
                <h1 style="margin:0; font-size:22px; font-weight:600; letter-spacing:0.5px;">Daily Performance Dashboard</h1>
                <p style="margin:6px 0 0 0; font-size:12px; color:#94a3b8;">Timestamp: ${timestampStr} | Scope: Active Operations</p>
            </div>
            
            <table cellpadding="0" cellspacing="0" style="width:100%; margin:20px 0; border-collapse:separate; border-spacing:12px 0;">
                <tr>
                    <td style="width:20%; background:#ffffff; padding:16px; border-radius:6px; border-left:4px solid #3b82f6; box-shadow:0 1px 3px rgba(0,0,0,0.05); vertical-align:top;">
                        <div style="font-size:11px; color:#64748b; font-weight:600; text-transform:uppercase;">Total Headcount</div>
                        <div style="font-size:22px; font-weight:bold; color:#0f172a; margin-top:4px;">${reportRows.length} <span style="font-size:12px; font-weight:normal; color:#64748b;">Agents</span></div>
                    </td>
                    <td style="width:20%; background:#ffffff; padding:16px; border-radius:6px; border-left:4px solid #10b981; box-shadow:0 1px 3px rgba(0,0,0,0.05); vertical-align:top;">
                        <div style="font-size:11px; color:#64748b; font-weight:600; text-transform:uppercase;">Avg QA Score</div>
                        <div style="font-size:22px; font-weight:bold; color:#0f172a; margin-top:4px;">${avgQA}</div>
                    </td>
                    <td style="width:20%; background:#ffffff; padding:16px; border-radius:6px; border-left:4px solid #84cc16; box-shadow:0 1px 3px rgba(0,0,0,0.05); vertical-align:top;">
                        <div style="font-size:11px; color:#64748b; font-weight:600; text-transform:uppercase;">Avg CSAT Score</div>
                        <div style="font-size:22px; font-weight:bold; color:#0f172a; margin-top:4px;">${avgCSAT}</div>
                    </td>
                    <td style="width:20%; background:#ffffff; padding:16px; border-radius:6px; border-left:4px solid #a855f7; box-shadow:0 1px 3px rgba(0,0,0,0.05); vertical-align:top;">
                        <div style="font-size:11px; color:#64748b; font-weight:600; text-transform:uppercase;">Avg ETA Score</div>
                        <div style="font-size:22px; font-weight:bold; color:#0f172a; margin-top:4px;">${avgETA}</div>
                    </td>
                    <td style="width:20%; background:#ffffff; padding:16px; border-radius:6px; border-left:4px solid #f59e0b; box-shadow:0 1px 3px rgba(0,0,0,0.05); vertical-align:top;">
                        <div style="font-size:11px; color:#64748b; font-weight:600; text-transform:uppercase;">Avg AHT Duration</div>
                        <div style="font-size:22px; font-weight:bold; color:#0f172a; margin-top:4px;">${avgAHTStr}</div>
                    </td>
                </tr>
            </table>`;

        // Build HTML table for detailed agent performance
        let tableHtml = `
        <div style="background:#ffffff; padding:15px; border-radius:6px; box-shadow:0 1px 3px rgba(0,0,0,0.05); overflow-x:auto;">
            <table cellpadding="0" cellspacing="0" style="width:100%; border-collapse:collapse; font-family:'Segoe UI',Arial,sans-serif; color:#334155;">
                <thead>
                    <tr style="background-color:#f1f5f9; color:#475569; font-weight:700; text-align:center; border-bottom:2px solid #cbd5e1;">
                        <th style="padding:12px 8px; font-size:11px; white-space:nowrap;">HR ID</th>
                        <th style="padding:12px 8px; font-size:11px; white-space:nowrap;">Name</th>
                        <th style="padding:12px 8px; font-size:11px; white-space:nowrap;">Email</th>
                        <th style="padding:12px 8px; font-size:11px; white-space:nowrap;">SF</th>
                        <th style="padding:12px 8px; font-size:11px; white-space:nowrap;">TL</th>
                        <th style="padding:12px 8px; font-size:11px; white-space:nowrap;">SPV</th>
                        <th style="padding:12px 8px; font-size:11px;">QA Score</th>
                        <th style="padding:12px 8px; font-size:11px;">QA Status</th>
                        <th style="padding:12px 8px; font-size:11px;">CSAT Score</th>
                        <th style="padding:12px 8px; font-size:11px;">CSAT Status</th>
                        <th style="padding:12px 8px; font-size:11px;">ETA Score</th>
                        <th style="padding:12px 8px; font-size:11px;">ETA Status</th>
                        <th style="padding:12px 8px; font-size:11px;">AHT Duration</th>
                        <th style="padding:12px 8px; font-size:11px;">AHT Status</th>
                        <th style="padding:12px 8px; font-size:11px;">Ranking</th>
                    </tr>
                </thead>
                <tbody>`;

        reportRows.forEach((row, index) => {
            const d          = row.display; const r = row.raw;
            const qaScore    = parseFloat(r[SNAP_IDX.QA]) || 0; 
            const csatScore  = parseFloat(r[SNAP_IDX.CSAT]) || 0;
            const etaScore   = parseFloat(r[SNAP_IDX.ETA]) || 0; 
            const rank       = parseInt(r[SNAP_IDX.RANK]) || 0;
            const ahtSeconds = parseTimeToSeconds(d[SNAP_IDX.AHT]);
            
            const rowBg = (index % 2 === 0) ? 'background-color:#ffffff;' : 'background-color:#f8fafc;';

            tableHtml += `
                    <tr style="${rowBg}">
                        <td style="${fitStyle} font-weight:600; color:#0f172a;">${d[1]}</td>
                        <td style="${fitStyle}">${d[2]}</td>
                        <td style="${fitStyle} color:#64748b;">${d[3]}</td>
                        <td style="${fitStyle}">${d[4]}</td>
                        <td style="${fitStyle}">${d[5]}</td>
                        <td style="${fitStyle}">${d[6]}</td>
                        <td style="${cellBase} font-weight:600;"><span style="${qaScore >= 0.9 ? stOk : stNg}">${d[SNAP_IDX.QA]}</span></td>
                        <td style="${cellBase}"><span style="${r[SNAP_IDX.QA_ST] === 'Achieved' ? 'color:#10b981; font-weight:600;' : 'color:#ef4444; font-weight:600;'}">${d[SNAP_IDX.QA_ST]}</span></td>
                        <td style="${cellBase} font-weight:600;"><span style="${csatScore >= 0.92 ? stOk : stNg}">${d[SNAP_IDX.CSAT]}</span></td>
                        <td style="${cellBase}"><span style="${r[SNAP_IDX.CSAT_ST] === 'Achieved' ? 'color:#10b981; font-weight:600;' : 'color:#ef4444; font-weight:600;'}">${d[SNAP_IDX.CSAT_ST]}</span></td>
                        <td style="${cellBase} font-weight:600;"><span style="${etaScore >= 0.9 ? stOk : stNg}">${d[SNAP_IDX.ETA]}</span></td>
                        <td style="${cellBase}"><span style="${r[SNAP_IDX.ETA_ST] === 'Achieved' ? 'color:#10b981; font-weight:600;' : 'color:#ef4444; font-weight:600;'}">${d[SNAP_IDX.ETA_ST]}</span></td>
                        <td style="${cellBase} font-weight:600;"><span style="${ahtSeconds <= 240 ? stOk : stNg}">${d[SNAP_IDX.AHT]}</span></td>
                        <td style="${cellBase}"><span style="${r[SNAP_IDX.AHT_ST] === 'Achieved' ? 'color:#10b981; font-weight:600;' : 'color:#ef4444; font-weight:600;'}">${d[SNAP_IDX.AHT_ST]}</span></td>
                        <td style="${cellBase} font-weight:700; color:#3b82f6;">${rank || '-'}</td>
                    </tr>`;
        });
        tableHtml += `</tbody></table></div>`;

        // Generate system footer and signature block
        const footerHtml = `
            <div style="margin-top:25px; padding-top:15px; border-top:1px solid #e2e8f0; font-size:11px; color:#94a3b8; text-align:center;">
                This is an automated system generation. Please do not reply directly to this email.<br>
                <strong>Automated Operations & Data Pipeline</strong> | System Owner: Nader Abdelgalil
            </div>
        </div>`;

        // Dispatch report via email attachment or inline body based on row thresholds
        if (reportRows.length > 50) {
            bodyHtml += `
                <div style="background-color:#eff6ff; border-left:4px solid #3b82f6; padding:12px; border-radius:4px; margin-top:15px; font-size:12px; color:#1e40af;">
                    <strong>Notice:</strong> The detailed performance table has been attached as an Excel spreadsheet.
                </div>
                ${footerHtml}`;
            
            let htmlExcel = `<html><head><meta charset="utf-8"></head><body>${tableHtml}</body></html>`;
            const blob = Utilities.newBlob(htmlExcel, 'application/vnd.ms-excel', `Report_${todayStr}.xls`);
            
            MailApp.sendEmail({
                to: recipient, 
                cc: EMAIL_CONFIG.CC,
                bcc: EMAIL_CONFIG.BCC, 
                subject: `Daily Performance Report - ${todayStr} (Data Export)`,
                htmlBody: bodyHtml,
                attachments: [blob]
            });
            console.log(`[Dispatch Success] Dispatched report via file attachment. Payload weight: ${reportRows.length} rows.`);
        } else {
            bodyHtml += `
                <h3 style="font-size:13px; font-weight:600; margin:25px 0 10px 0; color:#475569; text-transform:uppercase; letter-spacing:0.5px;">Detailed Performance Report</h3>
                ${tableHtml}
                ${footerHtml}`;
            
            MailApp.sendEmail({
                to: recipient, 
                cc: EMAIL_CONFIG.CC,
                bcc: EMAIL_CONFIG.BCC, 
                subject: `Daily Performance Report - ${todayStr}`,
                htmlBody: bodyHtml
            });
            console.log(`[Dispatch Success] Dispatched report via embedded HTML matrix. Table weight: ${reportRows.length} rows.`);
        }
        return true;
    } catch (e) {
        console.error("Critical Error in sendDailyEmailReport: " + e.message);
        return false;
    } finally {
        lock.releaseLock();
    }
}

/**
 * =========================================================================
 * ARCHIVE NOTIFICATION UTILITIES
 * =========================================================================
 */

/**
 * Generates and sends an HTML email notification for an archive event.
 * Computes a SHA-256 checksum for data integrity validation, renders the 
 * system manifest layout, and dispatches the email with attachments.
 * 
 * @param {string} archiveType - Archive category type ("MONTHLY" | "QUARTERLY").
 * @param {number} rowCount - Total number of processed data rows.
 * @param {string} fileName - Name of the archived file.
 * @param {GoogleAppsScript.Base.Blob} fileBlob - The CSV file blob attachment.
 * @returns {boolean} True if the email notification is successfully transmitted; otherwise, false.
 */
function sendArchiveEmailNotification(archiveType, rowCount, fileName, fileBlob) {
    const now          = new Date();
    const dateStr      = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM");
    const timestampStr = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss");
    const recipient    = EMAIL_CONFIG.TO;
    
    const title   = archiveType === "MONTHLY" ? "Monthly Report Archive" : "Quarterly Performance Archive";
    const subject = `${title} - ${dateStr}`;
    const scopeDescription = archiveType === "MONTHLY" ? "Monthly Data Archive & Cleanup" : "Quarterly Data Archive & Cleanup";

    try {
        // Extract binary content from the file blob
        const fileBytes = fileBlob.getBytes();

        // Compute SHA-256 checksum for data integrity validation
        const realChecksum = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, fileBytes)
                                      .map(chr => (chr < 0 ? chr + 256 : chr).toString(16).padStart(2, '0'))
                                      .join('')
                                      .toUpperCase();

        let bodyHtml = `
        <div style="font-family:'Segoe UI',Arial,sans-serif; max-width:800px; margin:0 auto; color:#1e293b; background-color:#f8fafc; padding:20px; border-radius:8px;">
            <div style="background:linear-gradient(135deg, #1e293b 0%, #334155 100%); padding:24px; color:#ffffff; border-radius:8px 8px 0 0; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); border-left: 6px solid #f59e0b;">
                <h1 style="margin:0; font-size:20px; font-weight:600; letter-spacing:0.5px;">${title}</h1>
                <p style="margin:6px 0 0 0; font-size:12px; color:#94a3b8;">System Audit Log | Timestamp: ${timestampStr}</p>
            </div>
            
            <div style="background-color:#ecfdf5; border:1px solid #10b981; border-radius:6px; padding:15px; margin:20px 0; color:#065f46; font-size:13px;">
                <strong>Execution Status:</strong> SUCCESS. Active data has been exported and the sheet was cleared.
            </div>

            <h3 style="font-size:12px; font-weight:600; color:#64748b; text-transform:uppercase; letter-spacing:0.5px; margin-bottom:10px;">Archive Manifest</h3>
            
            <div style="background:#ffffff; padding:16px; border-radius:6px; box-shadow:0 1px 3px rgba(0,0,0,0.05); margin-bottom:20px;">
                <table cellpadding="0" cellspacing="0" style="width:100%; font-size:13px; border-collapse:collapse; color:#334155;">
                    <tr style="border-bottom:1px solid #f1f5f9;">
                        <td style="padding:10px 0; color:#64748b; font-weight:500; width:35%;">Archive File:</td>
                        <td style="padding:10px 0; font-family:'Courier New',Courier,monospace; font-weight:600; color:#0f172a;">${fileName}</td>
                    </tr>
                    <tr style="border-bottom:1px solid #f1f5f9;">
                        <td style="padding:10px 0; color:#64748b; font-weight:500;">Processed Rows:</td>
                        <td style="padding:10px 0; font-weight:700; color:#3b82f6;">${rowCount} Rows</td>
                    </tr>
                    <tr style="border-bottom:1px solid #f1f5f9;">
                        <td style="padding:10px 0; color:#64748b; font-weight:500;">Archive Scope:</td>
                        <td style="padding:10px 0; color:#475569;">${scopeDescription}</td>
                    </tr>
                    <tr>
                        <td style="padding:10px 0; color:#64748b; font-weight:500; vertical-align:top;">SHA-256 Checksum:</td>
                        <td style="padding:10px 0; font-family:'Courier New',Courier,monospace; color:#64748b; font-size:11px; word-break:break-all; line-height:1.4;">${realChecksum}</td>
                    </tr>
                </table>
            </div>

            <div style="margin-top:25px; padding-top:15px; border-top:1px solid #e2e8f0; font-size:11px; color:#94a3b8; text-align:center;">
                This is an automated system generation. Please do not reply directly to this email.<br>
                <strong>Automated Operations & Data Pipeline</strong> | System Owner: Nader Abdelgalil
            </div>
        </div>
        `;

        MailApp.sendEmail({
            to: recipient,
            cc: EMAIL_CONFIG.CC,
            bcc: EMAIL_CONFIG.BCC,
            subject: subject,
            htmlBody: bodyHtml,
            attachments: [fileBlob]
        });

        console.log(`Success: Archive notification email sent with SHA-256 verification for [${archiveType}].`);
        return true;

    } catch (error) {
        console.error(`Critical Failure in sendArchiveEmailNotification: ` + error.message);
        return false;
    }
}

/**
 * =========================================================================
 * SYSTEM UTILITIES & DATA PARSING
 * =========================================================================
 */
/**
 * Verifies the existence of a specific sheet and creates it if absent.
 * 
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss - The active spreadsheet object.
 * @param {string} name - The target sheet name.
 * @returns {GoogleAppsScript.Spreadsheet.Sheet} The retrieved or newly created sheet object.
 */
function ensureSheetExists(ss, name) { 
    return ss.getSheetByName(name) || ss.insertSheet(name); 
}

/**
 * Ensures sufficient rows exist in a sheet before executing batch write operations.
 * 
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet - The target sheet object.
 * @param {number} start - The starting row index for the write operation.
 * @param {number} num - The number of rows intended to be written.
 * @returns {boolean} True if the range was successfully validated or expanded; otherwise, false.
 */
function ensureRowsExist(sheet, start, num) { 
    try {
        const maxRows = sheet.getMaxRows();
        const requiredRows = start + num - 1;
        
        if (maxRows < requiredRows) {
            sheet.insertRowsAfter(maxRows, requiredRows - maxRows); 
        }
        return true;
    } catch (error) {
        console.error(`Critical Failure in ensureRowsExist: ` + error.message);
        return false;
    }
}

/**
 * Calculates the exact index of the last row containing populated data.
 * Bypasses formatting-only cells by evaluating row contents in reverse.
 * 
 * @param {Array<Array<any>>} data - The 2D array representation of sheet values.
 * @returns {number} The 1-based index of the last non-empty row, or 0 if empty.
 */
function getLastActiveRowIndex(data) { 
    for (let i = data.length - 1; i >= 0; i--) { 
        if (data[i].some(cell => String(cell).trim() !== "")) {
            return i + 1; 
        }
    } 
    return 0; 
}

/**
 * Parses a duration string ("mm:ss" or "hh:mm:ss") into total seconds.
 * 
 * @param {string} timeStr - The time or duration string to be parsed.
 * @returns {number} The total duration calculated in seconds, or 0 if invalid.
 */
function parseTimeToSeconds(timeStr) {
    if (!timeStr || typeof timeStr !== 'string') return 0;
    
    const parts = timeStr.trim().split(':');
    let hours = 0;
    let minutes = 0;
    let seconds = 0;

    if (parts.length === 2) {
        minutes = parseInt(parts[0], 10) || 0;
        seconds = parseInt(parts[1], 10) || 0;
    } else if (parts.length === 3) {
        hours = parseInt(parts[0], 10) || 0;
        minutes = parseInt(parts[1], 10) || 0;
        seconds = parseInt(parts[2], 10) || 0;
    } else {
        return 0;
    }

    return (hours * 3600) + (minutes * 60) + seconds;
}

/**
 * Converts a numerical seconds value into a zero-padded "mm:ss" duration string.
 * 
 * @param {number} totalSeconds - The total number of seconds.
 * @returns {string} The standardized time string formatted as "mm:ss".
 */
function formatSecondsToTime(totalSeconds) {
    if (totalSeconds <= 0 || isNaN(totalSeconds)) return "00:00";
    
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}


/**
 * Logs execution delta duration variance for performance profiling.
 * 
 * @param {string} label - Contextual identifier for the current milestone.
 * @param {number} startTime - Epoch millisecond timestamp captured at routine initiation.
 */
function logTime(label, startTime) {
    if (!startTime) return;
    const now = Date.now();
    console.log(`[PERF] ${label}: ${now - startTime}ms`);
}