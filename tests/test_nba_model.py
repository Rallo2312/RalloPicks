import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import nba_model as m  # noqa: E402


def logs(n, pts, mins=32):
    return [{"d": f"2026-11-{i + 1:02d}", "g": str(i), "min": mins, "pts": pts, "reb": 5, "ast": 4} for i in range(n)]


def test_rest_and_back_to_back():
    today = dt.date(2026, 12, 5)
    rest = m.team_rest({"A": {"2026-12-04", "2026-12-01"}, "B": {"2026-12-01"}, "C": {"2026-12-05"}}, today)
    assert rest == {"A": 0, "B": 3}
    assert m.rest_label(0) == "B2B" and m.rest_label(3) == "3 days rest"


def test_projection_and_b2b_penalty():
    p = {"logs": logs(12, 25), "teammates_out": []}
    fresh = m.project(p, "Points", 20.5, {"rest": 1})
    tired = m.project(p, "Points", 20.5, {"rest": 0})
    assert fresh["lean"] == "over" and tired["proj"] < fresh["proj"]
    assert any("Back-to-back" in r for r in tired["reasons"])
    assert m.project(p, "Points", 30.5, {})["lean"] == "under"


def test_cameos_ignored_and_thin_sample():
    p = {"logs": logs(8, 24) + [{"d": "2026-10-2%d" % i, "g": "x%d" % i, "min": 4, "pts": 0} for i in range(5)]}
    assert m.project(p, "Points", 21.5, {})["proj"] > 21.5
    assert m.project({"logs": logs(2, 30)}, "Points", 20.5, {}) is None


def test_spread_size():
    from nba_model import spread_size
    assert spread_size("TOR -11.5") == 11.5 and spread_size("EVEN") is None and spread_size(None) is None


def test_strong_under_for_low_count_lines():
    from nba_model import strong_under
    logs = [{"min": 30, "stl": 1 if i % 3 == 0 else 0} for i in range(12)]   # 0.33 steals a game
    res = {"proj": 0.6, "prob": 0.45, "lean": "under", "conf": 0.55, "play": False, "reasons": []}
    out = strong_under(dict(res), logs, "Steals", 1.5)
    assert out["strong"] and out["play"] and out["lean"] == "under" and out["conf"] >= 0.62
    busy = [{"min": 30, "stl": 2} for _ in range(12)]
    assert "strong" not in strong_under(dict(res), busy, "Steals", 1.5)
    assert "strong" not in strong_under(dict(res), logs, "Points", 1.5)


def test_first_basket_card():
    import nba_model as nm
    cache = {}
    for i in range(20):    # A's center wins 15 of 20 tips; tip winner scores first 12 of 20
        rows = [{"pid": "ac", "team": "A"}, {"pid": "bc", "team": "B"}]
        tip_team = "A" if i < 15 else "B"
        fg_team = tip_team if i < 12 else ("B" if tip_team == "A" else "A")
        cache[str(i)] = {"rows": rows, "first": {"tip": {"jumpers": ["ac", "bc"], "team": tip_team}, "fg": {"pid": "x", "team": fg_team}}}
    inputs = nm.first_basket_inputs(cache)
    assert inputs["jumps"]["ac"] == (15, 20)
    team = lambda t, c: [{"id": c, "name": c, "logs": [{"fga": 10}]}] + [{"id": f"{t}{k}", "name": f"{t}{k}", "logs": [{"fga": 20 if k == 1 else 5}]} for k in range(1, 5)]
    card = nm.first_basket("A", "B", {"A": team("A", "ac"), "B": team("B", "bc")}, inputs, {"ac": "A Center"})
    assert card["teams"]["A"]["tip"] > 0.6 and card["teams"]["A"]["first"] > 0.5
    assert abs(sum(p["prob"] for p in card["players"]) - 1) < 0.01
    assert card["players"][0]["id"] == "A1" and card["players"][0]["fair"] > 0
    assert nm.first_basket("A", "B", {"A": team("A", "ac")[:3], "B": team("B", "bc")}, inputs, {}) is None
