"""Load and validate a trip file (JSON). The trip file is the single source of truth."""
from __future__ import annotations

import hashlib
import json
import math
import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timezone
from pathlib import Path

DEFAULT_RULES = {
    "max_drive_hours": 7.0,
    "checkin_target": "15:00",
    "checkin_window_minutes": 60,
    "ticket_margin_minutes": 30,
    "arrive_before_sunset": True,
    "travel_slack_minutes": 10,
    "cushion_pct": 0,  # added to routed drive times, 0 to 50; never to the miles
    "fuel_range_miles": 0,  # miles on a full tank; 0 means not set
}


@dataclass
class Via:
    name: str
    lat: float
    lon: float


@dataclass
class RoadNote:
    road: str
    status: str  # open or closed
    checked: datetime
    source: str = ""


@dataclass
class Stop:
    name: str
    address: str
    type: str = "Stop"
    lat: float | None = None
    lon: float | None = None
    arrive: time | None = None
    depart: time | None = None
    checkin: bool = False
    timed_entry: time | None = None
    booking_url: str | None = None
    notes: str | None = None
    id: str = ""  # permanent; the calendar event ID
    booked: bool = False
    book_by: date | None = None
    cancel_by: date | datetime | None = None  # a date alone lasts to the end of that day
    status: str = ""  # open or closed that day, once the traveler checked
    checked: date | None = None
    opens: time | None = None
    closes: time | None = None
    last_entry: time | None = None
    fuel: bool = False
    via: list[Via] = field(default_factory=list)  # detour points to pass on the way here

    @property
    def has_coords(self) -> bool:
        return self.lat is not None and self.lon is not None

    @property
    def is_fuel(self) -> bool:
        return self.fuel or self.type.lower() == "fuel"

    @property
    def location(self) -> str:
        """Best location string: coordinates when known, otherwise the address."""
        return f"{self.lat},{self.lon}" if self.has_coords else self.address


@dataclass
class Day:
    date: date
    title: str
    tz: str
    stops: list[Stop] = field(default_factory=list)
    road_notes: list[RoadNote] = field(default_factory=list)

    @property
    def label(self) -> str:
        return f"{self.date.strftime('%a %b')} {self.date.day}"


@dataclass
class Trip:
    name: str
    traveler: str
    days: list[Day]
    rules: dict
    map_url: str | None = None

    def all_stops(self):
        """Yield (number, day, stop) in travel order. The first stop of every day
        after Day 1 repeats the previous overnight and is not numbered again."""
        n = 0
        for i, day in enumerate(self.days):
            for j, stop in enumerate(day.stops):
                if i > 0 and j == 0:
                    continue
                n += 1
                yield n, day, stop


def _t(value):
    if value in (None, ""):
        return None
    return datetime.strptime(value, "%H:%M").time()


def _cancel(value):
    if value in (None, ""):
        return None
    return datetime.strptime(value, "%Y-%m-%dT%H:%M") if "T" in value else date.fromisoformat(value)


def _via(items) -> list[Via]:
    return [Via(str(v["name"]), float(v["lat"]), float(v["lon"])) for v in items or []]


def _road(n: dict) -> RoadNote:
    at = datetime.fromisoformat(n["checked"].replace("Z", "+00:00"))
    return RoadNote(road=n["road"], status=n["status"], checked=at if at.tzinfo else at.replace(tzinfo=timezone.utc), source=n.get("source") or "")


def _whole(value, top: int) -> int:
    """A whole number from 0 to top; anything else counts as 0."""
    try:
        n = math.floor(float(value) + 0.5)
    except (TypeError, ValueError, OverflowError):
        return 0
    return min(top, max(0, n))


def _give_ids(days: list[Day]) -> None:
    """Keep the ids the app saved. A file without them gets ids made from each stop's name
    and address, which stay the same when stops move and the file is exported again."""
    seen: set[str] = set()
    for day in days:
        for s in day.stops:
            if not re.fullmatch(r"[A-Za-z0-9_-]{6,64}", s.id) or s.id in seen:
                n = 1
                while True:
                    s.id = hashlib.sha256(f"{s.name}|{s.address}|{n}".encode()).hexdigest()[:24]
                    if s.id not in seen:
                        break
                    n += 1
            seen.add(s.id)


def _stop(d: dict) -> Stop:
    for key in ("name", "address"):
        if not d.get(key):
            raise ValueError(f"stop is missing '{key}': {d}")
    return Stop(
        name=d["name"], address=d["address"], type=d.get("type", "Stop"),
        lat=d.get("lat"), lon=d.get("lon"),
        arrive=_t(d.get("arrive")), depart=_t(d.get("depart")),
        checkin=bool(d.get("checkin", False)), timed_entry=_t(d.get("timed_entry")),
        booking_url=d.get("booking_url"), notes=d.get("notes"),
        id=str(d.get("id") or ""), booked=d.get("booked") is True,
        book_by=date.fromisoformat(d["book_by"]) if d.get("book_by") else None, cancel_by=_cancel(d.get("cancel_by")),
        status=d["status"] if d.get("status") in ("open", "closed") else "", checked=date.fromisoformat(d["checked"]) if d.get("checked") else None,
        opens=_t(d.get("opens")), closes=_t(d.get("closes")), last_entry=_t(d.get("last_entry")),
        fuel=d.get("fuel") is True, via=_via(d.get("via")),
    )


APP_RULES = {"maxDriveHours": "max_drive_hours", "checkinTarget": "checkin_target",
             "checkinWindow": "checkin_window_minutes", "ticketMargin": "ticket_margin_minutes",
             "arriveBeforeSunset": "arrive_before_sunset", "cushionPct": "cushion_pct"}


def _from_app(raw: dict) -> dict:
    """Convert a trip file saved by the browser app to this module's shape."""
    t = raw["trip"]
    rules = {APP_RULES[k]: v for k, v in (raw.get("rules") or {}).items() if k in APP_RULES}
    rules["fuel_range_miles"] = (raw.get("vehicle") or {}).get("rangeMiles", 0)
    for d in t["days"]:
        for s in d["stops"]:
            for k in ("lat", "lon"):
                if s.get(k) in ("", None):
                    s[k] = None
                else:
                    s[k] = float(s[k])
    return {"trip": {"name": t.get("name", "Road Trip"), "rules": rules, "cruise": bool(t.get("cruise"))}, "days": t["days"]}


def load(path: str | Path) -> Trip:
    raw = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    if str(raw.get("format", "")).startswith("road-trip-planner/"):
        raw = _from_app(raw)
    meta = raw.get("trip", {})
    rules = {**DEFAULT_RULES, **meta.get("rules", {})}
    rules["cushion_pct"] = _whole(rules["cushion_pct"], 50)
    # A cruise port day is not driven in the traveler's own vehicle.
    rules["fuel_range_miles"] = 0 if meta.get("cruise") else _whole(rules["fuel_range_miles"], 2000)
    default_tz = meta.get("timezone", "America/New_York")
    days = []
    for d in raw["days"]:
        stops = [_stop(s) for s in d["stops"]]
        if len(stops) < 2:
            raise ValueError(f"day {d.get('date')} needs at least a start and an end stop")
        days.append(Day(date=date.fromisoformat(d["date"]), title=d.get("title", ""),
                        tz=d.get("tz", default_tz), stops=stops,
                        road_notes=[_road(n) for n in d.get("road_notes") or []]))
    if not days:
        raise ValueError("trip has no days")
    _give_ids(days)
    return Trip(name=meta.get("name", "Road Trip"), traveler=meta.get("traveler", "Traveler"),
                days=days, rules=rules, map_url=meta.get("map_url"))
