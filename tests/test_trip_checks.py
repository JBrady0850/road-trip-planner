"""Stop checks, detour points, road notes, fuel range, and the drive time cushion (v0.9.0),
in the app and on the command line."""
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from playwright.sync_api import sync_playwright

from roadtrip import check, export, links, routing, trip as trip_mod

APP = (Path(__file__).resolve().parents[1] / "app" / "index.html").as_uri()
NOW = "2027-10-01T16:00:00Z"  # noon Eastern, two weeks before the trip
MILE = 1609.344
CORS = {"Access-Control-Allow-Origin": "*"}


def osrm(route, minutes=60, detour_minutes=20):
    """The router: each leg takes `minutes`; the call is kept in route.request.url."""
    n = len(route.request.url.split("/driving/")[1].split("?")[0].split(";"))
    route.fulfill(json={"code": "Ok", "routes": [{"duration": 60 * minutes * (n - 1), "distance": 50 * MILE * (n - 1), "legs": [{"duration": 60 * minutes, "distance": 50 * MILE}] * (n - 1),
                  "geometry": {"coordinates": [[-83.9, 35.9], [-83.5, 35.7]]}}]}, headers=CORS)


@pytest.fixture()
def page():
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(**p.devices["Pixel 7"], timezone_id="America/New_York", accept_downloads=True)
        pg = ctx.new_page()
        pg.set_default_timeout(5000)
        pg.calls, pg.errors = [], []
        pg.on("pageerror", lambda e: pg.errors.append(str(e)))
        pg.route("https://**", lambda r: r.abort())
        pg.route("https://router.project-osrm.org/**", lambda r: (pg.calls.append(r.request.url), osrm(r)))
        pg.route("https://nominatim.openstreetmap.org/**", lambda r: r.fulfill(headers=CORS, json={"address": {"town": "Crossville", "state": "Tennessee"}} if "/reverse" in r.request.url else [
            {"display_name": "Newfound Gap Road, Gatlinburg, Tennessee", "lat": "35.61", "lon": "-83.42", "address": {"state": "Tennessee", "country_code": "us"}}]))
        pg.clock.set_fixed_time(NOW)
        pg.goto(APP)
        pg.evaluate("localStorage.clear()")
        pg.reload()
        pg.evaluate("""() => { RT.state.profile.home = { label: "Knoxville, TN", lat: 35.96, lon: -83.92, state: "Tennessee" };
            RT.state.trip = RT.draftTrip(RT.state.profile, RT_CATALOG.find(d => d.id === "tn-smokies"), "2027-10-15", 3, RT_CATALOG); }""")
        yield pg
        assert pg.errors == []
        b.close()


# One day: Home, then one place for each dict given, then the hotel, all on time.
DAY = """list => { const at = (name, i, x = {}) => ({ name, address: name + " St", lat: 35.9 + i / 100, lon: -83.9, type: "Stop", ...x });
    window.T = { name: "T", states: ["TN"], days: [{ date: "2027-10-15", title: "D", tz: "America/New_York", stops: [at("Home", 0, { type: "Home", depart: "08:00" }),
      ...list.map((x, i) => at("Place " + (i + 1), i + 1, { arrive: "10:00", depart: "11:00", minutes: 60, ...x })), at("Hotel", 20, { type: "Hotel", checkin: true, arrive: "15:00" })] }] }; }"""


def found(page, *stops, now=NOW, names=("closed", "hours", "last entry", "confirm")):
    page.evaluate(DAY, list(stops))
    got = page.evaluate("now => RT.checkTrip(T, RT.state.profile, {}, new Date(now))", now)
    return [(f["level"], f["check"]) for f in got if f["check"] in names]


OPEN = {"status": "open", "checked": "2027-10-01"}


# ---------- stop check ----------
@pytest.mark.parametrize("stop, expected", [
    ({**OPEN, "status": "closed"}, [("ERROR", "closed")]),
    ({**OPEN, "opens": "10:30"}, [("WARN", "hours")]),
    ({**OPEN, "closes": "10:30"}, [("WARN", "hours")]),
    ({**OPEN, "closes": "10:00", "depart": "10:00"}, [("WARN", "hours")]),  # arrives as it closes
    ({**OPEN, "last_entry": "09:45"}, [("WARN", "last entry")]),
    ({}, [("WARN", "confirm")]),
    ({**OPEN, "checked": "2027-09-14"}, [("WARN", "confirm")]),  # 31 days before the trip
    ({**OPEN, "checked": "2027-09-15"}, []),  # 30 days before
    ({**OPEN, "opens": "09:00", "closes": "17:00", "last_entry": "16:00"}, []),
    ({**OPEN, "opens": "09:00", "closes": "01:00", "last_entry": "00:30"}, []),  # open past midnight
])
def test_each_stop_condition_is_flagged_by_its_own_check(page, stop, expected):
    assert found(page, stop) == expected


