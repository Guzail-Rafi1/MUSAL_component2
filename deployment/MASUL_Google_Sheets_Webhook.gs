/** MASUL Component 2 receiver for the existing linked spreadsheet. */

const MASUL_SPREADSHEET_ID = '1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g';
const MASUL_SCHEMA = 'masul-component2-google-sheets-v2';
const MASUL_SHEETS = ['Student Activity Records', 'AI Conversations & Actions'];
const MASUL_LEGACY_SHEETS = [
  '01_Sessions', '02_Activities', '03_Decisions', '04_AI_Turns', '05_Prompt_Response_Pairs', '06_Task_Responses',
  '07_Reflections', '08_AI_Summaries', '09_Research_Coding', '10_Data_Quality', '11_Data_Dictionary', '12_Overview'
];
const MASUL_BACKUP_KEY = 'MASUL_RESEARCH_LAYOUT_BACKUP_ID';
const MASUL_RECOVERY_FOLDER_KEY = 'MASUL_RECOVERY_FOLDER_ID';
const RECOVERY_FILE_PATTERN = /^masul-([a-f0-9-]{36})(\.pending)?\.json$/;
const STUDY_LAYOUTS = [
  [
    ['student_number', 'Student Number', 17], ['activity', 'Activity', 14], ['date_time', 'Submitted (UTC)', 27],
    ['final_response', 'Final Written Answer', 58],
    ['reflection_1', 'Reflection 1 · Purpose of AI Use', 44], ['reflection_2', 'Reflection 2 · Handling AI Output', 44],
    ['reflection_3', 'Reflection 3 · Disclosure', 44], ['reflection_4', 'Reflection 4 · Integrity Risk', 44],
    ['activity_status', 'Activity Completion', 17], ['session_status', 'Session Completion', 17],
    ['final_word_count', 'Final Word Count', 14], ['prompt_count', 'AI Prompts Sent', 14],
    ['ai_reply_count', 'AI Replies Received', 16], ['tool_switch_count', 'Document ↔ AI Switches', 19],
    ['consent_status', 'Consent Status', 17], ['privacy_selfcheck', 'Privacy Check Completed', 19],
    ['privacy_review_status', 'Privacy Review Status', 17], ['exclusion_status', 'Research Inclusion Status', 19],
    ['synthetic', 'Synthetic Record', 17], ['scenario_version', 'Scenario Version', 16],
    ['protocol_version', 'Protocol Version', 29], ['client_version', 'Website Version', 29],
    ['record_id', 'Record ID', null], ['session_code', 'Session Code', null], ['activity_id', 'Activity ID', null],
    ['submitted_at', 'Original Submission Timestamp', null],
  ],
  [
    ['student_number', 'Student Number', 17], ['activity', 'Activity', 14], ['date_time', 'Date / Time (UTC)', 27],
    ['who', 'Who', 16], ['action_type', 'Action Type', 23], ['content', 'Message / Selected Option', 62],
    ['from_tool', 'From Tool', 16], ['to_tool', 'To Tool', 16], ['draft_word_count', 'Draft Word Count', 16],
    ['draft_snapshot', 'Draft Snapshot', 54], ['channel', 'Interaction Channel', 19], ['sequence', 'Sequence in Channel', 17],
    ['pair_number', 'Prompt–Reply Pair Number', 18], ['decision_type', 'Decision Type', 22],
    ['scenario_context', 'Decision Context', 50], ['options_presented_json', 'Options Presented', 50],
    ['observed_action', 'Recorded Behaviour', 23], ['self_reported', 'Self-Reported', 15],
    ['model_name', 'AI Model', 24], ['response_source', 'Reply Source', 18],
    ['simulated', 'Scripted Reply', 14], ['redaction_count', 'Identifier Redactions', 17],
    ['record_id', 'Record ID', null], ['session_code', 'Session Code', null], ['activity_id', 'Activity ID', null],
    ['conversation_id', 'Conversation ID', null], ['related_record_id', 'Related Record ID', null],
    ['selected_option_id', 'Selected Option ID', null], ['occurred_at', 'Original Event Timestamp', null],
    ['role', 'Original Speaker Role', null], ['event_type', 'Original Action Code', null],
  ],
];
const DERIVED_FIELDS = new Set(['student_number', 'activity', 'date_time', 'who', 'action_type']);
const DATE_FORMAT = 'yyyy-mm-dd hh:mm:ss.000 "UTC"';
const ACTIVITY_COLORS = {'Activity 1': '#DDEBF7', 'Activity 2': '#EDE4FA'};
const ACTION_LABELS = {
  prompt: 'AI Prompt', response: 'AI Reply', scenario_dialogue: 'Maya Conversation', student_choice: 'Decision',
  tool_switch: 'Tool Switch', writing_checkpoint: 'Writing Checkpoint', before_ai: 'Draft Before AI Prompt',
  after_ai: 'Draft After AI Reply', final_submission: 'Final Submission',
};
const SPEAKER_LABELS = {student: 'Student', ai: 'AI Chatbot', character: 'Maya'};

