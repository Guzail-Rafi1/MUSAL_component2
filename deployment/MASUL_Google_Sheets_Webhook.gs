/**
 * MASUL Component 2 — Google Sheets snapshot receiver.
 * Attach this Apps Script project to the approved spreadsheet and deploy it as a web app.
 * Add MASUL_WEBHOOK_SECRET as a Script Property; never paste the secret into source code.
 */

const MASUL_SPREADSHEET_ID = '1WfTkbz-3W6qvc_mY_BPFhAMYZ557e7Du';
const MASUL_SHEETS = [
  '01_Sessions', '02_Activities', '03_Decisions', '04_AI_Turns',
  '05_Prompt_Response_Pairs', '06_Task_Responses', '07_Reflections',
  '08_AI_Summaries', '09_Research_Coding', '10_Data_Quality',
  '11_Data_Dictionary', '12_Overview'
];

function jsonResponse_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function safeCell_(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') value = JSON.stringify(value);
  const text = String(value);
  return /^[=+\-@\t\r\n]/.test(text) ? "'" + text : value;
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  let acquired = false;
  try {
    if (!lock.tryLock(30000)) return jsonResponse_({ok: false, error: 'busy'});
    acquired = true;
    const payload = JSON.parse((e.postData && e.postData.contents) || '{}');
    const expectedSecret = PropertiesService.getScriptProperties().getProperty('MASUL_WEBHOOK_SECRET');
    if (!expectedSecret || payload.webhook_secret !== expectedSecret) {
      return jsonResponse_({ok: false, error: 'unauthorized'});
    }
    if (payload.schema !== 'masul-component2-google-sheets-v1' ||
        payload.spreadsheet_id !== MASUL_SPREADSHEET_ID ||
        payload.replace_snapshot !== true) {
      return jsonResponse_({ok: false, error: 'invalid_payload'});
    }
    const spreadsheet = SpreadsheetApp.openById(MASUL_SPREADSHEET_ID);
    let rowCount = 0;
    MASUL_SHEETS.forEach(function(name) {
      const rows = payload.tables && payload.tables[name];
      if (!Array.isArray(rows) || rows.length < 1 || !Array.isArray(rows[0])) {
        throw new Error('Missing table: ' + name);
      }
      let sheet = spreadsheet.getSheetByName(name);
      if (!sheet) sheet = spreadsheet.insertSheet(name);
      if (sheet.getFilter()) sheet.getFilter().remove();
      sheet.clearContents();
      const width = rows.reduce(function(maximum, row) { return Math.max(maximum, row.length); }, 0);
      const normalized = rows.map(function(row) {
        const output = row.map(safeCell_);
        while (output.length < width) output.push('');
        return output;
      });
      sheet.getRange(1, 1, normalized.length, width).setValues(normalized);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, width).setFontWeight('bold').setBackground('#142B3A').setFontColor('#FFFFFF');
      if (normalized.length > 1) sheet.getRange(1, 1, normalized.length, width).createFilter();
      rowCount += Math.max(0, normalized.length - 1);
    });
    SpreadsheetApp.flush();
    return jsonResponse_({ok: true, sheet_count: MASUL_SHEETS.length, row_count: rowCount});
  } catch (error) {
    return jsonResponse_({ok: false, error: String(error && error.message || error)});
  } finally {
    if (acquired) lock.releaseLock();
  }
}
