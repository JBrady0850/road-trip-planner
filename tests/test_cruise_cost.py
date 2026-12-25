"""The Cruise Cost page: a fare becomes a trip total (gratuities, the way to the port, the
hotel the night before), with fare limits, leave days, avoided and new ports, and a
shortlist of sailings with their fare readings. Prices: app/data/cruise-costs.js."""
import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
APP = (ROOT / "app" / "index.html").as_uri()
NOW = "2026-12-28T17:00:00Z"
KNOXVILLE = {"label": "Knoxville, TN", "lat": 35.9606, "lon": -83.9207, "state": "Tennessee"}
MILE = 1609.344


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch()
        b.pixel = p.devices["Pixel 7"]
        yield b
        b.close()


@pytest.fixture()
def new_page(browser):
    """Open the app from its folder. Every network call is refused unless `miles` is given:
    then the router answers with that many miles for each request, in turn."""
    made = []

    def make(miles=None, viewport=None, saved=None, home=True, hold=None, phone=False):
        opts = dict(browser.pixel) if phone else {"viewport": viewport or {"width": 834, "height": 1194}}
        ctx = browser.new_context(**opts, timezone_id="America/New_York", accept_downloads=True)
        made.append(ctx)
        pg = ctx.new_page()
        pg.set_default_timeout(5000)
        pg.errors, pg.asked = [], []
        pg.on("pageerror", lambda e: pg.errors.append(str(e)))
        pg.on("dialog", lambda d: d.accept())
        pg.route("https://**", lambda r: r.abort())
        answers = list(miles or [])

        def osrm(route):
            pg.asked.append(route.request.url)
            if hold is not None:
                hold.append(route)
            elif answers:
                fulfill(route, answers.pop(0) if len(answers) > 1 else answers[0])
            else:
                route.abort()
        pg.route("https://router.project-osrm.org/**", osrm)
        pg.clock.set_fixed_time(NOW)
        pg.goto(APP)
        store = saved if saved is not None else {"profile": {"home": KNOXVILLE, "party": 1} if home else {"party": 1}}
        pg.evaluate("s => localStorage.setItem('rtp:v1', JSON.stringify(s))", store)
        pg.reload()
        return pg
    yield make
    for ctx in made:
        for pg in ctx.pages:
            assert not pg.errors, pg.errors
        ctx.close()


def fulfill(route, miles):
    route.fulfill(json={"code": "Ok", "routes": [{"duration": miles * 60, "distance": miles * MILE, "geometry": {"coordinates": []}}]},
                  headers={"Access-Control-Allow-Origin": "*"})


@pytest.fixture()
def page(new_page):
    return new_page()


def open_tab(page):
    page.click("#tabs [data-tab=cruisecost]")


def box(name):
    return f"#view [data-cost='{name}']"


def fill(page, **kw):
    for k, v in kw.items():
        sel = box(k.replace("__", "."))
        if page.locator(sel).evaluate("e => e.tagName") == "SELECT":
            page.select_option(sel, v)
        else:
            page.fill(sel, str(v))
            page.locator(sel).dispatch_event("change")


def set_date(page, iso):
    page.select_option("#view [data-costdate] [data-dpart=m]", iso[:7])
    page.select_option("#view [data-costdate] [data-dpart=d]", iso[8:])


def out(page):
    return page.inner_text("#costOut")


def stored(page):
    return page.evaluate("JSON.parse(localStorage.getItem('rtp:v1')).profile")


def carnival(page):
    open_tab(page)
    fill(page, line="Carnival", startPort="miami", nights=7, miles=500, fare=800)


def add_port(page, group, pid):
    page.select_option(f"#view [data-portadd='{group}']", pid)


# ---- the rules, on the shipped price data ----

