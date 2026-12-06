"""Server-side Google Sheets snapshot sync through an approved Apps Script webhook."""
from __future__ import annotations

import json
import urllib.request
from urllib.error import HTTPError
from urllib.parse import urlsplit

from research_store import REFLECTION_QUESTIONS
from study_sheet_export import STUDY_SHEETS, build_study_tables


class GoogleSheetsSyncError(RuntimeError):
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


def sync_google_sheets(dataset, webhook_url, webhook_secret, spreadsheet_id, timeout=45):
    """Upsert activity and action rows into the existing spreadsheet."""
    _validate_webhook_url(webhook_url)
    if len(webhook_secret) < 24:
        raise GoogleSheetsSyncError('Google Sheets webhook secret must contain at least 24 characters.')
    if not spreadsheet_id or '/' in spreadsheet_id:
        raise GoogleSheetsSyncError('Invalid Google spreadsheet ID.')
    payload = build_google_sheets_payload(dataset, spreadsheet_id)
    payload['webhook_secret'] = webhook_secret
    body = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if len(body) > 8_000_000:
        raise GoogleSheetsSyncError('Google Sheets snapshot exceeds the safe webhook size; use the Excel export and review the deployment data plan.')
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
    if not isinstance(result, dict) or result.get('ok') is not True:
        if isinstance(result, dict) and result.get('error') == 'unauthorized':
            raise GoogleSheetsSyncError('Apps Script rejected the shared secret. Check that both configured values match.')
        if isinstance(result, dict) and result.get('error') == 'invalid_payload':
            raise GoogleSheetsSyncError('Apps Script needs the two-tab webhook version. Redeploy the existing web app.')
        if isinstance(result, dict) and result.get('error') == 'backup_failed':
            raise GoogleSheetsSyncError('Apps Script could not create the backup in the spreadsheet’s Drive folder. Check its Drive permissions.')
        if isinstance(result, dict) and result.get('error') == 'unexpected_existing_headers':
            raise GoogleSheetsSyncError('The existing Sheet headers could not be matched. Review them before retrying the layout update.')
        raise GoogleSheetsSyncError('Google Sheets webhook rejected the snapshot.')
    backup_id = result.get('backup_id')
    row_count = result.get('row_count')
    if (result.get('schema') != payload['schema'] or result.get('spreadsheet_id') != spreadsheet_id
            or result.get('sheet_count') != len(STUDY_SHEETS) or not isinstance(backup_id, str) or not backup_id
            or backup_id == spreadsheet_id or type(row_count) is not int or row_count < 0):
        raise GoogleSheetsSyncError('Apps Script did not confirm both tabs on the configured spreadsheet.')
    return {
        'ok': True,
        'spreadsheet_id': spreadsheet_id,
        'sheet_count': len(STUDY_SHEETS),
        'row_count': row_count,
    }
