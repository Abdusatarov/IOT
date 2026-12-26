import importlib.util
from pathlib import Path
import json
from datetime import datetime, timedelta, timezone
from uuid import uuid4
import pytest
from sqlalchemy import select, func
from sqlalchemy.orm import sessionmaker
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('json_import', ROOT / 'Script/import-json.py')
IMPORT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(IMPORT)


def rows(count=1):
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    return [{'measurement_id': str(uuid4()), 'device_id': 'IMPORT-TEST',
             'temperature_c': 0.0, 'humidity_pct': 40.0, 'mq135_raw': 50,
             'latitude': None, 'longitude': None, 'gps_accuracy_m': None,
             'altitude_m': None if i % 2 == 0 else 123.0,
             'measured_at': (start + timedelta(seconds=10*i)).isoformat(), 'synced': True}
            for i in range(count)]


@pytest.mark.parametrize('wrapper', [False, True])
def test_bom_export_and_raw_array_preserve_values(tmp_path, wrapper):
    data = rows(2)
    path = tmp_path / 'export.json'
    path.write_text(json.dumps({'exported_at': 'fixture', 'measurements': data} if wrapper else data), encoding='utf-8-sig')
    original = path.read_bytes()
    parsed, digest = IMPORT.read_export(path)
    assert parsed == data and len(digest) == 64
    assert path.read_bytes() == original


@pytest.mark.parametrize('kind', ['json', 'empty', 'missing_uuid', 'no_timezone', 'conflict'])
def test_invalid_file_is_rejected_before_network_or_backup(tmp_path, monkeypatch, kind):
    data = rows()
    if kind == 'missing_uuid':
        del data[0]['measurement_id']
    if kind == 'no_timezone':
        data[0]['measured_at'] = '2026-01-01T12:00:00'
    if kind == 'conflict':
        data.append({**data[0], 'mq135_raw': 200})
    path = tmp_path / 'input.json'
    path.write_text('{' if kind == 'json' else json.dumps([] if kind == 'empty' else data))
    def forbidden(*args, **kwargs):
        raise AssertionError('No network or backup is allowed for invalid input')
    monkeypatch.setattr(IMPORT, 'LocalAPI', forbidden)
    monkeypatch.setattr(IMPORT, 'create_backup', forbidden)
    assert IMPORT.main([str(path)]) == 2


def test_check_mode_never_uses_server_or_database(tmp_path, monkeypatch):
    path = tmp_path / 'valid.json'
    path.write_text(json.dumps(rows(2)))
    def forbidden(*args, **kwargs):
        raise AssertionError('Read-only mode must not use server or database')
    monkeypatch.setattr(IMPORT, 'LocalAPI', forbidden)
    monkeypatch.setattr(IMPORT, 'create_backup', forbidden)
    assert IMPORT.main([str(path), '--check']) == 0


def test_partial_hour_report_clears_only_after_complete_batch():
    data = rows(1001)
    report = IMPORT.new_report(Path('fixture.json'), len(data), 'fixture')
    calls = []
    def request(path, payload):
        assert path == '/api/v1/import'
        batch = payload['measurements']
        calls.append(len(batch))
        complete = len(calls) == 2
        return {'accepted': 0, 'duplicates': len(batch), 'rejected': 0, 'results': [],
                'storage': {'detailed_saved': len(batch), 'hours': [{'device_id': 'IMPORT-TEST',
                    'hour_start': '2026-01-01T00:00:00+00:00', 'complete': complete,
                    'status': 'rebuilt' if complete else 'preserved_incomplete',
                    'missing': 0 if complete else 1, 'reason': 'complete' if complete else 'awaiting_detailed_baseline'}]}}
    progress = []
    IMPORT.import_rows(data, request, report, lambda r: progress.append(len(r['incomplete_hours'])))
    assert calls == [1000, 1] and progress == [1, 0]
    assert report['detailed_saved'] == 1001 and report['rebuilt_hours'] == 1
    assert report['duplicates'] == 1001 and report['incomplete_hours'] == []


def test_interrupted_import_keeps_confirmed_progress():
    data = rows(1001)
    report = IMPORT.new_report(Path('fixture.json'), len(data), 'fixture')
    def request(path, payload):
        if report['processed_records']:
            raise IMPORT.ImportFailure('Temporary disconnection')
        return {'accepted': 1000, 'duplicates': 0, 'rejected': 0, 'results': [],
                'storage': {'detailed_saved': 1000, 'hours': []}}
    with pytest.raises(IMPORT.ImportFailure):
        IMPORT.import_rows(data, request, report)
    assert report['processed_records'] == 1000
    assert report['detailed_saved'] == 1000 and report['completed'] is False


def test_real_dual_backend_batches_and_repeat_are_idempotent(tmp_path):
    from app.config import Settings
    from app.main import create_app
    from app.db import Base
    from app.dual_storage import initialize_dual
    from app.models import DetailedMeasurement, HourlyMeasurement
    application = create_app(Settings(database_url='sqlite:///' + str(tmp_path/'temporary.db'),
                                    dual_storage=True, api_key=None, _env_file=None))
    Base.metadata.create_all(application.state.engine)
    initialize_dual(sessionmaker(application.state.engine, expire_on_commit=False))
    data = rows(1001)
    try:
        with TestClient(application) as client:
            def request(path, payload):
                response = client.post(path, json=payload)
                assert response.status_code == 200
                return response.json()
            first = IMPORT.new_report(Path('fixture.json'), len(data), 'fixture')
            IMPORT.import_rows(data, request, first)
            with application.state.sessions() as session:
                before = list(session.execute(select(HourlyMeasurement.hour_start, HourlyMeasurement.sample_count,
                    HourlyMeasurement.mq135_raw, HourlyMeasurement.temperature_c).order_by(HourlyMeasurement.hour_start)))
                assert sum(r.sample_count for r in before) == 1001
            repeated = IMPORT.new_report(Path('fixture.json'), len(data), 'fixture')
            IMPORT.import_rows(data, request, repeated)
            with application.state.sessions() as session:
                after = list(session.execute(select(HourlyMeasurement.hour_start, HourlyMeasurement.sample_count,
                    HourlyMeasurement.mq135_raw, HourlyMeasurement.temperature_c).order_by(HourlyMeasurement.hour_start)))
                assert before == after
                assert session.scalar(select(func.count()).select_from(DetailedMeasurement)) == 1001
            assert first['accepted'] == 1001 and first['detailed_saved'] == 1001
            assert repeated['duplicates'] == 1001 and repeated['detailed_saved'] == 0
    finally:
        application.state.engine.dispose()
