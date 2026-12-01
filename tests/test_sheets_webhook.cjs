const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = join(__dirname, '..');
const source = readFileSync(join(root, 'deployment', 'MASUL_Google_Sheets_Webhook.gs'), 'utf8');
const id = '1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g';
const secret = 'synthetic-webhook-test-secret';
const activityTab = 'Student Activity Records';
const actionTab = 'AI Conversations & Actions';
const fixtures = JSON.parse(execFileSync(process.platform === 'win32' ? 'py' : 'python3', ['-c', `
import io, json, os
from pathlib import Path
from tempfile import TemporaryDirectory
from openpyxl import load_workbook
from google_sheets_sync import build_google_sheets_payload
from research_export import build_workbook
from research_store import ResearchStore
from run import normalise_payload

fixture_path = Path('examples/synthetic_component2_sessions.json')
records = json.loads(fixture_path.read_text(encoding='utf-8'))
Path('.tmp').mkdir(exist_ok=True)
with TemporaryDirectory(dir='.tmp') as directory:
    legacy, incoming = [], []
    for index, record in enumerate(records):
        store = ResearchStore(Path(directory) / f'demo-{index}.sqlite3', Path('migrations/001_component2_research.sql'))
        store.submit(normalise_payload(record))
        dataset = store.export_dataset()
        if index == 0:
            workbook = load_workbook(io.BytesIO(build_workbook(dataset)), read_only=True, data_only=True)
            legacy = {sheet.title: list(sheet.values) for sheet in workbook}
            workbook.close()
        else:
            incoming.append(build_google_sheets_payload(dataset, '${id}'))
    captured = None
    if capture_dir := os.environ.get('MASUL_TEST_CAPTURE_DATA_DIR'):
        database = Path(capture_dir) / 'masul_component2_demo.sqlite3'
        assert database.is_file(), database
        store = ResearchStore(database, Path('migrations/001_component2_research.sql'))
        dataset = store.export_dataset()
        assert len(dataset['sessions']) == 1 and dataset['sessions'][0]['completion_status'] == 'complete'
        captured = build_google_sheets_payload(dataset, '${id}')
    print(json.dumps({'legacy': legacy, 'incoming': incoming, 'empty': build_google_sheets_payload({}, '${id}'), 'captured': captured}))
`], {cwd: root, encoding: 'utf8'}));

function environment() {
  const tabs = new Map(Object.entries(structuredClone(fixtures.legacy)));
  const log = [];
  const notes = new Map();
  const properties = new Map([['MASUL_WEBHOOK_SECRET', secret]]);
  const options = {failBackup: false, failTab: ''};
  let backup;
  const sheet = name => ({
    name,
    getLastRow: () => tabs.get(name).length,
    getDataRange: () => ({getValues: () => tabs.get(name)}),
    getMaxRows: () => 1,
    getMaxColumns: () => 1,
    insertRowsAfter: () => {},
    insertColumnsAfter: () => {},
    setFrozenRows: () => {},
    getFilter: () => null,
    getRange: (_row, column) => ({
      setValues: rows => {
        if (name === options.failTab) throw Error('Test write failed');
        log.push(`write:${name}`);
        tabs.set(name, JSON.parse(JSON.stringify(rows)));
      },
      setFontWeight() { return this; }, setBackground() { return this; }, setFontColor() { return this; },
      setNote: value => notes.set(`${name}:${column}`, value),
      createFilter: () => {},
    }),
  });
  const destination = {
    getSheetByName: name => tabs.has(name) ? sheet(name) : null,
    insertSheet: name => { log.push(`insert:${name}`); tabs.set(name, []); return sheet(name); },
    deleteSheet: ({name}) => { log.push(`delete:${name}`); tabs.delete(name); },
  };
  const context = vm.createContext({
    LockService: {getScriptLock: () => ({tryLock: () => true, releaseLock: () => {}})},
    PropertiesService: {getScriptProperties: () => ({getProperty: key => properties.get(key), setProperty: (key, value) => properties.set(key, value)})},
    ContentService: {MimeType: {JSON: 'json'}, createTextOutput: value => ({setMimeType: () => value})},
    SpreadsheetApp: {openById: key => { assert.equal(key, id); return destination; }, flush: () => {}},
    DriveApp: {getFileById: key => {
      if (key === 'test-backup-id') return {isTrashed: () => false};
      assert.equal(key, id);
      return {
        getParents: () => ({hasNext: () => true, next: () => 'original-folder'}), getName: () => 'Existing MASUL Sheet',
        makeCopy: (name, folder) => {
          if (options.failBackup) throw Error('Test backup failed');
          assert.match(name, /backup before two-tab migration/);
          assert.equal(folder, 'original-folder');
          log.push('backup');
          backup = Object.fromEntries(structuredClone(tabs));
          return {getId: () => 'test-backup-id'};
        },
      };
    }},
  });
  vm.runInContext(source, context);
  const send = payload => JSON.parse(context.doPost({postData: {contents: JSON.stringify({webhook_secret: secret, ...payload})}}));
  return {tabs, log, notes, options, send, backup: () => backup};
}

