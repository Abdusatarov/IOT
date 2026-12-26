from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from app.config import Settings
from app.main import create_app
from app.models import Measurement, DetailedMeasurement, HourlyMeasurement, SyncReceipt
from app.dual_storage import initialize_dual
import app.dual_storage as dual_module


def sample(base, minute=0, **values):
    return {**base, 'measurement_id': str(uuid4()), 'mq135_raw': 60,
            'measured_at': f'2026-12-25T10:{minute:02d}:00Z', **values}


def send(client, *rows, replay=False):
    response = client.post('/api/v1/import' if replay else '/api/v1/sync', json={'measurements': list(rows)})
    assert response.status_code == 200, response.text
    return response.json()


def open_dual(app, processor=None):
    application = create_app(Settings(database_url=str(app.state.engine.url), api_key=None,
                                     hourly_storage=True, dual_storage=True, _env_file=None), processor=processor)
    initialize_dual(application.state.sessions)
    return application


def old_hour(app, rows):
    old = create_app(Settings(database_url=str(app.state.engine.url), api_key=None,
                            hourly_storage=True, dual_storage=False, _env_file=None))
    with TestClient(old) as client:
        send(client, *rows)
    old.state.engine.dispose()


def fingerprint(app):
    with app.state.engine.connect() as connection:
        values = [list(row) for row in connection.execute(text('SELECT * FROM measurements ORDER BY id'))]
        receipts = [list(row) for row in connection.execute(text('SELECT * FROM sync_receipts ORDER BY measurement_id'))]
    return hashlib.sha256(json.dumps([values, receipts], default=str).encode()).hexdigest()


def test_same_transaction_duplicate_null_altitude_and_filters(app, measurement):
    application = open_dual(app)
    with TestClient(application) as client:
        a = sample(measurement, temperature_c=0, humidity_pct=0, altitude_m=None)
        b = sample(measurement, 10, mq135_raw=80, temperature_c=10, humidity_pct=50, altitude_m=500)
        result = send(client, a, b)
        assert result['accepted'] == 2 and result['storage']['detailed_saved'] == 2
        hourly = client.get('/api/v1/measurements').json()
        assert hourly['total'] == 1
        saved = hourly['measurements'][0]
        assert saved['sample_count'] == 2 and saved['mq135_raw'] == 70 and saved['temperature_c'] == 5
        assert saved['altitude_m'] == 500
        raw = client.get('/api/v1/measurements/detailed', params={'device_id': a['device_id'],
                         'from': '2026-12-25T10:00:00Z', 'to': '2026-12-25T10:00:00Z'}).json()
        assert raw['total'] == 1 and raw['measurements'][0]['altitude_m'] is None
        query_raw=client.get('/api/v1/measurements',params={'resolution':'detailed','device_id':a['device_id']}).json()
        assert query_raw['resolution']=='detailed' and query_raw['total']==2
        assert client.get('/api/v1/measurements?resolution=bad').status_code==422
        assert raw['measurements'][0]['temperature_c'] == 0 and raw['measurements'][0]['humidity_pct'] == 0
        assert raw['measurements'][0]['hour_start'] is None and raw['measurements'][0]['sample_count'] == 1
        assert send(client, {**a, 'altitude_m': 999})['duplicates'] == 1
        assert client.get('/api/v1/measurements').json() == hourly
        assert client.get('/api/v1/measurements/detailed').json()['total'] == 2
        assert client.get('/api/v1/measurements/'+a['measurement_id']).json()['measurement_id'] == saved['measurement_id']
        assert client.get('/api/v1/measurements/detailed?from=2026-12-25T10:00:00').status_code == 422
        assert client.get('/api/v1/measurements/detailed?device_id=OTHER').json()['total'] == 0
        assert client.get('/api/v1/statistics').json()['metrics']['mq135_raw']['avg'] == 70
        assert client.get('/api/v1/dashboard/snapshot').json()['measurements'][0]['sample_count'] == 2
        assert client.get('/api/v1/calendar?year=2026').json()['days'][0]['avg'] == 70
    with application.state.sessions() as session:
        assert session.scalar(select(func.count()).select_from(Measurement)) == 0
    application.state.engine.dispose()


