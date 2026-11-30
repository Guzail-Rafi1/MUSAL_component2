"""Server-side Google Sheets snapshot sync through an approved Apps Script webhook."""
from __future__ import annotations

import io
import json
import urllib.request
from urllib.error import HTTPError
from urllib.parse import urlsplit

from openpyxl import load_workbook

from research_export import SHEETS, build_workbook


class GoogleSheetsSyncError(RuntimeError):
    pass


def build_google_sheets_payload(dataset, spreadsheet_id):
    """Convert the exact 12-sheet research workbook into JSON-safe row arrays."""
    workbook = load_workbook(io.BytesIO(build_workbook(dataset)), read_only=True, data_only=True)
    tables = {}
    for sheet_name in SHEETS:
        worksheet = workbook[sheet_name]
        tables[sheet_name] = [
            ['' if value is None else value for value in row]
            for row in worksheet.iter_rows(values_only=True)
        ]
    return {
        'schema': 'masul-component2-google-sheets-v1',
        'spreadsheet_id': spreadsheet_id,
        'replace_snapshot': True,
        'tables': tables
    }


def _validate_webhook_url(value):
    parsed = urlsplit(value)
    if parsed.scheme != 'https' or parsed.hostname not in ('script.google.com', 'script.googleusercontent.com'):
        raise GoogleSheetsSyncError('Google Sheets webhook must be an HTTPS Google Apps Script URL.')


def sync_google_sheets(dataset, webhook_url, webhook_secret, spreadsheet_id, timeout=45):
    """Replace the configured spreadsheet tabs with the latest normalized snapshot."""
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
        raise GoogleSheetsSyncError('Google Sheets webhook rejected the snapshot.')
    return {
        'ok': True,
        'spreadsheet_id': spreadsheet_id,
        'sheet_count': int(result.get('sheet_count', len(SHEETS))),
        'row_count': int(result.get('row_count', 0))
    }
