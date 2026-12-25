from __future__ import annotations

import os
import re
import time
from typing import Any
from urllib.parse import quote_plus

from playwright.async_api import async_playwright

from ..models import AdapterStatus, ProductOffer
from .base import (
    AdapterContext,
    AdapterResult,
    BaseAdapter,
    MockAdapter,
    format_delivery_text,
    is_safe_proxy_url,
)


class OzonAdapter(BaseAdapter):
    marketplace = "ozon"
    label = "Ozon"
    endpoint_hint = "composer-api.bx/page/json/v2 (Playwright Chromium)"

    async def search(self, ctx: AdapterContext) -> AdapterResult:
        started = time.perf_counter()
        use_mock = ctx.allow_mock or os.getenv("ENABLE_MOCK") == "1"

        if not is_safe_proxy_url(ctx.proxy_url):
            return AdapterResult(
                offers=[],
                status=AdapterStatus(
                    marketplace="ozon",
                    label=self.label,
                    state="error",
                    latency_ms=int((time.perf_counter() - started) * 1000),
                    message="Недопустимый URL прокси (локальные адреса запрещены).",
                    endpoint_hint=self.endpoint_hint,
                ),
            )

        captured_items: list[dict[str, Any]] = []
        proxy_used = bool(ctx.proxy_url and ctx.proxy_url.strip())

        try:
            async with async_playwright() as p:
                launch_kwargs: dict[str, Any] = {"headless": True}
                if proxy_used and ctx.proxy_url:
                    launch_kwargs["proxy"] = {"server": ctx.proxy_url.strip()}

                browser = await p.chromium.launch(**launch_kwargs)
                context = await browser.new_context(
                    locale="ru-RU",
                    viewport={"width": 1440, "height": 900},
                    user_agent=(
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                    ),
                )
                page = await context.new_page()

                async def on_response(response: Any) -> None:
                    if "composer-api.bx/page/json/v2" not in response.url:
                        return
                    try:
                        data = await response.json()
                        widget_states = data.get("widgetStates") or {}
                        for key, raw_state in widget_states.items():
                            if "searchResultsV2" not in key or not isinstance(raw_state, str):
                                continue
                            import json

                            parsed = json.loads(raw_state)
                            captured_items.extend(parsed.get("items") or [])
                    except Exception:
                        return

                page.on("response", on_response)
                target_url = f"https://www.ozon.ru/search/?text={quote_plus(ctx.query.strip())}"
                resp = await page.goto(target_url, wait_until="domcontentloaded", timeout=int(ctx.timeout_sec * 1000))
                status_code = resp.status if resp else None
                await page.wait_for_timeout(2500)
                page_title = await page.title()
                await browser.close()

            latency_ms = int((time.perf_counter() - started) * 1000)

            if status_code in (403, 429) or "Antibot" in page_title or "доступ ограничен" in page_title.lower():
                if use_mock:
                    mocks = MockAdapter.build_offers(ctx.query, "ozon", ctx.limit, ctx.dest)
                    return AdapterResult(
                        offers=mocks,
                        status=AdapterStatus(
                            marketplace="ozon",
                            label=self.label,
                            state="fallback_mock",
                            offers_count=len(mocks),
                            mock_offers_count=len(mocks),
                            latency_ms=latency_ms,
                            http_status=status_code,
                            message="Антибот Ozon ограничил доступ. Активирован MockAdapter.",
                            endpoint_hint=self.endpoint_hint,
                            proxy_used=proxy_used,
                        ),
                    )
                return AdapterResult(
                    offers=[],
                    status=AdapterStatus(
                        marketplace="ozon",
                        label=self.label,
                        state="antibot_blocked",
                        latency_ms=latency_ms,
                        http_status=status_code,
                        message="Антибот Ozon заблокировал сессию Playwright. Укажите proxy_url.",
                        endpoint_hint=self.endpoint_hint,
                        proxy_used=proxy_used,
                    ),
                )

            offers = self._normalize_items(captured_items, ctx.limit)
            if not offers and use_mock:
                mocks = MockAdapter.build_offers(ctx.query, "ozon", ctx.limit, ctx.dest)
                return AdapterResult(
                    offers=mocks,
                    status=AdapterStatus(
                        marketplace="ozon",
                        label=self.label,
                        state="fallback_mock",
                        offers_count=len(mocks),
                        mock_offers_count=len(mocks),
                        latency_ms=latency_ms,
                        http_status=status_code,
                        message="composer-api.bx не вернул карточки (возможна капча). Использован MockAdapter.",
                        endpoint_hint=self.endpoint_hint,
                        proxy_used=proxy_used,
                    ),
                )

            return AdapterResult(
                offers=offers,
                status=AdapterStatus(
                    marketplace="ozon",
                    label=self.label,
                    state="ok",
                    offers_count=len(offers),
                    live_offers_count=len(offers),
                    latency_ms=latency_ms,
                    http_status=status_code,
                    message=f"Перехвачено {len(offers)} офферов из composer-api.bx.",
                    endpoint_hint=self.endpoint_hint,
                    proxy_used=proxy_used,
                ),
            )
        except Exception as exc:
            latency_ms = int((time.perf_counter() - started) * 1000)
            if use_mock:
                mocks = MockAdapter.build_offers(ctx.query, "ozon", ctx.limit, ctx.dest)
                return AdapterResult(
                    offers=mocks,
                    status=AdapterStatus(
                        marketplace="ozon",
                        label=self.label,
                        state="fallback_mock",
                        offers_count=len(mocks),
                        mock_offers_count=len(mocks),
                        latency_ms=latency_ms,
                        message=f"Playwright ошибка ({type(exc).__name__}): {exc}. Активирован MockAdapter.",
                        endpoint_hint=self.endpoint_hint,
                        proxy_used=proxy_used,
                    ),
                )
            return AdapterResult(
                offers=[],
                status=AdapterStatus(
                    marketplace="ozon",
                    label=self.label,
                    state="error",
                    latency_ms=latency_ms,
                    message=f"Playwright ошибка ({type(exc).__name__}): {exc}",
                    endpoint_hint=self.endpoint_hint,
                    proxy_used=proxy_used,
                ),
            )

    @staticmethod
    def _parse_number(text: str) -> float:
        digits = re.sub(r"[^\d]", "", text or "")
        return float(digits) if digits else 0.0

    def _normalize_items(self, items: list[dict[str, Any]], limit: int) -> list[ProductOffer]:
        offers: list[ProductOffer] = []
        for item in items[: max(1, min(limit, 20))]:
            sku = str(item.get("skuId") or item.get("id") or "")
            main_state = item.get("mainState") or []
            title = ""
            price = 0.0
            old_price: float | None = None
            rating = 0.0
            reviews = 0
            for block in main_state:
                atom = block.get("atom") or {}
                if block.get("id") == "name" and atom.get("textAtom"):
                    title = str(atom["textAtom"].get("text") or "").strip()
                elif atom.get("priceV2"):
                    prices = atom["priceV2"].get("price") or []
                    if prices:
                        price = self._parse_number(str(prices[0].get("text") or ""))
                    if len(prices) > 1:
                        old_price = self._parse_number(str(prices[1].get("text") or "")) or None
                elif atom.get("labelList"):
                    for lab in atom["labelList"].get("items") or []:
                        raw_t = str(lab.get("title") or "")
                        if re.match(r"^[0-5][.,]\d$", raw_t.strip()):
                            rating = float(raw_t.replace(",", "."))
                        elif "отзыв" in raw_t.lower():
                            reviews = int(self._parse_number(raw_t))
            if not sku or not title or price <= 0:
                continue
            delivery_h = 24
            offers.append(
                ProductOffer(
                    marketplace="ozon",
                    sku=sku,
                    title=title,
                    brand=title.split()[0] if title else "",
                    price=price,
                    old_price=old_price,
                    currency="RUB",
                    rating=rating,
                    reviews_count=reviews,
                    delivery_hours=delivery_h,
                    delivery_text=format_delivery_text(delivery_h),
                    url=f"https://www.ozon.ru/product/{sku}/",
                    in_stock=True,
                    seller="Ozon",
                    is_mock=False,
                )
            )
        return offers
