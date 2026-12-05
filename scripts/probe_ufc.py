"""TEMP: print the shape of ESPN's MMA endpoints (removed after the UFC job is built)."""
import datetime as dt, json, urllib.request
H = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36", "Accept": "application/json"}
def get(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=H), timeout=30) as r:
            return json.load(r)
    except Exception as e:
        return {"__error": f"{type(e).__name__}: {e}"}
def show(label, obj, n=2500):
    print(f"===== {label}\n{json.dumps(obj, default=str)[:n]}\n")
today = dt.date.today()
rng = f"{today:%Y%m%d}-{today + dt.timedelta(days=21):%Y%m%d}"
sb = get(f"https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates={rng}")
events = sb.get("events", [])
show("scoreboard events", [{k: e.get(k) for k in ("id", "name", "date", "shortName")} for e in events])
if events:
    ev = events[0]
    comps = ev.get("competitions", [])
    show("event keys", list(ev.keys()))
    show("venue", ev.get("venues") or (comps[0].get("venue") if comps else None), 600)
    show(f"{len(comps)} competitions; first comp keys", list(comps[0].keys()) if comps else None)
    show("first comp (no competitors)", {k: v for k, v in comps[0].items() if k != "competitors"}, 3000)
    show("first competitor", comps[0]["competitors"][0], 2500)
    show("last comp type/note", {k: comps[-1].get(k) for k in ("type", "note", "notes", "cardSegment", "format", "status")}, 1200)
    aid = comps[0]["competitors"][0].get("id") or comps[0]["competitors"][0].get("athlete", {}).get("id")
    for label, url in [
        ("athlete v3", f"https://site.web.api.espn.com/apis/common/v3/sports/mma/athletes/{aid}"),
        ("athlete stats v3", f"https://site.web.api.espn.com/apis/common/v3/sports/mma/athletes/{aid}/stats"),
        ("fight history v3", f"https://site.web.api.espn.com/apis/common/v3/sports/mma/athletes/{aid}/fighthistory"),
        ("core statistics", f"https://sports.core.api.espn.com/v2/sports/mma/athletes/{aid}/statistics"),
        ("core records", f"https://sports.core.api.espn.com/v2/sports/mma/athletes/{aid}/records"),
    ]:
        show(label, get(url), 4000)
    cid = comps[0].get("id")
    show("core comp odds", get(f"https://sports.core.api.espn.com/v2/sports/mma/leagues/ufc/events/{ev['id']}/competitions/{cid}/odds"), 2500)
