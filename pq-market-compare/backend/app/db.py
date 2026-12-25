from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from .models import (
    AdapterStatus,
    HistoryPoint,
    HistoryResponse,
    MarketplaceId,
    ProductOffer,
    ScoringWeights,
    SearchRunSummary,
)

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "pqmarket.db"
DB_PATH = Path(os.getenv("PQ_DB_PATH", str(DEFAULT_DB_PATH)))


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS search_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                query TEXT NOT NULL,
                limit_per_marketplace INTEGER NOT NULL,
                marketplaces_json TEXT NOT NULL,
                adapter_statuses_json TEXT NOT NULL DEFAULT '[]',
                dest INTEGER NOT NULL,
                min_similarity REAL NOT NULL,
                allow_mock INTEGER NOT NULL DEFAULT 1,
                w_price REAL NOT NULL,
                w_rating REAL NOT NULL,
                w_delivery REAL NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS offers_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_id INTEGER NOT NULL,
                marketplace TEXT NOT NULL,
                sku TEXT NOT NULL,
                title TEXT NOT NULL,
                brand TEXT NOT NULL DEFAULT '',
                price REAL NOT NULL,
                old_price REAL,
                currency TEXT NOT NULL DEFAULT 'RUB',
                rating REAL NOT NULL,
                reviews_count INTEGER NOT NULL,
                delivery_hours INTEGER NOT NULL,
                delivery_text TEXT NOT NULL,
                similarity REAL NOT NULL,
                bayesian_rating REAL NOT NULL,
                norm_price REAL NOT NULL,
                norm_rating REAL NOT NULL,
                norm_delivery REAL NOT NULL,
                score REAL NOT NULL,
                url TEXT NOT NULL,
                in_stock INTEGER NOT NULL DEFAULT 1,
                seller TEXT NOT NULL DEFAULT '',
                is_mock INTEGER NOT NULL DEFAULT 0,
                captured_at TEXT NOT NULL,
                FOREIGN KEY (run_id) REFERENCES search_runs(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_offers_sku
                ON offers_history (marketplace, sku, captured_at);
            CREATE INDEX IF NOT EXISTS idx_offers_run
                ON offers_history (run_id);
            """
        )


def save_run(
    query: str,
    limit: int,
    marketplaces: list[MarketplaceId],
    adapter_statuses: list[AdapterStatus],
    dest: int,
    min_similarity: float,
    allow_mock: bool,
    weights: ScoringWeights,
    offers: list[ProductOffer],
    created_at: str,
) -> int:
    with get_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO search_runs (
                query, limit_per_marketplace, marketplaces_json, adapter_statuses_json,
                dest, min_similarity, allow_mock, w_price, w_rating, w_delivery, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                query,
                limit,
                json.dumps(marketplaces),
                json.dumps([s.model_dump() for s in adapter_statuses], ensure_ascii=False),
                dest,
                min_similarity,
                1 if allow_mock else 0,
                weights.price,
                weights.rating,
                weights.delivery,
                created_at,
            ),
        )
        run_id = int(cur.lastrowid)
        conn.executemany(
            """
            INSERT INTO offers_history (
                run_id, marketplace, sku, title, brand, price, old_price, currency,
                rating, reviews_count, delivery_hours, delivery_text, similarity,
                bayesian_rating, norm_price, norm_rating, norm_delivery, score,
                url, in_stock, seller, is_mock, captured_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    run_id,
                    o.marketplace,
                    o.sku,
                    o.title,
                    o.brand,
                    o.price,
                    o.old_price,
                    o.currency,
                    o.rating,
                    o.reviews_count,
                    o.delivery_hours,
                    o.delivery_text,
                    o.similarity,
                    o.bayesian_rating,
                    o.norm_price,
                    o.norm_rating,
                    o.norm_delivery,
                    o.score,
                    o.url,
                    1 if o.in_stock else 0,
                    o.seller,
                    1 if o.is_mock else 0,
                    o.captured_at,
                )
                for o in offers
            ],
        )
        return run_id