def test_a_late_last_entry_is_checked_when_the_place_closes_after_midnight(page):
    assert found(page, {**OPEN, "opens": "09:00", "closes": "01:00", "arrive": "08:00", "depart": "09:30"}) == [("WARN", "hours")]


def test_nine_unconfirmed_places_make_one_warning_and_none_while_the_trip_is_far_off(page):
    assert found(page, *[{}] * 9) == [("WARN", "confirm")]
    assert found(page, *[{}] * 9, now="2027-08-01T16:00:00Z") == []
    assert found(page, *[{}] * 9, now="2027-11-01T16:00:00Z") == [], "a finished trip is not checked again"


def test_the_confirm_override_holds_while_the_count_changes(page):
    page.evaluate(DAY, [{}, {}])
    key = "now => RT.findingKey(RT.checkTrip(T, RT.state.profile, {}, new Date(now)).find(f => f.check === 'confirm'))"
    a = page.evaluate(key, NOW)
    page.evaluate("Object.assign(T.days[0].stops[1], { status: 'open', checked: '2027-10-01' })")
    assert page.evaluate(key, NOW) == a


def test_home_hotels_free_days_and_fuel_are_not_places(page):
    page.evaluate(DAY, [{}, {"type": "Fuel"}])
    page.evaluate("T.days.push({ date: '2027-10-16', title: 'Free day near X', stops: [{ ...T.days[0].stops[3], checkin: false }, { ...T.days[0].stops[3], checkin: false }] })")
    assert page.evaluate("RT.confirmCount(T)") == {"places": 1, "confirmed": 0}


def open_trip(page):
    page.click("#tabs [data-tab=trip]")
    page.evaluate("document.querySelector('[data-act=check]').click()")


def test_the_page_shows_one_line_and_a_confirm_button_for_each_place(page):
    open_trip(page)
    n = page.evaluate("RT.confirmCount(RT.state.trip).places")
    assert n >= 4 and f"0 of {n} places confirmed" in page.inner_text("#planCheck")
    assert page.locator("[data-act=stopOpen]").count() == n == page.locator("a.stopcheck").count()
    page.locator("[data-act=stopOpen]").first.click()
    assert f"1 of {n} places confirmed" in page.inner_text("#planCheck")
    page.reload()
    open_trip(page)
    assert f"1 of {n} places confirmed" in page.inner_text("#planCheck")
    page.locator("[data-act=stopClosed]").first.click()
    assert "closed" in page.inner_text(".finding.ERROR")
    page.locator("[data-act=stopReset]").first.click()
    page.locator("[data-act=stopReset]").first.click()
    assert f"0 of {n} places confirmed" in page.inner_text("#planCheck") and page.locator(".finding.ERROR").count() == 0


def test_hours_show_their_warning_at_once_and_keep_the_drive_times(page):
    open_trip(page)
    page.evaluate("RT.state.routes[RT.state.trip.days[1].date] = { legs: [] }")
    page.click(".stop:has([data-act=stopOpen]) [data-act=toggleStop]")
    path = page.locator("[data-timetrip$='.opens']").get_attribute("data-timetrip")
    _, d, _, s, _ = path.split(".")
    page.evaluate(f"RT.state.trip.days[{d}].stops[{s}].arrive = '09:00'")
    page.select_option("[data-timetrip$='.opens'] [data-tpart=h]", "11")
    assert "hours" in page.inner_text("#planCheck")
    assert page.input_value("[data-timetrip$='.opens'] [data-tpart=h]") == "11", "the boxes are not rebuilt"
    assert page.evaluate("Object.keys(RT.state.routes).length") == 1


def test_a_renamed_place_must_be_confirmed_again(page):
    open_trip(page)
    page.locator("[data-act=stopOpen]").first.click()
    page.click(".stop:has([data-act=stopReset]) [data-act=toggleStop]")
    page.fill(".stop.open [aria-label='Stop name']", "Another Place")
    page.press(".stop.open [aria-label='Stop name']", "Tab")
    assert page.evaluate("RT.confirmCount(RT.state.trip).confirmed") == 0


ANSWER = {"status": "open", "checked": "2027-10-01", "opens": "09:00", "closes": "17:00", "last_entry": "16:00", "fuel": True, "via": [{"name": "V", "lat": 35, "lon": -83}]}


