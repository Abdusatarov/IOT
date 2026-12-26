import logging
from contextlib import asynccontextmanager
import secrets
from pathlib import Path
from datetime import datetime, timezone, timedelta
from typing import Annotated, Literal
from uuid import UUID
from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import case, func, select, text
from sqlalchemy.orm import sessionmaker
from starlette.exceptions import HTTPException as StarletteHTTPException
from .config import Settings
from .db import make_engine
from .models import Measurement, ProcessedMeasurement, SyncReceipt, DetailedMeasurement, HourlyMeasurement, uncalibrated_metrics
from .processing import SensorProcessor
from .schemas import BatchIn, MeasurementIn, MeasurementOut, SyncResult
from .service import sync_batch, validation_details
from .hourly import sync_hourly
from .quality import clean_output
from .dual_storage import sync_dual, initialized, coverage_report

logger = logging.getLogger(__name__)


def create_app(settings=None, processor=None):
    settings = settings or Settings()
    @asynccontextmanager
    async def lifespan(application):
        if settings.dual_storage:
            with application.state.sessions() as session:
                if not initialized(session):
                    raise RuntimeError('Run Script/prepare-dual-storage.py after migrations before starting dual mode')
        yield
    app = FastAPI(title='Air Quality IoT API', version='1.1.0', debug=False, lifespan=lifespan)
    ReadMeasurement = HourlyMeasurement if settings.dual_storage else Measurement
    clean_enabled = settings.hourly_storage or settings.dual_storage
    app.state.engine = make_engine(settings.database_url)
    app.state.sessions = sessionmaker(app.state.engine, expire_on_commit=False)
    app.state.processor = processor or SensorProcessor()
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins,
                       allow_methods=['GET', 'POST'], allow_headers=['Content-Type', 'X-API-Key'])

    def store_batch(items, sessions, processor, replay=False):
        if settings.dual_storage:
            return sync_dual(items, sessions, processor, replay=replay)
        return (sync_hourly if settings.hourly_storage else sync_batch)(items, sessions, processor)

    def output(row):
        data = MeasurementOut.model_validate(row)
        return data.model_copy(update={name: value for name, value in clean_output(data.model_dump()).items() if name in ('mq135_raw', 'temperature_c', 'humidity_pct')}) if clean_enabled else data

    def authorize(x_api_key: Annotated[str | None, Header()] = None):
        if settings.api_key and not secrets.compare_digest(x_api_key or '', settings.api_key):
            raise HTTPException(401, 'invalid_api_key')

    def session_dependency():
        with app.state.sessions() as session:
            yield session

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        malformed = any(e['type'] == 'json_invalid' for e in exc.errors())
        return JSONResponse(status_code=400 if malformed else 422,
                            content={'error': 'invalid_json' if malformed else 'validation_error', 'details': validation_details(exc)})

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request, exc):
        return JSONResponse(status_code=exc.status_code, content={'error': str(exc.detail), 'details': []}, headers=exc.headers)

    @app.exception_handler(Exception)
    async def server_error(request, exc):
        logger.error('Unhandled request failure', exc_info=exc)
        return JSONResponse(status_code=500, content={'error': 'internal_server_error', 'details': []})

    @app.get('/api/v1/health')
    def health(session=Depends(session_dependency)):
        try:
            session.execute(text('SELECT 1'))
        except Exception:
            raise HTTPException(503, 'database_unavailable')
        return {'status': 'ok'}

    @app.post('/api/v1/sync', response_model=SyncResult, response_model_exclude_none=True, dependencies=[Depends(authorize)])
    def sync(body: BatchIn):
        return store_batch(body.measurements, app.state.sessions, app.state.processor)

    @app.post('/api/v1/import', response_model=SyncResult, response_model_exclude_none=True, dependencies=[Depends(authorize)])
    def import_json(body: Annotated[BatchIn | list, Body()]):
        if isinstance(body, list):
            if not 1 <= len(body) <= 1000:
                raise HTTPException(422, 'batch_size_must_be_1_to_1000')
            items = body
        else:
            items = body.measurements
        return store_batch(items, app.state.sessions, app.state.processor, replay=True)

    def filter_values(model, device_id, start, end, max_accuracy_m):
        for value in (start, end):
            if value is not None and value.tzinfo is None:
                raise HTTPException(422, 'filter_timestamp_requires_timezone')
        if start and end and start > end:
            raise HTTPException(422, 'from_must_not_exceed_to')
        clauses = []
        if device_id is not None:
            clauses.append(model.device_id == device_id)
        if start:
            clauses.append(model.measured_at >= start.astimezone(timezone.utc))
        if end:
            clauses.append(model.measured_at <= end.astimezone(timezone.utc))
        if max_accuracy_m is not None:
            clauses.append(model.gps_accuracy_m <= max_accuracy_m)
        return clauses

    def filters(device_id: str | None = None, start: datetime | None = Query(None, alias='from'),
                end: datetime | None = Query(None, alias='to'),
                max_accuracy_m: float | None = Query(None, ge=0, allow_inf_nan=False)):
        return filter_values(ReadMeasurement, device_id, start, end, max_accuracy_m)

    def detailed_filters(device_id: str | None = None, start: datetime | None = Query(None, alias='from'),
                         end: datetime | None = Query(None, alias='to'),
                         max_accuracy_m: float | None = Query(None, ge=0, allow_inf_nan=False)):
        return filter_values(DetailedMeasurement, device_id, start, end, max_accuracy_m)

    @app.get('/api/v1/dashboard/snapshot', dependencies=[Depends(authorize)])
    def dashboard_snapshot(hour: int = Query(24, ge=0, le=24), session=Depends(session_dependency)):
        end, count, minimum, maximum = session.execute(select(
            func.max(ReadMeasurement.measured_at), func.count(ReadMeasurement.id),
            func.min(case((ReadMeasurement.mq135_raw.between(1, 4095), ReadMeasurement.mq135_raw)) if clean_enabled else ReadMeasurement.mq135_raw), func.max(case((ReadMeasurement.mq135_raw.between(1, 4095), ReadMeasurement.mq135_raw)) if clean_enabled else ReadMeasurement.mq135_raw))).one()
        if end is None:
            return {'end': None, 'cutoff': None, 'total': 0, 'devices': [],
                    'min': 0, 'max': 4095, 'measurements': []}
        cutoff = end - timedelta(hours=24-hour)
        ranked = select(ReadMeasurement.id.label('id'), func.row_number().over(
            partition_by=ReadMeasurement.device_id,
            order_by=(ReadMeasurement.measured_at.desc(), ReadMeasurement.id.desc())).label('position')
        ).where(ReadMeasurement.measured_at <= cutoff).subquery()
        names = ('measurement_id', 'device_id', 'temperature_c', 'humidity_pct', 'mq135_raw',
                 'latitude', 'longitude', 'altitude_m', 'gps_accuracy_m', 'measured_at', 'hour_start', 'sample_count', 'gps_sample_at')
        rows = session.execute(select(*(getattr(ReadMeasurement, name) for name in names))
            .join(ranked, ReadMeasurement.id == ranked.c.id).where(ranked.c.position == 1)
            .order_by(ReadMeasurement.device_id)).mappings().all()
        devices = list(session.scalars(select(ReadMeasurement.device_id).distinct().order_by(ReadMeasurement.device_id)))
        return {'end': end, 'cutoff': cutoff, 'total': count, 'devices': devices,
                'min': minimum if minimum is not None else 0,
                'max': maximum if maximum is not None else 4095,
                'measurements': [clean_output(row) if clean_enabled else dict(row) for row in rows]}

    @app.get('/api/v1/measurements', dependencies=[Depends(authorize)])
    def measurements(clauses=Depends(filters), limit: int = Query(100, ge=1, le=1000),
                     offset: int = Query(0, ge=0), resolution: Literal['hour', 'detailed'] = Query('hour'),
                     detail_clauses=Depends(detailed_filters), session=Depends(session_dependency)):
        if resolution == 'detailed':
            return detailed_measurements(detail_clauses, limit, offset, session)
        rows = session.scalars(select(ReadMeasurement).where(*clauses).order_by(ReadMeasurement.measured_at.desc(), ReadMeasurement.id.desc()).limit(limit).offset(offset)).all()
        total = session.scalar(select(func.count()).select_from(ReadMeasurement).where(*clauses))
        return {'total': total, 'limit': limit, 'offset': offset, 'measurements': [output(r) for r in rows]}

    @app.get('/api/v1/measurements/detailed', dependencies=[Depends(authorize)])
    def detailed_measurements(clauses=Depends(detailed_filters), limit: int = Query(100, ge=1, le=1000),
                              offset: int = Query(0, ge=0), session=Depends(session_dependency)):
        if not settings.dual_storage:
            raise HTTPException(503, 'detailed_storage_not_enabled')
        rows = session.scalars(select(DetailedMeasurement).where(*clauses).order_by(
            DetailedMeasurement.measured_at.desc(), DetailedMeasurement.id.desc()).limit(limit).offset(offset)).all()
        names = ('measurement_id', 'device_id', 'temperature_c', 'humidity_pct', 'mq135_raw',
                 'latitude', 'longitude', 'altitude_m', 'gps_accuracy_m', 'measured_at', 'synced', 'created_at', 'sample_count')
        data = [clean_output({**{name: getattr(row, name) for name in names},
                              'hour_start': None, 'gps_sample_at': None}) for row in rows]
        total = session.scalar(select(func.count()).select_from(DetailedMeasurement).where(*clauses))
        return {'resolution': 'detailed', 'total': total, 'limit': limit, 'offset': offset, 'measurements': data}

    @app.get('/api/v1/storage/coverage', dependencies=[Depends(authorize)])
    def storage_coverage(clauses=Depends(filters), limit: int = Query(100, ge=1, le=1000),
                         offset: int = Query(0, ge=0), session=Depends(session_dependency)):
        if not settings.dual_storage:
            raise HTTPException(503, 'detailed_storage_not_enabled')
        rows = session.scalars(select(HourlyMeasurement).where(*clauses).order_by(
            HourlyMeasurement.measured_at.desc(), HourlyMeasurement.id.desc()).limit(limit).offset(offset)).all()
        return {'hours': [coverage_report(session, row) for row in rows],
                'total': session.scalar(select(func.count()).select_from(HourlyMeasurement).where(*clauses)),
                'limit': limit, 'offset': offset}

    @app.get('/api/v1/measurements/latest', response_model=MeasurementOut, dependencies=[Depends(authorize)])
    def latest(clauses=Depends(filters), session=Depends(session_dependency)):
        row = session.scalar(select(ReadMeasurement).where(*clauses).order_by(ReadMeasurement.measured_at.desc(), ReadMeasurement.id.desc()).limit(1))
        if row is None:
            raise HTTPException(404, 'measurement_not_found')
        return output(row)

    @app.get('/api/v1/measurements/{measurement_id}', response_model=MeasurementOut, dependencies=[Depends(authorize)])
    def detail(measurement_id: UUID, session=Depends(session_dependency)):
        row = session.scalar(select(ReadMeasurement).where(ReadMeasurement.measurement_id == measurement_id))
        if row is None:
            if settings.dual_storage:
                original = session.scalar(select(DetailedMeasurement).where(DetailedMeasurement.measurement_id == measurement_id))
                if original:
                    row = session.scalar(select(HourlyMeasurement).where(HourlyMeasurement.device_id == original.device_id,
                        HourlyMeasurement.hour_start == original.hour_start))
                else:
                    receipt = session.get(SyncReceipt, measurement_id)
                    archived = session.get(Measurement, receipt.aggregate_id) if receipt and receipt.aggregate_id else None
                    if archived:
                        row = session.scalar(select(HourlyMeasurement).where(HourlyMeasurement.device_id == archived.device_id,
                            HourlyMeasurement.hour_start == archived.hour_start))
            else:
                receipt = session.get(SyncReceipt, measurement_id)
                row = session.get(Measurement, receipt.aggregate_id) if receipt and receipt.aggregate_id else None
        if row is None:
            raise HTTPException(404, 'measurement_not_found')
        return output(row)

    @app.get('/api/v1/map', dependencies=[Depends(authorize)])
    def map_points(clauses=Depends(filters), limit: int = Query(1000, ge=1, le=1000),
                   offset: int = Query(0, ge=0), session=Depends(session_dependency)):
        clauses += [ReadMeasurement.latitude.is_not(None), ReadMeasurement.longitude.is_not(None)]
        rows = session.scalars(select(ReadMeasurement).where(*clauses).order_by(ReadMeasurement.measured_at.desc(), ReadMeasurement.id.desc()).limit(limit).offset(offset)).all()
        fields = ('measurement_id', 'device_id', 'latitude', 'longitude', 'altitude_m', 'gps_accuracy_m', 'temperature_c', 'humidity_pct', 'mq135_raw', 'measured_at')
        points = [{**{f: getattr(r, f) for f in fields}, 'air_quality_index': r.processed.air_quality_index, 'measured_at': r.measured_at.isoformat().replace('+00:00', 'Z')} for r in rows]
        if clean_enabled:
            points = [clean_output(point) for point in points]
        total = session.scalar(select(func.count()).select_from(ReadMeasurement).where(*clauses))
        return {'points': points, 'total': total, 'limit': limit, 'offset': offset}

    @app.get('/api/v1/statistics', dependencies=[Depends(authorize)])
    def statistics(clauses=Depends(filters), session=Depends(session_dependency)):
        fields = ('temperature_c', 'humidity_pct', 'mq135_raw', 'altitude_m', 'gps_accuracy_m')
        aggregates = [func.count(ReadMeasurement.id)]
        for f in fields:
            col = getattr(ReadMeasurement, f)
            if clean_enabled and f in ('mq135_raw', 'temperature_c', 'humidity_pct'):
                low, high = {'mq135_raw': (1, 4095), 'temperature_c': (-40, 80), 'humidity_pct': (0, 100)}[f]
                col = case((col.between(low, high), col))
            aggregates.extend([func.count(col), func.min(col), func.max(col), func.avg(col)])
        row = session.execute(select(*aggregates).where(*clauses)).one()
        return {'count': row[0], 'metrics': {f: dict(zip(('count', 'min', 'max', 'avg'), row[1+i*4:5+i*4])) for i, f in enumerate(fields)}}

    @app.get('/api/v1/recommendations', dependencies=[Depends(authorize)])
    def recommendations():
        return {'status': 'not_calibrated', 'recommendations': [],
                'reason': 'Calibrated pollutant measurements and a selected AQI standard are required.'}

    original_openapi = app.openapi
    @app.get('/api/v1/calendar', dependencies=[Depends(authorize)])
    def calendar(year: int = Query(..., ge=2000, le=2100), device_id: str | None = None,
                 session=Depends(session_dependency)):
        start = datetime(year, 1, 1, tzinfo=timezone.utc)
        end = datetime(year + 1, 1, 1, tzinfo=timezone.utc)
        query = select(ReadMeasurement.measured_at, ReadMeasurement.mq135_raw).where(
            ReadMeasurement.measured_at >= start, ReadMeasurement.measured_at < end)
        if device_id is not None:
            query = query.where(ReadMeasurement.device_id == device_id)
        days = {}
        for timestamp, raw in session.execute(query):
            key = timestamp.astimezone(timezone.utc).date().isoformat()
            entry = days.setdefault(key, {'date': key, 'count': 0, 'values': []})
            entry['count'] += 1
            if raw is not None and (not clean_enabled or 1 <= raw <= 4095):
                entry['values'].append(raw)
        result = []
        for key in sorted(days):
            entry = days[key]
            values = entry.pop('values')
            entry.update(avg=round(sum(values)/len(values), 2) if values else None,
                         min=min(values) if values else None, max=max(values) if values else None)
            result.append(entry)
        return {'year': year, 'timezone': 'UTC', 'metric': 'mq135_raw', 'days': result}

    def custom_openapi():
        schema = original_openapi()
        schema['components']['schemas']['MeasurementIn'] = MeasurementIn.model_json_schema()
        schema['components']['schemas']['BatchIn']['properties']['measurements']['items'] = {'$ref': '#/components/schemas/MeasurementIn'}
        return schema
    app.openapi = custom_openapi
    new_frontend = Path(__file__).resolve().parents[2] / 'almatyair-frontend' / 'dist'
    if (new_frontend / 'index.html').is_file():
        @app.get('/', include_in_schema=False)
        def web_map():
            return FileResponse(new_frontend / 'index.html')

    if (new_frontend / 'assets').is_dir():
        app.mount('/assets', StaticFiles(directory=new_frontend / 'assets'), name='assets')
    return app


app = create_app()
