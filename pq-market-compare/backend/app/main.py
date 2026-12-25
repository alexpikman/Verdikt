from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .adapters import (
    AdapterContext,
    BaseAdapter,
    OzonAdapter,
    WildberriesAdapter,
    YandexMarketAdapter,
)
from .db import (
    get_history,
    get_recent_runs,
    init_db,
    load_run_offers,
    save_run,
    update_run_scores,
)
from .matcher import filter_and_score, rescore_offers
from .models import (
    AdapterStatus,
    CompareRequest,
    CompareResponse,
    HistoryResponse,
    MarketplaceId,
    ProductOffer,
    RescoreRequest,
    RescoreResponse,
    SearchRunSummary,
)

ADAPTERS: dict[MarketplaceId, BaseAdapter] = {
    "wildberries": WildberriesAdapter(),
    "ozon": OzonAdapter(),
    "yandex_market": YandexMarketAdapter(),
}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(title="PQMarketCompare API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.post("/api/compare", response_model=CompareResponse)
async def compare_products(req: CompareRequest) -> CompareResponse:
    unique_mps: list[MarketplaceId] = list(dict.fromkeys(req.marketplaces))
    ctx = AdapterContext(
        query=req.query,
        limit=req.limit,
        dest=req.dest,
        proxy_url=req.proxy_url,
        allow_mock=req.allow_mock,
    )

    raw_results = await asyncio.gather(
        *(ADAPTERS[mp].search(ctx) for mp in unique_mps),
        return_exceptions=True,
    )

    all_offers: list[ProductOffer] = []
    statuses: list[AdapterStatus] = []

    for mp, result in zip(unique_mps, raw_results):
        if isinstance(result, BaseException):
            adapter = ADAPTERS[mp]
            statuses.append(
                AdapterStatus(
                    marketplace=mp,
                    label=adapter.label,
                    state="error",
                    message=f"{type(result).__name__}: {result}",
                    endpoint_hint=adapter.endpoint_hint,
                )
            )
            continue
        all_offers.extend(result.offers)
        statuses.append(result.status)

    scored, filtered_out, weights_norm = filter_and_score(
        all_offers, req.query, req.weights, req.min_similarity
    )
    created_at = datetime.utcnow().isoformat() + "Z"
    run_id = save_run(
        query=req.query,
        limit=req.limit,
        marketplaces=unique_mps,
        adapter_statuses=statuses,
        dest=req.dest,
        min_similarity=req.min_similarity,
        allow_mock=req.allow_mock,
        weights=weights_norm,
        offers=scored,
        created_at=created_at,
    )

    return CompareResponse(
        run_id=run_id,
        query=req.query,
        dest=req.dest,
        min_similarity=req.min_similarity,
        allow_mock=req.allow_mock,
        marketplaces=unique_mps,
        weights_normalized=weights_norm,
        offers=scored,
        filtered_out_count=filtered_out,
        adapter_statuses=statuses,
        created_at=created_at,
    )


@app.get("/api/history/{marketplace}/{sku}", response_model=HistoryResponse)
async def sku_history(marketplace: MarketplaceId, sku: str) -> HistoryResponse:
    history = get_history(marketplace, sku)
    if history is None:
        raise HTTPException(status_code=404, detail="История для указанного SKU не найдена")
    return history


@app.get("/api/runs", response_model=dict[str, list[SearchRunSummary]])
async def list_runs() -> dict[str, list[SearchRunSummary]]:
    return {"runs": get_recent_runs(20)}


@app.post("/api/rescore/{run_id}", response_model=RescoreResponse)
async def rescore_run(run_id: int, req: RescoreRequest) -> RescoreResponse:
    offers = load_run_offers(run_id)
    if offers is None:
        raise HTTPException(status_code=404, detail="Запуск не найден")
    rescored, weights_norm = rescore_offers(offers, req.weights)
    update_run_scores(run_id, weights_norm, rescored)
    return RescoreResponse(
        run_id=run_id,
        weights_normalized=weights_norm,
        offers=rescored,
        updated_count=len(rescored),
    )


FRONTEND_DIR = Path(__file__).resolve().parent.parent.parent / "frontend"
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