BASE = {"party": 1, "mpg": 25, "gas": 3.25, "hotel": "", "gratuity": "", "parkPerDay": ""}
CASES = [
    ("Carnival from Miami", {"line": "Carnival", "startPort": "miami", "endPort": "miami", "nights": 7, "milesOut": 500, "milesBack": 500, "fare": 800}, 1421.00, "park"),
    ("Norwegian pays its own garage", {"line": "Norwegian", "startPort": "miami", "endPort": "miami", "nights": 7, "milesOut": 500, "milesBack": 500, "fare": 800}, 1498.00, "park"),
    ("MSC from Tampa", {"line": "MSC", "startPort": "tampa", "endPort": "tampa", "nights": 14, "milesOut": 350, "milesBack": 350, "fare": 1200}, 1956.99, "park"),
    ("long cruise takes two rentals", {"line": "Holland America", "startPort": "fort-lauderdale", "endPort": "fort-lauderdale", "nights": 27, "milesOut": 500, "milesBack": 500, "fare": 5000}, 6170.07, "rental"),
    ("two ports take two rentals", {"line": "Princess", "startPort": "tampa", "endPort": "fort-lauderdale", "nights": 10, "milesOut": 350, "milesBack": 600, "fare": 1500}, 2358.27, "rental"),
    ("typed rates", {"line": "", "startPort": "galveston", "endPort": "galveston", "nights": 7, "milesOut": 200, "milesBack": 200, "fare": 800, "gratuity": 16, "parkPerDay": 12}, 1208.00, "park"),
]


@pytest.mark.parametrize("name,given,total,method", CASES, ids=[c[0] for c in CASES])
def test_trip_total(page, name, given, total, method):
    r = page.evaluate("o => RT.cruiseTotal(RT_CRUISE_COSTS, o)", {**BASE, **given})
    assert round(r["total"], 2) == total and r["ground"]["method"] == method and r["missing"] == [], r
    assert round(r["perNight"], 4) == round(r["total"] / given["nights"], 4)


def test_a_missing_cost_is_named_and_never_counts_as_zero(page):
    r = page.evaluate("o => RT.cruiseTotal(RT_CRUISE_COSTS, o)",
                      {**BASE, "line": "", "startPort": "miami", "endPort": "miami", "nights": 7, "fare": 800, "milesOut": None, "milesBack": None})
    assert r["missing"] == ["a gratuity rate for this line", "the drive to the port"] and r["ground"] is None


def test_a_typed_zero_is_a_price_and_an_empty_box_is_not(page):
    got = page.evaluate("""o => [0, ""].map(v => { const r = RT.cruiseTotal(RT_CRUISE_COSTS, {...o, hotel: v, parkPerDay: v, gratuity: v});
        return [r.hotel, r.ground.rate, r.gratuities]; })""", {**BASE, **CASES[0][1]})
    assert got == [[0, 0, 0], [108, 28, 119]]


def test_fare_limit_applies_to_the_fare_and_zero_means_no_limit(page):
    got = page.evaluate("""() => { const L = (short, long) => ({shortNights: 4, short, long});
        return [RT.cruiseOverLimit(L(0, 3000), 7, 3250), RT.cruiseOverLimit(L(0, 0), 7, 3250), RT.cruiseOverLimit(L(500, 3000), 4, 650), RT.cruiseOverLimit(L(500, 3000), 5, 650)]; }""")
    assert got == [250, 0, 150, 0]


def test_leave_days_skip_weekends_and_observed_holidays(page):
    got = page.evaluate("[RT.leaveDays('2027-07-02', 7), RT.leaveDays('2027-03-06', 7), RT.leaveDays('2027-12-24', 7)]")
    assert got == [5, 5, 4]  # Dec 24 is the observed Christmas and Dec 31 the observed New Year's Day
    assert "2027-07-05" in page.evaluate("[...RT.federalHolidays(2027)]")


