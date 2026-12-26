"""Two working tables, one transaction, and conservative legacy-hour recovery.

The old measurements and sync_receipts are never updated or deleted here.
"""
import logging
from math import isclose
from uuid import uuid5, NAMESPACE_URL
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from .models import (Measurement, SyncReceipt, DetailedMeasurement, HourlyMeasurement,
                     StorageState, utcnow, uncalibrated_metrics)
from .schemas import MeasurementIn, ItemResult, SyncResult
from .quality import clean_values
from .service import validation_details
from .processing import CalculatedMetrics

logger = logging.getLogger(__name__)
FIELDS = (('temperature_c', 'temperature'), ('humidity_pct', 'humidity'), ('mq135_raw', 'mq135'))
SENSORS = ('temperature_c', 'humidity_pct', 'mq135_raw', 'latitude', 'longitude', 'altitude_m', 'gps_accuracy_m')
STATE_KEY = 'dual_tables_v1'


def hour_of(timestamp):
    return timestamp.replace(minute=0, second=0, microsecond=0)


def _empty():
    return {'n': 0, 'sums': {prefix: 0.0 for _, prefix in FIELDS},
            'counts': {prefix: 0 for _, prefix in FIELDS}, 'time': None, 'gps': None}


def _add(stats, row):
    values = clean_values(row)
    if not any(value is not None for value in values.values()):
        return
    stats['n'] += 1
    stats['time'] = max(stats['time'], row.measured_at) if stats['time'] else row.measured_at
    for field, prefix in FIELDS:
        if values[field] is not None:
            stats['sums'][prefix] += values[field]
            stats['counts'][prefix] += 1
    if row.latitude is not None and row.longitude is not None:
        candidate = {'time': row.measured_at, 'tie': str(row.measurement_id),
                     **{name: getattr(row, name) for name in ('latitude', 'longitude', 'altitude_m', 'gps_accuracy_m')}}
        old = stats['gps']
        if old is None or (candidate['time'], candidate['tie']) > (old['time'], old['tie']):
            stats['gps'] = candidate


def _stats(rows):
    result = _empty()
    for row in rows:
        _add(result, row)
    return result


def _baseline(row):
    result = _empty()
    result['n'], result['time'] = row.sample_count, row.measured_at
    if not row.sample_count or row.sample_count < 1:
        raise ValueError('Legacy hourly sample_count is missing or invalid')
    for field, prefix in FIELDS:
        count, total = getattr(row, prefix+'_count'), getattr(row, prefix+'_sum')
        if getattr(row, field) is not None and (count is None or count < 1 or total is None):
            raise ValueError('Legacy hourly accumulators are missing')
        result['counts'][prefix], result['sums'][prefix] = count or 0, total or 0.0
    if row.latitude is not None and row.longitude is not None:
        result['gps'] = {'time': row.gps_sample_at, 'tie': str(row.measurement_id),
                         **{name: getattr(row, name) for name in ('latitude', 'longitude', 'altitude_m', 'gps_accuracy_m')}}
    return result


def _combine(base, tail):
    result = _empty()
    result['n'] = base['n'] + tail['n']
    result['time'] = max(t for t in (base['time'], tail['time']) if t is not None)
    for _, prefix in FIELDS:
        result['sums'][prefix] = base['sums'][prefix] + tail['sums'][prefix]
        result['counts'][prefix] = base['counts'][prefix] + tail['counts'][prefix]
    result['gps'] = base['gps']
    candidate = tail['gps']
    if candidate and (not result['gps'] or candidate['time'] > (result['gps']['time'] or base['time'])):
        result['gps'] = candidate
    return result


def _apply(row, stats):
    row.sample_count, row.measured_at = stats['n'], stats['time']
    for field, prefix in FIELDS:
        count, total = stats['counts'][prefix], stats['sums'][prefix]
        setattr(row, prefix+'_count', count)
        setattr(row, prefix+'_sum', total)
        setattr(row, field, total/count if count else None)
    gps = stats['gps']
    for field in ('latitude', 'longitude', 'altitude_m', 'gps_accuracy_m'):
        setattr(row, field, gps[field] if gps else None)
    row.gps_sample_at = gps['time'] if gps else None


def _hour_values(device, hour, stats, baseline=None):
    # Keep an existing aggregate UUID stable; new hours use the same deterministic namespace.
    identity = baseline.measurement_id if baseline else uuid5(NAMESPACE_URL, f'airmonitor-hour-v1:{device}:{hour.isoformat()}')
    values = dict(measurement_id=identity, device_id=device, hour_start=hour,
                  measured_at=stats['time'], sample_count=stats['n'], synced=True,
                  baseline_id=baseline.id if baseline else None,
                  detail_complete=baseline is None, detail_status='awaiting_detailed_baseline' if baseline else 'complete',
                  created_at=utcnow(), _metrics=uncalibrated_metrics())
    row = HourlyMeasurement(**values)
    _apply(row, stats)
    return row


