"""Line movement shared by the NFL and NBA updaters.

Each player gets "line_moves": {"<book>|<market>": [[iso_time, line], ...]}.
A point is added only when the line changes, so the first point is the opening
line (the first time the site saw it) and the last is the current line.
"""
import datetime as dt

MAX_POINTS = 12


def update_line_history(players, previous_players, now, current, keep):
    """players: this run's players. previous_players: last run's output.
    current(player) -> {key: line}. Points older than `keep` are dropped."""
    previous = {str(p.get("id")): p.get("line_moves") or {} for p in previous_players}
    cutoff = now - keep
    stamp = now.isoformat(timespec="minutes")
    for player in players:
        old = previous.get(str(player.get("id")), {})
        moves = {}
        for key, line in current(player).items():
            points = [pt for pt in old.get(key, []) if _parse(pt[0]) and _parse(pt[0]) >= cutoff]
            if not points or points[-1][1] != line:
                points.append([stamp, line])
            moves[key] = points[-MAX_POINTS:]
        player["line_moves"] = moves


def _parse(value):
    try:
        parsed = dt.datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=dt.timezone.utc)
