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
sb = get(f"https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates={today:%Y%m%d}-{today + dt.timedelta(days=21):%Y%m%d}")
ev = sb["events"][0]
main = sorted(ev["competitions"], key=lambda c: c["date"])[-1]
aid = main["competitors"][0]["id"]
print("main event:", [c["athlete"]["displayName"] for c in main["competitors"]], "order", [c.get("order") for c in main["competitors"]])
print("comp dates:", [c["date"][11:16] for c in ev["competitions"]])
B = "https://site.web.api.espn.com/apis/common/v3/sports/mma/athletes/"
C = "https://sports.core.api.espn.com/v2/sports/mma/athletes/"
show("core statistics (main eventer)", get(C + aid + "/statistics"), 3500)
for label, url in [("v3 overview", B + aid + "/overview"), ("v3 gamelog", B + aid + "/gamelog"), ("v3 splits", B + aid + "/splits"),
                   ("core eventlog", C + aid + "/eventlog"), ("v3 bio", B + aid + "/bio")]:
    show(label, get(url), 3500)
log = get(C + aid + "/eventlog")
items = (log.get("events") or {}).get("items") or log.get("items") or []
if items:
    show("eventlog first item", items[0], 1500)
    comp_ref = (items[0].get("competition") or {}).get("$ref")
    if comp_ref:
        comp = get(comp_ref.replace("http://", "https://"))
        show("past competition", {k: comp.get(k) for k in ("date", "type", "status", "competitors", "details")}, 3000)
        for c in comp.get("competitors", [])[:1]:
            for k in ("statistics", "linescores"):
                if isinstance(c.get(k), dict) and c[k].get("$ref"):
                    show("past competitor " + k, get(c[k]["$ref"].replace("http://", "https://")), 3000)
        st = (comp.get("status") or {}).get("$ref")
        if st:
            show("past comp status", get(st.replace("http://", "https://")), 1500)
done = get(f"https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates={today - dt.timedelta(days=14):%Y%m%d}-{today - dt.timedelta(days=1):%Y%m%d}")
if done.get("events"):
    c = done["events"][-1]["competitions"][0]
    show("finished comp status + winners", {"status": c.get("status"), "details": c.get("details"), "competitors": [{"name": x["athlete"]["displayName"], "winner": x.get("winner")} for x in c["competitors"]]}, 2000)