def test_transaction_rolls_back_both_tables(app, measurement, monkeypatch):
    application = open_dual(app)
    record = sample(measurement)
    original = dual_module._rebuild
    def fail(*args):
        raise RuntimeError('Injected failure after raw insert')
    monkeypatch.setattr(dual_module, '_rebuild', fail)
    with TestClient(application, raise_server_exceptions=False) as client:
        assert client.post('/api/v1/sync', json={'measurements': [record]}).status_code == 500
        assert client.get('/api/v1/measurements/detailed').json()['total'] == 0
        assert client.get('/api/v1/measurements').json()['total'] == 0
        monkeypatch.setattr(dual_module, '_rebuild', original)
        assert send(client, record)['accepted'] == 1
        assert client.get('/api/v1/measurements').json()['measurements'][0]['sample_count'] == 1
    application.state.engine.dispose()


def test_partial_baseline_preserved_full_replay_rebuilt_and_repeat_immutable(app, measurement):
    records = [sample(measurement, i*10, mq135_raw=60+20*i, temperature_c=10*i) for i in range(3)]
    old_hour(app, records)
    old_hash = fingerprint(app)
    application = open_dual(app)
    with TestClient(application) as client:
        before = client.get('/api/v1/measurements').json()['measurements'][0]
        part = send(client, *records[:2], replay=True)
        assert part['duplicates'] == 2 and part['storage']['detailed_saved'] == 2
        assert part['storage']['hours'][0]['missing'] == 1
        after = client.get('/api/v1/measurements').json()['measurements'][0]
        for field in ['mq135_raw', 'temperature_c', 'humidity_pct', 'sample_count', 'measured_at', 'altitude_m']:
            assert after[field] == before[field]
        done = send(client, records[2], replay=True)
        assert done['storage']['hours'][0]['status'] == 'rebuilt'
        assert client.get('/api/v1/storage/coverage').json()['hours'][0]['complete']
        final = client.get('/api/v1/measurements').json()
        assert final['measurements'][0]['sample_count'] == 3 and final['measurements'][0]['mq135_raw'] == 80
        repeat = send(client, *records, replay=True)
        assert repeat['duplicates'] == 3 and repeat['storage']['detailed_saved'] == 0
        assert client.get('/api/v1/measurements').json() == final
    assert fingerprint(app) == old_hash
    assert initialize_dual(application.state.sessions)['already_initialized'] is True
    application.state.engine.dispose()


def test_incomplete_replay_does_not_add_unknown_rows_to_baseline_but_live_can_progress(app, measurement):
    a, b = sample(measurement, mq135_raw=60), sample(measurement, 10, mq135_raw=80)
    old_hour(app, [a, b])
    application = open_dual(app)
    with TestClient(application) as client:
        live = sample(measurement, 30, mq135_raw=100)
        send(client, live)
        assert client.get('/api/v1/measurements').json()['measurements'][0]['sample_count'] == 3
        send(client, a, sample(measurement, 20, mq135_raw=200), replay=True)
        preserved = client.get('/api/v1/measurements').json()['measurements'][0]
        assert preserved['sample_count'] == 3 and preserved['mq135_raw'] == 80
        send(client, b, replay=True)
        rebuilt = client.get('/api/v1/measurements').json()['measurements'][0]
        assert rebuilt['sample_count'] == 4 and rebuilt['mq135_raw'] == 110
    application.state.engine.dispose()


def test_conflicting_baseline_payload_is_not_used_to_replace_average(app, measurement):
    a, b = sample(measurement, mq135_raw=60), sample(measurement, 10, mq135_raw=80)
    old_hour(app, [a, b])
    application = open_dual(app)
    with TestClient(application) as client:
        wrong_device = send(client, {**a, 'device_id': 'WRONG'}, replay=True)
        assert wrong_device['rejected'] == 1 and wrong_device['storage']['detailed_saved'] == 0
        report = send(client, {**a, 'mq135_raw': 1000}, b, replay=True)
        assert report['storage']['hours'][0]['reason'] == 'baseline_values_conflict'
        row = client.get('/api/v1/measurements').json()['measurements'][0]
        assert row['mq135_raw'] == 70 and row['sample_count'] == 2
    application.state.engine.dispose()


def test_concurrent_overlapping_batches_do_not_double_count(app, measurement):
    application = open_dual(app)
    records = [sample(measurement, i, mq135_raw=60+i) for i in range(6)]
    def request(batch):
        with TestClient(application) as client:
            return send(client, *batch)
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(request, [records[:4], records[2:], records]))
    assert sum(r['accepted'] for r in results) == 6
    with TestClient(application) as client:
        row = client.get('/api/v1/measurements').json()['measurements'][0]
        assert row['sample_count'] == 6 and row['mq135_raw'] == 62.5
        assert client.get('/api/v1/measurements/detailed').json()['total'] == 6
    application.state.engine.dispose()


