"""A cruise port typed as the home town gets a way to plan that port day.

A tester typed "Georgetown, Cayman Islands" in "Where are you starting from?" and got "No
match". Home is a town in the United States (the search asks for US places only), so a
listed cruise port outside the US now gets a line that says so and a button that opens
Cruise Day with that port."""
import json
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from playwright.sync_api import sync_playwright

APP = (Path(__file__).resolve().parents[1] / "app" / "index.html").as_uri()
NASSAU_NY = [{"display_name": "Nassau County, New York, United States", "lat": "40.73", "lon": "-73.59",
              "address": {"county": "Nassau County", "state": "New York", "country": "United States", "country_code": "us"}}]
NAPLES_FL = [{"display_name": "Naples, Collier County, Florida, United States", "lat": "26.14", "lon": "-81.79",
              "address": {"city": "Naples", "state": "Florida", "country": "United States", "country_code": "us"}}]
GALVESTON = [{"display_name": "Galveston, Galveston County, Texas, United States", "lat": "29.30", "lon": "-94.80",
              "address": {"city": "Galveston", "state": "Texas", "country": "United States", "country_code": "us"}}]
ASKED = []


@pytest.fixture()
def page():
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 390, "height": 844})

        def nominatim(route):
            qs = parse_qs(urlparse(route.request.url).query)
            q = qs.get("q", [""])[0]
            ASKED.append((q, qs.get("countrycodes", [""])[0]))
            if q == "Offline Town":
                route.abort()
                return
            if q == "Slow Town":
                import time
                time.sleep(1.5)
            low = q.lower()
            body = NASSAU_NY if low.startswith("nassau") else GALVESTON if low.startswith("galveston") else NAPLES_FL if low.startswith("naples") else []
            route.fulfill(status=200, content_type="application/json", body=json.dumps(body), headers={"Access-Control-Allow-Origin": "*"})
        pg.route("https://nominatim.openstreetmap.org/**", nominatim)
        pg.route("https://router.project-osrm.org/**", lambda r: r.abort())
        pg.route("https://api.weather.gov/**", lambda r: r.abort())
        pg.goto(APP)
        pg.evaluate("localStorage.clear()")
        pg.reload()
        ASKED.clear()
        yield pg
        b.close()


def search_home(page, text):
    page.fill("#homeQ", text)
    page.click("[data-act=homeSearch]")
    for _ in range(50):  # poll from the test side (R-038)
        if "Searching" not in page.inner_text("#homeResults"):
            break
        page.wait_for_timeout(100)
    return page.inner_text("#homeResults")


def test_a_cruise_port_typed_as_home_offers_the_port_day(page):
    text = search_home(page, "Georgetown, Cayman Islands")
    assert ASKED == [("Georgetown, Cayman Islands", "us")], "home is still looked up in the US only"
    assert "Road trips start from a town in the United States" in text
    assert "George Town, Grand Cayman is a cruise port on the list" in text
    page.click("#homeResults [data-act=homePortDay]")
    assert page.evaluate("RT.state.tab") == "cruise"
    assert page.evaluate("RT.state.profile.cruise.portId") == "grand-cayman"
    out = page.inner_text("#cruiseOut")
    assert "George Town, Grand Cayman" in out and "not on the list" not in out
    assert page.evaluate("RT.state.profile.home.lat") is None, "home stays unset"


def test_us_places_named_like_a_port_get_the_offer_only_when_the_country_is_named(page):
    for town in ("Nassau", "Naples"):
        search_home(page, town)
        assert page.locator("#homeResults [data-pick]").count() == 1, town
        assert page.locator("#homeResults [data-act=homePortDay]").count() == 0, f"{town} is a US town too"
    text = search_home(page, "Nassau, Bahamas")
    assert page.locator("#homeResults [data-pick]").count() == 1
    assert "Looking for the cruise port?" in text
    assert page.locator("#homeResults [data-act=homePortDay]").count() == 1


def test_ports_in_us_territories_are_not_offered_as_outside_the_us(page):
    for text in ("San Juan", "St Thomas", "St. Croix"):
        assert page.evaluate("t => (RT.matchPort(t, RT_PORTS) || {}).id", text), text
        search_home(page, text)
        assert page.locator("#homeResults [data-act=homePortDay]").count() == 0, text


def test_an_older_home_search_answer_never_replaces_a_newer_one(page):
    # the first answer comes back after the second (the requests start in order, the answers need not)
    page.evaluate("""() => { const g = RT.services.geocode; RT.services.geocode = async (q, w) => {
        if (q === "Slow Town") { await new Promise(r => setTimeout(r, 1500)); return []; } return g(q, w); }; }""")
    page.fill("#homeQ", "Slow Town")
    page.click("[data-act=homeSearch]")
    page.wait_for_timeout(200)
    text = search_home(page, "Georgetown, Cayman Islands")
    page.wait_for_timeout(2500)  # the slow answer for the first search arrives now
    assert "George Town, Grand Cayman is a cruise port on the list" in page.inner_text("#homeResults")
    assert "No match" not in page.inner_text("#homeResults")


def test_a_us_cruise_port_is_an_ordinary_home(page):
    search_home(page, "Galveston TX")
    assert page.locator("#homeResults [data-pick]").count() == 1
    assert page.locator("#homeResults [data-act=homePortDay]").count() == 0


def test_a_town_that_is_not_found_keeps_the_old_message(page):
    text = search_home(page, "Nowhereville Zzz")
    assert "No match. Try adding the city and state." in text
    assert page.locator("#homeResults [data-act=homePortDay]").count() == 0


def test_offline_the_port_offer_still_shows(page):
    text = search_home(page, "Offline Town")
    assert "Place search is unavailable" in text and page.locator("#homeResults [data-act=homePortDay]").count() == 0
    page.route("https://nominatim.openstreetmap.org/**", lambda r: r.abort())
    text = search_home(page, "Grand Cayman")
    assert "Place search is unavailable" in text
    assert page.locator("#homeResults [data-act=homePortDay]").count() == 1
