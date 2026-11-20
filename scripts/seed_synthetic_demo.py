"""Load deterministic fictional records into the local demo SQLite database."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import run


def main():
    run.initialise()
    fixtures = json.loads((ROOT / 'examples' / 'synthetic_component2_sessions.json').read_text(encoding='utf-8'))
    inserted = duplicates = 0
    for record in fixtures:
        result = run.STORE.submit(run.normalise_payload(record), analysis_enabled=False)
        duplicates += int(result['duplicate'])
        inserted += int(not result['duplicate'])
    workbook = run.save_demo_excel_snapshot()
    print(f'Synthetic sessions inserted: {inserted}; already present: {duplicates}')
    print(f'Excel workbook saved: {workbook}')


if __name__ == '__main__':
    main()