function jsonResponse_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function safeCell_(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'string' && /^['=+\-@\t\r\n]/.test(value) ? "'" + value : value;
}

function readRecords_(rows, layout, fromWebhook = false) {
  if (!fromWebhook && !rows.length) return [];
  if (!Array.isArray(rows) || !Array.isArray(rows[0])) return null;
  const rawFields = layout.map(([field]) => field).filter(field => !DERIVED_FIELDS.has(field));
  const headings = new Map(layout.map(([field, label]) => [label, field]));
  const fields = rows[0][0] === 'record_id' ? rows[0]
    : fromWebhook ? [] : rows[0].map(label => headings.get(label));
  const recognized = fields === rows[0] ? rawFields : layout.map(([field]) => field);
  const fieldSet = new Set(fields);
  if (fields.length !== recognized.length || !recognized.every(field => fieldSet.has(field))) return null;

  const ids = new Set();
  const records = [];
  for (const row of rows.slice(1)) {
    if (!Array.isArray(row) || row.length !== fields.length) return null;
    if (!fromWebhook && row.every(cell => cell === '')) continue;
    if (fromWebhook && !row.every(cell => ['string', 'number', 'boolean'].includes(typeof cell))) return null;
    const record = Object.fromEntries(fields.map((field, index) => {
      const value = row[index];
      return [field, value instanceof Date ? value.toISOString() : value];
    }));
    if (typeof record.record_id !== 'string' || !record.record_id || ids.has(record.record_id)) return null;
    ids.add(record.record_id);
    records.push(record);
  }
  return records;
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

function backupSpreadsheet_(properties, verify) {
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
  const copy = original.makeCopy(`${original.getName()} - backup before research layout update ${timestamp}`, parents.next());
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
    const backupId = backupSpreadsheet_(PropertiesService.getScriptProperties(), true);
    console.log(`MASUL backup verified in the original folder: https://docs.google.com/spreadsheets/d/${backupId}/edit`);
  } finally {
    lock.releaseLock();
  }
}

function mergeRecords_(incoming, archived, existing) {
  const upserts = new Map(existing.map(record => [record.record_id, record]));
  for (const record of archived) {
    if (!upserts.has(record.record_id)) upserts.set(record.record_id, record);
  }
  for (const record of incoming) upserts.set(record.record_id, record);
  return [...upserts.values()];
}

function recoveryFolder_(properties) {
  const id = properties.getProperty(MASUL_RECOVERY_FOLDER_KEY);
  if (!id) return null;
  const folder = DriveApp.getFolderById(id);
  if (folder.isTrashed() || folder.getSharingAccess() !== DriveApp.Access.PRIVATE) {
    throw new Error('The MASUL recovery folder must have restricted sharing.');
  }
  return folder;
}

function stageRecovery_(folder, tables, incoming, recoverPending) {
  const names = new Map();
  const pending = new Map();
  const archived = MASUL_SHEETS.map(() => []);
  const files = folder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    const match = RECOVERY_FILE_PATTERN.exec(file.getName());
    if (!match || file.isTrashed()) continue;
    if (match[2]) pending.set(match[1], file);
    else names.set(match[1], file);
  }

  const sessions = new Set(incoming[0].filter(row => Number(row.synthetic) === 1).map(row => row.session_code));
  const sessionColumns = MASUL_SHEETS.map(name => tables[name][0].indexOf('session_code'));
  for (const code of sessions) {
    if (!/^[a-f0-9-]{36}$/.test(code) || names.has(code) || pending.has(code)) continue;
    const selected = MASUL_SHEETS.map((name, index) => [tables[name][0], ...tables[name].slice(1)
      .filter(row => row[sessionColumns[index]] === code)]);
    const copy = {schema: MASUL_SCHEMA, spreadsheet_id: MASUL_SPREADSHEET_ID, tables: selected};
    pending.set(code, folder.createFile(`masul-${code}.pending.json`, JSON.stringify(copy), 'application/json'));
  }

  if (recoverPending) {
    for (const [code, file] of pending) {
      const copy = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
      if (copy.schema !== MASUL_SCHEMA || copy.spreadsheet_id !== MASUL_SPREADSHEET_ID) {
        throw new Error('The backup belongs to a different MASUL workbook.');
      }
      const records = STUDY_LAYOUTS.map((layout, index) => readRecords_(copy.tables?.[index], layout, true));
      if (records.includes(null) || records.flat().some(row => row.session_code !== code) ||
          !records[0].length || records[0].some(row => Number(row.synthetic) !== 1)) {
        throw new Error('The pending MASUL backup could not be validated.');
      }
      records.forEach((rows, index) => archived[index].push(...rows));
    }
  }
  const backed = [...sessions].filter(code => names.has(code) || pending.has(code));
  return {backed, pending, archived};
}