def test_legacy_rows_copied_without_mutation_and_invalid_samples_not_averaged(client, app, measurement):
    legacy = [sample(measurement, mq135_raw=60), sample(measurement, 10, mq135_raw=80),
              sample(measurement, 20, mq135_raw=0, temperature_c=0, humidity_pct=0)]
    send(client, *legacy)
    old_hash = fingerprint(app)
    application = open_dual(app)
    with TestClient(application) as dual:
        assert dual.get('/api/v1/measurements/detailed').json()['total'] == 3
        row = dual.get('/api/v1/measurements').json()['measurements'][0]
        assert row['sample_count'] == 2 and row['mq135_raw'] == 70
        assert send(dual, *legacy, replay=True)['storage']['detailed_saved'] == 0
        send(dual, sample(measurement, 30, mq135_raw=0, temperature_c=0, humidity_pct=40))
        result = dual.get('/api/v1/measurements').json()['measurements'][0]
        assert result['mq135_raw'] == 70 and result['sample_count'] == 3
    assert fingerprint(app) == old_hash
    application.state.engine.dispose()


def test_detailed_route_disabled_in_old_mode_and_auth_enforced(client, app):
    assert client.get('/api/v1/measurements/detailed').status_code == 503
    application = create_app(Settings(database_url=str(app.state.engine.url), api_key='test-key',
                                     hourly_storage=True, dual_storage=True, _env_file=None))
    initialize_dual(application.state.sessions)
    with TestClient(application) as protected:
        assert protected.get('/api/v1/measurements/detailed').status_code == 401
        assert protected.get('/api/v1/storage/coverage').status_code == 401
        assert protected.get('/api/v1/measurements/detailed', headers={'X-API-Key': 'test-key'}).status_code == 200
    application.state.engine.dispose()


def test_unverifiable_old_receipts_preserve_mean(app, measurement):
    records = [sample(measurement, i*10, mq135_raw=60+20*i) for i in range(3)]
    old_hour(app, records)
    # Intentionally inconsistent metadata in the disposable fixture only.
    with app.state.sessions.begin() as session:
        session.scalar(select(Measurement)).sample_count = 4
    original = fingerprint(app)
    application = open_dual(app)
    with TestClient(application) as client:
        report = send(client, *records, replay=True)
        assert report['storage']['hours'][0]['reason'] == 'baseline_receipt_count_mismatch'
        saved = client.get('/api/v1/measurements').json()['measurements'][0]
        assert saved['sample_count'] == 4 and saved['mq135_raw'] == 80
    assert fingerprint(app) == original
    application.state.engine.dispose()


def test_late_null_gps_and_utc_hour_boundaries(app, measurement):
    application = open_dual(app)
    with TestClient(application) as client:
        newest = sample(measurement, 50, latitude=44, longitude=77, altitude_m=None)
        older = sample(measurement, 10, latitude=43, longitude=76, altitude_m=500)
        no_gps = sample(measurement, 59, latitude=None, longitude=None, altitude_m=None)
        send(client, newest)
        send(client, older, no_gps)
        saved = client.get('/api/v1/measurements/latest').json()
        assert saved['sample_count'] == 3
        assert saved['latitude'] == 44 and saved['altitude_m'] is None
        assert saved['gps_sample_at'].endswith('10:50:00Z')
        send(client, sample(measurement, measured_at='2026-12-25T16:00:00+05:00'),
             sample(measurement, device_id='SECOND'))
        assert client.get('/api/v1/measurements').json()['total'] == 3
        rows = client.get('/api/v1/measurements/detailed?device_id=ESP32-001').json()
        assert rows['total'] == 4
    application.state.engine.dispose()


def test_processing_failure_keeps_both_committed_tables(app, measurement):
    class Failure:
        def process(self, value):
            raise RuntimeError('Injected processor failure')
    application = open_dual(app, processor=Failure())
    with TestClient(application) as client:
        assert send(client, sample(measurement))['accepted'] == 1
        assert client.get('/api/v1/measurements/detailed').json()['total'] == 1
        saved = client.get('/api/v1/measurements').json()['measurements'][0]
        assert saved['sample_count'] == 1 and saved['processed']['status'] == 'failed'
    application.state.engine.dispose()
