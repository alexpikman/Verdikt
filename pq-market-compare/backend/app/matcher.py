from __future__ import annotations

from rapidfuzz import fuzz

from .models import ProductOffer, ScoringWeights


def bayesian_rating(rating: float, reviews_count: int, prior_mean: float, threshold: int = 50) -> float:
    safe_r = max(0.0, min(5.0, rating))
    safe_n = max(0, reviews_count)
    if safe_n == 0:
        return round(prior_mean * 0.85, 3)
    return round((threshold * prior_mean + safe_n * safe_r) / (threshold + safe_n), 3)


def _apply_normalization(offers: list[ProductOffer], weights: ScoringWeights) -> list[ProductOffer]:
    if not offers:
        return []
    rated = [o.rating for o in offers if o.rating > 0 and o.reviews_count > 0]
    prior = sum(rated) / len(rated) if rated else 4.3

    prices = [o.price for o in offers]
    deliveries = [o.delivery_hours for o in offers]
    bayes_vals = [bayesian_rating(o.rating, o.reviews_count, prior) for o in offers]

    min_p, max_p = min(prices), max(prices)
    min_d, max_d = min(deliveries), max(deliveries)
    min_b, max_b = min(bayes_vals), max(bayes_vals)

    scored: list[ProductOffer] = []
    for offer, bayes in zip(offers, bayes_vals):
        norm_p = (max_p - offer.price) / (max_p - min_p) if max_p > min_p else 1.0
        norm_d = (max_d - offer.delivery_hours) / (max_d - min_d) if max_d > min_d else 1.0
        norm_r = (bayes - min_b) / (max_b - min_b) if max_b > min_b else offer.rating / 5.0

        total = weights.price * norm_p + weights.rating * norm_r + weights.delivery * norm_d
        scored.append(
            offer.model_copy(
                update={
                    "bayesian_rating": bayes,
                    "norm_price": round(norm_p, 4),
                    "norm_rating": round(norm_r, 4),
                    "norm_delivery": round(norm_d, 4),
                    "score": round(total * 100.0, 1),
                }
            )
        )

    scored.sort(key=lambda o: (-o.score, o.price))
    return scored


def filter_and_score(
    offers: list[ProductOffer],
    query: str,
    weights: ScoringWeights,
    min_similarity: float,
) -> tuple[list[ProductOffer], int, ScoringWeights]:
    norm_w = weights.normalized()
    matched: list[ProductOffer] = []
    filtered_out = 0

    for offer in offers:
        haystack = f"{offer.brand} {offer.title}".strip()
        similarity = round(float(fuzz.token_set_ratio(query.lower(), haystack.lower())), 1)
        if similarity >= min_similarity:
            matched.append(offer.model_copy(update={"similarity": similarity}))
        else:
            filtered_out += 1

    return _apply_normalization(matched, norm_w), filtered_out, norm_w


def rescore_offers(
    offers: list[ProductOffer],
    weights: ScoringWeights,
) -> tuple[list[ProductOffer], ScoringWeights]:
    norm_w = weights.normalized()
    return _apply_normalization(offers, norm_w), norm_w