def test_an_ai_answer_cannot_confirm_a_place_or_set_a_detour_or_road_note(page):
    out = page.evaluate("""async extra => { const S = RT.services, p = { ...RT.state.profile, aiKey: "k" }, stop = (name, x = {}) => ({ name, address: name, lat: 35.9, lon: -83.9, type: "Stop", arrive: "10:00", depart: "11:00", ...x });
        const reply = () => ({ name: "A", states: ["TN"], days: [{ date: "2027-10-15", title: "D", road_notes: [{ road: "US 1", status: "open", checked: "2027-10-01T12:00:00Z" }], stops: [stop("Home"), stop("New Place", extra), stop("Hotel")] }] });
        window.fetch = async () => ({ ok: true, json: async () => ({ content: [{ text: JSON.stringify(reply()) }] }) });
        const draft = await S.aiDraft(p, null, "2027-10-15", 1, "");
        const old = { name: "O", states: [], days: [{ date: "2027-10-15", title: "D", stops: [stop("Home"), stop("Old"), stop("Hotel")] }] };
        return [draft, await S.aiFix(p, old, [], {})]; }""", ANSWER)
    for t in out:
        s = t["days"][0]["stops"][1]
        assert s["name"] == "New Place" and not set(ANSWER) & set(s) and "road_notes" not in t["days"][0]


def test_a_copy_of_a_stop_starts_unchecked_and_bad_values_are_dropped(page):
    assert page.evaluate("x => Object.keys(RT.copyStop({ ...RT.mkStop('A', 'A', 1, 1), ...x })).filter(k => k in x)", ANSWER) == []
    bad = {"status": "yes", "checked": "soon", "opens": "25:00", "closes": 9, "last_entry": "<b>", "fuel": "x", "via": [{"name": "V", "lat": 999, "lon": 0}, "x"]}
    got = page.evaluate("""x => { const t = { days: [{ road_notes: [null, { road: "R", status: "closed", source: "javascript:alert(1)", checked: "x" }], stops: [{ name: "A", ...x }] }] }; RT.tidyStops(t); return t.days[0]; }""", bad)
    assert set(got["stops"][0]) == {"name", "id"}
    assert "road_notes" not in got
    note = {"road": "R", "status": "closed", "source": "javascript:alert(1)", "checked": NOW}
    assert page.evaluate("n => { const t = { days: [{ road_notes: [n], stops: [] }] }; RT.tidyStops(t); return t.days[0].road_notes; }", note) == [{**note, "source": ""}]


def test_a_place_the_ai_moves_to_another_day_must_be_confirmed_again(page):
    kept = page.evaluate("""async () => { const p = { ...RT.state.profile, aiKey: "k" }, s = (name, i) => RT.mkStop(name, name, 35 + i, -83, {}), day = (date, ...stops) => ({ date, title: "D", stops });
        const old = { name: "O", states: [], days: [day("2027-10-15", s("Home", 0), s("Zoo", 1), s("Inn", 2)), day("2027-10-16", s("Inn", 2), s("Park", 3), s("Home", 0))] };
        Object.assign(old.days[0].stops[1], { status: "open", checked: "2027-10-01", opens: "09:00" }); Object.assign(old.days[1].stops[1], { status: "open", checked: "2027-10-01" });
        const slim = d => ({ ...d, stops: d.stops.map(({ name, address, lat, lon }) => ({ name, address, lat, lon })) }), a = old.days.map(slim);
        a[1].stops.splice(1, 0, a[0].stops.splice(1, 1)[0]);
        window.fetch = async () => ({ ok: true, json: async () => ({ content: [{ text: JSON.stringify({ name: "N", days: a }) }] }) });
        const t = await RT.services.aiFix(p, old, [], {}); return t.days[1].stops.map(x => [x.name, x.status || "", x.opens || ""]); }""")
    assert ["Zoo", "", ""] in kept and ["Park", "open", ""] in kept


# ---------- detours ----------
VIA = [{"name": "Gap Road", "lat": 35.61, "lon": -83.42}, {"name": "Mill Road", "lat": 35.62, "lon": -83.43}]


def points(url):
    q = parse_qs(urlparse(url).query)
    return [q["origin"][0], *(q["waypoints"][0].split("|") if "waypoints" in q else []), q["destination"][0]]


def test_a_detour_point_comes_right_before_its_stop(page):
    page.evaluate(DAY, [{}, {"via": VIA}])
    got = page.evaluate("RT.dayLinks(T.days[0])")
    assert len(got) == 1
    assert points(got[0]) == ["Home St", "Place 1 St", "35.61,-83.42", "35.62,-83.43", "Place 2 St", "Hotel St"]


def split_case(page, at):
    stops = [{} for _ in range(9)]
    for i, k in enumerate(at):
        stops[k]["via"] = [VIA[i]]
    page.evaluate(DAY, stops)
    return page.evaluate("RT.dayLinks(T.days[0])")


