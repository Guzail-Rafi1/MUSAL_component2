/** MASUL Component 2 receiver for the existing linked spreadsheet. */

const MASUL_SPREADSHEET_ID = '1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g';
const MASUL_SCHEMA = 'masul-component2-google-sheets-v2';
const MASUL_SHEETS = ['Student Activity Records', 'AI Conversations & Actions'];
const MASUL_LEGACY_SHEETS = [
  '01_Sessions', '02_Activities', '03_Decisions', '04_AI_Turns', '05_Prompt_Response_Pairs', '06_Task_Responses',
  '07_Reflections', '08_AI_Summaries', '09_Research_Coding', '10_Data_Quality', '11_Data_Dictionary', '12_Overview'
];
const MASUL_BACKUP_KEY = 'MASUL_TWO_TAB_BACKUP_ID';

function jsonResponse_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function safeCell_(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'string' && /^[=+\-@\t\r\n]/.test(value) ? "'" + value : value;
}

function validRows_(rows) {
  if (!Array.isArray(rows) || !Array.isArray(rows[0]) || rows[0][0] !== 'record_id') return false;
  const width = rows[0].length;
  const ids = new Set();
  return rows.slice(1).every(row => {
    if (!Array.isArray(row) || row.length !== width || typeof row[0] !== 'string' || !row[0] || ids.has(row[0])) return false;
    ids.add(row[0]);
    return row.every(cell => ['string', 'number', 'boolean'].includes(typeof cell));
  });
}

function sheetRows_(spreadsheet, name) {
  const sheet = spreadsheet.getSheetByName(name);
  return sheet && sheet.getLastRow() ? sheet.getDataRange().getValues() : [];
}

function legacyRows_(spreadsheet, name) {
  const rows = sheetRows_(spreadsheet, name);
  return rows.slice(1).map(row => Object.fromEntries(rows[0].map((column, index) => [column, row[index]])));
}

function legacyProjection_(spreadsheet) {
  const key = row => `${row.session_code}:${row.activity_id}`;
  const count = text => (String(text || '').match(/\S+/g) || []).length;
  const sessions = new Map(legacyRows_(spreadsheet, '01_Sessions').map(row => [row.session_code, row]));
  const responses = new Map(legacyRows_(spreadsheet, '06_Task_Responses').filter(row => row.response_id).map(row => [key(row), row]));
  const reflections = new Map(legacyRows_(spreadsheet, '07_Reflections').filter(row => row.reflection_id)
    .map(row => [`${key(row)}:${row.question_number}`, row.answer_text]));
  const activities = [], actions = [];
  for (const row of legacyRows_(spreadsheet, '02_Activities')) {
    if (!row.session_code || !row.activity_id) continue;
    const id = key(row);
    const session = sessions.get(row.session_code) || {};
    const response = responses.get(id) || {};
    activities.push({
      ...session, ...row, record_id: id, session_status: session.completion_status, activity_status: row.completion_status,
      final_response: response.response_text, final_word_count: count(response.response_text),
      ai_reply_count: Number(row.real_ai_turn_count || 0) + Number(row.simulated_ai_turn_count || 0),
      reflection_1: reflections.get(`${id}:1`), reflection_2: reflections.get(`${id}:2`),
      reflection_3: reflections.get(`${id}:3`), reflection_4: reflections.get(`${id}:4`),
    });
    if (response.response_id && row.completion_status === 'complete') {
      actions.push({
        ...row, record_id: `${id}:final`, event_type: 'final_submission', channel: 'document',
        occurred_at: response.submitted_at, draft_word_count: count(response.response_text),
        related_record_id: response.response_id, redaction_count: response.redaction_count,
      });
    }
  }
  for (const row of legacyRows_(spreadsheet, '03_Decisions')) {
    if (!row.decision_id) continue;
    actions.push({
      ...row, record_id: row.decision_id, event_type: 'student_choice', channel: 'decision', role: 'student',
      content: row.selected_option_label, sequence: row.decision_sequence, related_record_id: row.source_turn_id,
    });
  }
  for (const row of legacyRows_(spreadsheet, '04_AI_Turns')) {
    if (!row.turn_id) continue;
    const story = row.conversation_kind === 'scenario_dialogue';
    actions.push({
      ...row, record_id: row.turn_id, event_type: story ? 'scenario_dialogue' : row.role === 'student' ? 'prompt' : 'response',
      channel: story ? 'scenario_dialogue' : 'academic_ai', occurred_at: row.created_at, sequence: row.turn_number,
      related_record_id: row.follow_up_to_turn_id,
      response_source: story ? row.response_source : Number(row.simulated) ? 'scripted' : 'live',
    });
  }
  return [activities, actions];
}

