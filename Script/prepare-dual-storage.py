"""Prepare two working tables, leaving the original history untouched."""
import argparse
import json
from pathlib import Path
import socket
import sqlite3
import sys
from datetime import datetime, timezone
from sqlalchemy.orm import sessionmaker
from sqlalchemy.engine import make_url
ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / 'air-quality-backend'
sys.path.insert(0, str(BACKEND))
from app.config import Settings
from app.db import make_engine
from app.dual_storage import initialize_dual, initialized


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--prepare', action='store_true', help='Explicitly prepare before enabling DUAL_STORAGE')
    args = parser.parse_args()
    settings = Settings()
    if not settings.dual_storage and not args.prepare:
        print('Dual-table mode disabled; existing storage unchanged')
        return
    engine = make_engine(settings.database_url)
    sessions = sessionmaker(engine, expire_on_commit=False)
    try:
        with sessions() as session:
            state = initialized(session)
            if state:
                print(json.dumps({**state.value, 'already_initialized': True}))
                return
        url = make_url(settings.database_url)
        if engine.dialect.name != 'sqlite' or not url.database or url.database == ':memory:':
            raise RuntimeError('This preparation command requires a file SQLite database')
        source = Path(url.database).resolve()
        if source == (BACKEND / 'air_quality.db').resolve():
            with socket.socket() as probe:
                if probe.connect_ex(('127.0.0.1', 8002)) == 0:
                    raise RuntimeError('Stop backend on 8002 before preparing its working database')
        target = ROOT.parent / 'air-quality-archive-20261118-225258' / 'database-backups' / ('air_quality-before-dual-prepare-'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')+'.db')
        target.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(source.as_uri()+'?mode=ro', uri=True) as db, sqlite3.connect(target) as backup:
            db.backup(backup)
            if backup.execute('pragma integrity_check').fetchone()[0] != 'ok':
                raise RuntimeError('Backup integrity check failed')
        print('Verified preparation backup: '+str(target))
        print(json.dumps(initialize_dual(sessions)))
    finally:
        engine.dispose()


if __name__ == '__main__':
    main()