@pytest.mark.parametrize("at", [(1, 5), (8, 8), (8, 7), (0, 8)])
def test_nine_stops_and_two_detours_split_and_lose_nothing(page, at):
    if at[0] == at[1]:
        page.evaluate(DAY, [*[{}] * 8, {"via": VIA}])
        got = page.evaluate("RT.dayLinks(T.days[0])")
    else:
        got = split_case(page, at)
    parts = [points(u) for u in got]
    assert len(parts) == 2 and all(len(p) <= 11 for p in parts)
    assert parts[0][-1] == parts[1][0], "the parts share an endpoint"
    assert not parts[0][-1].startswith("35."), "a part ends at a real stop, not at a detour point"
    whole = parts[0] + parts[1][1:]
    assert len(whole) == 13 and whole[0] == "Home St" and whole[-1] == "Hotel St"
    assert [p for p in whole if p.startswith("Place")] == [f"Place {i} St" for i in range(1, 10)]


def test_many_detours_before_one_stop_still_split(page):
    page.evaluate(DAY, [{"via": VIA * 8}])
    parts = [points(u) for u in page.evaluate("RT.dayLinks(T.days[0])")]
    assert len(parts) == 2 and all(2 <= len(p) <= 11 for p in parts) and sum(len(p) - 1 for p in parts) == 18


def test_detours_go_to_the_router_and_their_time_joins_the_leg(page):
    page.evaluate(DAY, [{}, {"via": VIA}])
    r = page.evaluate("RT.services.routeDay(T.days[0])")
    assert ";-83.42000,35.61000;-83.43000,35.62000;" in page.calls[-1]
    assert [round(x["seconds"] / 60) for x in r["legs"]] == [60, 180, 60]
    assert [round(x["meters"] / MILE) for x in r["legs"]] == [50, 150, 50]


def test_adding_and_removing_a_detour_changes_the_drive_time(page):
    open_trip(page)
    page.evaluate("document.querySelector('[data-act=routeAll]').click()")
    page.wait_for_function("Object.keys(RT.state.routes).length === RT.state.trip.days.length && !RT.state.busy")
    leg = "(RT.state.routes[RT.state.trip.days[1].date] || { legs: [{}] }).legs[0].seconds / 60"  # no route while the router works
    assert page.evaluate(leg) == 60
    before = page.evaluate("RT.state.trip.days[1].stops[1].arrive")
    page.click("[data-act=toggleStop][data-d='1'][data-s='1']")
    page.fill("#via-1-1", "Newfound Gap Road")
    page.click("[data-act=addVia]")
    page.click("#viares-1-1 [data-pick='0']")
    page.wait_for_function(f"({leg}) === 120")
    assert page.evaluate("RT.state.trip.days[1].stops[1].arrive") > before
    assert "Newfound Gap Road" in page.inner_text(".stop.open")
    page.click("[data-act=delVia]")
    page.wait_for_function(f"({leg}) === 60")
    assert page.evaluate("'via' in RT.state.trip.days[1].stops[1]") is False


def test_an_old_route_answer_never_replaces_the_one_with_the_detour(page):
    held = []
    page.unroute("https://router.project-osrm.org/**")
    page.route("https://router.project-osrm.org/**", lambda r: held.append(r))
    open_trip(page)
    page.click("[data-act=toggleStop][data-d='1'][data-s='1']")
    for _ in range(2):
        page.fill("#via-1-1", "Newfound Gap Road")
        page.click("[data-act=addVia]")
        page.click("#viares-1-1 [data-pick='0']")
        page.wait_for_timeout(150)
    assert len(held) == 2
    osrm(held[1])
    page.wait_for_function("RT.state.routes[RT.state.trip.days[1].date]")
    osrm(held[0])
    page.wait_for_timeout(200)
    assert page.evaluate("RT.state.routes[RT.state.trip.days[1].date].legs[0].seconds / 60") == 180


def test_waze_says_it_takes_one_destination_and_offers_the_detour_first(page):
    page.evaluate("v => { RT.state.trip.days[1].stops[1].via = v; }", VIA)
    page.click("#tabs [data-tab=navigate]")
    card = page.locator(".card:has(h2:text('Waze'))")
    assert "may choose another road" in card.inner_text()
    hrefs = card.locator("li a").evaluate_all("a => a.map(x => x.href)")
    i = next(k for k, h in enumerate(hrefs) if "35.61%2C-83.42" in h)
    lat = page.evaluate("RT.state.trip.days[1].stops[1].lat")
    assert "35.62%2C-83.43" in hrefs[i + 1] and str(lat) in hrefs[i + 2]


