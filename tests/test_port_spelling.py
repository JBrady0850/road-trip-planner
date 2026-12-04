"""A listed port is found under the spellings people type.

A traveler typed "Georgetown, Cayman Islands" and got "This port is not on the list",
because the list writes the town as two words ("George Town, Grand Cayman"). A name
written as one word or two now matches either way, and a map answer that lands on a
listed port uses that port and its hand-picked places."""
import json
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from playwright.sync_api import sync_playwright

APP = (Path(__file__).resolve().parents[1] / "app" / "index.html").as_uri()
# Nominatim's answer for "Georgetown, Cayman Islands", read on 2026-12-04.
GEORGE_TOWN = [{"display_name": "George Town, Cayman Islands", "lat": "19.2953549", "lon": "-81.3807776",
                "address": {"town": "George Town", "country": "Cayman Islands", "country_code": "ky"}}]
LOOKUPS = []


@pytest.fixture(scope="module")
def page():
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 834, "height": 1194})

        def nominatim(route):
            q = parse_qs(urlparse(route.request.url).query).get("q", [""])[0]
            LOOKUPS.append(q)
            route.fulfill(status=200, content_type="application/json", body=json.dumps(GEORGE_TOWN if "cayman" in q.lower() else []))
        pg.route("https://nominatim.openstreetmap.org/**", nominatim)
        pg.route("https://router.project-osrm.org/**", lambda r: r.abort())
        pg.route("https://api.weather.gov/**", lambda r: r.abort())
        pg.goto(APP)
        yield pg
        b.close()


def match(page, text):
    return page.evaluate("t => { const p = RT.matchPort(t, RT_PORTS); return p ? p.id : null; }", text)


@pytest.mark.parametrize("text,want", [
    ("Georgetown, Cayman Islands", "grand-cayman"), ("Georgetown Grand Cayman", "grand-cayman"), ("georgetown", "grand-cayman"),
    ("George Town, Cayman Islands", "grand-cayman"), ("Bridge Town, Barbados", "barbados"), ("New Port, Rhode Island", "newport-ri"),
    # another place with the same name still picks no port
    ("Georgetown, Guyana", None), ("Georgetown Kentucky", None), ("George", None), ("Cayman", None),
])
def test_one_word_and_two_word_spellings_match(page, text, want):
    assert match(page, text) == want


def test_every_two_word_port_name_written_as_one_word_picks_its_port(page):
    # "Saint" is read as "St" only as a word of its own, so names that start with it are left out.
    miss = page.evaluate("""() => RT_PORTS.flatMap(p => { const base = p.name.split(' (')[0].split(', ')[0];
        if (!base.includes(' ') || /^(saint|st\\.?) /i.test(base)) return [];
        const one = base.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/[^A-Za-z0-9 ]+/g, '').replace(/ /g, '');
        const m = RT.matchPort(one, RT_PORTS); return m && m.id === p.id ? [] : [p.id + ': ' + one]; })""")
    assert miss == []


def cruise_find(page, text):
    page.evaluate("localStorage.clear()")
    page.reload()
    page.click("#tabs [data-tab=cruise]")
    LOOKUPS.clear()
    page.fill("[data-bind='profile.cruise.typed']", text)
    page.click("[data-act=cruiseFind]")
    for _ in range(80):  # poll from the test side (R-038)
        if page.evaluate("RT.state.profile.cruise.portId || (RT.state.profile.cruise.place && RT.state.profile.cruise.place.q)"):
            break
        page.wait_for_timeout(100)


def test_georgetown_cayman_islands_picks_the_listed_port_without_a_lookup(page):
    cruise_find(page, "Georgetown, Cayman Islands")
    assert page.evaluate("RT.state.profile.cruise.portId") == "grand-cayman"
    assert LOOKUPS == [], "a listed port needs no map lookup"
    out = page.inner_text("#cruiseOut")
    assert "George Town, Grand Cayman" in out and "not on the list" not in out
    assert "Dock or tender not confirmed" not in out, "the listed port's tender note shows"


def test_a_map_answer_that_lands_on_a_listed_port_uses_it(page):
    cruise_find(page, "Cayman capital")
    assert LOOKUPS == ["Cayman capital"]
    assert page.evaluate("RT.state.profile.cruise.portId") == "grand-cayman"
    assert page.evaluate("RT.state.profile.cruise.place") is None
    assert "not on the list" not in page.inner_text("#cruiseOut")
    assert "on the port list" in page.inner_text("#toast")


def test_a_map_answer_away_from_listed_ports_stays_a_typed_port(page):
    r = page.evaluate("""() => [
        RT.nearListedPort({ lat: 18.4472, lon: -78.1729, cc: "jm" }, RT_PORTS),
        RT.nearListedPort({ lat: 19.2953, lon: -81.3807, cc: "gy" }, RT_PORTS),
        (RT.nearListedPort({ lat: 19.2953, lon: -81.3807, cc: "ky" }, RT_PORTS) || {}).id,
        RT.nearListedPort({ lat: "x", lon: -81.3807, cc: "ky" }, RT_PORTS)]""")
    assert r == [None, None, "grand-cayman", None], "Lucea is about 27 km from the Montego Bay pier; another country never borrows a port"
