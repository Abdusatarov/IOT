# Действующий backend AlmatyAir

FastAPI + SQLAlchemy + Alembic, рабочая SQLite `air_quality.db`. Основной запуск всего проекта: `../Script/server-panel.cmd`; порт 8002. Не запускать второй экземпляр параллельно.

Исходники: `app/`. Все миграции: `alembic/`; не удалять ранние миграции. Тесты: `tests/`. Зависимости: requirements.txt, requirements-dev.txt, requirements-lock.txt. Готовое окружение .venv и локальный .env нужны для запуска; не публиковать их.

В одной SQLite две рабочие таблицы detailed_measurements/hourly_measurements плюс неизменённый старый архив. DUAL_STORAGE имеет приоритет над прежним HOURLY_STORAGE. `app/hourly.py` оставлен для совместимости и тестов, это не второй backend.

Панель перед запуском применяет миграции и вызывает ../Script/prepare-dual-storage.py. При новой базе эта подготовка создаёт исходные рабочие таблицы и резервную копию вне проекта. На подготовленной базе повтор не переносит историю заново. DATABASE_URL зависит от текущей папки; панель запускает приложение из этого каталога.

Проверка без запуска второго сервера:

```powershell
./.venv/Scripts/python.exe -m pytest -q
```

Документация работающего API: http://localhost:8002/docs . Схема данных, запуск, Android/BLE, архивы и резервное копирование: [основной README](../README.md) и [хранение](../Script/docs/DUAL-TABLE-STORAGE.md).

Старые Docker-файлы, примеры ответов и исторические отчёты перенесены в архив. Они не нужны текущему Windows-запуску.