def test_a_detour_is_not_a_place_an_event_or_a_budget_line(page):
    count = """() => ({ stops: RT.allStops(RT.state.trip).length, ics: RT.ics(RT.state.trip).split("BEGIN:VEVENT").length, csv: RT.csv(RT.state.trip), places: RT.confirmCount(RT.state.trip).places,
        book: RT.bookingItems(RT.state.trip).length, lines: RT.budget(RT.state.trip, RT.state.profile, {}).lines.length })"""
    before = page.evaluate(count)
    page.evaluate("v => { RT.state.trip.days[1].stops[1].via = v; }", VIA)
    assert page.evaluate(count) == before


# ---------- road notes ----------
def road(page, checked, status="closed", via=False, now=NOW, date="2027-10-15"):
    page.evaluate(DAY, [{"via": VIA} if via else {}])
    page.evaluate("([n, d]) => { T.days[0].road_notes = [n]; T.days[0].date = d; }", [{"road": "US 441", "status": status, "source": "", "checked": checked}, date])
    got = page.evaluate("now => RT.checkTrip(T, RT.state.profile, {}, new Date(now))", now)
    return [f["check"] for f in got if f["check"].startswith("road")]


def test_a_closed_road_without_a_detour_warns(page):
    assert road(page, NOW) == ["road closed"]
    assert road(page, NOW, via=True) == []
    assert road(page, NOW, status="open") == []


def test_a_road_check_older_than_12_hours_warns_on_the_travel_day_only(page):
    day = "2027-10-15T15:00:00Z"
    assert road(page, "2027-10-15T02:00:00Z", "open", now=day) == ["road check"]
    assert road(page, "2027-10-15T04:00:00Z", "open", now=day) == []
    assert road(page, "2027-10-10T04:00:00Z", "open", now="2027-10-14T15:00:00Z") == []


def test_road_notes_are_added_shown_as_text_and_removed(page):
    open_trip(page)
    page.click("[data-act=roadOpen][data-d='1']")
    page.fill("#road-1", "<img src=x onerror=alert(1)> US 441")
    page.fill("#roadsrc-1", "https://example.org/roads")
    page.select_option("#roadst-1", "closed")
    page.click("[data-act=roadAdd]")
    row = page.locator(".roadnote")
    assert "<img src=x" in row.inner_text() and row.locator("img").count() == 0
    assert row.locator("a").get_attribute("href") == "https://example.org/roads"
    assert "road closed" in page.inner_text("#planCheck")
    page.click("[data-act=roadFlip]")
    assert "road closed" not in page.inner_text("#planCheck")
    page.click("[data-act=roadDel]")
    assert page.locator(".roadnote").count() == 0


# ---------- fuel range ----------
LEGS = """([range, days]) => { const p = JSON.parse(JSON.stringify(RT.state.profile)); p.vehicle.rangeMiles = range; let k = 0; const routes = {};
    const t = { name: "F", states: [], days: days.map((legs, i) => { const date = "2027-12-1" + i; const mk = (x, j) => ({ name: x.fuel ? "Pump" : "S" + i + j, address: "A" + (j === legs.length ? k = i + 1 : j ? "m" + i + j : i), lat: 36, lon: -84 - (i * 5 + j), type: x.fuel ? "Fuel" : "Stop" });
      routes[date] = { legs: legs.map(l => ({ seconds: 3600, meters: l[0] * 1609.344 })), geometry: [[-84 - i * 5, 36], [-84 - i * 5 - legs.length, 36]] };
      return { date, title: "D", stops: [mk({}, 0), ...legs.map((l, j) => mk({ fuel: l[1] }, j + 1))] }; }) };
    window.F = { t, p, routes }; return RT.checkTrip(t, p, routes, new Date("2027-10-01T16:00:00Z")).filter(f => f.check === "fuel range"); }"""


def test_a_long_stretch_warns_and_a_fuel_stop_midway_clears_it(page):
    w = page.evaluate(LEGS, [400, [[[215, 0], [215, 0]]]])
    assert len(w) == 1 and w[0]["level"] == "WARN" and "430 mi" in w[0]["msg"]
    assert page.evaluate(LEGS, [400, [[[215, 1], [215, 0]]]]) == []
    assert page.evaluate(LEGS, [0, [[[215, 0], [215, 0]]]]) == []


def test_the_warning_starts_past_85_percent(page):
    assert page.evaluate(LEGS, [400, [[[340, 0]]]]) == []
    assert len(page.evaluate(LEGS, [400, [[[341, 0]]]])) == 1


def test_miles_carry_over_to_the_next_day_and_the_warning_names_it(page):
    w = page.evaluate(LEGS, [400, [[[200, 0]], [[100, 0], [100, 0]]]])
    assert [x["date"] for x in w] == ["2027-12-11"]
    assert page.evaluate(LEGS, [400, [[[200, 1]], [[100, 0], [100, 0]]]]) == []