def test_a_fare_drop_compares_like_with_like(page):
    got = page.evaluate("""() => { const r = (...a) => a.map(([fare, taxes], i) => ({date: `2027-01-0${i + 1}`, fare, taxes}));
        return [RT.fareDrop(r([900, false], [950, true], [920, true])), RT.fareDrop(r([900, false], [850, true])), RT.fareDrop(r([900, true], [950, true])), RT.fareDrop([])]; }""")
    assert got == [{"amount": 30, "from": 950, "to": 920}, None, None, None]


def test_every_price_names_its_source_and_date(page):
    d = page.evaluate("RT_CRUISE_COSTS")
    assert len(d["gratuity"]) == 19 and set(d["ports"]) == {"fort-lauderdale", "miami", "port-canaveral", "tampa", "jacksonville"}
    assert set(d["ports"]) <= set(page.evaluate("RT_PORTS.map(p => p.id)"))
    for name, row in {**d["ports"], **d["gratuity"]}.items():
        assert row["source"] and re.fullmatch(r"20\d\d-\d\d-\d\d", row["read"]), name
    assert sum(1 for g in d["gratuity"].values() if g.get("included")) == 8
    assert all(g["site"].startswith("https://") for g in d["gratuity"].values())


# ---- the page ----

def test_the_page_shows_the_total_each_cost_and_the_other_way(page):
    carnival(page)
    t = out(page)
    assert "$1,421.00" in t and "$203.00 a night" in t, t
    for part in ("$800.00", "$119.00", "$394.00", "$108.00", "Drive your own vehicle and park", "$576.07", "Dec 25, 2026"):
        assert part in t, (part, t)
    assert "not final" not in t and "Taxes and port fees may be extra" in t
    big = page.evaluate("""() => { const f = e => parseFloat(getComputedStyle(e).fontSize), top = f(document.querySelector('#costOut .cost-total'));
        return [...document.querySelectorAll('#costOut *')].every(e => e.closest('.cost-total') || f(e) < top); }""")
    assert big, "the total is the largest text on the card"
    page.check(box("taxes"))
    assert "may be extra" not in out(page)


def test_missing_costs_are_named_and_the_card_says_not_final(page):
    open_tab(page)
    fill(page, startPort="miami", fare=800)
    t = out(page)
    assert "not final" in t.lower() and "a gratuity rate for this line" in t and "the drive to the port" in t, t
    assert "$0" not in t, "a missing cost never shows as $0"


def test_an_empty_fare_is_missing(page):
    carnival(page)
    fill(page, fare="")
    assert "the cruise fare" in out(page) and stored(page)["cruiseCost"]["fare"] == ""


@pytest.mark.parametrize("nights", ["", "0", "181", "2.5"])
def test_nights_outside_1_to_180_give_no_total(page, nights):
    carnival(page)
    fill(page, nights=nights)
    assert "1 to 180" in out(page) and "$" not in out(page)


def test_different_ports_ask_for_the_way_back_and_use_rentals(page):
    open_tab(page)
    assert not page.is_visible(box("milesBack"))
    fill(page, line="Princess", startPort="tampa", endPort="fort-lauderdale", nights=10, miles=350, fare=1500)
    assert "the drive to the port" in out(page), "one way typed is not both ways"
    fill(page, milesBack=600)
    assert "$2,358.27" in out(page) and "Two one-way rental cars" in out(page)


def test_the_fare_limit_message(page):
    carnival(page)
    assert "limit" not in out(page)
    fill(page, limits__long=3000, fare=3250)
    assert "$250 over your $3,000 fare limit" in out(page)
    fill(page, fare=2900)
    assert "Within your $3,000 fare limit" in out(page)
    fill(page, limits__long=0)
    assert "fare limit" not in out(page)


def test_leave_days_show_for_seven_nights_or_more(page):
    carnival(page)
    set_date(page, "2027-07-02")
    assert "5 leave days (cruise dates only; add travel days)" in out(page)
    fill(page, nights=6)
    assert "leave day" not in out(page)


