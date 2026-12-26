"""Import an Android JSON export into the local AlmatyAir server."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3
import sys
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / 'air-quality-backend'
sys.path.insert(0, str(BACKEND))
from pydantic import ValidationError
from app.config import Settings
from app.schemas import MeasurementIn
from sqlalchemy.engine import make_url

ARCHIVE = ROOT.parent / 'air-quality-archive-20261118-225258'
BATCH_SIZE = 1000


class ImportFailure(Exception):
    pass


def read_export(path):
    try:
        content = path.read_bytes()
        payload = json.loads(content.decode('utf-8-sig'))
    except (OSError, UnicodeError, json.JSONDecodeError):
        raise ImportFailure('Не удалось прочитать JSON в UTF-8. Исходный файл не изменён.') from None
    rows = payload if isinstance(payload, list) else payload.get('measurements') if isinstance(payload, dict) else None
    if not isinstance(rows, list) or not rows:
        raise ImportFailure('Нужен непустой массив измерений или объект с массивом measurements.')
    identities = {}
    issues = []
    for index, row in enumerate(rows):
        try:
            record = MeasurementIn.model_validate(row)
        except ValidationError as exc:
            fields = sorted({'.'.join(map(str, e['loc'])) or 'запись' for e in exc.errors()})
            if len(issues) < 5:
                issues.append(f'строка {index + 1}: проверьте поля ' + ', '.join(fields))
            continue
        normalized = record.model_dump(mode='json')
        old = identities.get(record.measurement_id)
        if old is not None and old != normalized:
            if len(issues) < 5:
                issues.append(f'строка {index + 1}: один measurement_id имеет разные данные')
        identities[record.measurement_id] = normalized
    if issues:
        raise ImportFailure('Файл не загружен: ' + '; '.join(issues))
    return rows, hashlib.sha256(content).hexdigest()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class LocalAPI:
    """Only loopback; never send the saved API key to a proxy or redirect."""
    def __init__(self, key):
        self.key = key
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def __call__(self, path, payload=None):
        headers = {'Content-Type': 'application/json'}
        if self.key:
            headers['X-API-Key'] = self.key
        request = urllib.request.Request('http://127.0.0.1:8002' + path, headers=headers,
            data=json.dumps(payload, ensure_ascii=False).encode('utf-8') if payload is not None else None)
        try:
            with self.opener.open(request, timeout=120) as response:
                return json.load(response)
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403):
                raise ImportFailure('Сервер отказал в доступе. Проверьте API_KEY в backend/.env.') from None
            raise ImportFailure(f'Сервер вернул HTTP {exc.code}. Повторный запуск файла безопасен.') from None
        except (urllib.error.URLError, TimeoutError, OSError, ValueError):
            raise ImportFailure('Нет корректного ответа сервера. Запустите Script/server-panel.cmd. При обрыве повторите тот же файл: UUID защитят от дублей.') from None


def create_backup(settings):
    url = make_url(settings.database_url)
    if url.get_backend_name() != 'sqlite' or not url.database or url.database == ':memory:':
        raise ImportFailure('Утилита рассчитана на локальную файловую SQLite. Импорт не начат.')
    source = Path(url.database)
    if not source.is_absolute():
        source = BACKEND / source
    source = source.resolve()
    if not source.is_file():
        raise ImportFailure('Рабочая SQLite не найдена. Импорт не начат.')
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    target = ARCHIVE / 'database-backups' / ('air_quality-before-json-' + stamp + '.db')
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        raise ImportFailure('Имя резервной копии уже занято. Ничего не перезаписано.')
    with sqlite3.connect(source.as_uri() + '?mode=ro', uri=True) as database, sqlite3.connect(target) as backup:
        database.backup(backup)
        if backup.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            raise ImportFailure('Копия базы не прошла проверку. Импорт не начат.')
    return target


def import_rows(rows, request, report, progress=lambda state: None):
    states, rebuilt = {}, set()
    for offset in range(0, len(rows), BATCH_SIZE):
        batch = rows[offset:offset + BATCH_SIZE]
        body = request('/api/v1/import', {'measurements': batch})
        if not isinstance(body, dict):
            raise ImportFailure('Неожиданный ответ сервера; проверьте сохранённый отчёт и повторите файл.')
        counts = [body.get(key) for key in ('accepted', 'duplicates', 'rejected')]
        storage = body.get('storage')
        if (not all(type(n) is int and n >= 0 for n in counts) or sum(counts) != len(batch)
                or not isinstance(storage, dict) or type(storage.get('detailed_saved')) is not int
                or not 0 <= storage['detailed_saved'] <= len(batch) or not isinstance(storage.get('hours'), list)):
            raise ImportFailure('Сервер не подтвердил полный результат подробного импорта. Повторите файл после проверки backend.')
        for key, value in zip(('accepted', 'duplicates', 'rejected'), counts):
            report[key] += value
        report['detailed_saved'] += storage['detailed_saved']
        report['processed_records'] += len(batch)
        for item in body.get('results', []):
            if item.get('status') == 'rejected':
                report['rejections'].append({'row': offset + item['index'] + 1,
                    'reasons': [e.get('type', 'rejected') for e in item.get('details', [])]})
        for hour in storage['hours']:
            if not isinstance(hour, dict) or not isinstance(hour.get('device_id'), str) or not isinstance(hour.get('hour_start'), str) or type(hour.get('complete')) is not bool:
                raise ImportFailure('Некорректный отчёт полноты часов. Данные не удалялись; повторите файл после проверки backend.')
            key = (hour['device_id'], hour['hour_start'])
            states[key] = hour
            if hour.get('status') == 'rebuilt':
                rebuilt.add(key)
        report['hours'] = list(states.values())
        report['rebuilt_hours'] = sum(key in rebuilt and hour['complete'] for key, hour in states.items())
        report['incomplete_hours'] = [hour for hour in states.values() if not hour['complete']]
        progress(report)


def new_report(path, count, digest):
    return {'source_file': path.name, 'source_sha256': digest, 'total_records': count,
        'processed_records': 0, 'accepted': 0, 'duplicates': 0, 'rejected': 0,
        'detailed_saved': 0, 'rebuilt_hours': 0, 'incomplete_hours': [], 'hours': [],
        'rejections': [], 'completed': False}


def choose_file():
    from tkinter import Tk, filedialog
    window = Tk()
    window.withdraw()
    try:
        selected = filedialog.askopenfilename(title='Выберите JSON-экспорт измерений AirMonitor',
            filetypes=[('JSON', '*.json'), ('Все файлы', '*.*')], parent=window)
        return Path(selected) if selected else None
    finally:
        window.destroy()


def main(argv=None):
    parser = argparse.ArgumentParser(description='Загрузка JSON в локальный AlmatyAir: проверка, резервная копия, импорт без дублей.')
    parser.add_argument('file', nargs='?', type=Path, help='JSON-экспорт телефона; без аргумента — окно выбора')
    parser.add_argument('--check', action='store_true', help='Только проверить файл, без сервера и изменений базы')
    args = parser.parse_args(argv)
    report, report_path = None, None
    try:
        path = args.file if args.file else choose_file()
        if path is None:
            print('Выбор отменён. Данные не изменены.')
            return 0
        path = path.expanduser().resolve()
        rows, digest = read_export(path)
        print(f'Файл проверен: {len(rows)} записей. Исходные UUID, время и значения сохраняются.')
        if args.check:
            print('Только проверка: сервер не вызывался, база не изменялась.')
            return 0
        settings = Settings(_env_file=BACKEND / '.env')
        if not settings.dual_storage:
            raise ImportFailure('Включите подготовленное DUAL_STORAGE в backend/.env. Импорт не начат.')
        request = LocalAPI(settings.api_key)
        if request('/api/v1/health') != {'status': 'ok'}:
            raise ImportFailure('Сервер не готов. Импорт не начат.')
        preflight = request('/api/v1/measurements?resolution=detailed&limit=1')
        if not isinstance(preflight, dict) or preflight.get('resolution') != 'detailed':
            raise ImportFailure('Сервер не поддерживает подробное хранение. Импорт не начат.')
        backup = create_backup(settings)
        print('Проверенная резервная копия: ' + str(backup))
        report = new_report(path, len(rows), digest)
        report['backup'] = str(backup)
        report['started_at_utc'] = datetime.now(timezone.utc).isoformat()
        report_path = ARCHIVE / 'import-reports' / ('import-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '.json')
        def progress(state):
            print(f"Обработано {state['processed_records']}/{len(rows)}; новых подробных: {state['detailed_saved']}; отклонено: {state['rejected']}", flush=True)
        import_rows(rows, request, report, progress)
        report['completed'] = True
        print(f"Готово. Новых UUID: {report['accepted']}; уже известных: {report['duplicates']}; отклонено: {report['rejected']}.")
        print(f"Сохранено подробных записей: {report['detailed_saved']}; пересчитано полных часов: {report['rebuilt_hours']}.")
        if report['incomplete_hours']:
            print(f"ВНИМАНИЕ: неполных часов {len(report['incomplete_hours'])}. Прежние средние сохранены; нужен полный экспорт. Часы UTC и недостающие количества указаны в отчёте.")
        print('Исходный JSON и телефон не изменены. Для просмотра обновите сайт.')
        return 3 if report['rejected'] else 0
    except (ImportFailure, OSError, sqlite3.Error) as exc:
        message = str(exc) if isinstance(exc, ImportFailure) else 'Ошибка доступа к файлам или резервной копии. Проверьте свободное место и доступ к папкам.'
        print('Ошибка: ' + message, file=sys.stderr)
        if report is not None:
            report['error'] = message
            print('Часть пакетов могла сохраниться. Повторите этот же файл: дубли не изменяют средние.', file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        if report is not None:
            report['error'] = 'Прервано пользователем; повторный импорт безопасен.'
        print('Прервано. Можно повторить тот же файл.', file=sys.stderr)
        return 130
    finally:
        if report is not None and report_path is not None:
            report['finished_at_utc'] = datetime.now(timezone.utc).isoformat()
            try:
                report_path.parent.mkdir(parents=True, exist_ok=True)
                report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
                print('Отчёт: ' + str(report_path))
            except OSError:
                print('Не удалось сохранить отчёт. Сообщения об импорте находятся выше.', file=sys.stderr)


if __name__ == '__main__':
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8')
    raise SystemExit(main())
