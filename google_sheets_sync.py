"""Server-side Google Sheets snapshot sync through an approved Apps Script webhook."""
from __future__ import annotations

import json
import urllib.request
from urllib.error import HTTPError
from urllib.parse import urlsplit

from research_store import REFLECTION_QUESTIONS
from study_sheet_export import STUDY_SHEETS, build_study_tables


class GoogleSheetsSyncError(RuntimeError):
    def __init__(self, message, *, backup_codes=()):
        super().__init__(message)
        self.backup_codes = frozenset(backup_codes)


class GoogleSheetsPayloadTooLarge(GoogleSheetsSyncError):
    pass


def build_google_sheets_payload(dataset, spreadsheet_id):
    return {
        'schema': 'masul-component2-google-sheets-v2',
        'spreadsheet_id': spreadsheet_id,
        'reflection_questions': REFLECTION_QUESTIONS,
        'tables': build_study_tables(dataset),
    }


def _validate_webhook_url(value):
    parsed = urlsplit(value)
    if parsed.scheme != 'https' or parsed.hostname not in ('script.google.com', 'script.googleusercontent.com'):
        raise GoogleSheetsSyncError('Google Sheets webhook must be an HTTPS Google Apps Script URL.')


def sync_google_sheets(dataset, webhook_url, webhook_secret, spreadsheet_id, timeout=45, *, recover_pending=False):
    """Upsert activity and action rows into the existing spreadsheet."""
    _validate_webhook_url(webhook_url)
    if len(webhook_secret) < 24:
        raise GoogleSheetsSyncError('Google Sheets webhook secret must contain at least 24 characters.')
    if not spreadsheet_id or '/' in spreadsheet_id:
        raise GoogleSheetsSyncError('Invalid Google spreadsheet ID.')
    payload = build_google_sheets_payload(dataset, spreadsheet_id)
    payload['webhook_secret'] = webhook_secret
    if recover_pending:
        payload['recover_pending'] = True
    body = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if len(body) > 8_000_000:
        raise GoogleSheetsPayloadTooLarge('Google Sheets snapshot exceeds the safe webhook size; use the Excel export and review the deployment data plan.')
    request = urllib.request.Request(
        webhook_url, data=body, method='POST',
        headers={'Content-Type': 'application/json; charset=utf-8', 'User-Agent': 'MASUL-Component2/1.0'}
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            result = json.load(response)
    except HTTPError as error:
        if error.code in (401, 403):
            raise GoogleSheetsSyncError(f'Google blocked the Apps Script web app request (HTTP {error.code}). Check its deployment access.') from error
        raise GoogleSheetsSyncError(f'Google returned HTTP {error.code} for the Apps Script request.') from error
    except Exception as error:
        raise GoogleSheetsSyncError(f'Google Sheets sync failed: {type(error).__name__}.') from error
    reported_backups = result.get('backup_session_codes') if isinstance(result, dict) else None
    submitted_codes = {row['session_code'] for row in dataset.get('sessions', [])}
    backup_codes = sorted(
        submitted_codes.intersection(code for code in reported_backups if isinstance(code, str))
    ) if isinstance(reported_backups, list) else []
    if not isinstance(result, dict) or result.get('ok') is not True:
        if isinstance(result, dict) and result.get('error') == 'unauthorized':
            raise GoogleSheetsSyncError('Apps Script rejected the shared secret. Check that both configured values match.')
        if isinstance(result, dict) and result.get('error') == 'invalid_payload':
            raise GoogleSheetsSyncError('Apps Script needs the two-tab webhook version. Redeploy the existing web app.')
        if isinstance(result, dict) and result.get('error') == 'backup_failed':
            raise GoogleSheetsSyncError('Apps Script could not create the workbook backup. Check its Drive permissions.', backup_codes=backup_codes)
        if isinstance(result, dict) and result.get('error') == 'unexpected_existing_headers':
            raise GoogleSheetsSyncError('The existing Sheet headers could not be matched. Review them before retrying the layout update.', backup_codes=backup_codes)
        if isinstance(result, dict) and result.get('error') == 'sheet_update_failed':
            raise GoogleSheetsSyncError('Apps Script could not finish the Sheet update or verify the saved rows. Check its execution log.', backup_codes=backup_codes)
        raise GoogleSheetsSyncError('Google Sheets webhook rejected the snapshot.')
    backup_id = result.get('backup_id')
    row_count = result.get('row_count')
    if (result.get('schema') != payload['schema'] or result.get('spreadsheet_id') != spreadsheet_id
            or result.get('sheet_count') != len(STUDY_SHEETS) or not isinstance(backup_id, str) or not backup_id
            or backup_id == spreadsheet_id or type(row_count) is not int or row_count < 0):
        raise GoogleSheetsSyncError('Apps Script did not confirm both tabs on the configured spreadsheet.')
    expected_ids = {name: sorted(row[0] for row in rows[1:]) for name, rows in payload['tables'].items()}
    verified_ids = result.get('verified_record_ids')
    verified = isinstance(verified_ids, dict) and all(
        isinstance(verified_ids.get(name), list)
        and all(isinstance(record_id, str) for record_id in verified_ids[name])
        and sorted(verified_ids[name]) == expected_ids[name]
        for name in STUDY_SHEETS
    )
    counts = {field: result.get(field) for field in ('stored_session_count', 'stored_activity_count', 'stored_action_count')}
    if verified and (any(type(count) is not int or count < 0 for count in counts.values())
                     or counts['stored_activity_count'] + counts['stored_action_count'] != row_count
                     or counts['stored_session_count'] > counts['stored_activity_count']
                     or counts['stored_activity_count'] < len(expected_ids[STUDY_SHEETS[0]])
                     or counts['stored_action_count'] < len(expected_ids[STUDY_SHEETS[1]])):
        verified = False
    return {
        'ok': True,
        'verified': verified,
        'spreadsheet_id': spreadsheet_id,
        'sheet_count': len(STUDY_SHEETS),
        'row_count': row_count,
        'backup_status': result.get('backup_status', 'unavailable'),
        'backup_session_codes': backup_codes,
        **(counts if verified else {}),
    }