def get_history(marketplace: MarketplaceId, sku: str) -> HistoryResponse | None:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT * FROM offers_history
            WHERE marketplace = ? AND sku = ?
            ORDER BY captured_at ASC, id ASC
            """,
            (marketplace, sku),
        ).fetchall()
    if not rows:
        return None
    latest = rows[-1]
    points = [
        HistoryPoint(
            id=int(r["id"]),
            run_id=int(r["run_id"]),
            price=float(r["price"]),
            old_price=float(r["old_price"]) if r["old_price"] is not None else None,
            rating=float(r["rating"]),
            reviews_count=int(r["reviews_count"]),
            delivery_hours=int(r["delivery_hours"]),
            delivery_text=str(r["delivery_text"]),
            score=float(r["score"]),
            similarity=float(r["similarity"]),
            is_mock=bool(r["is_mock"]),
            captured_at=str(r["captured_at"]),
        )
        for r in rows
    ]
    return HistoryResponse(
        marketplace=marketplace,
        sku=sku,
        title=str(latest["title"]),
        brand=str(latest["brand"]),
        url=str(latest["url"]),
        currency=str(latest["currency"]),
        points=points,
    )


def get_recent_runs(limit: int = 20) -> list[SearchRunSummary]:
    safe_limit = max(1, min(20, int(limit)))
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT
                r.*,
                COUNT(o.id) AS offers_count,
                MIN(o.price) AS best_price,
                MAX(o.score) AS top_score
            FROM search_runs r
            LEFT JOIN offers_history o ON o.run_id = r.id
            GROUP BY r.id
            ORDER BY r.id DESC
            LIMIT ?
            """,
            (safe_limit,),
        ).fetchall()
    return [
        SearchRunSummary(
            id=int(r["id"]),
            query=str(r["query"]),
            limit_per_marketplace=int(r["limit_per_marketplace"]),
            marketplaces=json.loads(str(r["marketplaces_json"])),
            dest=int(r["dest"]),
            min_similarity=float(r["min_similarity"]),
            allow_mock=bool(r["allow_mock"]),
            weights=ScoringWeights(
                price=float(r["w_price"]),
                rating=float(r["w_rating"]),
                delivery=float(r["w_delivery"]),
            ),
            offers_count=int(r["offers_count"] or 0),
            best_price=float(r["best_price"]) if r["best_price"] is not None else None,
            top_score=float(r["top_score"]) if r["top_score"] is not None else None,
            created_at=str(r["created_at"]),
        )
        for r in rows
    ]


def load_run_offers(run_id: int) -> list[ProductOffer] | None:
    with get_conn() as conn:
        exists = conn.execute("SELECT id FROM search_runs WHERE id = ?", (run_id,)).fetchone()
        if not exists:
            return None
        rows = conn.execute(
            "SELECT * FROM offers_history WHERE run_id = ? ORDER BY score DESC, price ASC",
            (run_id,),
        ).fetchall()
    return [
        ProductOffer(
            marketplace=r["marketplace"],
            sku=str(r["sku"]),
            title=str(r["title"]),
            brand=str(r["brand"]),
            price=float(r["price"]),
            old_price=float(r["old_price"]) if r["old_price"] is not None else None,
            currency=str(r["currency"]),
            rating=float(r["rating"]),
            reviews_count=int(r["reviews_count"]),
            delivery_hours=int(r["delivery_hours"]),
            delivery_text=str(r["delivery_text"]),
            url=str(r["url"]),
            in_stock=bool(r["in_stock"]),
            seller=str(r["seller"]),
            is_mock=bool(r["is_mock"]),
            similarity=float(r["similarity"]),
            bayesian_rating=float(r["bayesian_rating"]),
            norm_price=float(r["norm_price"]),
            norm_rating=float(r["norm_rating"]),
            norm_delivery=float(r["norm_delivery"]),
            score=float(r["score"]),
            captured_at=str(r["captured_at"]),
        )
        for r in rows
    ]


def update_run_scores(run_id: int, weights: ScoringWeights, offers: list[ProductOffer]) -> None:
    with get_conn() as conn:
        conn.execute(
            "UPDATE search_runs SET w_price = ?, w_rating = ?, w_delivery = ? WHERE id = ?",
            (weights.price, weights.rating, weights.delivery, run_id),
        )
        conn.executemany(
            """
            UPDATE offers_history
            SET bayesian_rating = ?, norm_price = ?, norm_rating = ?, norm_delivery = ?, score = ?
            WHERE run_id = ? AND marketplace = ? AND sku = ?
            """,
            [
                (
                    o.bayesian_rating,
                    o.norm_price,
                    o.norm_rating,
                    o.norm_delivery,
                    o.score,
                    run_id,
                    o.marketplace,
                    o.sku,
                )
                for o in offers
            ],
        )
