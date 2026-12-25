"""Phone navigation links.

Google Maps: one link per day with every stop in order. The Google Maps app accepts
at most 9 waypoints between origin and destination, so longer days split into
consecutive legs that share an endpoint. Detour points count as waypoints and come right
before their stop.

Waze: a Waze link takes exactly one destination, so every stop gets its own link.
"""
from __future__ import annotations

from dataclasses import dataclass
from urllib.parse import quote

from .trip import Day, Stop, Via

MAX_WAYPOINTS = 9
GOOGLE_DIR = "https://www.google.com/maps/dir/?api=1&travelmode=driving"


@dataclass
class Detour:
    """A detour point on a day's route: passed on the way, never a stop."""
    name: str
    lat: float
    lon: float

    @property
    def address(self) -> str:
        return f"{self.lat:.15g},{self.lon:.15g}"


def route_points(stops: list[Stop]) -> list[Stop | Detour]:
    """The points a day's route passes, in order."""
    out: list[Stop | Detour] = []
    for i, s in enumerate(stops):
        if i:
            out += [Detour(v.name, v.lat, v.lon) for v in s.via]
        out.append(s)
    return out


def google_link(stops: list[Stop | Detour], navigate: bool = True) -> str:
    if len(stops) < 2:
        raise ValueError("a route needs at least two stops")
    # Addresses keep stop names readable in the Google Maps app.
    locs = [s.address for s in stops]
    url = f"{GOOGLE_DIR}&origin={quote(locs[0], safe='')}&destination={quote(locs[-1], safe='')}"
    if len(locs) > 2:
        url += "&waypoints=" + quote("|".join(locs[1:-1]), safe="")
    if navigate:
        url += "&dir_action=navigate"
    return url


def split_legs(stops: list[Stop], max_waypoints: int = MAX_WAYPOINTS) -> list[list[Stop]]:
    """Split a stop list into chunks of at most max_waypoints + 2 stops.
    Each chunk starts where the previous one ended, at a stop and not at a detour point
    unless a stop has more detour points than one chunk holds."""
    size = max_waypoints + 2
    legs, i = [], 0
    while len(stops) - i > size:
        j = i + size - 1
        while j > i and isinstance(stops[j], Detour):
            j -= 1
        if j == i:
            j = i + size - 1
        legs.append(stops[i:j + 1])
        i = j
    return [*legs, stops[i:]]


def day_links(day: Day) -> list[str]:
    return [google_link(leg) for leg in split_legs(route_points(day.stops))]


def waze_via(v: Via) -> str:
    """Waze takes one destination, so a detour point gets a link of its own."""
    return f"https://waze.com/ul?ll={v.lat:.15g}%2C{v.lon:.15g}&navigate=yes"


def waze_link(stop: Stop) -> tuple[str, bool]:
    """Return (url, is_search). Coordinates go straight to the spot; an address opens
    a Waze search that the driver should confirm."""
    if stop.has_coords:
        return f"https://waze.com/ul?ll={stop.lat}%2C{stop.lon}&navigate=yes", False
    return f"https://waze.com/ul?q={quote(stop.address, safe='')}&navigate=yes", True