def test_a_date_the_month_does_not_have_moves_to_its_last_day(page):
    open_tab(page)
    set_date(page, "2027-02-31")
    assert stored(page)["cruiseCost"]["date"] == "2027-02-28"
    assert page.input_value("#view [data-costdate] [data-dpart=d]") == "28"


def test_no_port_is_avoided_at_first_and_a_picked_one_warns(page):
    open_tab(page)
    assert stored(page)["cruiseCost"]["avoid"] == [] and page.locator("#view [data-act=costPortDel]").count() == 0
    fill(page, startPort="miami")
    for p in ("nassau", "cozumel"):
        add_port(page, "ports", p)
    assert "2 new ports" in out(page) and page.locator("#costOut .tag.avoid").count() == 0
    add_port(page, "avoid", "nassau")
    assert "Nassau" in page.inner_text("#costOut .tag.avoid")
    add_port(page, "visitedPorts", "cozumel")
    assert "1 new port" in out(page) and "1 new ports" not in out(page)
    page.click("#view [data-ports=avoid] [data-act=costPortDel]")
    assert page.locator("#costOut .tag.avoid").count() == 0


def test_the_fare_checklist_links_the_line_and_claims_nothing(page):
    carnival(page)
    t = page.inner_text("#costChecks")
    for word in ("Resident", "Military", "Loyalty", "Solo cabin", "Oceanview"):
        assert word in t, word
    assert "may not qualify" in t and "you qualify" not in t
    assert page.get_attribute("#costSite a", "href") == "https://www.carnival.com/"
    page.fill("#view [data-check=military]", "700")
    page.click("#view [data-act=costUseFare][data-k=military]")
    assert page.input_value(box("fare")) == "700" and "$1,321.00" in out(page)


def test_fields_are_not_rebuilt_while_the_traveler_types(page):
    open_tab(page)
    h = page.query_selector(box("fare"))
    page.click(box("fare"))
    page.keyboard.type("1234")
    assert h.evaluate("e => e.isConnected && document.activeElement === e && e.value") == "1234"


# ---- drive miles ----

def test_miles_come_from_the_router_and_a_typed_number_wins(new_page):
    page = new_page(miles=[500])
    open_tab(page)
    fill(page, line="Carnival", startPort="miami", fare=800)
    page.wait_for_function("document.querySelector('#costOut').innerText.includes('$1,421.00')")
    assert len(page.asked) == 1 and "-83.92070,35.96060;" in page.asked[0]
    fill(page, miles=200)
    assert "$1,421.00" not in out(page)
    fill(page, miles="")
    assert "$1,421.00" in out(page) and len(page.asked) == 1, "the routed miles are kept"


def test_two_ports_route_each_way(new_page):
    page = new_page(miles=[350, 600])
    open_tab(page)
    page.evaluate("Object.assign(RT.state.profile.cruiseCost, {startPort: 'tampa', endPort: 'fort-lauderdale', line: 'Princess', nights: 10, fare: '1500'})")
    page.click("#tabs [data-tab=cruise]")
    open_tab(page)
    page.wait_for_function("document.querySelector('#costOut').innerText.includes('$2,358.27')")


def test_a_route_for_old_ports_is_dropped(new_page):
    held = []
    page = new_page(hold=held)
    open_tab(page)
    fill(page, line="Carnival", startPort="miami", fare=800)
    page.wait_for_timeout(200)
    fill(page, startPort="tampa")
    page.wait_for_timeout(200)
    assert len(held) == 2
    fulfill(held[1], 300)
    page.wait_for_function("RT.state.profile.cruiseCost.route")
    fulfill(held[0], 999)
    page.wait_for_timeout(300)
    assert round(stored(page)["cruiseCost"]["route"]["out"]) == 300


def test_routed_miles_for_one_port_never_price_another(new_page):
    held = []
    page = new_page(hold=held)
    open_tab(page)
    fill(page, line="Carnival", startPort="miami", fare=800)
    page.wait_for_timeout(200)
    fulfill(held[0], 860)
    page.wait_for_function("RT.state.profile.cruiseCost.route")
    assert "not final" not in out(page)
    fill(page, startPort="tampa")  # its route has not come back
    assert "not final" in out(page) and "860" not in out(page)


