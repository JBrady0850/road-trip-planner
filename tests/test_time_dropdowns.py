"""Every time in the app is set with the app's own dropdowns: hour, minutes, AM or PM.

On a tester's Android phone (home screen app) the clock picker for a time box showed only
Clear and Cancel, with no Set button, so no time could be saved. The app cannot change
that picker, so no time box opens it any more. Each dropdown saves as soon as it is
picked, and a saved time off the 5-minute steps (9:18, or 2:13 p.m. worked out by the
planner) still shows as it is."""
import json
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

APP = (Path(__file__).resolve().parents[1] / "app" / "index.html").as_uri()


@pytest.fixture()
def page():
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(**p.devices["Pixel 7"])
        pg = ctx.new_page()
        pg.set_default_timeout(5000)
        pg.route("https://**", lambda r: r.abort())
        pg.goto(APP)
        pg.evaluate("localStorage.clear()")
        pg.reload()
        yield pg
        b.close()


def saved(page):
    return page.evaluate("JSON.parse(localStorage.getItem('rtp:v1'))")


def pick(page, group, hour=None, minute=None, ap=None):
    g = f"#view [{group}]"
    if hour is not None:
        page.select_option(f"{g} [data-tpart=h]", hour)
    if minute is not None:
        page.select_option(f"{g} [data-tpart=m]", minute)
    if ap is not None:
        page.select_option(f"{g} [data-tpart=ap]", ap)


def shown(page, group):
    g = f"#view [{group}]"
    return tuple(page.input_value(f"{g} [data-tpart={k}]") for k in ("h", "m", "ap"))


def open_cruise(page):
    page.click("#tabs [data-tab=cruise]")
    page.select_option("#view [data-bind='profile.cruise.portId']", "grand-cayman")


def open_details(page):
    page.click("#tabs [data-tab=interview]")
    page.click("summary:has-text('Adjust the details')")


def open_stop(page):
    page.evaluate("""() => { RT.state.profile.home = { label: "Knoxville, TN", lat: 35.96, lon: -83.92, state: "Tennessee" };
        RT.state.trip = RT.draftTrip(RT.state.profile, RT_CATALOG.find(d => d.id === "tn-smokies"), "2027-10-15", 3, RT_CATALOG);
        RT.state.routes[RT.state.trip.days[0].date] = { legs: [{ meters: 1609, seconds: 600 }] }; }""")
    page.click("#tabs [data-tab=trip]")
    page.click("[data-act=toggleStop][data-d='0'][data-s='1']")


def test_no_time_box_opens_the_phone_clock_picker(page):
    open_cruise(page)
    assert page.locator("#view [data-timebind]").count() == 2
    assert page.locator("#view input[type=time]").count() == 0
    open_details(page)
    assert page.locator("#view [data-timebind]").count() == 2
    assert page.locator("#view input[type=time]").count() == 0
    open_stop(page)
    assert page.locator("#view [data-timetrip]").count() == 6  # arrive, depart, timed entry, opens, closes, last entry
    assert page.locator("#view input[type=time]").count() == 0


def test_ship_times_save_as_each_dropdown_is_picked(page):
    open_cruise(page)
    page.evaluate("() => { window.__groups = [...document.querySelectorAll('#view [data-timebind]')]; }")
    pick(page, "data-timebind='profile.cruise.arrive'", hour="7")
    assert saved(page)["profile"]["cruise"]["arrive"] == "07:00", "the hour saves on its own"
    pick(page, "data-timebind='profile.cruise.arrive'", minute="15")
    assert saved(page)["profile"]["cruise"]["arrive"] == "07:15"
    assert "Off the ship about 8:00 a.m." in page.inner_text("#cruiseOut")
    pick(page, "data-timebind='profile.cruise.depart'", hour="3", ap="PM")
    assert saved(page)["profile"]["cruise"]["depart"] == "15:00"
    assert "leaves at 3:00 p.m." in page.inner_text("#cruiseOut")
    assert page.evaluate("() => window.__groups.every(g => g.isConnected)"), "a time was rebuilt while it was being set"
    page.reload()
    page.click("#tabs [data-tab=cruise]")
    assert shown(page, "data-timebind='profile.cruise.arrive'") == ("7", "15", "AM")
    assert shown(page, "data-timebind='profile.cruise.depart'") == ("3", "00", "PM")


