from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

MarketplaceId = Literal["wildberries", "ozon", "yandex_market"]
AdapterState = Literal[
    "ok",
    "fallback_mock",
    "antibot_blocked",
    "http_error",
    "timeout",
    "not_configured",
    "error",
]


class ScoringWeights(BaseModel):
    price: float = Field(default=50.0, ge=0.0, le=100.0)
    rating: float = Field(default=30.0, ge=0.0, le=100.0)
    delivery: float = Field(default=20.0, ge=0.0, le=100.0)

    def normalized(self) -> "ScoringWeights":
        total = self.price + self.rating + self.delivery
        if total <= 0:
            return ScoringWeights(price=0.5, rating=0.3, delivery=0.2)
        return ScoringWeights(
            price=round(self.price / total, 4),
            rating=round(self.rating / total, 4),
            delivery=round(self.delivery / total, 4),
        )


class ProductOffer(BaseModel):
    """Single Source of Truth (SSOT) for backend, SQLite storage, and API responses."""

    marketplace: MarketplaceId
    sku: str
    title: str
    brand: str = ""
    price: float = Field(gt=0)
    old_price: Optional[float] = None
    currency: str = "RUB"
    rating: float = Field(default=0.0, ge=0.0, le=5.0)
    reviews_count: int = Field(default=0, ge=0)
    delivery_hours: int = Field(default=48, ge=1)
    delivery_text: str = "2 дня"
    url: str
    image_url: Optional[str] = None
    image_big_url: Optional[str] = None
    in_stock: bool = True
    seller: str = ""
    is_mock: bool = False
    similarity: float = Field(default=0.0, ge=0.0, le=100.0)
    bayesian_rating: float = Field(default=0.0, ge=0.0, le=5.0)
    norm_price: float = Field(default=0.0, ge=0.0, le=1.0)
    norm_rating: float = Field(default=0.0, ge=0.0, le=1.0)
    norm_delivery: float = Field(default=0.0, ge=0.0, le=1.0)
    score: float = Field(default=0.0, ge=0.0, le=100.0)
    captured_at: str = Field(default_factory=lambda: datetime.utcnow().isoformat() + "Z")


class AdapterStatus(BaseModel):
    marketplace: MarketplaceId
    label: str
    state: AdapterState
    offers_count: int = 0
    live_offers_count: int = 0
    mock_offers_count: int = 0
    latency_ms: int = 0
    http_status: Optional[int] = None
    message: str = ""
    checked_at: str = Field(default_factory=lambda: datetime.utcnow().isoformat() + "Z")
    endpoint_hint: str = ""
    proxy_used: bool = False


class CompareRequest(BaseModel):
    query: str = Field(min_length=2, max_length=140)
    limit: int = Field(default=8, ge=1, le=20)
    marketplaces: list[MarketplaceId] = Field(default_factory=lambda: ["wildberries", "ozon"])
    dest: int = Field(default=-1257786)
    proxy_url: Optional[str] = None
    weights: ScoringWeights = Field(default_factory=ScoringWeights)
    min_similarity: float = Field(default=35.0, ge=0.0, le=100.0)
    allow_mock: bool = True

    @field_validator("query")
    @classmethod
    def strip_query(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Запрос должен содержать минимум 2 символа")
        return cleaned


class CompareResponse(BaseModel):
    run_id: int
    query: str
    dest: int
    min_similarity: float
    allow_mock: bool
    marketplaces: list[MarketplaceId]
    weights_normalized: ScoringWeights
    offers: list[ProductOffer]
    filtered_out_count: int
    adapter_statuses: list[AdapterStatus]
    created_at: str


class HistoryPoint(BaseModel):
    id: int
    run_id: int
    price: float
    old_price: Optional[float]
    rating: float
    reviews_count: int
    delivery_hours: int
    delivery_text: str
    score: float
    similarity: float
    is_mock: bool
    captured_at: str


class HistoryResponse(BaseModel):
    marketplace: MarketplaceId
    sku: str
    title: str
    brand: str
    url: str
    currency: str
    points: list[HistoryPoint]


class SearchRunSummary(BaseModel):
    id: int
    query: str
    limit_per_marketplace: int
    marketplaces: list[MarketplaceId]
    dest: int
    min_similarity: float
    allow_mock: bool
    weights: ScoringWeights
    offers_count: int
    best_price: Optional[float]
    top_score: Optional[float]
    created_at: str


class RescoreRequest(BaseModel):
    weights: ScoringWeights


class RescoreResponse(BaseModel):
    run_id: int
    weights_normalized: ScoringWeights
    offers: list[ProductOffer]
    updated_count: int