def test_offline_the_page_says_type_the_miles(page):
    open_tab(page)
    fill(page, line="Carnival", startPort="miami", fare=800)
    page.wait_for_function("document.querySelector('#costRoute').innerText.includes('Type the miles')")
    fill(page, miles=500)
    assert "$1,421.00" in out(page)


def test_without_a_home_the_page_links_to_the_plan_step(new_page):
    page = new_page(home=False)
    open_tab(page)
    fill(page, startPort="miami")
    page.click("#costRoute [data-act=go][data-t=interview]")
    assert page.evaluate("RT.state.tab") == "interview"


# ---- shortlist ----

def save(page, name=""):
    page.fill("#costName", name)
    page.click("#view [data-act=costSave]")


def test_a_sailing_is_saved_and_a_lower_fare_shows_the_drop(page):
    carnival(page)
    set_date(page, "2027-03-06")
    page.check(box("taxes"))
    save(page, "Spring break")
    row = page.locator("#costList .sailing")
    assert row.count() == 1 and "Spring break" in row.inner_text() and "$1,421.00" in row.inner_text()
    row.locator("[data-newfare]").fill("770")
    row.locator("[data-act=costReading]").click()
    row = page.locator("#costList .sailing")
    assert "Down $30 from $800" in row.inner_text() and "$1,391.00" in row.inner_text()
    r = stored(page)["cruiseShortlist"][0]["readings"]
    assert r == [{"date": "2026-12-28", "fare": 800, "taxes": True}, {"date": "2026-12-28", "fare": 770, "taxes": True}]


def test_a_half_typed_fare_survives_a_late_route_answer(new_page):
    held = []
    page = new_page(hold=held)
    open_tab(page)
    fill(page, line="Carnival", startPort="miami", fare=800)
    save(page, "Waiting for miles")
    assert "Missing: the drive to the port" in page.inner_text("#costList")
    page.click("#costList [data-newfare]")
    page.keyboard.type("75")
    fulfill(held[0], 500)
    page.wait_for_function("document.querySelector('#costList').innerText.includes('$1,421.00')")
    page.keyboard.type("0")
    assert page.input_value("#costList [data-newfare]") == "750"
    page.click("#costList [data-act=costReading]")
    assert page.input_value("#costList [data-newfare]") == ""


def test_typed_miles_complete_a_sailing_saved_without_them(page):
    open_tab(page)
    fill(page, line="Carnival", startPort="miami", fare=800)
    save(page)
    fill(page, miles=500)
    assert "$1,421.00" in page.inner_text("#costList")


def test_a_reading_on_another_tax_basis_shows_no_drop(page):
    carnival(page)
    save(page)
    row = page.locator("#costList .sailing")
    row.locator("[data-newfare]").fill("750")
    row.locator("[data-newtaxes]").check()
    row.locator("[data-act=costReading]").click()
    assert "Down $" not in page.inner_text("#costList")


def test_the_shortlist_runs_by_total_a_night_with_unfinished_totals_last(page):
    carnival(page)
    save(page, "Seven")
    fill(page, nights=14, fare=1000)
    save(page, "Fourteen")
    fill(page, line="", fare=100)
    save(page, "Unfinished")
    names = page.locator("#costList .sailing h3").all_inner_texts()
    assert [n.split("\n")[0].strip() for n in names] == ["Fourteen", "Seven", "Unfinished"]
    assert page.locator("#costList .best-night").count() == 1 and "Lowest a night" in page.locator("#costList .sailing").first.inner_text()


