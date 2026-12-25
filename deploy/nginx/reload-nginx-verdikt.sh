#!/usr/bin/env bash
set -Eeuo pipefail

# Certbot deploy hook: validate Nginx config before reloading.
if command -v nginx >/dev/null 2>&1; then
  nginx -t
  systemctl reload nginx
fi
