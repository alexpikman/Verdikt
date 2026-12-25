from __future__ import annotations

import os
import time

from ..models import AdapterStatus
from .base import AdapterContext, AdapterResult, BaseAdapter


class YandexMarketAdapter(BaseAdapter):
    """Explicit extension skeleton ready to connect Yandex Market Partner/Content API."""

    marketplace = "yandex_market"
    label = "Яндекс Маркет"
    endpoint_hint = "api.partner.market.yandex.ru"

    async def search(self, ctx: AdapterContext) -> AdapterResult:
        started = time.perf_counter()
        api_key = os.getenv("YANDEX_MARKET_API_KEY", "").strip()
        latency_ms = int((time.perf_counter() - started) * 1000)

        message = (
            "Ключ YANDEX_MARKET_API_KEY обнаружен, подключите HTTP-вызов в search()."
            if api_key
            else "Адаптер не настроен: задайте YANDEX_MARKET_API_KEY в окружении."
        )
        return AdapterResult(
            offers=[],
            status=AdapterStatus(
                marketplace="yandex_market",
                label=self.label,
                state="not_configured",
                latency_ms=latency_ms,
                message=message,
                endpoint_hint=self.endpoint_hint,
            ),
        )
