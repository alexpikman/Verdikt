# PQMarketCompare

Кросс-площадочный агрегатор и компаратор товаров (Wildberries, Ozon и расширяемый скелет Яндекс Маркета) с единой схемой `ProductOffer` (SSOT), `rapidfuzz`-матчингом, байесовской корректировкой рейтинга, SQLite + WAL историей снапшотов и пересчётом скоринга без повторного парсинга.

## Структура проекта

```text
pq-market-compare/
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py
│   │   ├── models.py
│   │   ├── db.py
│   │   ├── matcher.py
│   │   └── adapters/
│   │       ├── __init__.py
│   │       ├── base.py
│   │       ├── wildberries.py
│   │       ├── ozon.py
│   │       └── yandex_market.py
│   └── requirements.txt
└── README.md
```

## Запуск на Windows (PowerShell, нативный venv, без Docker)

```powershell
# 1. Перейти в папку проекта
cd pq-market-compare

# 2. Создать и активировать виртуальное окружение
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 3. Обновить pip и установить зависимости
python -m pip install --upgrade pip
pip install -r backend\requirements.txt

# 4. Установить Chromium для Playwright (нужно для OzonAdapter)
playwright install chromium

# 5. (Опционально) Включить MockAdapter по умолчанию для локальных проверок
$env:ENABLE_MOCK = "1"

# 6. Запустить FastAPI сервер
uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload
```

После запуска откройте:
- API документация Swagger: `http://127.0.0.1:8000/docs`
- REST API: `POST /api/compare`, `GET /api/history/{marketplace}/{sku}`, `GET /api/runs`, `POST /api/rescore/{run_id}`

## Переменные окружения

- `ENABLE_MOCK=1` — разрешает детерминированный `MockAdapter` при недоступности сети или антибот-блокировке.
- `PQ_DB_PATH` — путь к SQLite-базе (по умолчанию `backend/data/pqmarket.db`).
- `YANDEX_MARKET_API_KEY` — опциональный ключ для подключения `YandexMarketAdapter`.
