from datetime import datetime, timedelta, timezone

import pandas as pd
from sklearn.linear_model import LinearRegression

def forecast_monthly_need(rows, now=None):
    """Forecast each category from recorded monthly need; do not invent sample data."""
    now = now or datetime.now(timezone.utc)
    history = pd.DataFrame(rows)
    result = []
    if history.empty:
        history = pd.DataFrame(columns=["category", "unit", "max_quantity", "created_at"])
    history["created_at"] = pd.to_datetime(history["created_at"], utc=True, errors="coerce")
    history["max_quantity"] = pd.to_numeric(history["max_quantity"], errors="coerce").fillna(0)
    history = history.dropna(subset=["created_at"])
    history["category"] = history["category"].fillna("Other")
    history["unit"] = history["unit"].fillna("kg")
    history["month"] = history["created_at"].dt.strftime("%Y-%m")
    current_month = now.strftime("%Y-%m")

    for (category, unit), group in history.groupby(["category", "unit"]):
        first_month = min(group["month"].min(), current_month)
        months = pd.period_range(start=first_month, end=current_month, freq="M").strftime("%Y-%m")
        monthly = group.groupby("month")["max_quantity"].sum().reindex(months, fill_value=0)
        values = monthly.to_numpy(dtype=float)
        if len(values) >= 3:
            model = LinearRegression().fit(
                pd.DataFrame({"month_index": range(len(values))}),
                values,
            )
            estimate = max(0.0, float(model.predict(pd.DataFrame({"month_index": [len(values)]}))[0]))
            method = "Linear regression on recorded monthly NGO needs"
            confidence = "moderate" if len(values) >= 6 else "low"
        else:
            estimate = float(values.mean()) if len(values) else 0.0
            method = "Average of recorded monthly NGO needs; insufficient history for a trend"
            confidence = "low"
        result.append({
            "category": category,
            "unit": unit,
            "estimatedQuantity": round(estimate, 1),
            "historyMonths": len(values),
            "confidence": confidence,
            "method": method,
        })

    result.sort(key=lambda item: (-item["estimatedQuantity"], item["category"]))
    next_month = (now.replace(day=28) + timedelta(days=4)).replace(day=1)
    return {
        "forecastMonth": next_month.strftime("%Y-%m"),
        "historyAvailable": bool(result),
        "notice": (
            "Estimate based on recorded needs, not a guarantee. Confirm quantities with your organization."
            if result
            else "Not enough recorded need history yet. Post needs to build a useful baseline; no sample data is shown."
        ),
        "predictions": result,
    }