function studentNumbers_(existing, tables) {
  const numbers = new Map();
  const owners = new Map();
  let highest = 0;
  for (const row of existing.flat()) {
    if (!row.student_number) continue;
    const match = /^Student (\d{3,})$/.exec(row.student_number);
    const number = match ? Number(match[1]) : NaN;
    if (!row.session_code || !Number.isSafeInteger(number) || number < 1 ||
        (numbers.has(row.session_code) && numbers.get(row.session_code) !== number) ||
        (owners.has(number) && owners.get(number) !== row.session_code)) {
      throw new Error('Student numbers conflict with the saved session codes.');
    }
    numbers.set(row.session_code, number);
    owners.set(number, row.session_code);
    highest = Math.max(highest, number);
  }
  for (const row of [...existing.flat(), ...tables.flat()]) {
    if (row.session_code && !numbers.has(row.session_code)) numbers.set(row.session_code, ++highest);
  }
  return numbers;
}

function timestampMillis_(value) {
  // Require an explicit offset so date formatting never depends on the Sheet time zone.
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT.+(Z|[+-]\d\d:\d\d)$/.test(value)
    ? Date.parse(value) : NaN;
}

function readableRows_(records, layout, numbers) {
  const byId = new Map(records.map(row => [row.record_id, row]));
  const channelOrder = {workspace: 0, academic_ai: 1, scenario_dialogue: 2, decision: 3, document: 4};
  const order = records.map(row => {
    const timestamp = row.submitted_at ?? row.occurred_at;
    const millis = timestampMillis_(timestamp);
    const linked = ['before_ai', 'after_ai', 'student_choice'].includes(row.event_type) && byId.get(row.related_record_id);
    const source = linked || row;
    return {row, timestamp, millis, number: numbers.get(row.session_code), channel: channelOrder[source.channel] ?? 5,
      sequence: Number(source.sequence || 0), offset: linked ? row.event_type === 'before_ai' ? -1 : 1 : 0};
  });
  const timeOrder = value => Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
  order.sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) ||
    Number(a.row.activity_id) - Number(b.row.activity_id) || timeOrder(a.millis) - timeOrder(b.millis) ||
    a.channel - b.channel || a.sequence - b.sequence || a.offset - b.offset);

  const rows = order.map(({row, timestamp, millis, number}) => {
    const value = {
      ...row,
      student_number: number ? `Student ${String(number).padStart(3, '0')}` : '',
      activity: row.activity_id ? `Activity ${row.activity_id}` : '',
      // A Sheets serial number displays the UTC instant independently of spreadsheet settings.
      date_time: Number.isFinite(millis) ? millis / 86400000 + 25569 : timestamp,
      who: row.role ? SPEAKER_LABELS[row.role] || row.role
        : ['tool_switch', 'final_submission'].includes(row.event_type) ? 'Student' : 'System',
      action_type: ACTION_LABELS[row.event_type] || row.event_type,
    };
    return layout.map(([field]) => value[field]);
  });
  return [layout.map(([, label]) => label), ...rows];
}