def test_each_stretch_warns_once(page):
    assert len(page.evaluate(LEGS, [400, [[[300, 0], [300, 0], [300, 1], [390, 0]]]])) == 2


def test_the_added_fuel_stop_clears_the_warning(page):
    page.evaluate(LEGS, [400, [[[200, 0]], [[230, 0]]]])
    got = page.evaluate("""() => { const f = RT.checkTrip(F.t, F.p, F.routes).find(x => x.check === "fuel range"), at = RT.fuelPoint(F.t, f, F.p, F.routes); RT.addFuelStop(F.t, at, "Crossville, TN");
        return { at, s: F.t.days[at.di].stops[at.si] }; }""")
    assert got["at"]["di"] == 1 and got["at"]["si"] == 1
    assert got["s"]["type"] == "Fuel" and got["s"]["address"] == "Crossville, TN"
    assert -90 < got["s"]["lon"] < -89, "on the second day's road"
    # 320 of 400 miles: 120 of that day's 230
    assert got["s"]["lon"] == pytest.approx(-89 - 120 / 230, abs=0.02)


def test_the_page_offers_the_fuel_stop_and_the_range_is_in_settings(page):
    page.click("#tabs [data-tab=settings]")
    page.fill("[data-bind='profile.vehicle.rangeMiles']", "60")
    page.press("[data-bind='profile.vehicle.rangeMiles']", "Tab")
    page.click("#tabs [data-tab=trip]")
    assert "fuel range" in page.inner_text("#planCheck"), "shown without Check plan"
    n = page.evaluate("RT.state.trip.days.flatMap(d => d.stops).length")
    page.locator("#planCheck [data-act=qfix]:has-text('fuel stop')").first.click()
    page.wait_for_function(f"RT.state.trip.days.flatMap(d => d.stops).length === {n + 1} && !RT.state.busy")
    s = page.evaluate("RT.state.trip.days.flatMap(d => d.stops).find(s => s.type === 'Fuel')")
    assert s["address"] == "Crossville, TN"


def test_a_stop_can_be_marked_as_a_fill_up(page):
    open_trip(page)
    page.click("[data-act=toggleStop][data-d='1'][data-s='1']")
    page.check(".stop.open [data-fuel]")
    assert page.evaluate("RT.isFuel(RT.state.trip.days[1].stops[1])")
    page.reload()
    assert page.evaluate("RT.isFuel(RT.state.trip.days[1].stops[1])")
    open_trip(page)
    page.click("[data-act=toggleStop][data-d='1'][data-s='1']")
    page.uncheck(".stop.open [data-fuel]")
    assert not page.evaluate("RT.isFuel(RT.state.trip.days[1].stops[1])")


# ---------- drive time cushion ----------
def test_a_100_minute_leg_plans_as_110_minutes_once(page):
    got = page.evaluate("""() => [0, 10, 10, 99, -5, "x"].map((c, i) => { const d = { stops: [{ depart: "08:00" }, { minutes: 0 }] }, r = { legs: [{ seconds: 6000 }] };
        RT.retimeDay(d, r, { cushionPct: c }); if (i === 2) RT.retimeDay(d, r, { cushionPct: c }); return d.stops[1].arrive; })""")
    assert got == ["09:40", "09:50", "09:50", "10:30", "09:40", "09:40"]


CUSHION = """pct => { const p = JSON.parse(JSON.stringify(RT.state.profile)); Object.assign(p.rules, { cushionPct: pct, maxDriveHours: 4 });
    const s = (name, x) => ({ name, address: name, lat: 35.9, lon: -83.9, type: "Stop", status: "open", checked: "2027-10-01", ...x });
    const t = { name: "C", days: [{ date: "2027-10-15", title: "D", tz: "America/New_York", stops: [s("Home", { type: "Home", depart: "08:00" }), s("A", { arrive: "09:52", depart: "10:00" }), s("B", { arrive: "15:00" })] }] };
    const routes = { "2027-10-15": { legs: [{ seconds: 7200, meters: 160934 }, { seconds: 6900, meters: 160934 }] } };
    window.C = { t, p }; return { f: RT.checkTrip(t, p, routes, new Date("2027-10-02T12:00:00Z")).map(f => [f.level, f.check]).sort(), miles: RT.budget(t, p, routes).miles, file: RT.tripJson(t, p) }; }"""


@pytest.mark.parametrize("pct", [0, 10])
def test_the_check_and_the_cap_use_the_cushion_and_the_command_line_agrees(page, tmp_path, pct):
    got = page.evaluate(CUSHION, pct)
    checks = [["ERROR", "drive cap"], ["ERROR", "travel"]] if pct else [["WARN", "drive cap"]]
    assert got["f"] == checks
    assert got["miles"] == 200, "miles never change"
    f = tmp_path / "t.json"
    f.write_text(got["file"], encoding="utf-8")
    t = trip_mod.load(f)
    r = {t.days[0].date: routing.DayRoute([routing.Leg(7200, 160934), routing.Leg(6900, 160934)], [])}
    assert sorted([x.level, x.check] for x in check.check_trip(t, r, now=datetime(2027, 10, 2, 12, tzinfo=timezone.utc))) == checks