def test_the_plan_step_times_save(page):
    page.click("#tabs [data-tab=interview]")
    page.select_option("#view [data-where]", "@cruise")
    page.select_option("#view [data-bind='profile.cruise.portId']", "grand-cayman")
    pick(page, "data-timebind='profile.cruise.arrive'", hour="9", minute="30")
    assert saved(page)["profile"]["cruise"]["arrive"] == "09:30"


def test_leave_by_and_check_in_times_save(page):
    open_details(page)
    pick(page, "data-timebind='profile.rules.startTime'", hour="9", minute="45")
    assert saved(page)["profile"]["rules"]["startTime"] == "09:45"
    pick(page, "data-timebind='profile.rules.checkinTarget'", hour="4", minute="00", ap="PM")
    assert saved(page)["profile"]["rules"]["checkinTarget"] == "16:00"
    page.reload()
    open_details(page)
    assert shown(page, "data-timebind='profile.rules.startTime'") == ("9", "45", "AM")


def test_stop_times_save_and_can_be_cleared(page):
    open_stop(page)
    day = page.evaluate("RT.state.trip.days[0].date")
    grp = "data-timetrip='days.0.stops.1.timed_entry'"
    pick(page, grp, hour="10", minute="30", ap="AM")
    t = saved(page)["trip"]["days"][0]["stops"][1]
    assert t["timed_entry"] == "10:30"
    assert day not in saved(page)["routes"], "the day's drive times are worked out again"
    pick(page, grp, hour="")
    assert saved(page)["trip"]["days"][0]["stops"][1]["timed_entry"] == "", "the blank hour clears the time"
    pick(page, "data-timetrip='days.0.stops.1.depart'", ap="PM")
    assert saved(page)["trip"]["days"][0]["stops"][1]["depart"].split(":")[0] in {str(h) for h in range(12, 24)}


def test_times_off_the_five_minute_steps_still_show(page):
    page.evaluate("""() => { RT.state.profile.cruise.arrive = "09:18"; RT.state.profile.cruise.portId = "grand-cayman"; }""")
    page.click("#tabs [data-tab=cruise]")
    assert shown(page, "data-timebind='profile.cruise.arrive'") == ("9", "18", "AM")
    pick(page, "data-timebind='profile.cruise.arrive'", ap="PM")
    assert saved(page)["profile"]["cruise"]["arrive"] == "21:18", "the minutes are kept"
    open_stop(page)
    page.evaluate("() => { RT.state.trip.days[0].stops[1].arrive = '14:13'; }")
    page.click("#tabs [data-tab=cruise]")
    page.click("#tabs [data-tab=trip]")
    assert shown(page, "data-timetrip='days.0.stops.1.arrive'") == ("2", "13", "PM")


def test_noon_and_midnight(page):
    open_cruise(page)
    pick(page, "data-timebind='profile.cruise.arrive'", hour="12", minute="05", ap="AM")
    assert saved(page)["profile"]["cruise"]["arrive"] == "00:05"
    pick(page, "data-timebind='profile.cruise.arrive'", ap="PM")
    assert saved(page)["profile"]["cruise"]["arrive"] == "12:05"


@pytest.mark.parametrize("size", [(412, 915), (360, 740), (800, 1280)])
def test_the_dropdowns_fit_without_sideways_scrolling(page, size):
    page.set_viewport_size({"width": size[0], "height": size[1]})
    open_cruise(page)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.locator("#view .tsel").count() == 2
    assert page.evaluate(FITS) == []
    open_stop(page)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate(FITS) == [], "a time field spills out of its box or covers another field"


