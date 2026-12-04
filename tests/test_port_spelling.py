"""A listed port is found under the spellings people type.

A traveler typed "Georgetown, Cayman Islands" and got "This port is not on the list",
because the list writes the town as two words ("George Town, Grand Cayman"). A name
ending in "town", "port" or "ville" now matches written as one word or two, a map answer
that lands on a listed port uses that port and its hand-picked places, and a port saved
as unlisted before the fix opens as the listed port."""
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
    ("Kings Town, St. Vincent", "st-vincent"), ("Basseterre", "st-kitts"),
    # another place with the same name still picks no port, and other words are never joined
    ("Georgetown, Guyana", None), ("Georgetown Kentucky", None), ("George", None), ("Cayman", None),
    ("Basse-Terre", None), ("Basse Terre, Guadeloupe", None), ("Basse Terre", None),
])
def test_one_word_and_two_word_spellings_match(page, text, want):
    assert match(page, text) == want


def test_every_town_port_or_ville_name_matches_written_either_way(page):
    r = page.evaluate("""() => RT_PORTS.flatMap(p => [p.name, ...(p.aka || [])].flatMap(n => {
        const base = n.split(' (')[0].split(', ')[0].normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
        const one = base.replace(/ (town|port|ville)\\b/gi, '$1'), two = base.replace(/([a-z])(town|port|ville)\\b/gi, '$1 $2');
        return [one, two].filter(v => v !== base).map(v => { const m = RT.matchPort(v, RT_PORTS); return [p.id, v, m ? m.id : null]; }); }))""")
    assert len(r) >= 5, r
    assert [x for x in r if x[2] != x[0]] == []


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
    assert page.evaluate("RT.state.profile.cruise.place") == {"q": "Cayman capital", "listed": "grand-cayman"}, "no typed port is kept"
    assert "not on the list" not in page.inner_text("#cruiseOut")
    assert "Using George Town, Grand Cayman, the listed port nearby" in page.inner_text("#toast")


def test_a_second_find_after_a_map_pick_keeps_the_port_without_asking_again(page):
    cruise_find(page, "Cayman capital")
    page.click("[data-act=cruiseFind]")
    page.wait_for_timeout(600)
    assert LOOKUPS == ["Cayman capital"], "the map is asked once per text"
    assert page.evaluate("RT.state.profile.cruise.portId") == "grand-cayman"


def test_a_port_saved_as_unlisted_before_the_fix_opens_as_the_listed_port(page):
    saved = {"profile": {"cruise": {"on": True, "portId": "", "typed": "Georgetown, Cayman Islands", "place": {
        "q": "Georgetown, Cayman Islands", "label": "George Town, Cayman Islands", "lat": 19.2953549, "lon": -81.3807776, "abbr": "", "cc": "ky"}}}}
    page.evaluate("s => localStorage.setItem('rtp:v1', JSON.stringify(s))", saved)
    page.reload()
    page.click("#tabs [data-tab=cruise]")
    assert page.evaluate("RT.state.profile.cruise.portId") == "grand-cayman"
    out = page.inner_text("#cruiseOut")
    assert "George Town, Grand Cayman" in out and "not on the list" not in out


def test_a_map_answer_away_from_listed_ports_stays_a_typed_port(page):
    r = page.evaluate("""() => [
        RT.nearListedPort({ lat: 18.4472, lon: -78.1729, cc: "jm" }, RT_PORTS),
        RT.nearListedPort({ lat: 19.2953, lon: -81.3807, cc: "gy" }, RT_PORTS),
        (RT.nearListedPort({ lat: 19.2953, lon: -81.3807, cc: "ky" }, RT_PORTS) || {}).id,
        RT.nearListedPort({ lat: "x", lon: -81.3807, cc: "ky" }, RT_PORTS)]""")
    assert r == [None, None, "grand-cayman", None], "Lucea is about 27 km from the Montego Bay pier; another country never borrows a port"


def test_a_map_answer_with_the_parent_country_code_still_finds_a_territory_port(page):
    # OpenStreetMap gives Curacao "nl" and Guadeloupe "fr"; an answer without a code is accepted too.
    r = page.evaluate("""() => ["curacao", "guadeloupe", "grand-cayman"].map((id, i) => { const p = RT_PORTS.find(x => x.id === id);
        const m = RT.nearListedPort({ lat: p.lat + 0.01, lon: p.lon, cc: ["nl", "fr", ""][i] }, RT_PORTS); return m ? m.id : null; })""")
    assert r == ["curacao", "guadeloupe", "grand-cayman"]