def test_a_past_sailing_moves_to_sailed_and_stays(page):
    carnival(page)
    set_date(page, "2027-03-06")
    save(page, "Gone")
    page.clock.set_fixed_time("2027-03-07T17:00:00Z")
    page.reload()
    open_tab(page)
    assert page.locator("#costSailed .sailing").count() == 1 and page.locator("#costList .sailing").count() == 0
    page.click("#costSailed summary")
    page.click("#costSailed [data-act=costRemove]")
    assert stored(page)["cruiseShortlist"] == []


def test_a_name_that_holds_html_shows_as_text(page):
    page.evaluate("window.__x = 0")
    carnival(page)
    evil = 'Trip <img src=x onerror="window.__x=1"><b>bold</b>'
    save(page, evil)
    page.wait_for_timeout(200)
    assert evil in page.inner_text("#costList") and page.locator("#costList img, #costList h3 b").count() == 0
    assert page.evaluate("window.__x") == 0


def test_a_sailing_without_a_fare_is_not_saved(page):
    open_tab(page)
    fill(page, startPort="miami")
    save(page)
    assert page.locator("#costList .sailing").count() == 0 and "fare" in page.inner_text("#toast").lower()


# ---- saved data ----

@pytest.mark.parametrize("extra", [{}, {"cruiseCost": {"line": "MSC", "limits": {"long": 900}}}], ids=["v0.8.7 and earlier", "part of the fields"])
def test_an_older_profile_opens_with_every_new_field_at_its_default(new_page, extra):
    old = {"traveler": "Sam", "home": KNOXVILLE, "party": 3, "visited": ["TN"], "cruise": {"portId": "miami", "line": "MSC"}}
    page = new_page(saved={"profile": {**old, **extra}, "startDate": "2027-04-01", "nights": 5})
    got, want = page.evaluate("[RT.state.profile, RT.defaultProfile()]")
    mine = extra.get("cruiseCost", {})
    assert got["cruiseCost"] == {**want["cruiseCost"], **mine, "limits": {**want["cruiseCost"]["limits"], **mine.get("limits", {})}}
    assert got["cruiseShortlist"] == [] and want["cruiseCost"]["avoid"] == []
    assert got["traveler"] == "Sam" and got["party"] == 3 and got["visited"] == ["TN"] and got["cruise"]["portId"] == "miami"
    open_tab(page)
    assert page.locator("#costOut").count() == 1


def test_backup_clear_and_restore_bring_back_the_shortlist(page, tmp_path):
    carnival(page)
    add_port(page, "avoid", "nassau")
    save(page, "Keep me")
    page.locator("#costList [data-newfare]").fill("700")
    page.click("#costList [data-act=costReading]")
    before = stored(page)
    page.click("#tabs [data-tab=settings]")
    with page.expect_download() as d:
        page.click("[data-act=backup]")
    f = tmp_path / "backup.json"
    d.value.save_as(f)
    page.click("[data-act=reset]")
    page.wait_for_function("RT.state.profile.cruiseShortlist.length === 0")
    page.click("#tabs [data-tab=settings]")
    page.set_input_files("[data-act=restore]", str(f))
    page.wait_for_function("RT.state.profile.cruiseShortlist.length === 1")
    after = stored(page)
    assert after["cruiseShortlist"] == before["cruiseShortlist"] and len(after["cruiseShortlist"][0]["readings"]) == 2
    assert after["cruiseCost"] == before["cruiseCost"]


def test_a_damaged_backup_does_not_break_the_page(page, tmp_path):
    page.evaluate("window.__x = 0")
    f = tmp_path / "bad.json"
    bad = '"><img src=x onerror="window.__x=1">'
    f.write_text(json.dumps({"format": "road-trip-planner-backup/1", "trip": None, "profile": {
        "cruiseCost": {"line": "constructor", "avoid": "nassau", "ports": ["nassau", bad, 7], "limits": None, "nights": bad, "fare": {"a": 1}, "date": bad},
        "cruiseShortlist": [None, 5, {"id": bad, "name": {"x": 1}, "nights": "7", "startPort": bad, "readings": [{"fare": bad}, None, {"date": bad, "fare": 500, "taxes": "yes"}]}]}}))
    page.click("#tabs [data-tab=settings]")
    page.set_input_files("[data-act=restore]", str(f))
    page.wait_for_function("RT.state.tab === 'trip'")
    open_tab(page)
    page.wait_for_timeout(200)
    c = page.evaluate("RT.state.profile.cruiseCost")
    assert c["ports"] == ["nassau"] and c["avoid"] == [] and c["line"] == "" and c["limits"]["shortNights"] == 4
    assert page.locator("#view img").count() == 0 and page.evaluate("window.__x") == 0


