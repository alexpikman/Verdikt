# Настройка HTTPS для Verdikt (`verdikt.pqnet.win:8443`)

Схема:
- Приложение `verdikt` продолжает слушать локальный `http://127.0.0.1:4000`.
- Порт **443** не изменяется и не останавливается (остаётся за **Xray / 3x-ui**).
- Порт **80** не требуется: сертификат **Let's Encrypt** выпускается и продлевается автоматически через **DNS-01 (Cloudflare)**.
- Cloudflare Tunnel не используется.
- Nginx принимает HTTPS на порту **8443** и проксирует запросы на `http://127.0.0.1:4000`.

## 1. Подготовка в Cloudflare

1. В зоне `pqnet.win` убедитесь, что создана DNS-запись:
   - `A` `verdikt` → IPv4 адрес VPS
   - (опционально) `AAAA` `verdikt` → IPv6 адрес VPS
   - Режим проксирования: **DNS only (серое облако)** — либо **Proxied** (порт `8443` входит в список поддерживаемых HTTPS-портов Cloudflare, но при `DNS only` сертификат Let's Encrypt проверяется напрямую клиентом).
2. Создайте ограниченный API-токен в Cloudflare (**My Profile → API Tokens → Create Token → Custom token**):
   - `Zone` → `DNS` → `Edit`
   - `Zone` → `Zone` → `Read`
   - `Zone Resources`: `Include` → `Specific zone` → `pqnet.win`

## 2. Проверка, что порт 443 и 8443 не конфликтуют

```bash
ss -tlnp | grep -E ':(443|4000|8443)\b'
```

Убедитесь, что `443` занят Xray/3x-ui, `4000` занят `verdikt`, а `8443` свободен.

## 3. Установка Nginx и Certbot (плагин Cloudflare)

```bash
apt update
apt install -y nginx certbot python3-certbot-dns-cloudflare
```

> Внимание: при первом запуске стандартный пакет `nginx` может попытаться занять порт `80`. Если порт `80` тоже используется другим сервисом, перед запуском удалите симлинк `/etc/nginx/sites-enabled/default` (сам Xray на `443` это не затрагивает).

## 4. Сохранение Cloudflare API Token на VPS

```bash
mkdir -p /root/.secrets
cp /srv/verdikt/deploy/cloudflare-verdikt.ini.example /root/.secrets/cloudflare-verdikt.ini
nano /root/.secrets/cloudflare-verdikt.ini
chmod 600 /root/.secrets/cloudflare-verdikt.ini
```

Подставьте реальный токен в `dns_cloudflare_api_token = ...`.

## 5. Выпуск сертификата Let's Encrypt (DNS-01)

```bash
certbot certonly \
  --dns-cloudflare \
  --dns-cloudflare-credentials /root/.secrets/cloudflare-verdikt.ini \
  --dns-cloudflare-propagation-seconds 30 \
  -d verdikt.pqnet.win \
  --non-interactive \
  --agree-tos \
  -m YOUR_EMAIL@example.com
```

## 6. Установка конфига Nginx и deploy-хука продления

```bash
# Отключить дефолтный сайт на порту 80 (не трогая порт 443 / Xray)
rm -f /etc/nginx/sites-enabled/default

cp /srv/verdikt/deploy/nginx/verdikt.pqnet.win.conf /etc/nginx/sites-available/verdikt.pqnet.win.conf
ln -sf /etc/nginx/sites-available/verdikt.pqnet.win.conf /etc/nginx/sites-enabled/verdikt.pqnet.win.conf

install -m 755 /srv/verdikt/deploy/nginx/reload-nginx-verdikt.sh /etc/letsencrypt/renewal-hooks/deploy/reload-nginx-verdikt.sh

# Если на VPS отключён IPv6, закомментируйте строку `listen [::]:8443 ssl http2;`
nginx -t
systemctl enable --now nginx
systemctl reload nginx
```

## 7. Открытие порта 8443 в файрволе (если включён UFW)

```bash
ufw status
ufw allow 8443/tcp
```

## 8. Автоматическое продление сертификата

Certbot автоматически устанавливает таймер `certbot.timer`. Проверьте:

```bash
systemctl enable --now certbot.timer
systemctl status certbot.timer --no-pager
certbot renew --dry-run
```

## 9. Проверка после настройки

```bash
# 1. Xray/3x-ui по-прежнему слушает 443, Nginx — 8443, verdikt — 4000
ss -tlnp | grep -E ':(443|4000|8443)\b'

# 2. Локальный health-check сервиса
curl -fsS http://127.0.0.1:4000/api/health

# 3. Внешний HTTPS health-check и заголовок сертификата
curl -fsSI https://verdikt.pqnet.win:8443/api/health
curl -fsS https://verdikt.pqnet.win:8443/api/health

# 4. Проверка срока действия сертификата
echo | openssl s_client -servername verdikt.pqnet.win -connect verdikt.pqnet.win:8443 2>/dev/null | openssl x509 -noout -subject -issuer -dates
```
