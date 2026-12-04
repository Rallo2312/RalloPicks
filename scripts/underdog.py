"""Underdog Fantasy pick'em lines (public endpoint, no key).

fetch_lines(sport) returns (status, [(player_name, display_stat, line), ...]).
Only active, standard ("balanced") higher/lower lines are kept.
"""
import json
import time
import urllib.error
import urllib.request

# Underdog retires old versions with HTTP 426, so the newest path is tried first.
ENDPOINTS = (
    "https://api.underdogfantasy.com/v1/over_under_lines",
    "https://api.underdogfantasy.com/beta/v6/over_under_lines",
    "https://api.underdogfantasy.com/beta/v5/over_under_lines",
)
HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
    "Accept": "application/json",
}


def _get(url):
    request = urllib.request.Request(url, headers=HEADERS)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt == 2:
                raise
            print(f"Retrying {url}: {error}")
            time.sleep(2 * (attempt + 1))


def parse(payload, sport):
    """Pull (name, stat, line) for one sport out of an over_under_lines payload."""
    players = {str(p.get("id")): p for p in payload.get("players", []) or []}
    appearances = {str(a.get("id")): a for a in payload.get("appearances", []) or []}
    out = []
    for item in payload.get("over_under_lines", []) or []:
        if item.get("status") not in (None, "", "active"):
            continue
        if item.get("line_type") not in (None, "", "balanced"):
            continue
        stat = ((item.get("over_under") or {}).get("appearance_stat") or {})
        appearance = appearances.get(str(stat.get("appearance_id")), {})
        player = players.get(str(appearance.get("player_id")), {})
        if str(player.get("sport_id") or "").upper() != sport.upper():
            continue
        name = " ".join(x for x in (player.get("first_name"), player.get("last_name")) if x).strip()
        try:
            line = float(item.get("stat_value"))
        except (TypeError, ValueError):
            continue
        display = stat.get("display_stat") or stat.get("stat")
        if name and display:
            out.append((name, display, line))
    return out


def fetch_lines(sport):
    last_error = None
    for url in ENDPOINTS:
        try:
            rows = parse(_get(url), sport)
            return {"status": "available", "source": url.split(".com/", 1)[-1], "line_count": len(rows)}, rows
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            last_error = error
    return {"status": "unavailable", "error": type(last_error).__name__ if last_error else "unknown", "line_count": 0}, []
