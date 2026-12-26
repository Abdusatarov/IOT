from datetime import datetime, timezone
from sqlalchemy import func, BigInteger, Boolean, CheckConstraint, Float, ForeignKey, Index, Integer, JSON, String, Uuid
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .db import Base, UTCDateTime
from uuid import UUID


def utcnow():
    return datetime.now(timezone.utc)


class Measurement(Base):
    __tablename__ = 'measurements'
    __table_args__ = (
        CheckConstraint('latitude IS NULL OR latitude BETWEEN -90 AND 90', name='ck_latitude'),
        CheckConstraint('longitude IS NULL OR longitude BETWEEN -180 AND 180', name='ck_longitude'),
        CheckConstraint('gps_accuracy_m IS NULL OR gps_accuracy_m >= 0', name='ck_accuracy'),
        Index('uq_measurements_device_hour', 'device_id', 'hour_start', unique=True),
        Index('ix_measurements_coordinates', 'latitude', 'longitude'),
        Index('ix_measurements_device_time', 'device_id', 'measured_at'),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    measurement_id: Mapped[UUID] = mapped_column(Uuid, unique=True, nullable=False)
    device_id: Mapped[str] = mapped_column(String(255), index=True)
    temperature_c: Mapped[float | None] = mapped_column(Float(53))
    humidity_pct: Mapped[float | None] = mapped_column(Float(53))
    _mq135_raw: Mapped[int | None] = mapped_column('mq135_raw', BigInteger)
    hourly_mq135_mean: Mapped[float | None] = mapped_column(Float(53))
    hour_start: Mapped[datetime | None] = mapped_column(UTCDateTime)
    sample_count: Mapped[int | None] = mapped_column(Integer)
    temperature_sum: Mapped[float | None] = mapped_column(Float(53))
    temperature_count: Mapped[int | None] = mapped_column(Integer)
    humidity_sum: Mapped[float | None] = mapped_column(Float(53))
    humidity_count: Mapped[int | None] = mapped_column(Integer)
    mq135_sum: Mapped[float | None] = mapped_column(Float(53))
    mq135_count: Mapped[int | None] = mapped_column(Integer)
    gps_sample_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    @hybrid_property
    def mq135_raw(self):
        return self.hourly_mq135_mean if self.hourly_mq135_mean is not None else self._mq135_raw

    @mq135_raw.setter
    def mq135_raw(self, value):
        self._mq135_raw = value

    @mq135_raw.inplace.expression
    @classmethod
    def _mq135_expression(cls):
        return func.coalesce(cls.hourly_mq135_mean, cls._mq135_raw)

    latitude: Mapped[float | None] = mapped_column(Float(53))
    longitude: Mapped[float | None] = mapped_column(Float(53))
    altitude_m: Mapped[float | None] = mapped_column(Float(53))
    gps_accuracy_m: Mapped[float | None] = mapped_column(Float(53))
    measured_at: Mapped[datetime] = mapped_column(UTCDateTime, index=True)
    synced: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    processed: Mapped['ProcessedMeasurement'] = relationship(lazy='selectin', cascade='all, delete-orphan', uselist=False)


class ProcessedMeasurement(Base):
    __tablename__ = 'processed_measurements'
    measurement_id: Mapped[UUID] = mapped_column(ForeignKey('measurements.measurement_id', ondelete='CASCADE'), primary_key=True)
    status: Mapped[str] = mapped_column(String(32), default='pending', index=True)
    algorithm_version: Mapped[str] = mapped_column(String(100), default='uncalibrated-v1')
    air_quality_index: Mapped[float | None] = mapped_column(Float(53))
    pollution_level: Mapped[str | None] = mapped_column(String(50))
    co_ppm: Mapped[float | None] = mapped_column(Float(53))
    nh3_ppm: Mapped[float | None] = mapped_column(Float(53))
    no2_ppm: Mapped[float | None] = mapped_column(Float(53))
    extra_metrics: Mapped[dict] = mapped_column(JSON, default=dict)
    error_code: Mapped[str | None] = mapped_column(String(100))
    processed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class SyncReceipt(Base):
    __tablename__ = 'sync_receipts'
    __table_args__ = {'sqlite_with_rowid': False}
    measurement_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    aggregate_id: Mapped[int | None] = mapped_column(ForeignKey('measurements.id', ondelete='SET NULL'))


# The original measurements/receipts remain an untouched archive in dual mode.
class DetailedMeasurement(Base):
    __tablename__ = 'detailed_measurements'
    __table_args__ = (Index('ix_detailed_device_time', 'device_id', 'measured_at'),
                      Index('ix_detailed_device_hour', 'device_id', 'hour_start'))
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    measurement_id: Mapped[UUID] = mapped_column(Uuid, unique=True, nullable=False)
    device_id: Mapped[str] = mapped_column(String(255), nullable=False)
    temperature_c: Mapped[float | None] = mapped_column(Float(53))
    humidity_pct: Mapped[float | None] = mapped_column(Float(53))
    mq135_raw: Mapped[float | None] = mapped_column(BigInteger)
    latitude: Mapped[float | None] = mapped_column(Float(53))
    longitude: Mapped[float | None] = mapped_column(Float(53))
    altitude_m: Mapped[float | None] = mapped_column(Float(53))
    gps_accuracy_m: Mapped[float | None] = mapped_column(Float(53))
    measured_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, index=True)
    hour_start: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    sample_count: Mapped[int | None] = mapped_column(Integer)
    synced: Mapped[bool] = mapped_column(Boolean, default=False)
    source: Mapped[str] = mapped_column(String(32), nullable=False)
    counts_toward_pending: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