def test_the_page_shows_both_drive_times(page):
    page.evaluate("RT.state.profile.rules.cushionPct = 10")
    open_trip(page)
    page.evaluate("document.querySelector('[data-act=routeAll]').click()")
    page.wait_for_function("Object.keys(RT.state.routes).length === RT.state.trip.days.length && !RT.state.busy")
    text = page.inner_text("#view")
    assert "60 min, 66 min with your cushion" in text
    assert re.search(r"\d+ mi, \d+ min|\d+ mi, \d+ h \d\d min, \d+ h \d\d min with your cushion", text)


def test_the_cushion_is_in_settings_from_0_to_50(page):
    assert page.evaluate("RT.defaultProfile().rules.cushionPct") == 0
    page.click("#tabs [data-tab=settings]")
    page.fill("[data-bind='profile.rules.cushionPct']", "80")
    page.press("[data-bind='profile.rules.cushionPct']", "Tab")
    assert page.evaluate("RT.state.profile.rules.cushionPct") == 50 and page.input_value("[data-bind='profile.rules.cushionPct']") == "50"


def test_the_drive_days_of_a_new_draft_use_the_cushion(page):
    n = """pct => { const p = JSON.parse(JSON.stringify(RT.state.profile)); p.rules.cushionPct = pct; const d = RT_CATALOG.find(x => x.id === "tn-smokies");
        return RT.draftTrip(p, d, "2027-10-15", 3, RT_CATALOG, { route: { hours: 6.8, line: [] } }).days.filter(x => /^Drive/.test(x.title)).length; }"""
    assert page.evaluate(n, 0) == 2 and page.evaluate(n, 10) == 4


# ---------- the command line and saved files ----------
def test_the_command_line_reads_the_new_fields_and_agrees(page, tmp_path):
    page.evaluate(DAY, [{**OPEN, "status": "closed"}, {**OPEN, "opens": "10:30"}, {**OPEN, "last_entry": "09:30"}, {"via": VIA}])
    page.evaluate("""() => { T.days[0].road_notes = [{ road: "US 441", status: "open", source: "", checked: "2027-10-14T20:00:00Z" }]; RT.state.profile.vehicle.rangeMiles = 100;
        window.R = { "2027-10-15": { legs: T.days[0].stops.slice(1).map(() => ({ seconds: 600, meters: 40233.6 })) } }; }""")
    now = "2027-10-15T15:00:00Z"
    mine = page.evaluate("now => RT.checkTrip(T, RT.state.profile, R, new Date(now)).map(f => [f.level, f.check])", now)
    f = tmp_path / "t.json"
    f.write_text(page.evaluate("RT.tripJson(T, RT.state.profile)"), encoding="utf-8")
    t = trip_mod.load(f)
    r = {t.days[0].date: routing.DayRoute([routing.Leg(600, 40233.6)] * 5, [])}
    theirs = [[x.level, x.check] for x in check.check_trip(t, r, now=datetime(2027, 10, 15, 15, tzinfo=timezone.utc))]
    assert sorted(mine) == sorted(theirs)
    assert {"closed", "hours", "last entry", "confirm", "road check", "fuel range"} <= {c for _, c in mine}
    assert links.day_links(t.days[0]) == page.evaluate("RT.dayLinks(T.days[0])")
    assert "Go this way first" in export.links_md(t) and "Go this way first" in export.links_html(t)


def test_the_command_line_routes_through_the_detour(page, tmp_path, monkeypatch):
    page.evaluate(DAY, [{"via": VIA}])
    f = tmp_path / "t.json"
    f.write_text(page.evaluate("RT.tripJson(T, RT.state.profile)"), encoding="utf-8")
    urls = []

    class Answer:
        def raise_for_status(self): pass
        def json(self): return {"code": "Ok", "routes": [{"legs": [{"duration": 60, "distance": 10}] * 4, "geometry": {"coordinates": []}}]}
    monkeypatch.setattr(routing.requests, "get", lambda url, **k: urls.append(url) or Answer())
    r = routing.route_day(trip_mod.load(f).days[0])
    assert "-83.42,35.61;-83.43,35.62" in urls[0]
    assert [x.seconds for x in r.legs] == [180, 60]


