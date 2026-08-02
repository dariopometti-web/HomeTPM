"""Weather + Air-Quality service backed by Open-Meteo.

Open-Meteo is a truly-free, no-API-key weather + AQI provider. We call two
endpoints:

  1. https://api.open-meteo.com/v1/forecast     — current, hourly and daily.
  2. https://air-quality-api.open-meteo.com/v1/air-quality — PM2.5, PM10, AQI.
  3. https://geocoding-api.open-meteo.com/v1/search — city → lat/lon.

Responses are cached in-memory for 15 minutes to stay well below the 10k
requests/day soft-limit and keep the AI Assistant snappy.
"""
from __future__ import annotations

import time
from typing import Any, Dict, List, Optional

import httpx

_CACHE: Dict[str, Dict[str, Any]] = {}
_CACHE_TTL_SEC = 15 * 60


def _cache_get(key: str) -> Optional[Dict[str, Any]]:
    entry = _CACHE.get(key)
    if not entry:
        return None
    if time.time() - entry["t"] > _CACHE_TTL_SEC:
        _CACHE.pop(key, None)
        return None
    return entry["v"]


def _cache_put(key: str, value: Dict[str, Any]) -> None:
    _CACHE[key] = {"t": time.time(), "v": value}


async def fetch_weather(lat: float, lon: float, lang: str = "en") -> Dict[str, Any]:
    """Return the current weather + a 5-day daily forecast + a 24h hourly slice.

    Response shape is intentionally kept flat for direct display in the UI:

    ```
    {
      "current": {"temp": 27.4, "humidity": 58, "wind_kmh": 12, "code": 3, ...},
      "hourly": [{"time": iso, "temp": 27.9, "precip": 0.0, "code": 3}, ...24 items],
      "daily":  [{"date": iso, "tmax": 30, "tmin": 20, "code": 3, "precip_mm": 0.5}, ...5 items],
      "air":    {"pm2_5": 12, "pm10": 22, "aqi_eu": 2, "aqi_us": 45}
    }
    ```
    """
    ck = f"w:{round(lat, 3)}:{round(lon, 3)}:{lang}"
    cached = _cache_get(ck)
    if cached:
        return cached

    weather_params = {
        "latitude": lat,
        "longitude": lon,
        "timezone": "auto",
        "forecast_days": 5,
        "current": "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,is_day",
        "hourly": "temperature_2m,precipitation_probability,precipitation,weather_code",
        "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,weather_code,uv_index_max,sunrise,sunset",
    }
    air_params = {
        "latitude": lat,
        "longitude": lon,
        "current": "european_aqi,us_aqi,pm10,pm2_5,ozone,dust,uv_index",
    }

    async with httpx.AsyncClient(timeout=8.0) as client:
        try:
            w_resp = await client.get("https://api.open-meteo.com/v1/forecast", params=weather_params)
            w_resp.raise_for_status()
            w = w_resp.json()
        except Exception as e:
            raise RuntimeError(f"weather_provider_error: {e}")

        # Air-quality is optional — if it fails we still return weather.
        air: Dict[str, Any] = {}
        try:
            a_resp = await client.get("https://air-quality-api.open-meteo.com/v1/air-quality", params=air_params)
            a_resp.raise_for_status()
            air = (a_resp.json() or {}).get("current", {}) or {}
        except Exception:
            air = {}

    current = w.get("current", {}) or {}
    hourly = w.get("hourly", {}) or {}
    daily = w.get("daily", {}) or {}

    # Slice next 24 hours starting from the "current hour" index (best-effort).
    now_iso = current.get("time")
    times: List[str] = hourly.get("time", []) or []
    start_idx = 0
    if now_iso and now_iso in times:
        start_idx = times.index(now_iso)
    hourly_slice = []
    for i in range(start_idx, min(start_idx + 24, len(times))):
        hourly_slice.append({
            "time": times[i],
            "temp": (hourly.get("temperature_2m") or [None])[i],
            "precip": (hourly.get("precipitation") or [None])[i],
            "precip_prob": (hourly.get("precipitation_probability") or [None])[i],
            "code": (hourly.get("weather_code") or [None])[i],
        })

    daily_out = []
    dtimes: List[str] = daily.get("time", []) or []
    for i in range(len(dtimes)):
        daily_out.append({
            "date": dtimes[i],
            "tmax": (daily.get("temperature_2m_max") or [None])[i],
            "tmin": (daily.get("temperature_2m_min") or [None])[i],
            "precip_mm": (daily.get("precipitation_sum") or [None])[i],
            "precip_prob": (daily.get("precipitation_probability_max") or [None])[i],
            "code": (daily.get("weather_code") or [None])[i],
            "uv_index_max": (daily.get("uv_index_max") or [None])[i],
            "sunrise": (daily.get("sunrise") or [None])[i],
            "sunset": (daily.get("sunset") or [None])[i],
        })

    payload = {
        "current": {
            "time": current.get("time"),
            "temp": current.get("temperature_2m"),
            "feels_like": current.get("apparent_temperature"),
            "humidity": current.get("relative_humidity_2m"),
            "precip": current.get("precipitation"),
            "wind_kmh": current.get("wind_speed_10m"),
            "wind_deg": current.get("wind_direction_10m"),
            "code": current.get("weather_code"),
            "is_day": bool(current.get("is_day", 1)),
        },
        "hourly": hourly_slice,
        "daily": daily_out,
        "air": {
            "pm2_5": air.get("pm2_5"),
            "pm10": air.get("pm10"),
            "aqi_eu": air.get("european_aqi"),
            "aqi_us": air.get("us_aqi"),
            "ozone": air.get("ozone"),
            "uv_index": air.get("uv_index"),
        },
        "timezone": w.get("timezone", "auto"),
        "timezone_abbreviation": w.get("timezone_abbreviation", ""),
    }
    _cache_put(ck, payload)
    return payload