test('the Python payload migrates the same spreadsheet only after backup and preserves rows across syncs', () => {
  const receiver = environment();
  const first = receiver.send(fixtures.incoming[0]);
  assert.equal(first.ok, true);
  assert.equal(first.spreadsheet_id, id);
  assert.equal(first.backup_id, 'test-backup-id');
  assert.equal(first.sheet_count, 2);
  assert.equal(receiver.log[0], 'backup');
  assert.deepEqual(receiver.backup(), fixtures.legacy);
  assert.equal(receiver.log.indexOf(`write:${actionTab}`) < receiver.log.indexOf('delete:01_Sessions'), true);
  assert.deepEqual([...receiver.tabs.keys()], [activityTab, actionTab]);

  const initial = structuredClone(receiver.tabs.get(activityTab));
  const [oldHeaders, ...oldReflections] = fixtures.legacy['07_Reflections'];
  const legacySession = oldReflections[0][oldHeaders.indexOf('session_code')];
  const legacyActivity = initial.slice(1).find(row => row[0] === `${legacySession}:1`);
  for (let number = 1; number <= 4; number++) {
    const original = oldReflections[number - 1][oldHeaders.indexOf('answer_text')];
    const index = initial[0].indexOf(`reflection_${number}`);
    assert.equal(legacyActivity[index], original);
    assert.equal(receiver.notes.get(`${activityTab}:${index + 1}`), oldReflections[number - 1][oldHeaders.indexOf('question_text')]);
  }
  assert.equal(receiver.send(fixtures.incoming[0]).row_count, first.row_count);
  const second = receiver.send(fixtures.incoming[1]);
  assert.equal(second.ok, true);
  assert.ok(second.row_count > first.row_count);
  assert.deepEqual(receiver.tabs.get(activityTab).slice(0, initial.length), initial);
  assert.equal(receiver.log.filter(event => event === 'backup').length, 1);
});

test('backup failure or an incorrect spreadsheet ID leaves every tab untouched', () => {
  const receiver = environment();
  receiver.options.failBackup = true;
  assert.equal(receiver.send(fixtures.incoming[0]).error, 'backup_failed');
  assert.equal(receiver.send({...fixtures.incoming[0], spreadsheet_id: 'different-sheet'}).error, 'invalid_payload');
  assert.deepEqual(Object.fromEntries(receiver.tabs), fixtures.legacy);
  assert.deepEqual(receiver.log, []);
});

test('a header-only retry migrates the existing sheet without local sessions or placeholder records', () => {
  const receiver = environment();
  const receipt = receiver.send(fixtures.empty);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.spreadsheet_id, id);
  assert.equal(receipt.sheet_count, 2);
  assert.equal(receiver.log[0], 'backup');
  assert.deepEqual(receiver.backup(), fixtures.legacy);
  assert.deepEqual([...receiver.tabs.keys()], [activityTab, actionTab]);
  const sessionColumn = receiver.tabs.get(activityTab)[0].indexOf('session_code');
  const legacySessionColumn = fixtures.legacy['02_Activities'][0].indexOf('session_code');
  assert.deepEqual(receiver.tabs.get(activityTab).slice(1).map(row => row[sessionColumn]),
    fixtures.legacy['02_Activities'].slice(1).map(row => row[legacySessionColumn]));
  assert.equal(receiver.send(fixtures.empty).row_count, receipt.row_count);
});

test('partial migration keeps the legacy tabs available and safely retries with the original backup', () => {
  const receiver = environment();
  receiver.options.failTab = actionTab;
  assert.equal(receiver.send(fixtures.incoming[0]).error, 'sheet_update_failed');
  assert.equal(receiver.log.some(event => event.startsWith('delete:')), false);
  receiver.options.failTab = '';
  assert.equal(receiver.send(fixtures.incoming[0]).ok, true);
  assert.deepEqual([...receiver.tabs.keys()], [activityTab, actionTab]);
  assert.deepEqual(receiver.backup(), fixtures.legacy);
});

test('the existing two-tab receiver writes the complete browser-captured session and retries without duplicates',
  {skip: !fixtures.captured}, () => {
    const receiver = environment();
    assert.equal(receiver.send(fixtures.empty).ok, true);
    const existing = structuredClone(receiver.tabs);
    const receipt = receiver.send(fixtures.captured);
    assert.equal(receipt.ok, true);
    assert.equal(receipt.spreadsheet_id, id);
    for (const name of [activityTab, actionTab]) {
      const previous = existing.get(name);
      assert.deepEqual(receiver.tabs.get(name), [...previous, ...fixtures.captured.tables[name].slice(1)]);
    }
    const [headers, ...rows] = fixtures.captured.tables[actionTab];
    const timestamp = headers.indexOf('occurred_at');
    const times = rows.map(row => row[timestamp]);
    assert.ok(times.every(time => typeof time === 'string' && !Number.isNaN(Date.parse(time))));
    assert.deepEqual(times, [...times].sort());
    const synced = structuredClone(receiver.tabs);
    assert.equal(receiver.send(fixtures.captured).row_count, receipt.row_count);
    assert.deepEqual(receiver.tabs, synced);
  });
