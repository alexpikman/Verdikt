from __future__ import annotations

import re
import time

import httpx

from ..models import AdapterStatus, ProductOffer
from .base import AdapterContext, AdapterResult, BaseAdapter, format_delivery_text


def resolve_wb_basket(vol: int) -> str:
    thresholds = [
        (143, "01"), (287, "02"), (431, "03"), (719, "04"), (1007, "05"),
        (1061, "06"), (1115, "07"), (1169, "08"), (1313, "09"), (1601, "10"),
        (1655, "11"), (1919, "12"), (2045, "13"), (2189, "14"), (2405, "15"),
        (2621, "16"), (2837, "17"), (3053, "18"), (3269, "19"), (3485, "20"),
        (3701, "21"), (3917, "22"), (4133, "23"), (4349, "24"), (4565, "25"),
        (4877, "26"), (5189, "27"), (5501, "28"),
    ]
    for limit, basket in thresholds:
        if vol <= limit:
            return basket
    return "29"


def wb_image_urls(sku: int | str) -> tuple[str | None, str | None]:
    try:
        num = int(sku)
    except (TypeError, ValueError):
        return None, None
    vol = num // 100000
    part = num // 1000
    basket = resolve_wb_basket(vol)
    base = f"https://basket-{basket}.wbbasket.ru/vol{vol}/part{part}/{num}/images"
    return f"{base}/c246x328/1.webp", f"{base}/big/1.webp"