async def search_city(query: str, lang: str = "en", limit: int = 6) -> List[Dict[str, Any]]:
    """Search city names via Open-Meteo geocoding. Cached for 24h since city
    names don't change often. Returns a list of {name, lat, lon, country, admin1}.
    """
    q = query.strip()
    if len(q) < 2:
        return []
    ck = f"geo:{q.lower()}:{lang}:{limit}"
    cached = _cache_get(ck)
    if cached is not None:
        return cached  # type: ignore

    params = {"name": q, "count": limit, "language": (lang or "en").split("-")[0]}
    async with httpx.AsyncClient(timeout=5.0) as client:
        try:
            resp = await client.get("https://geocoding-api.open-meteo.com/v1/search", params=params)
            resp.raise_for_status()
            data = resp.json() or {}
        except Exception:
            return []

    out: List[Dict[str, Any]] = []
    for r in data.get("results", []) or []:
        out.append({
            "name": r.get("name"),
            "lat": r.get("latitude"),
            "lon": r.get("longitude"),
            "country": r.get("country"),
            "country_code": r.get("country_code"),
            "admin1": r.get("admin1"),
            "admin2": r.get("admin2"),
            "timezone": r.get("timezone"),
        })
    _CACHE[ck] = {"t": time.time(), "v": out}
    return out


# WMO weather-code → short descriptor + emoji. Used by the AI prompt so Claude
# doesn't have to guess what "code 63" means.
WMO_CODES: Dict[int, Dict[str, str]] = {
    0: {"label": "Clear sky", "emoji": "☀️"},
    1: {"label": "Mainly clear", "emoji": "🌤️"},
    2: {"label": "Partly cloudy", "emoji": "⛅"},
    3: {"label": "Overcast", "emoji": "☁️"},
    45: {"label": "Fog", "emoji": "🌫️"},
    48: {"label": "Depositing rime fog", "emoji": "🌫️"},
    51: {"label": "Light drizzle", "emoji": "🌦️"},
    53: {"label": "Moderate drizzle", "emoji": "🌦️"},
    55: {"label": "Dense drizzle", "emoji": "🌧️"},
    56: {"label": "Freezing drizzle", "emoji": "🌧️"},
    57: {"label": "Freezing drizzle heavy", "emoji": "🌧️"},
    61: {"label": "Light rain", "emoji": "🌧️"},
    63: {"label": "Moderate rain", "emoji": "🌧️"},
    65: {"label": "Heavy rain", "emoji": "🌧️"},
    66: {"label": "Freezing rain", "emoji": "🌧️"},
    67: {"label": "Freezing rain heavy", "emoji": "🌧️"},
    71: {"label": "Light snow", "emoji": "🌨️"},
    73: {"label": "Moderate snow", "emoji": "🌨️"},
    75: {"label": "Heavy snow", "emoji": "❄️"},
    77: {"label": "Snow grains", "emoji": "🌨️"},
    80: {"label": "Rain showers", "emoji": "🌦️"},
    81: {"label": "Rain showers moderate", "emoji": "🌧️"},
    82: {"label": "Rain showers violent", "emoji": "⛈️"},
    85: {"label": "Snow showers", "emoji": "🌨️"},
    86: {"label": "Snow showers heavy", "emoji": "🌨️"},
    95: {"label": "Thunderstorm", "emoji": "⛈️"},
    96: {"label": "Thunderstorm with hail", "emoji": "⛈️"},
    99: {"label": "Thunderstorm with heavy hail", "emoji": "⛈️"},
}


def describe_code(code: Optional[int]) -> str:
    if code is None:
        return "unknown"
    entry = WMO_CODES.get(int(code))
    return entry["label"] if entry else "unknown"
