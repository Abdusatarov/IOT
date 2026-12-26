"""Add detailed/hourly working tables without rewriting the original history."""
from alembic import op
import sqlalchemy as sa
revision = '0003'
down_revision = '0002'
branch_labels = None
depends_on = None


def sensor_columns(raw=False):
    return [sa.Column(name, sa.BigInteger() if raw and name == 'mq135_raw' else sa.Float(53), nullable=True) for name in
            ('temperature_c', 'humidity_pct', 'mq135_raw', 'latitude', 'longitude', 'altitude_m', 'gps_accuracy_m')]


def upgrade():
    op.create_table('detailed_measurements',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('measurement_id', sa.Uuid(), nullable=False, unique=True),
        sa.Column('device_id', sa.String(255), nullable=False),
        *sensor_columns(raw=True),
        sa.Column('measured_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('hour_start', sa.DateTime(timezone=True), nullable=False),
        sa.Column('sample_count', sa.Integer(), nullable=True),
        sa.Column('synced', sa.Boolean(), nullable=False),
        sa.Column('source', sa.String(32), nullable=False),
        sa.Column('counts_toward_pending', sa.Boolean(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False))
    op.create_index('ix_detailed_measurements_measured_at', 'detailed_measurements', ['measured_at'])
    op.create_index('ix_detailed_device_time', 'detailed_measurements', ['device_id', 'measured_at'])
    op.create_index('ix_detailed_device_hour', 'detailed_measurements', ['device_id', 'hour_start'])
    op.create_table('hourly_measurements',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('measurement_id', sa.Uuid(), nullable=False, unique=True),
        sa.Column('device_id', sa.String(255), nullable=False),
        sa.Column('hour_start', sa.DateTime(timezone=True), nullable=False),
        sa.Column('measured_at', sa.DateTime(timezone=True), nullable=False),
        *sensor_columns(),
        *[sa.Column(prefix+'_sum', sa.Float(53), nullable=True) for prefix in ('temperature', 'humidity', 'mq135')],
        *[sa.Column(prefix+'_count', sa.Integer(), nullable=True) for prefix in ('temperature', 'humidity', 'mq135')],
        sa.Column('sample_count', sa.Integer(), nullable=False),
        sa.Column('gps_sample_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('synced', sa.Boolean(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('baseline_id', sa.Integer(), sa.ForeignKey('measurements.id'), nullable=True),
        sa.Column('detail_complete', sa.Boolean(), nullable=False),
        sa.Column('detail_status', sa.String(64), nullable=False),
        sa.Column('metrics', sa.JSON(), nullable=False))
    op.create_index('uq_hourly_device_hour', 'hourly_measurements', ['device_id', 'hour_start'], unique=True)
    op.create_index('ix_hourly_device_time', 'hourly_measurements', ['device_id', 'measured_at'])
    op.create_index('ix_hourly_measurements_device_id', 'hourly_measurements', ['device_id'])
    op.create_index('ix_hourly_measurements_measured_at', 'hourly_measurements', ['measured_at'])
    op.create_index('ix_hourly_coordinates', 'hourly_measurements', ['latitude', 'longitude'])
    op.create_table('storage_state', sa.Column('key', sa.String(64), primary_key=True),
                    sa.Column('value', sa.JSON(), nullable=False))


def downgrade():
    raise RuntimeError('Restore a verified backup to downgrade without losing detailed data')
