"""Create a consistent SQLite backup outside the working project."""
import argparse
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

root = Path(__file__).resolve().parent.parent
source = root / 'air-quality-backend' / 'air_quality.db'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, help='New backup file, e.g. E:/AirMonitor/air_quality.db')
args = parser.parse_args()
stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
target = (args.output if args.output else root.parent / 'air-quality-archive-20261118-225258' / 'database-backups' / ('air_quality-' + stamp + '.db')).expanduser().resolve()
if target == source.resolve() or target.is_relative_to(root.resolve()):
    raise SystemExit('Choose a backup destination outside the working project')
if target.exists():
    raise SystemExit('Refusing to overwrite existing file: ' + str(target))
if not source.is_file():
    raise SystemExit('Local database not found: ' + str(source))
target.parent.mkdir(parents=True, exist_ok=True)
with sqlite3.connect(source.as_uri() + '?mode=ro', uri=True) as database:
    with sqlite3.connect(target) as snapshot:
        database.backup(snapshot)
        if snapshot.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            raise SystemExit('Database integrity check failed; do not use this backup: ' + str(target))
        tables = {row[0] for row in snapshot.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        counts = {name: snapshot.execute('SELECT count(*) FROM '+name).fetchone()[0] for name in ('measurements', 'detailed_measurements', 'hourly_measurements') if name in tables}
print(f'Verified database backup (all tables): {counts}: {target}')
