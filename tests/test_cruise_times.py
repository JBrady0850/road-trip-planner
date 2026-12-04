"""The ship's times save as they are set and the fields are never rebuilt meanwhile.

On a tester's Android phone (home screen app) a picked Ship arrives or Ship leaves time went
back to the old time. Every change rebuilt the whole page, so the time box the phone's
picker was working on was replaced. The date, times, all-aboard buffer, and cruise line
now save on every input and change and refresh only the plan under them. Since v0.8.6
the times are the app's own dropdowns (hour, minutes, AM or PM), because the phone's
clock picker had no Set button (tests/test_time_dropdowns.py)."""
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

APP = (Path(__file__).resolve().parents[1] / "app" / "index.html").as_uri()


def set_time(page, path, hhmm):
    """Pick a 24-hour HH:MM time with the hour, minutes, and AM or PM dropdowns."""
    h, m = (int(x) for x in hhmm.split(":"))
    g = f"#view [data-timebind='{path}']"
    page.select_option(f"{g} [data-tpart=ap]", "PM" if h >= 12 else "AM")
    page.select_option(f"{g} [data-tpart=m]", f"{m:02d}")
    page.select_option(f"{g} [data-tpart=h]", str(h % 12 or 12))


@pytest.fixture()
def page():
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(**p.devices["Pixel 7"])
        pg = ctx.new_page()
        pg.route("https://**", lambda r: r.abort())
        pg.goto(APP)
        pg.evaluate("localStorage.clear()")
        pg.reload()
        yield pg
        b.close()


def open_port(page, tab):
    if tab == "interview":
        page.click("#tabs [data-tab=interview]")
        page.select_option("#view [data-where]", "@cruise")
    else:
        page.click("#tabs [data-tab=cruise]")
    page.select_option("#view [data-bind='profile.cruise.portId']", "grand-cayman")


def saved(page, key):
    return page.evaluate("k => JSON.parse(localStorage.getItem('rtp:v1')).profile.cruise[k]", key)


@pytest.mark.parametrize("tab", ["cruise", "interview"])
def test_a_picked_time_is_kept_and_saved(page, tab):
    open_port(page, tab)
    page.evaluate("window.__box = document.querySelector(\"#view [data-timebind='profile.cruise.arrive']\")")
    set_time(page, "profile.cruise.arrive", "07:15")
    assert page.evaluate("RT.state.profile.cruise.arrive") == "07:15"
    assert saved(page, "arrive") == "07:15"
    assert page.evaluate("document.querySelector(\"#view [data-timebind='profile.cruise.arrive']\") === window.__box"), "the time was rebuilt"
    if tab == "cruise":  # the Plan step shows the plans on the Trips page instead
        text = page.inner_text("#cruiseOut")
        assert "Off the ship about 8:00 a.m." in text, "the plan follows the new arrival (8:45 a.m. for the old 8:00 a.m.)"


@pytest.mark.parametrize("tab", ["cruise", "interview"])
def test_changing_the_ship_fields_never_rebuilds_them(page, tab):
    open_port(page, tab)
    values = {"profile.cruise.date": "2027-03-09", "profile.cruise.arrive": "09:00", "profile.cruise.depart": "15:30",
              "profile.cruise.buffer": "60", "profile.cruise.line": "Carnival"}
    page.evaluate("() => { window.__boxes = [...document.querySelectorAll('#view [data-bind^=\"profile.cruise.\"], #view [data-timebind] select')]; }")
    for f, v in values.items():
        sel = f"#view [data-bind='{f}']"
        if f.endswith(("arrive", "depart")):
            set_time(page, f, v)
        elif page.evaluate("s => document.querySelector(s).tagName", sel) == "SELECT":
            page.select_option(sel, v)
        else:
            page.fill(sel, v)
    assert page.evaluate("() => window.__boxes.every(b => b.isConnected)"), "a field was rebuilt while it was being set"
    page.reload()
    for f, v in values.items():
        assert str(page.evaluate("k => RT.state.profile.cruise[k]", f.split(".")[-1])) == v, f


def test_the_plan_uses_the_new_departure_and_buffer(page):
    open_port(page, "cruise")
    set_time(page, "profile.cruise.depart", "15:00")
    page.select_option("#view [data-bind='profile.cruise.buffer']", "60")
    text = page.inner_text("#cruiseOut")
    assert "All aboard is 2:00 p.m." in text and "leaves at 3:00 p.m." in text, text[:300]


def test_a_ship_time_has_no_blank_hour(page):
    open_port(page, "cruise")
    hours = page.evaluate("[...document.querySelectorAll(\"#view [data-timebind='profile.cruise.depart'] [data-tpart=h] option\")].map(o => o.value)")
    assert hours == [str(h) for h in range(1, 13)], "a ship time cannot be cleared"
    assert page.evaluate("RT.state.profile.cruise.depart") == "17:00"
    assert "NaN" not in page.inner_text("#cruiseOut")


def test_a_port_lookup_never_rebuilds_a_time_box_being_set(page):
    import json
    page.route("https://nominatim.openstreetmap.org/**", lambda r: (__import__("time").sleep(1.0), r.fulfill(json=[{
        "display_name": "Saguenay, Quebec, Canada", "lat": "48.43", "lon": "-71.07", "address": {"city": "Saguenay", "country": "Canada", "country_code": "ca"}}],
        headers={"Access-Control-Allow-Origin": "*"})))
    page.click("#tabs [data-tab=cruise]")
    page.fill("#view [data-bind='profile.cruise.typed']", "Saguenay Quebec")
    page.click("[data-act=cruiseFind]")
    page.evaluate("window.__box = document.querySelector(\"#view [data-timebind='profile.cruise.arrive']\")")
    for _ in range(50):
        if page.evaluate("!!(RT.state.profile.cruise.place && RT.state.profile.cruise.place.q)"):
            break
        page.wait_for_timeout(100)
    assert page.evaluate("window.__box.isConnected"), "the lookup rebuilt the time box"
    set_time(page, "profile.cruise.arrive", "07:15")
    assert page.evaluate("RT.state.profile.cruise.arrive") == "07:15"
    assert "Saguenay" in page.inner_text("#cruiseOut")


def test_new_times_set_on_the_plan_step_reach_the_port_plans(page):
    open_port(page, "interview")
    set_time(page, "profile.cruise.arrive", "07:15")
    page.click("#view [data-act=findPorts]")
    for _ in range(50):
        if page.evaluate("RT.state.tab") == "destinations" and page.locator("#cruiseOut").count():
            break
        page.wait_for_timeout(100)
    assert "Off the ship about 8:00 a.m." in page.inner_text("#cruiseOut")


def test_an_emptied_date_box_shows_the_date_the_plan_uses(page):
    open_port(page, "cruise")
    page.fill("#view [data-bind='profile.cruise.date']", "2027-03-09")
    page.evaluate("""() => { const el = document.querySelector("#view [data-bind='profile.cruise.date']"); el.focus(); el.value = "";
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.blur(); }""")
    assert page.evaluate("RT.state.profile.cruise.date") == "2027-03-09"
    assert page.input_value("#view [data-bind='profile.cruise.date']") == "2027-03-09"
