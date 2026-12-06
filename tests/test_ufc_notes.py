import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import update_ufc as u  # noqa: E402

DAY = dt.date(2026, 12, 12)


def test_layoff_turnaround_division_and_splits():
    f = {"history": [{"date": "2025-09-01", "wc": "Lightweight", "method": "Decision - Split", "result": "win"}]}
    kinds = {n["kind"]: n["text"] for n in u.fighter_notes(f, "Welterweight", DAY)}
    assert "layoff" in kinds and kinds["division"] == "Moving up from Lightweight" and "won 1" in kinds["close"]
    f = {"history": [{"date": "2026-11-07", "wc": "Women's Flyweight", "method": "KO/TKO", "result": "win"}]}
    kinds = {n["kind"]: n["text"] for n in u.fighter_notes(f, "Women's Strawweight", DAY)}
    assert kinds["turnaround"].startswith("Quick turnaround") and kinds["division"].startswith("Moving down")


def test_late_change_and_catchweight():
    seen = {"first": "2026-11-01T00:00:00+00:00", "fights": {"a": "2026-11-01T00:00:00+00:00", "b": "2026-12-03T00:00:00+00:00"}}
    assert u.fight_notes({"id": "a", "weight_class": "Lightweight"}, seen, DAY) == []
    kinds = [n["kind"] for n in u.fight_notes({"id": "b", "weight_class": "Catch Weight"}, seen, DAY)]
    assert kinds == ["catchweight", "late"]