def test_new_fields_survive_a_trip_file_and_a_backup(page, tmp_path):
    page.evaluate("""v => { const d = RT.state.trip.days[1]; Object.assign(d.stops[1], { via: v, status: "open", checked: "2027-10-01", opens: "09:00", closes: "17:00", last_entry: "16:00" });
        d.road_notes = [{ road: "US 441", status: "open", source: "", checked: "2027-10-01T12:00:00.000Z" }]; RT.state.profile.vehicle.rangeMiles = 380; RT.state.profile.rules.cushionPct = 10; }""", VIA)
    want = page.evaluate("JSON.stringify([RT.state.trip.days[1].stops[1], RT.state.trip.days[1].road_notes])")
    for tab, act, pick in (("trip", "saveTrip", "loadTrip"), ("settings", "backup", "restore")):
        page.click(f"#tabs [data-tab={tab}]")
        with page.expect_download() as d:
            page.click(f"[data-act={act}]")
        d.value.save_as(tmp_path / f"{act}.json")
        page.evaluate("RT.state.trip = null")
        page.click(f"#tabs [data-tab={'trip' if tab == 'settings' else 'settings'}]")
        page.click(f"#tabs [data-tab={tab}]")
        page.set_input_files(f"input[data-act={pick}]", tmp_path / f"{act}.json")
        page.wait_for_selector("#view .dayhead")
        assert page.evaluate("JSON.stringify([RT.state.trip.days[1].stops[1], RT.state.trip.days[1].road_notes])") == want
        assert page.evaluate("[RT.state.profile.vehicle.rangeMiles, RT.state.profile.rules.cushionPct]") == [380, 10]


def test_an_older_backup_gets_the_new_settings_at_zero(page, tmp_path):
    f = tmp_path / "old.json"
    prof = page.evaluate("RT.state.profile")
    del prof["vehicle"]["rangeMiles"], prof["vehicle"]["fuelPrice"], prof["rules"]["cushionPct"]
    f.write_text(json.dumps({"format": "road-trip-planner-backup/1", "profile": prof, "trip": page.evaluate("RT.state.trip"), "routes": {}}))
    page.click("#tabs [data-tab=settings]")
    page.set_input_files("input[data-act=restore]", f)
    page.wait_for_selector("#view .dayhead")
    page.click("#tabs [data-tab=settings]")
    assert page.input_value("[data-bind='profile.vehicle.rangeMiles']") == "0" and page.input_value("[data-bind='profile.rules.cushionPct']") == "0"
    assert page.evaluate("RT.state.profile.vehicle.fuelPrice") == 3.25, "any setting a backup lacks gets its default"


def test_the_ai_is_not_asked_to_fix_what_only_the_traveler_can(page):
    page.evaluate("""() => { Object.assign(RT.state.profile, { aiKey: "k" }); RT.state.profile.vehicle.rangeMiles = 60; RT.state.trip.days[1].road_notes = [{ road: "R", status: "closed", source: "", checked: "2027-10-01T12:00:00Z" }]; }""")
    sent = []
    page.route("https://api.anthropic.com/**", lambda r: (sent.append(r.request.post_data), r.abort()))
    page.evaluate("RT.state.trip.days[1].stops[1].status = 'closed'")
    open_trip(page)
    page.click("[data-act=aiFix]")
    page.wait_for_function("!RT.state.busy")
    assert " closed: " in sent[0]
    for x in ("confirm: ", "road closed", "fuel range"):
        assert x not in sent[0], x


@pytest.mark.parametrize("w, h", [(412, 915), (390, 844), (800, 1280), (834, 1194)])
def test_nothing_scrolls_sideways_or_overlaps(page, w, h):
    page.set_viewport_size({"width": w, "height": h})
    page.evaluate("""v => { const d = RT.state.trip.days[1]; d.stops[1].via = v; d.road_notes = [{ road: "Little River Gorge Road between Townsend and Elkmont", status: "closed", source: "https://example.org", checked: "2027-10-01T12:00:00Z" }];
        Object.assign(d.stops[2], { status: "open", checked: "2027-09-01" }); RT.state.profile.vehicle.rangeMiles = 60; RT.state.open.add("1-1"); RT.state.open.add("road-1"); }""", VIA)
    open_trip(page)
    assert page.evaluate("document.documentElement.scrollWidth") <= w
    bad = page.evaluate("""() => { const out = []; document.querySelectorAll('.stopchk, .roadnote, .viabox').forEach(box => { const r = [...box.querySelectorAll('a, button, input, select')].map(e => e.getBoundingClientRect()).filter(x => x.width);
        r.forEach((a, i) => r.slice(i + 1).forEach(b => { if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(box.className); })); }); return out; }""")
    assert bad == []
    page.click("#tabs [data-tab=settings]")
    assert page.evaluate("document.documentElement.scrollWidth") <= w