function backupSpreadsheet_(properties, verify = true) {
  const saved = properties.getProperty(MASUL_BACKUP_KEY);
  if (saved) {
    if (saved === MASUL_SPREADSHEET_ID || (verify && DriveApp.getFileById(saved).isTrashed())) {
      throw new Error('The stored backup is unavailable.');
    }
    return saved;
  }
  const original = DriveApp.getFileById(MASUL_SPREADSHEET_ID);
  const parents = original.getParents();
  if (!parents.hasNext()) throw new Error('No accessible Drive folder for the backup.');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const copy = original.makeCopy(`${original.getName()} - backup before two-tab migration ${timestamp}`, parents.next());
  const id = copy.getId();
  if (!id || id === MASUL_SPREADSHEET_ID) throw new Error('The backup could not be verified.');
  properties.setProperty(MASUL_BACKUP_KEY, id);
  return id;
}

// The owner can run this from the script editor to authorize and verify the backup before deployment.
function prepareMasulBackup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const backupId = backupSpreadsheet_(PropertiesService.getScriptProperties());
    console.log(`MASUL backup created in the original folder: https://docs.google.com/spreadsheets/d/${backupId}/edit`);
  } finally {
    lock.releaseLock();
  }
}

function mergeRows_(incoming, archived, existing) {
  const headers = incoming[0];
  const upserts = new Map();
  archived.forEach(record => upserts.set(record.record_id, headers.map(header => record[header])));
  existing.slice(1).forEach(row => { if (row[0]) upserts.set(String(row[0]), row); });
  incoming.slice(1).forEach(row => upserts.set(row[0], row));
  return [headers, ...upserts.values()];
}

function writeRows_(spreadsheet, name, rows, questions) {
  const sheet = spreadsheet.getSheetByName(name) || spreadsheet.insertSheet(name);
  const width = rows[0].length;
  const missingRows = rows.length - sheet.getMaxRows();
  const missingColumns = width - sheet.getMaxColumns();
  if (missingRows > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missingRows);
  if (missingColumns > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), missingColumns);
  sheet.getRange(1, 1, rows.length, width).setValues(rows.map(row => row.map(safeCell_)));
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, width).setFontWeight('bold').setBackground('#142B3A').setFontColor('#FFFFFF');
  if (name === MASUL_SHEETS[0] && Array.isArray(questions) && questions.length === 4) {
    questions.forEach((question, index) => {
      const column = rows[0].indexOf(`reflection_${index + 1}`) + 1;
      if (column && typeof question === 'string') sheet.getRange(1, column).setNote(question);
    });
  }
  if (sheet.getFilter()) sheet.getFilter().remove();
  if (rows.length > 1) sheet.getRange(1, 1, rows.length, width).createFilter();
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  let acquired = false;
  try {
    if (!lock.tryLock(30000)) return jsonResponse_({ok: false, error: 'busy'});
    acquired = true;
    const payload = JSON.parse((e.postData && e.postData.contents) || '{}');
    const properties = PropertiesService.getScriptProperties();
    const secret = properties.getProperty('MASUL_WEBHOOK_SECRET');
    if (!secret || payload.webhook_secret !== secret) return jsonResponse_({ok: false, error: 'unauthorized'});
    if (payload.schema !== MASUL_SCHEMA || payload.spreadsheet_id !== MASUL_SPREADSHEET_ID ||
        !MASUL_SHEETS.every(name => validRows_(payload.tables && payload.tables[name]))) {
      return jsonResponse_({ok: false, error: 'invalid_payload'});
    }
    const spreadsheet = SpreadsheetApp.openById(MASUL_SPREADSHEET_ID);
    const existing = MASUL_SHEETS.map(name => sheetRows_(spreadsheet, name));
    if (existing.some((rows, index) => rows.length && JSON.stringify(rows[0]) !== JSON.stringify(payload.tables[MASUL_SHEETS[index]][0]))) {
      return jsonResponse_({ok: false, error: 'unexpected_existing_headers'});
    }
    const legacy = legacyProjection_(spreadsheet);
    const tables = MASUL_SHEETS.map((name, index) => mergeRows_(payload.tables[name], legacy[index], existing[index]));
    let backupId;
    try {
      backupId = backupSpreadsheet_(properties, MASUL_LEGACY_SHEETS.some(name => spreadsheet.getSheetByName(name)));
    } catch (error) {
      return jsonResponse_({ok: false, error: 'backup_failed'});
    }
    MASUL_SHEETS.forEach((name, index) => writeRows_(spreadsheet, name, tables[index], payload.reflection_questions));
    SpreadsheetApp.flush();
    for (const name of MASUL_LEGACY_SHEETS) {
      const tab = spreadsheet.getSheetByName(name);
      if (tab) spreadsheet.deleteSheet(tab);
    }
    SpreadsheetApp.flush();
    return jsonResponse_({
      ok: true, schema: MASUL_SCHEMA, spreadsheet_id: MASUL_SPREADSHEET_ID, backup_id: backupId,
      sheet_count: MASUL_SHEETS.length, row_count: tables.reduce((count, rows) => count + rows.length - 1, 0),
    });
  } catch (error) {
    return jsonResponse_({ok: false, error: 'sheet_update_failed'});
  } finally {
    if (acquired) lock.releaseLock();
  }
}