# ---- layout ----

LAYOUTS = {"iPad": {"width": 834, "height": 1194}, "Android tablet": {"width": 800, "height": 1280}, "390 wide": {"width": 390, "height": 844}, "360 wide": {"width": 360, "height": 780}, "Pixel 7": None}


@pytest.mark.parametrize("name", LAYOUTS)
def test_no_sideways_scroll_and_no_overlap(new_page, name):
    page = new_page(viewport=LAYOUTS[name], phone=name == "Pixel 7")
    carnival(page)
    fill(page, endPort="fort-lauderdale", milesBack=480)
    set_date(page, "2027-03-06")
    for p in ("puerto-plata", "nassau", "edinburgh"):
        add_port(page, "ports", p)
        add_port(page, "avoid", p)
    save(page, "A very long sailing name for the spring trip with the whole family, " + "x" * 60)
    page.locator("#costList details").first.evaluate("e => { e.open = true; }")
    bad = page.evaluate("""() => { const W = document.documentElement.clientWidth, out = [];
        if (document.documentElement.scrollWidth > W) out.push('page ' + document.documentElement.scrollWidth);
        const all = [...document.querySelectorAll('#view .field, #view .card, #view button, #view input, #view select')].filter(e => e.offsetParent);
        all.forEach(e => { const r = e.getBoundingClientRect(), c = e.closest('.card'), k = c && c.getBoundingClientRect();
          if (r.right > W + 1 || r.left < -1 || (k && (r.right > k.right + 1 || r.left < k.left - 1))) out.push(e.outerHTML.slice(0, 90)); });
        const f = [...document.querySelectorAll('#view .field')].filter(e => e.offsetParent).map(e => [e, e.getBoundingClientRect()]);
        f.forEach(([a, r], i) => f.slice(i + 1).forEach(([b, s]) => { if (!a.contains(b) && r.left < s.right - 1 && s.left < r.right - 1 && r.top < s.bottom - 1 && s.top < r.bottom - 1) out.push('overlap ' + a.innerText + ' / ' + b.innerText); }));
        return out; }""")
    assert bad == []


@pytest.mark.parametrize("font", ["", "DejaVu Sans"])  # the app's own list, then the wide font of a plain Linux computer
@pytest.mark.parametrize("width", [1280, 1366, 1440])
def test_a_tenth_tab_keeps_one_row_on_a_laptop(page, width, font):
    page.set_viewport_size({"width": width, "height": 800})
    if font:
        page.add_style_tag(content=f":root {{ --display: '{font}' !important; }}")
    assert page.evaluate("new Set([...document.querySelectorAll('#tabs button')].map(b => b.offsetTop + b.offsetHeight / 2).map(Math.round)).size") == 1


def test_the_offline_worker_and_the_page_load_the_price_file():
    sw, html = (ROOT / "app/sw.js").read_text(), (ROOT / "app/index.html").read_text()
    js = (ROOT / "app/js/app.js").read_text()
    assert '"data/cruise-costs.js"' in sw
    assert html.index("data/ports.js") < html.index("data/cruise-costs.js") < html.index("js/engine.js")
    assert re.search(r'VERSION = "rtp-v([\d.]+)"', sw)[1] == re.search(r'APP_VERSION = "([\d.]+)"', js)[1]
