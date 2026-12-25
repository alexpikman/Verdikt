# Verdikt: локальный запуск

## Требования

- Windows 10/11, macOS или Linux.
- [Bun](https://bun.sh/) (рекомендуемый runtime проекта).
- Доступ в интернет для установки зависимостей и получения данных с торговых площадок.

Проект использует Bun, TypeScript, Vite, Express и SQLite. Отдельный сервер базы данных устанавливать не нужно: файл SQLite создаётся автоматически.

## 1. Скачать проект

Откройте PowerShell и выполните:

```powershell
git clone https://github.com/alexpikman/Verdikt.git
cd Verdikt
```

Если Git не установлен, скачайте ZIP-архив репозитория с GitHub и распакуйте его. Затем откройте PowerShell в папке `Verdikt`.

## 2. Установить Bun

Установите Bun с официального сайта: https://bun.sh/

После установки закройте и снова откройте PowerShell, затем проверьте:

```powershell
bun --version
```

## 3. Установить зависимости

В корневой папке проекта выполните:

```powershell
bun install --frozen-lockfile
```

## 4. Создать локальные настройки

Скопируйте пример конфигурации:

```powershell
Copy-Item .env.example .env
notepad .env
```

В файле `.env` задайте как минимум собственный пароль администратора и секреты сессии:

```dotenv
PORT=4000
ADMIN_USERNAME=admin
ADMIN_PASSWORD=ЗАДАЙТЕ_СВОЙ_ДЛИННЫЙ_ПАРОЛЬ
ADMIN_PASSWORD_SALT=ЗАДАЙТЕ_СЛУЧАЙНУЮ_СОЛЬ
ADMIN_SESSION_SECRET=ЗАДАЙТЕ_ДЛИННЫЙ_СЛУЧАЙНЫЙ_СЕКРЕТ
PQ_DB_PATH=./data/pqmarket.db
```

Не используйте эти примерные слова как реальные секреты. Соль и секрет должны быть длинными случайными строками. Не публикуйте файл `.env` и не отправляйте его в Git.

Для генерации двух случайных значений в PowerShell можно выполнить:

```powershell
$bytes = New-Object byte[] 48
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$salt = [Convert]::ToBase64String($bytes)
$rng.GetBytes($bytes)
$secret = [Convert]::ToBase64String($bytes)
$rng.Dispose()
Write-Output "ADMIN_PASSWORD_SALT=$salt"
Write-Output "ADMIN_SESSION_SECRET=$secret"
```

Скопируйте выведенные строки в `.env`. Пароль администратора задайте самостоятельно.

### Ключ Gemini

Чтобы работал AI-поиск с Google Search Grounding и анализ текста отзывов, укажите:

```dotenv
GEMINI_API_KEY=ВАШ_КЛЮЧ_GEMINI
```

Без ключа сервер может запускаться и использовать прямые адаптеры/доступные локальные данные, но функции, которым нужен Gemini, работать не будут. Ключ хранится только на сервере.

Необязательные параметры:
- `SCRAPER_PROXY_URL` — исходящий прокси для парсеров, если он необходим.
- `YANDEX_MARKET_API_KEY` — дополнительный ключ для адаптера Яндекс Маркета.
- `PQ_DB_PATH` — путь к SQLite; по умолчанию `./data/pqmarket.db`.

## 5. Запустить в режиме разработки

В PowerShell из папки проекта:

```powershell
bun run dev
```

Откройте в браузере:

- Главная: http://localhost:4000
- Админ-панель: http://localhost:4000/admin
- Проверка сервера: http://localhost:4000/api/health

Для входа в админ-панель используйте `ADMIN_USERNAME` и `ADMIN_PASSWORD` из файла `.env`.

Остановить сервер: `Ctrl+C` в окне PowerShell.

## 6. Production-сборка (необязательно)

```powershell
bun run build
$env:NODE_ENV = "production"
bun run start
```

Команда `start` запускает Express в production-режиме и отдаёт собранный интерфейс из папки `dist`. Для этого сначала обязательно выполните `bun run build`.

## 7. Где хранятся данные

При первом запуске сервер создаёт папку `data` и базу `data/pqmarket.db`. В ней находятся категории, настройки, источники, история поисков, кэш и задачи планировщика.

Для переноса проекта вместе с историей скопируйте файл базы данных после остановки сервера. Не удаляйте его, если хотите сохранить историю и настройки. Файлы базы данных и SQLite-журналы исключены из Git.

## Если порт 4000 занят

Освободите порт или измените `PORT` в локальном `.env`, например на `4001`, затем перезапустите сервер. Значение по умолчанию в коде: `4000`.

## Быстрая проверка

После запуска откройте http://localhost:4000/api/health. При успешном старте сервер вернёт JSON со статусом `ok` и именем используемой базы данных.