def initialized(session):
    return session.get(StorageState, STATE_KEY)


def initialize_dual(sessions):
    """Add working copies/aggregates atomically; no writes to the archive tables."""
    with sessions.begin() as session:
        previous = initialized(session)
        if previous:
            return {**previous.value, 'already_initialized': True}
        if session.scalar(select(func.count()).select_from(DetailedMeasurement)) or session.scalar(select(func.count()).select_from(HourlyMeasurement)):
            raise RuntimeError('Working tables contain data without a state marker; investigate without clearing them')
        groups, batch, legacy_count, baseline_count = {}, [], 0, 0
        for row in session.scalars(select(Measurement).order_by(Measurement.id).execution_options(yield_per=500)):
            key = (row.device_id, hour_of(row.hour_start or row.measured_at))
            group = groups.setdefault(key, {'stats': _empty(), 'baseline': None})
            if row.hour_start is not None:
                if group['baseline'] is not None:
                    raise RuntimeError('Multiple archived aggregates for one device/hour')
                _baseline(row)  # Fail rather than guess missing weights.
                group['baseline'] = row
                baseline_count += 1
                continue
            legacy_count += 1
            _add(group['stats'], row)
            batch.append({'measurement_id': row.measurement_id, 'device_id': row.device_id,
                          **{name: getattr(row, name) for name in SENSORS},
                          'measured_at': row.measured_at, 'hour_start': key[1], 'sample_count': row.sample_count,
                          'synced': row.synced, 'source': 'legacy', 'counts_toward_pending': True,
                          'created_at': row.created_at})
            if len(batch) >= 500:
                session.execute(DetailedMeasurement.__table__.insert(), batch)
                batch.clear()
        if batch:
            session.execute(DetailedMeasurement.__table__.insert(), batch)
        hours = []
        for (device, hour), group in groups.items():
            baseline = group['baseline']
            stats = _combine(_baseline(baseline), group['stats']) if baseline else group['stats']
            if not stats['n']:
                continue
            row = _hour_values(device, hour, stats, baseline)
            hours.append(row)
            if len(hours) >= 500:
                session.add_all(hours)
                session.flush()
                hours.clear()
        if hours:
            session.add_all(hours)
        session.flush()
        report = {'initialized_at': utcnow().isoformat(), 'legacy_copied': legacy_count,
                  'archived_hourly_baselines': baseline_count,
                  'hourly_rows': session.scalar(select(func.count()).select_from(HourlyMeasurement))}
        session.add(StorageState(key=STATE_KEY, value=report))
        return report


def _coverage(session, row, records=None):
    if row.baseline_id is None:
        return {'complete': True, 'expected': 0, 'received': 0, 'missing': 0, 'reason': 'complete'}
    base = session.get(Measurement, row.baseline_id)
    expected = set(session.scalars(select(SyncReceipt.measurement_id).where(SyncReceipt.aggregate_id == base.id)))
    records = records if records is not None else list(session.scalars(select(DetailedMeasurement).where(
        DetailedMeasurement.device_id == row.device_id, DetailedMeasurement.hour_start == row.hour_start)))
    available = {r.measurement_id for r in records}
    present = expected & available
    result = {'complete': False, 'expected': base.sample_count, 'received': len(present),
              'missing': max(0, base.sample_count-len(present)), 'reason': 'awaiting_detailed_baseline'}
    if len(expected) != base.sample_count:
        result['reason'] = 'baseline_receipt_count_mismatch'
    elif len(present) == len(expected):
        restored = _stats(r for r in records if r.measurement_id in expected)
        original = _baseline(base)
        matches = restored['n'] == original['n'] and all(
            restored['counts'][prefix] == original['counts'][prefix]
            and isclose(restored['sums'][prefix], original['sums'][prefix], rel_tol=1e-10, abs_tol=1e-8)
            for _, prefix in FIELDS)
        result.update(complete=matches, reason='complete' if matches else 'baseline_values_conflict')
    return result


def coverage_report(session, row):
    return {'device_id': row.device_id, 'hour_start': row.hour_start.isoformat(),
            'sample_count': row.sample_count, **_coverage(session, row)}