function writeRows_(spreadsheet, name, rows, layout, questions, formatted) {
  const sheet = spreadsheet.getSheetByName(name) || spreadsheet.insertSheet(name);
  const width = rows[0].length;
  const missingRows = rows.length - sheet.getMaxRows();
  const missingColumns = width - sheet.getMaxColumns();
  if (missingRows > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missingRows);
  if (missingColumns > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), missingColumns);
  if (sheet.getFilter()) sheet.getFilter().remove();
  const range = sheet.getRange(1, 1, rows.length, width);
  range.setValues(rows.map(row => row.map(safeCell_))).setWrap(true).setVerticalAlignment('top');
  if (!formatted) {
    sheet.setFrozenRows(1);
    sheet.setRowHeight(1, 44);
    const header = sheet.getRange(1, 1, 1, width);
    header.setFontWeight('bold').setBackground('#142B3A').setFontColor('#FFFFFF').setVerticalAlignment('middle');
    if (name === MASUL_SHEETS[0] && Array.isArray(questions) && questions.length === 4) {
      header.setNotes([layout.map(([field]) => field.startsWith('reflection_') ? questions[Number(field.slice(-1)) - 1] : null)]);
    }
    const visible = layout.findIndex(([, , size]) => size === null);
    layout.slice(0, visible).forEach(([, , size], index) => sheet.setColumnWidth(index + 1, size * 7));
    sheet.showColumns(1, visible);
    sheet.hideColumns(visible + 1, width - visible);
  }
  if (rows.length > 1) {
    const body = rows.slice(1);
    const backgrounds = body.map((row, index) => {
      const colors = Array(width).fill(index % 2 ? '#F3F6FA' : '#FFFFFF');
      colors[1] = ACTIVITY_COLORS[row[1]] || colors[1];
      return colors;
    });
    sheet.getRange(2, 1, body.length, width).setBackgrounds(backgrounds);
    sheet.getRange(2, 2, body.length).setFontWeight('bold');
    sheet.getRange(2, 3, body.length).setNumberFormat(DATE_FORMAT);
  }
  range.createFilter();
}