# Every time field stays inside its card, its three dropdowns stay inside the field, and
# no two fields next to each other overlap (the page width alone missed a stop editor
# whose Arrive and Depart dropdowns covered each other on a phone).
FITS = """() => { const bad = [], r = e => e.getBoundingClientRect();
  document.querySelectorAll("#view .tsel").forEach(g => { const f = g.closest(".field"), c = r(g.closest(".card")), fr = r(f);
    if (fr.right > c.right + 1 || fr.left < c.left - 1) bad.push(["card", g.getAttribute("aria-label")]);
    g.querySelectorAll("select").forEach(x => { const xr = r(x); if (xr.right > fr.right + 1 || xr.width < 56) bad.push(["field", g.getAttribute("aria-label"), xr.width]); });
    [...f.parentElement.children].filter(o => o !== f && o.classList.contains("field")).forEach(o => { const orr = r(o);
      if (orr.left < fr.right - 1 && orr.right > fr.left + 1 && orr.top < fr.bottom - 1 && orr.bottom > fr.top + 1) bad.push(["overlap", g.getAttribute("aria-label")]); }); });
  return bad; }"""


# On v0.8.5 the phone picker's only button was Clear, which saved an empty Usual start
# time or Preferred check-in time (those boxes had no empty-value guard). A required time
# that is empty or out of range goes back to its default when the app opens or a backup
# or trip file is read, so no blank hour shows and the planner never starts at midnight.
def test_an_empty_saved_required_time_goes_back_to_its_default(page):
    page.evaluate("""localStorage.setItem('rtp:v1', JSON.stringify({ profile: {
        rules: { pace: "relaxed", startTime: "", checkinTarget: "" }, cruise: { arrive: "", depart: "25:70", portId: "grand-cayman" } } }))""")
    page.reload()
    assert page.evaluate("[RT.state.profile.rules.startTime, RT.state.profile.rules.checkinTarget]") == ["09:00", "14:00"], "the pace's own times"
    assert page.evaluate("[RT.state.profile.cruise.arrive, RT.state.profile.cruise.depart]") == ["08:00", "17:00"]
    open_details(page)
    for k in ("startTime", "checkinTarget"):
        hours = page.evaluate("k => [...document.querySelectorAll(`#view [data-timebind='profile.rules.${k}'] [data-tpart=h] option`)].map(o => o.value)", k)
        assert "" not in hours, k
    assert shown(page, "data-timebind='profile.rules.startTime'") == ("9", "00", "AM")
    depart = page.evaluate("""() => { RT.state.profile.home = { label: "Knoxville, TN", lat: 35.96, lon: -83.92, state: "Tennessee" };
        return RT.draftTrip(RT.state.profile, RT_CATALOG.find(d => d.id === "tn-smokies"), "2027-10-15", 3, RT_CATALOG).days[0].stops[0].depart; }""")
    assert depart == "09:00"


def test_a_backup_with_an_empty_time_is_repaired_when_restored(page):
    backup = {"format": "road-trip-planner-backup/1", "profile": {"rules": {"startTime": "", "checkinTarget": "16:30"}, "cruise": {"arrive": "07:00", "depart": ""}},
              "trip": None, "routes": {}}
    page.click("#tabs [data-tab=settings]")
    page.set_input_files("[data-act=restore]", files=[{"name": "backup.json", "mimeType": "application/json", "buffer": json.dumps(backup).encode()}])
    for _ in range(50):
        if page.evaluate("RT.state.profile.rules.checkinTarget") == "16:30":
            break
        page.wait_for_timeout(100)
    assert page.evaluate("[RT.state.profile.rules.startTime, RT.state.profile.rules.checkinTarget]") == ["08:30", "16:30"]
    assert page.evaluate("[RT.state.profile.cruise.arrive, RT.state.profile.cruise.depart]") == ["07:00", "17:00"]


def test_a_required_time_never_saves_blank(page):
    open_cruise(page)
    page.evaluate("""() => { const h = document.querySelector("#view [data-timebind='profile.cruise.arrive'] [data-tpart=h]");
        h.add(new Option("--", "")); h.value = ""; h.dispatchEvent(new Event('change', { bubbles: true })); }""")
    assert page.evaluate("RT.state.profile.cruise.arrive") == "08:00"
    assert saved(page)["profile"]["cruise"]["arrive"] == "08:00"