def _rebuild(session, device, hour):
    row = session.scalar(select(HourlyMeasurement).where(HourlyMeasurement.device_id == device,
                         HourlyMeasurement.hour_start == hour).with_for_update())
    records = list(session.scalars(select(DetailedMeasurement).where(
        DetailedMeasurement.device_id == device, DetailedMeasurement.hour_start == hour)
        .order_by(DetailedMeasurement.measured_at, DetailedMeasurement.measurement_id)))
    coverage = _coverage(session, row, records) if row else {'complete': True, 'expected': 0, 'received': 0, 'missing': 0, 'reason': 'complete'}
    if coverage['complete']:
        stats = _stats(records)
    else:
        base = session.get(Measurement, row.baseline_id)
        stats = _combine(_baseline(base), _stats(r for r in records if r.counts_toward_pending))
    if not stats['n']:
        return None, {'device_id': device, 'hour_start': hour.isoformat(), 'status': 'no_valid_values', **coverage}, False
    before = tuple(getattr(row, name) for name in ('sample_count', 'measured_at', *SENSORS)) if row else None
    if row is None:
        row = _hour_values(device, hour, stats)
        session.add(row)
    _apply(row, stats)
    row.detail_complete, row.detail_status = coverage['complete'], coverage['reason']
    after = tuple(getattr(row, name) for name in ('sample_count', 'measured_at', *SENSORS))
    report = {'device_id': device, 'hour_start': hour.isoformat(), 'sample_count': row.sample_count,
              'status': 'rebuilt' if coverage['complete'] else 'preserved_incomplete', **coverage}
    return row, report, before != after


def _process(sessions, identities, processor):
    for identity in identities:
        try:
            with sessions.begin() as session:
                row = session.scalar(select(HourlyMeasurement).where(HourlyMeasurement.measurement_id == identity))
                try:
                    metrics = CalculatedMetrics.model_validate(processor.process(row)).model_dump(mode='json')
                    metrics.update(error_code=None, processed_at=utcnow().isoformat())
                except Exception:
                    logger.exception('Hourly processing failed for %s', identity)
                    metrics = {**uncalibrated_metrics(), 'status': 'failed', 'error_code': 'processing_failed'}
                row._metrics = metrics
        except Exception:
            logger.exception('Could not persist hourly processing state for %s', identity)


def sync_dual(items, sessions, processor, replay=False):
    valid, results, changed, processed, touched = [], [], set(), set(), set()
    details_saved, reports = 0, []
    for index, item in enumerate(items):
        try:
            valid.append((index, MeasurementIn.model_validate(item)))
        except ValidationError as exc:
            identity = item.get('measurement_id') if isinstance(item, dict) else None
            results.append(ItemResult(index=index, measurement_id=identity if isinstance(identity, str) else None,
                                      status='rejected', details=validation_details(exc)))
    with sessions.begin() as session:
        if not initialized(session):
            raise RuntimeError('Run prepare-dual-storage.py before enabling dual storage')
        insert = pg_insert if session.bind.dialect.name == 'postgresql' else sqlite_insert
        for index, m in sorted(valid, key=lambda pair: (pair[1].device_id, hour_of(pair[1].measured_at), str(pair[1].measurement_id), pair[0])):
            receipt = session.get(SyncReceipt, m.measurement_id)
            legacy = session.scalar(select(Measurement.id).where(Measurement.measurement_id == m.measurement_id))
            base = session.get(Measurement, receipt.aggregate_id) if receipt and receipt.aggregate_id else None
            if base and (base.device_id != m.device_id or hour_of(base.hour_start) != hour_of(m.measured_at)):
                results.append(ItemResult(index=index, measurement_id=str(m.measurement_id), status='rejected',
                                          details=[{'type': 'baseline_identity_mismatch'}]))
                continue
            touched.add((m.device_id, hour_of(m.measured_at)))
            identity = session.scalar(insert(DetailedMeasurement).values(
                **m.model_dump(), hour_start=hour_of(m.measured_at), sample_count=1,
                source='replay' if replay or receipt else 'live', counts_toward_pending=not replay and receipt is None,
                created_at=utcnow()).on_conflict_do_nothing(index_elements=['measurement_id']).returning(DetailedMeasurement.id))
            known = identity is None or receipt is not None or legacy is not None
            item_details = []
            if identity is not None:
                details_saved += 1
                changed.add((m.device_id, hour_of(m.measured_at)))
                item_details.append({'type': 'detailed_saved', 'hourly_update': 'rebuild_only_when_baseline_complete' if replay or receipt else 'same_transaction'})
            results.append(ItemResult(index=index, measurement_id=str(m.measurement_id),
                                      status='duplicate' if known else 'accepted', details=item_details))
        # Raw insertion and all resulting aggregates commit or roll back together.
        for device, hour in sorted(changed):
            row, report, data_changed = _rebuild(session, device, hour)
            reports.append(report)
            if row is not None and data_changed:
                processed.add(row.measurement_id)
        for device, hour in sorted(touched-changed):
            row = session.scalar(select(HourlyMeasurement).where(HourlyMeasurement.device_id == device,
                                 HourlyMeasurement.hour_start == hour))
            if row is not None:
                reports.append({**coverage_report(session, row), 'status': 'unchanged'})
    _process(sessions, processed, processor)
    return SyncResult(accepted=sum(r.status == 'accepted' for r in results),
                      duplicates=sum(r.status == 'duplicate' for r in results),
                      rejected=sum(r.status == 'rejected' for r in results),
                      results=sorted(results, key=lambda r: r.index),
                      storage={'detailed_saved': details_saved, 'hours': reports})
