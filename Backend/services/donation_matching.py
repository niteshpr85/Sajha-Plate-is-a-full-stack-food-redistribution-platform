"""Deterministic donation matching with configurable, normalized factor weights.

Weights reflect the product priorities: distance (30%), food category (25%),
stated demand and quantity (25%), current pickup workload (10%), and urgency
(10%). Missing evidence scores zero (or a deliberately low neutral score for
unstated NGO preferences); it is never promoted to a perfect match.
"""

from math import asin, cos, isfinite, radians, sin, sqrt


MATCH_WEIGHTS = {
    "distance": 0.30,
    "category": 0.25,
    "demand": 0.25,
    "pickup_availability": 0.10,
    "urgency": 0.10,
}

_SERVING_UNITS = {"serving", "servings", "meal", "meals", "people"}


def _normalized(value):
    return str(value or "").strip().casefold()


def _distance_km(first, second):
    try:
        lat1, lon1, lat2, lon2 = (
            float(first["lat"]),
            float(first["lng"]),
            float(second["lat"]),
            float(second["lng"]),
        )
    except (KeyError, TypeError, ValueError):
        return None

    if (
        not all(isfinite(value) for value in (lat1, lon1, lat2, lon2))
        or not -90 <= lat1 <= 90
        or not -90 <= lat2 <= 90
        or not -180 <= lon1 <= 180
        or not -180 <= lon2 <= 180
    ):
        return None

    delta_lat = radians(lat2 - lat1)
    delta_lon = radians(lon2 - lon1)
    value = sin(delta_lat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(delta_lon / 2) ** 2
    return 6371 * 2 * asin(sqrt(min(1, value)))


def _quantity_score(offer, needs):
    offer_unit = _normalized(offer.get("unit"))
    best_score = 0
    required_servings = None
    required_servings_max = None
    best_need = None
    best_amount = None
    for need in needs:
        need_unit = _normalized(need.get("unit"))
        if need_unit in _SERVING_UNITS:
            raw_amount = offer.get("servings")
            amount_unit = "servings"
        elif need_unit and need_unit == offer_unit:
            raw_amount = offer.get("quantity")
            amount_unit = offer.get("unit")
        else:
            continue
        try:
            available_quantity = float(raw_amount)
        except (TypeError, ValueError):
            continue
        if not isfinite(available_quantity) or available_quantity <= 0:
            continue
        try:
            minimum = float(need.get("min_quantity"))
            maximum = float(need.get("max_quantity"))
        except (TypeError, ValueError):
            continue
        if not isfinite(minimum) or not isfinite(maximum) or minimum < 0 or maximum < minimum:
            continue

        if available_quantity < minimum:
            score = 75 * available_quantity / minimum if minimum else 0
        elif available_quantity > maximum:
            score = 80
        else:
            score = 100
        if score > best_score:
            best_score = score
            best_need = need
            best_amount = (available_quantity, amount_unit)
        if need_unit in _SERVING_UNITS:
            if required_servings is None or minimum < required_servings:
                required_servings = minimum
                required_servings_max = maximum

    return round(best_score), required_servings, required_servings_max, best_need, best_amount


def _validated_weights(weights):
    if set(weights) != set(MATCH_WEIGHTS):
        raise ValueError("Matching weights must define each scoring factor exactly once.")
    normalized = {key: float(value) for key, value in weights.items()}
    if any(not isfinite(value) or value < 0 for value in normalized.values()):
        raise ValueError("Matching weights must be finite, non-negative numbers.")
    total = sum(normalized.values())
    if total <= 0:
        raise ValueError("At least one matching weight must be greater than zero.")
    return {key: value / total for key, value in normalized.items()}


def rank_ngo_for_offer(offer, ngo, needs, now_ms, active_pickup_count=0, weights=None):
    """Return a 0-100 match and the evidence used to rank one verified NGO."""
    normalized_weights = _validated_weights(weights or MATCH_WEIGHTS)
    reasons = []
    category = _normalized(offer.get("category"))
    category_needs = [
        need for need in needs if category and _normalized(need.get("category")) == category
    ]

    distance = _distance_km(offer, ngo)
    distance_score = 0 if distance is None else round(max(0, 100 * (1 - min(distance, 50) / 50)))
    if distance is None:
        reasons.append("Distance cannot be verified because one or both locations are missing.")
    else:
        reasons.append(f"Approximately {distance:.1f} km away.")

    if category_needs:
        category_score = 100
        reasons.append(f"Matches an open {offer.get('category')} food requirement.")
    elif needs:
        category_score = 0
        reasons.append("No open food requirement matches this donation category.")
    else:
        category_score = 25
        reasons.append("The NGO has no open food requirements listed; confirm demand directly.")

    demand_score, required_servings, required_servings_max, best_need, best_amount = _quantity_score(
        offer, category_needs
    )
    if not category_needs:
        demand_score = 0
    elif demand_score == 0:
        reasons.append("The NGO's required quantity or unit is not compatible with the available donation data.")
    else:
        available, available_unit = best_amount
        reasons.append(
            f"{available:g} {available_unit} available against "
            f"{best_need.get('min_quantity')}–{best_need.get('max_quantity')} {best_need.get('unit')} requested."
        )

    try:
        pickup_load = max(0, int(active_pickup_count))
    except (TypeError, ValueError):
        pickup_load = None
    pickup_scores = {0: 100, 1: 70, 2: 45}
    pickup_score = pickup_scores.get(pickup_load, 20) if pickup_load is not None else 0
    if pickup_load is None:
        reasons.append("Current pickup availability could not be verified.")
    elif pickup_load == 0:
        reasons.append("The NGO has no other active pickup requests.")
    else:
        reasons.append(f"The NGO has {pickup_load} other active pickup request(s).")

    try:
        deadline = int(offer.get("pickup_deadline_ms"))
        remaining_hours = (deadline - int(now_ms)) / 3_600_000
    except (TypeError, ValueError):
        remaining_hours = None
    if remaining_hours is None or remaining_hours <= 0:
        urgency_score = 0
        reasons.append("Donation urgency cannot be assessed because its pickup deadline is missing or past.")
    elif remaining_hours <= 6:
        urgency_score = 100
        reasons.append("Urgent: the pickup deadline is within 6 hours.")
    elif remaining_hours <= 12:
        urgency_score = 80
        reasons.append("The pickup deadline is within 12 hours.")
    elif remaining_hours <= 24:
        urgency_score = 60
        reasons.append("The pickup deadline is within 24 hours.")
    elif remaining_hours <= 48:
        urgency_score = 35
        reasons.append("The pickup deadline is within 48 hours.")
    else:
        urgency_score = 15
        reasons.append("The pickup deadline is more than 48 hours away.")

    factor_scores = {
        "distance": distance_score,
        "category": category_score,
        "demand": demand_score,
        "pickup_availability": pickup_score,
        "urgency": urgency_score,
    }
    score = sum(
        factor_scores[factor] * normalized_weights[factor]
        for factor in normalized_weights
    )
    try:
        available_servings = int(offer.get("servings"))
        if available_servings <= 0:
            available_servings = None
    except (TypeError, ValueError):
        available_servings = None

    return {
        "score": round(max(0, min(100, score))),
        "distanceKm": round(distance, 1) if distance is not None else None,
        "requiredServings": required_servings,
        "requiredServingsMax": required_servings_max,
        "availableServings": available_servings,
        "factorScores": factor_scores,
        "reasons": reasons,
    }