def uncalibrated_metrics():
    return {'status': 'not_calibrated', 'algorithm_version': 'uncalibrated-v1',
            'air_quality_index': None, 'pollution_level': None, 'co_ppm': None,
            'nh3_ppm': None, 'no2_ppm': None, 'extra_metrics': {},
            'error_code': None, 'processed_at': None}


class HourlyMeasurement(Base):
    __tablename__ = 'hourly_measurements'
    __table_args__ = (Index('uq_hourly_device_hour', 'device_id', 'hour_start', unique=True),
                      Index('ix_hourly_device_time', 'device_id', 'measured_at'),
                      Index('ix_hourly_coordinates', 'latitude', 'longitude'))
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    measurement_id: Mapped[UUID] = mapped_column(Uuid, unique=True, nullable=False)
    device_id: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    hour_start: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    measured_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, index=True)
    temperature_c: Mapped[float | None] = mapped_column(Float(53))
    humidity_pct: Mapped[float | None] = mapped_column(Float(53))
    mq135_raw: Mapped[float | None] = mapped_column(Float(53))
    temperature_sum: Mapped[float | None] = mapped_column(Float(53))
    temperature_count: Mapped[int | None] = mapped_column(Integer)
    humidity_sum: Mapped[float | None] = mapped_column(Float(53))
    humidity_count: Mapped[int | None] = mapped_column(Integer)
    mq135_sum: Mapped[float | None] = mapped_column(Float(53))
    mq135_count: Mapped[int | None] = mapped_column(Integer)
    sample_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    latitude: Mapped[float | None] = mapped_column(Float(53))
    longitude: Mapped[float | None] = mapped_column(Float(53))
    altitude_m: Mapped[float | None] = mapped_column(Float(53))
    gps_accuracy_m: Mapped[float | None] = mapped_column(Float(53))
    gps_sample_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    synced: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    baseline_id: Mapped[int | None] = mapped_column(ForeignKey('measurements.id'))
    detail_complete: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    detail_status: Mapped[str] = mapped_column(String(64), default='complete', nullable=False)
    _metrics: Mapped[dict] = mapped_column('metrics', JSON, default=uncalibrated_metrics)

    @property
    def processed(self):
        from types import SimpleNamespace
        return SimpleNamespace(**(self._metrics or uncalibrated_metrics()))


class StorageState(Base):
    __tablename__ = 'storage_state'
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON, nullable=False)
