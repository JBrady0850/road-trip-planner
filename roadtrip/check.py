"""Plan checker: catches schedule errors before an itinerary goes out.

Checks, per day:
  order      times run forward (arrive <= depart <= next arrive)
  travel     the gap between stops covers the routed drive time (needs routes)
  drive cap  routed driving stays under rules.max_drive_hours (needs routes)
  check-in   hotel check-ins land near rules.checkin_target
  tickets    arrival leaves rules.ticket_margin_minutes before a timed entry
  booking    a timed entry is booked or has a book-by date
  closed     no stop the traveler marked closed that day
  hours      each visit fits the opening hours the traveler entered
  last entry arrival is not after the last entry
  confirm    from four weeks before the trip, each place was confirmed in the 30 days before it
  road       a closed road has a detour point; notes are under 12 hours old on the day (road closed, road check)
  fuel range no stretch without a fuel stop passes 85 percent of a full tank (needs routes)
  sunset     the check-in or final arrival happens before local sunset
  continuity each day starts where the previous day ended
  links      days over 9 waypoints split; stops without coordinates use Waze search
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, time, timezone
from zoneinfo import ZoneInfo

from .links import MAX_WAYPOINTS, route_points
from .routing import DayRoute
from .sun import sunset
from .trip import Day, Stop, Trip


@dataclass
class Finding:
    level: str  # ERROR, WARN, INFO
    day: str
    check: str
    message: str

    def __str__(self) -> str:
        return f"[{self.level}] {self.day} | {self.check}: {self.message}"


def _dt(day: Day, t: time) -> datetime:
    return datetime.combine(day.date, t)


def _hm(t: time) -> str:
    return t.strftime("%I:%M %p").lstrip("0")


def _min(t: time | None) -> int | None:
    return None if t is None else t.hour * 60 + t.minute


def _is_place(s: Stop, k: int) -> bool:
    """A place the traveler visits: not home, a hotel, a fuel stop, the ship, or the point
    where the first day starts."""
    if s.type.lower() in ("home", "hotel", "fuel", "ship") or s.name.lower() == "home" or s.checkin or s.address.startswith("En route"):
        return False
    return not (k == 0 and not (s.timed_entry or s.booking_url or s.arrive))


def _hours(s: Stop) -> list[tuple[str, str]]:
    """The visit against that day's hours. A closing time or last entry before the opening
    time (or before 5 a.m. with none) is after midnight."""
    if not s.arrive:
        return []
    a = _min(s.arrive)
    d = max(a, _min(s.depart) if s.depart else a)
    o, c, last = _min(s.opens), _min(s.closes), _min(s.last_entry)
    start = 300 if o is None else o
    wraps = c is not None and c <= start
    if wraps:
        c += 1440
    if last is not None and last <= start and (wraps or c is None):
        last += 1440
    out = []
    if o is not None and a < o:
        out.append(("hours", f"arrive {_hm(s.arrive)}, before it opens at {_hm(s.opens)}"))
    elif c is not None and a >= c:
        out.append(("hours", f"arrive {_hm(s.arrive)}, after it closes at {_hm(s.closes)}"))
    elif c is not None and d > c:
        out.append(("hours", f"the visit runs to {_hm(s.depart)}, but it closes at {_hm(s.closes)}"))
    if last is not None and a > last:
        out.append(("last entry", f"arrive {_hm(s.arrive)}, after the last entry at {_hm(s.last_entry)}"))
    return out


def _confirm(trip: Trip, now: datetime) -> list[Finding]:
    first, last = trip.days[0], trip.days[-1]
    today = now.astimezone(ZoneInfo(first.tz)).date()
    if (first.date - today).days > 28 or today > last.date:
        return []
    places = [s for i, d in enumerate(trip.days) for k, s in enumerate(d.stops)
              if _is_place(s, k) and not (i and k == 0 and s.address == trip.days[i - 1].stops[-1].address)]
    left = sum(not (s.status and s.checked and s.checked >= first.date - timedelta(days=30)) for s in places)
    return [Finding("WARN", first.label, "confirm", f"{left} of {len(places)} places not confirmed in the 30 days before the trip")] if left else []


def _fuel(trip: Trip, routes: dict) -> list[Finding]:
    """Routed miles between fuel stops over the whole trip, from a full tank at the start."""
    reach = trip.rules["fuel_range_miles"]
    if not reach or any(d.date not in routes for d in trip.days):
        return []
    out, miles, hit = [], 0.0, None

    def close():
        nonlocal miles, hit
        if hit:
            out.append(Finding("WARN", hit[0].label, "fuel range",
                               f"{miles:.0f} mi without a fuel stop, past 85 percent of your {reach} mi range on the way to {hit[1].name}"))
        miles, hit = 0.0, None

    for day in trip.days:
        if day.stops[0].is_fuel:
            close()
        for s, leg in zip(day.stops[1:], routes[day.date].legs):
            miles += leg.meters / 1609.344
            if hit is None and miles > reach * 0.85 + 1e-6:
                hit = (day, s)
            if s.is_fuel:
                close()
    close()
    return out


def check_trip(trip: Trip, routes: dict | None = None, now: datetime | None = None) -> list[Finding]:
    routes = routes or {}
    now = now or datetime.now(timezone.utc)
    out: list[Finding] = []
    r = trip.rules
    cushion = r["cushion_pct"]
    extra = f" with your {cushion}% cushion" if cushion else ""
    for i, day in enumerate(trip.days):
        lbl = day.label
        route: DayRoute | None = routes.get(day.date)
        stops = day.stops

        # order
        for s in stops:
            if s.arrive and s.depart and s.depart < s.arrive:
                out.append(Finding("ERROR", lbl, "order", f"{s.name}: departs {_hm(s.depart)} before arriving {_hm(s.arrive)}"))
        for a, b in zip(stops, stops[1:]):
            if a.depart and b.arrive and b.arrive < a.depart:
                out.append(Finding("ERROR", lbl, "order", f"{b.name} arrival {_hm(b.arrive)} is before leaving {a.name} at {_hm(a.depart)}"))

        # travel and drive cap
        if route:
            slack = timedelta(minutes=r["travel_slack_minutes"])
            for (a, b), leg in zip(zip(stops, stops[1:]), route.legs):
                if a.depart and b.arrive:
                    gap = _dt(day, b.arrive) - _dt(day, a.depart)
                    need = timedelta(seconds=leg.seconds * (100 + cushion) / 100)
                    if gap + slack < need:
                        out.append(Finding("ERROR", lbl, "travel",
                                           f"{a.name} to {b.name} needs about {int(need.total_seconds() // 60)} min of driving{extra}; the plan allows {int(gap.total_seconds() // 60)} min"))
            hours = route.total_hours * (100 + cushion) / 100
            if hours > r["max_drive_hours"]:
                out.append(Finding("ERROR", lbl, "drive cap",
                                   f"{hours:.1f} h routed driving{extra} exceeds the {r['max_drive_hours']} h cap ({route.total_miles:.0f} mi)"))
            elif hours > r["max_drive_hours"] - 0.5:
                out.append(Finding("WARN", lbl, "drive cap",
                                   f"{hours:.1f} h{extra} is within 30 min of the cap; routing has no traffic data"))

        # check-in
        target = datetime.strptime(r["checkin_target"], "%H:%M").time()
        window = timedelta(minutes=r["checkin_window_minutes"])
        for s in stops:
            if s.checkin and s.arrive:
                diff = _dt(day, s.arrive) - _dt(day, target)
                if abs(diff) > window:
                    side = "after" if diff > timedelta(0) else "before"
                    out.append(Finding("WARN", lbl, "check-in",
                                       f"{s.name} check-in {_hm(s.arrive)} is {int(abs(diff).total_seconds() // 60)} min {side} the {_hm(target)} target"))

        # timed entry
        margin = timedelta(minutes=r["ticket_margin_minutes"])
        for s in stops:
            if s.timed_entry and s.arrive and _dt(day, s.arrive) > _dt(day, s.timed_entry) - margin:
                out.append(Finding("WARN", lbl, "tickets",
                                   f"{s.name}: arrive {_hm(s.arrive)} leaves less than {r['ticket_margin_minutes']} min before the {_hm(s.timed_entry)} entry"))

        # booking
        for s in stops:
            if s.timed_entry and not s.booked and not s.book_by:
                out.append(Finding("WARN", lbl, "booking", f"{s.name}: the {_hm(s.timed_entry)} entry is not booked and has no book-by date"))

        # stop check
        for k, s in enumerate(stops):
            if not _is_place(s, k):
                continue
            if s.status == "closed":
                out.append(Finding("ERROR", lbl, "closed", f"{s.name} is marked closed that day: remove it or pick another place"))
            else:
                out += [Finding("WARN", lbl, name, f"{s.name}: {msg}") for name, msg in _hours(s)]

        # road notes
        for n in day.road_notes:
            if n.status == "closed" and not any(s.via for s in stops[1:]):
                out.append(Finding("WARN", lbl, "road closed", f"{n.road} is marked closed and the day has no detour point"))
            age = (now - n.checked).total_seconds() / 3600
            if age > 12 and now.astimezone(ZoneInfo(day.tz)).date() == day.date:
                out.append(Finding("WARN", lbl, "road check", f"{n.road}: last checked {int(age)} hours ago; check it again before you drive"))

        # sunset
        if r["arrive_before_sunset"]:
            target_stop = next((s for s in stops if s.checkin), stops[-1])
            if target_stop.arrive and target_stop.has_coords:
                ss = sunset(day.date, target_stop.lat, target_stop.lon, day.tz)
                if ss and target_stop.arrive > ss.time():
                    out.append(Finding("WARN", lbl, "sunset",
                                       f"arrive {target_stop.name} {_hm(target_stop.arrive)} after sunset ({_hm(ss.time())})"))

        # continuity
        if i > 0:
            prev_end, start = trip.days[i - 1].stops[-1], stops[0]
            if prev_end.address.strip().lower() != start.address.strip().lower():
                out.append(Finding("WARN", lbl, "continuity",
                                   f"day starts at {start.name}, but the previous day ended at {prev_end.name}"))

        # links
        way = len(route_points(stops)) - 2
        if way > MAX_WAYPOINTS:
            out.append(Finding("INFO", lbl, "links",
                               f"{way} waypoints; the Google Maps link splits into legs (app limit {MAX_WAYPOINTS})"))
        for s in stops:
            if not s.has_coords:
                out.append(Finding("INFO", lbl, "links", f"{s.name} has no coordinates; Waze opens an address search and routing skips this day"))
    return out + _confirm(trip, now) + _fuel(trip, routes)
