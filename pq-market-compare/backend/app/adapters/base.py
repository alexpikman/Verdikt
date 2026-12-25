from __future__ import annotations

import hashlib
import math
import random
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Optional
from urllib.parse import urlparse

from ..models import AdapterStatus, MarketplaceId, ProductOffer


@dataclass
class AdapterContext:
    query: str
    limit: int = 8
    dest: int = -1257786
    proxy_url: Optional[str] = None
    allow_mock: bool = True
    timeout_sec: float = 10.0


@dataclass
class AdapterResult:
    offers: list[ProductOffer]
    status: AdapterStatus


def format_delivery_text(hours: int) -> str:
    safe_h = max(2, int(hours))
    if safe_h <= 12:
        return f"Сегодня, ~{safe_h} ч"
    if safe_h <= 30:
        return f"Завтра, ~{safe_h} ч"
    days = max(2, math.ceil(safe_h / 24))
    suffix = "дня" if 2 <= days <= 4 else "дней"
    return f"{days} {suffix} ({safe_h} ч)"


def is_safe_proxy_url(proxy_url: Optional[str]) -> bool:
    if not proxy_url:
        return True
    parsed = urlparse(proxy_url.strip())
    if parsed.scheme not in ("http", "https", "socks5"):
        return False
    host = (parsed.hostname or "").lower()
    if host in ("localhost", "127.0.0.1", "::1", "0.0.0.0", "169.254.169.254"):
        return False
    return bool(host)


class BaseAdapter(ABC):
    marketplace: MarketplaceId
    label: str
    endpoint_hint: str

    @abstractmethod
    async def search(self, ctx: AdapterContext) -> AdapterResult:
        raise NotImplementedError


class MockAdapter:
    """Deterministic mock offers for local UI/scoring checks when ENABLE_MOCK=1 or network fails."""

    @staticmethod
    def build_offers(query: str, marketplace: MarketplaceId, limit: int, dest: int = -1257786) -> list[ProductOffer]:
        clean_q = query.strip()
        seed = int(hashlib.sha256(f"{marketplace}:{clean_q.lower()}".encode("utf-8")).hexdigest()[:8], 16)
        rng = random.Random(seed)
        base_price = 4500 + (seed % 28000)
        dest_shift = abs(dest) % 6
        variants = [
            "официальная поставка",
            "расширенный комплект",
            "быстрая доставка",
            "базовая версия",
            "серия Pro",
            "с гарантией",
        ]
        offers: list[ProductOffer] = []
        for idx in range(max(1, min(limit, 6))):
            factor = 0.90 + idx * 0.06
            price = round((base_price * factor * rng.uniform(0.95, 1.05)) / 10) * 10
            old_price = round((price * rng.uniform(1.12, 1.24)) / 10) * 10 if idx % 2 == 0 else None
            delivery_h = max(10, int((16 if marketplace == "ozon" else 22) + idx * 9 + dest_shift * 2))
            sku = str((150000000 if marketplace == "wildberries" else 910000000) + ((seed + idx * 7919) % 40000000))
            url = (
                f"https://www.wildberries.ru/catalog/{sku}/detail.aspx"
                if marketplace == "wildberries"
                else f"https://www.ozon.ru/product/{sku}/"
            )
            offers.append(
                ProductOffer(
                    marketplace=marketplace,
                    sku=sku,
                    title=f"{clean_q} — {variants[idx % len(variants)]}",
                    brand=clean_q.split()[0],
                    price=float(price),
                    old_price=float(old_price) if old_price else None,
                    currency="RUB",
                    rating=round(rng.uniform(4.4, 4.95), 1),
                    reviews_count=rng.randint(35, 1450),
                    delivery_hours=delivery_h,
                    delivery_text=format_delivery_text(delivery_h),
                    url=url,
                    in_stock=True,
                    seller=f"{marketplace.title()} Partner {idx + 1}",
                    is_mock=True,
                )
            )
        return offers