class WildberriesAdapter(BaseAdapter):
    marketplace = "wildberries"
    label = "Wildberries"
    endpoint_hint = "search.wb.ru v9 + wbbasket.ru card.json / images"

    async def search(self, ctx: AdapterContext) -> AdapterResult:
        started = time.perf_counter()
        sku_matches = re.findall(r"wildberries\.ru/catalog/(\d{6,11})", ctx.query, re.I)
        if not sku_matches and all(re.fullmatch(r"\d{6,11}", t) for t in re.split(r"[\s,;]+", ctx.query.strip()) if t):
            sku_matches = [t for t in re.split(r"[\s,;]+", ctx.query.strip()) if t]

        if sku_matches:
            offers = await self._fetch_cards(sku_matches[:12], ctx.dest, ctx.timeout_sec)
            latency_ms = int((time.perf_counter() - started) * 1000)
            return AdapterResult(
                offers=offers,
                status=AdapterStatus(
                    marketplace="wildberries",
                    label=self.label,
                    state="ok" if offers else "http_error",
                    offers_count=len(offers),
                    live_offers_count=len(offers),
                    latency_ms=latency_ms,
                    http_status=200 if offers else 404,
                    message=f"Загружено {len(offers)} реальных карточек WB с фото (dest={ctx.dest}).",
                    endpoint_hint="basket-*.wbbasket.ru/info/ru/card.json",
                ),
            )

        params = {
            "ab_testing": "false",
            "appType": "1",
            "curr": "rub",
            "dest": str(int(ctx.dest)),
            "hide_dtype": "10",
            "lang": "ru",
            "page": "1",
            "query": ctx.query.strip(),
            "resultset": "catalog",
            "sort": "popular",
            "spp": "30",
        }
        headers = {
            "Accept": "application/json",
            "Accept-Language": "ru-RU,ru;q=0.9",
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Referer": "https://www.wildberries.ru/",
        }

        try:
            async with httpx.AsyncClient(timeout=ctx.timeout_sec, follow_redirects=True) as client:
                resp = await client.get(
                    "https://search.wb.ru/exactmatch/ru/common/v9/search",
                    params=params,
                    headers=headers,
                )
            latency_ms = int((time.perf_counter() - started) * 1000)

            if resp.status_code != 200:
                return AdapterResult(
                    offers=[],
                    status=AdapterStatus(
                        marketplace="wildberries",
                        label=self.label,
                        state="antibot_blocked" if resp.status_code in (403, 429) else "http_error",
                        latency_ms=latency_ms,
                        http_status=resp.status_code,
                        message=f"Wildberries search API вернул HTTP {resp.status_code} (фейковые данные отключены).",
                        endpoint_hint=self.endpoint_hint,
                    ),
                )

            payload = resp.json()
            products = payload.get("data", {}).get("products") or payload.get("products") or []
            offers: list[ProductOffer] = []

            for item in products[: max(1, min(ctx.limit, 20))]:
                sku = str(item.get("id") or "")
                title = str(item.get("name") or "").strip()
                if not sku or not title:
                    continue
                sizes = item.get("sizes") or []
                size_price = sizes[0].get("price", {}) if sizes else {}
                sale_kop = size_price.get("product") or size_price.get("total") or item.get("salePriceU") or 0
                old_kop = size_price.get("basic") or item.get("priceU") or 0
                price = round(sale_kop / 100)
                if price <= 0:
                    continue
                thumb, big = wb_image_urls(sku)
                delivery_h = max(12, int((item.get("time1") or 24) + (item.get("time2") or 18)))
                offers.append(
                    ProductOffer(
                        marketplace="wildberries",
                        sku=sku,
                        title=title,
                        brand=str(item.get("brand") or "").strip(),
                        price=float(price),
                        old_price=float(round(old_kop / 100)) if old_kop > sale_kop else None,
                        currency="RUB",
                        rating=round(max(0.0, min(5.0, float(item.get("reviewRating") or item.get("rating") or 0.0))), 1),
                        reviews_count=max(0, int(item.get("feedbacks") or 0)),
                        delivery_hours=delivery_h,
                        delivery_text=format_delivery_text(delivery_h),
                        url=f"https://www.wildberries.ru/catalog/{sku}/detail.aspx",
                        image_url=thumb,
                        image_big_url=big,
                        in_stock=int(item.get("totalQuantity") or 1) > 0,
                        seller=str(item.get("supplier") or "Wildberries Seller").strip(),
                        is_mock=False,
                    )
                )

            return AdapterResult(
                offers=offers,
                status=AdapterStatus(
                    marketplace="wildberries",
                    label=self.label,
                    state="ok",
                    offers_count=len(offers),
                    live_offers_count=len(offers),
                    latency_ms=latency_ms,
                    http_status=resp.status_code,
                    message=f"Получено {len(offers)} реальных офферов с фото (dest={ctx.dest}).",
                    endpoint_hint=self.endpoint_hint,
                ),
            )
        except Exception as exc:
            latency_ms = int((time.perf_counter() - started) * 1000)
            return AdapterResult(
                offers=[],
                status=AdapterStatus(
                    marketplace="wildberries",
                    label=self.label,
                    state="timeout" if isinstance(exc, httpx.TimeoutException) else "error",
                    latency_ms=latency_ms,
                    message=f"Ошибка WB ({type(exc).__name__}): {exc}",
                    endpoint_hint=self.endpoint_hint,
                ),
            )

    async def _fetch_cards(self, skus: list[str], dest: int, timeout_sec: float) -> list[ProductOffer]:
        offers: list[ProductOffer] = []
        async with httpx.AsyncClient(timeout=timeout_sec) as client:
            for sku in skus:
                num = int(sku)
                vol, part = num // 100000, num // 1000
                base = f"https://basket-{resolve_wb_basket(vol)}.wbbasket.ru/vol{vol}/part{part}/{num}"
                try:
                    c_resp = await client.get(f"{base}/info/ru/card.json")
                    if c_resp.status_code != 200:
                        continue
                    card = c_resp.json()
                    h_resp = await client.get(f"{base}/info/price-history.json")
                    hist = h_resp.json() if h_resp.status_code == 200 else []
                    latest_price = (
                        round(hist[-1]["price"]["RUB"] / 100)
                        if isinstance(hist, list) and hist and hist[-1].get("price", {}).get("RUB")
                        else 0
                    )
                    thumb, big = wb_image_urls(sku)
                    offers.append(
                        ProductOffer(
                            marketplace="wildberries",
                            sku=sku,
                            title=str(card.get("imt_name") or card.get("subj_name") or sku).strip(),
                            brand=str((card.get("selling") or {}).get("brand_name") or "").strip(),
                            price=float(latest_price) if latest_price > 0 else 1.0,
                            currency="RUB",
                            rating=0.0,
                            reviews_count=0,
                            delivery_hours=48,
                            delivery_text="Уточняется в WB",
                            url=f"https://www.wildberries.ru/catalog/{sku}/detail.aspx",
                            image_url=thumb,
                            image_big_url=big,
                            in_stock=True,
                            seller="Продавец Wildberries",
                            is_mock=False,
                        )
                    )
                except Exception:
                    continue
        return offers