function verifyStoredRecords_(spreadsheet, incoming, merged) {
  const stored = MASUL_SHEETS.map((name, index) => readRecords_(sheetRows_(spreadsheet, name), STUDY_LAYOUTS[index]));
  if (stored.includes(null)) throw new Error('The saved Sheet headers could not be read.');
  const importantFields = [
    ['session_code', 'activity_id', 'final_response', 'reflection_1', 'reflection_2', 'reflection_3', 'reflection_4'],
    ['session_code', 'activity_id', 'event_type', 'role', 'content', 'draft_snapshot', 'related_record_id'],
  ];
  const verifiedIds = {};
  for (const [index, name] of MASUL_SHEETS.entries()) {
    const byId = new Map(stored[index].map(row => [row.record_id, row]));
    if (byId.size !== merged[index].length || merged[index].some(row => !byId.has(row.record_id))) {
      throw new Error('The saved Sheet is missing expected records.');
    }
    for (const row of incoming[index]) {
      const actual = byId.get(row.record_id);
      if (importantFields[index].some(field => String(actual[field] ?? '') !== String(row[field] ?? ''))) {
        throw new Error('A saved research record did not match the submission.');
      }
    }
    verifiedIds[name] = incoming[index].map(row => row.record_id);
  }
  return {
    verified_record_ids: verifiedIds,
    stored_session_count: new Set(stored[0].map(row => row.session_code).filter(Boolean)).size,
    stored_activity_count: stored[0].length,
    stored_action_count: stored[1].length,
    row_count: stored.reduce((count, rows) => count + rows.length, 0),
  };
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  let acquired = false;
  let recovery = {backed: [], pending: new Map(), archived: MASUL_SHEETS.map(() => [])};
  let recoveryStatus = 'disabled';
  try {
    if (!lock.tryLock(30000)) return jsonResponse_({ok: false, error: 'busy'});
    acquired = true;
    const payload = JSON.parse((e.postData && e.postData.contents) || '{}');
    const properties = PropertiesService.getScriptProperties();
    const secret = properties.getProperty('MASUL_WEBHOOK_SECRET');
    if (!secret || payload.webhook_secret !== secret) return jsonResponse_({ok: false, error: 'unauthorized'});
    if (payload.schema !== MASUL_SCHEMA || payload.spreadsheet_id !== MASUL_SPREADSHEET_ID) {
      return jsonResponse_({ok: false, error: 'invalid_payload'});
    }
    const incoming = MASUL_SHEETS.map((name, index) => readRecords_(payload.tables?.[name], STUDY_LAYOUTS[index], true));
    if (incoming.includes(null)) return jsonResponse_({ok: false, error: 'invalid_payload'});
    try {
      const folder = recoveryFolder_(properties);
      if (folder) {
        recovery = stageRecovery_(folder, payload.tables, incoming, payload.recover_pending === true);
        recoveryStatus = 'active';
      }
    } catch (error) {
      recoveryStatus = 'failed';
      console.error('MASUL Drive recovery failed. Check the folder configuration and pending backup files.');
    }
    const backupReceipt = {backup_status: recoveryStatus, backup_session_codes: recovery.backed};
    const spreadsheet = SpreadsheetApp.openById(MASUL_SPREADSHEET_ID);
    const originalRows = MASUL_SHEETS.map(name => sheetRows_(spreadsheet, name));
    const existing = originalRows.map((rows, index) => readRecords_(rows, STUDY_LAYOUTS[index]));
    if (existing.includes(null)) {
      return jsonResponse_({ok: false, error: 'unexpected_existing_headers', ...backupReceipt});
    }
    const legacy = legacyProjection_(spreadsheet);
    const merged = incoming.map((records, index) => mergeRecords_(records, [...recovery.archived[index], ...legacy[index]], existing[index]));
    const numbers = studentNumbers_(existing, merged);
    const tables = merged.map((records, index) => readableRows_(records, STUDY_LAYOUTS[index], numbers));
    let backupId;
    try {
      const migrating = existing.some(records => records.some(record => !record.student_number));
      backupId = backupSpreadsheet_(properties, migrating || MASUL_LEGACY_SHEETS.some(name => {
        const sheet = spreadsheet.getSheetByName(name);
        return sheet && !sheet.isSheetHidden();
      }));
    } catch (error) {
      return jsonResponse_({ok: false, error: 'backup_failed', ...backupReceipt});
    }
    MASUL_SHEETS.forEach((name, index) => {
      const formatted = originalRows[index].length > 0 &&
        JSON.stringify(originalRows[index][0]) === JSON.stringify(tables[index][0]);
      writeRows_(spreadsheet, name, tables[index], STUDY_LAYOUTS[index], payload.reflection_questions, formatted);
    });
    SpreadsheetApp.flush();
    for (const name of MASUL_LEGACY_SHEETS) {
      const tab = spreadsheet.getSheetByName(name);
      if (tab && !tab.isSheetHidden()) tab.hideSheet();
    }
    SpreadsheetApp.flush();
    const finalRecords = incoming.map((records, index) => {
      const recoveredIds = new Set(recovery.archived[index].map(row => row.record_id));
      return mergeRecords_(records, [], merged[index].filter(row => recoveredIds.has(row.record_id)));
    });
    const receipt = verifyStoredRecords_(spreadsheet, finalRecords, merged);
    const syncedSessions = new Set(finalRecords[0].map(row => row.session_code));
    for (const [code, file] of recovery.pending) {
      if (syncedSessions.has(code)) file.setName(`masul-${code}.json`);
    }
    // Python checks the IDs in its original request. Recovered rows contribute to the totals.
    receipt.verified_record_ids = Object.fromEntries(MASUL_SHEETS.map((name, index) =>
      [name, incoming[index].map(row => row.record_id)]));
    return jsonResponse_({
      ok: true, schema: MASUL_SCHEMA, spreadsheet_id: spreadsheet.getId(), backup_id: backupId,
      sheet_count: MASUL_SHEETS.length, ...receipt, ...backupReceipt,
    });
  } catch (error) {
    return jsonResponse_({ok: false, error: 'sheet_update_failed', backup_status: recoveryStatus,
      backup_session_codes: recovery.backed});
  } finally {
    if (acquired) lock.releaseLock();
  }
}

// The Sheet owner can run this from the editor when the MASUL server is unavailable.
function recoverMasulBackups() {
  const properties = PropertiesService.getScriptProperties();
  const tables = Object.fromEntries(MASUL_SHEETS.map((name, index) => {
    const fields = STUDY_LAYOUTS[index].map(([field]) => field)
      .filter(field => field !== 'record_id' && !DERIVED_FIELDS.has(field));
    return [name, [['record_id', ...fields]]];
  }));
  const body = {schema: MASUL_SCHEMA, spreadsheet_id: MASUL_SPREADSHEET_ID,
    webhook_secret: properties.getProperty('MASUL_WEBHOOK_SECRET'), tables, recover_pending: true};
  const receipt = JSON.parse(doPost({postData: {contents: JSON.stringify(body)}}).getContent());
  if (!receipt.ok || receipt.backup_status !== 'active') {
    throw new Error(`MASUL recovery needs attention (${receipt.error || receipt.backup_status}).`);
  }
  console.log(`MASUL verified ${receipt.stored_session_count} sessions in the study Sheet.`);
}
