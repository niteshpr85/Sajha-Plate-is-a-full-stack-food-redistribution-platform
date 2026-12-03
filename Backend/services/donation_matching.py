from math import asin, cos, radians, sin, sqrt


def _distance_km(first, second):
    if first.get("lat") is None or first.get("lng") is None or second.get("lat") is None or second.get("lng") is None:
        return None
    lat1, lon1, lat2, lon2 = map(
        radians,
        (float(first["lat"]), float(first["lng"]), float(second["lat"]), float(second["lng"])),
    )
    delta_lat = lat2 - lat1
    delta_lon = lon2 - lon1
    value = sin(delta_lat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(delta_lon / 2) ** 2
    return 6371 * 2 * asin(sqrt(value))


def rank_ngo_for_offer(offer, ngo, needs, now_ms):
    score = 0
    reasons = []
    category_needs = [
        need for need in needs
        if need.get("category", "").strip().casefold() == offer.get("category", "").strip().casefold()
    ]
    if category_needs:
        score += 30
        reasons.append("Matches an open food category need")
    elif needs:
        score += 8
        reasons.append("NGO has other active food needs")
    else:
        score += 12
        reasons.append("Verified NGO with no listed category preference")

    compatible_needs = [
        need for need in category_needs
        if need.get("unit", "").strip().casefold() == offer.get("unit", "").strip().casefold()
    ]
    quantity = float(offer.get("quantity") or 0)
    if compatible_needs and any(
        float(need.get("min_quantity") or 0) <= quantity <= float(need.get("max_quantity") or 0)
        for need in compatible_needs
    ):
        score += 25
        reasons.append("Offer quantity fits the NGO's requested range")
    elif compatible_needs:
        score += 10
        reasons.append("Food type matches, but quantity may need coordination")

    distance = _distance_km(offer, ngo)
    if distance is not None:
        score += max(0, 20 * (1 - min(distance, 50) / 50))
        reasons.append(f"Approximately {distance:.1f} km away")
    elif offer.get("area", "").casefold() == ngo.get("area", "").casefold():
        score += 18
        reasons.append("Located in the same area")
    else:
        score += 7
        reasons.append("Distance is unknown; verify pickup logistics")

    deadline = offer.get("pickup_deadline_ms")
    ready_at = offer.get("ready_at_ms")
    needed_by = [
        int(need["needed_by_ms"]) for need in category_needs
        if need.get("needed_by_ms") is not None
    ]
    upcoming_needs = [timestamp for timestamp in needed_by if timestamp >= now_ms]
    compatible_window = bool(
        deadline
        and int(deadline) >= now_ms
        and (
            not upcoming_needs
            or ready_at is None
            or any(int(ready_at) <= timestamp for timestamp in upcoming_needs)
        )
    )
    if compatible_window:
        remaining_hours = (int(deadline) - now_ms) / 3_600_000
        score += 10 + 5 * max(0, 1 - min(remaining_hours, 24) / 24)
        reasons.append("Need and pickup deadline are time-compatible")
    elif deadline and int(deadline) >= now_ms:
        score += 8
        reasons.append("Offer is still within its pickup window")
    else:
        reasons.append("Pickup deadline has passed or is unknown")

    servings = int(offer.get("servings") or 0)
    if servings > 0:
        score += 10
        reasons.append(f"Offer is estimated to serve {servings} people")

    return {
        "score": round(min(score, 100)),
        "distanceKm": round(distance, 1) if distance is not None else None,
        "reasons": reasons,
    }
