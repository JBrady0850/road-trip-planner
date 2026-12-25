"""Booking deadlines: real tick boxes, book-by and cancel-by dates, a plan check for a timed
entry with neither, and reminders in the calendar file."""
import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

from roadtrip import check, export, trip as trip_mod
from datetime import datetime, timezone

APP = (Path(__file__).resolve().parents[1] / "app" / "index.html").as_uri()
NOW = "2027-10-01T16:00:00Z"  # noon Eastern, two weeks before the trip


@pytest.fixture()
def page():
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(**p.devices["Pixel 7"], timezone_id="America/New_York", accept_downloads=True)
        pg = ctx.new_page()
        pg.set_default_timeout(5000)
        pg.route("https://**", lambda r: r.abort())
        pg.clock.set_fixed_time(NOW)
        pg.goto(APP)
        pg.evaluate("localStorage.clear()")
        pg.reload()
        pg.evaluate("""() => { RT.state.profile.home = { label: "Knoxville, TN", lat: 35.96, lon: -83.92, state: "Tennessee" };
            const t = RT.state.trip = RT.draftTrip(RT.state.profile, RT_CATALOG.find(d => d.id === "tn-smokies"), "2027-10-15", 3, RT_CATALOG);
            t.days[1].stops[1].timed_entry = "10:30"; }""")
        yield pg
        b.close()


ROW = "#view [data-book='1.1']"


def saved(page):
    return page.evaluate("JSON.parse(localStorage.getItem('rtp:v1')).trip.days[1].stops[1]")


def warnings(page):
    page.click("#tabs [data-tab=trip]")
    page.evaluate("document.querySelector('[data-act=check]').click()")
    return page.evaluate("RT.state.findings.filter(f => f.check === 'booking')")


def set_date(page, group, month, day):
    page.select_option(f"{ROW} [data-datebook={group}] [data-dpart=m]", month)
    page.select_option(f"{ROW} [data-datebook={group}] [data-dpart=d]", day)


def open_dates(page):
    page.click("#tabs [data-tab=budget]")
    page.click(f"{ROW} summary")


def test_a_tick_survives_a_reload_a_backup_and_a_trip_file(page, tmp_path):
    open_dates(page)
    page.check(f"{ROW} input[type=checkbox]")
    assert saved(page)["booked"] is True, "each tick saves at once"
    set_date(page, "book_by", "2027-10", "05")
    page.reload()
    page.click("#tabs [data-tab=budget]")
    assert page.is_checked(f"{ROW} input[type=checkbox]")
    files = {}
    for tab, act in (("trip", "saveTrip"), ("settings", "backup")):
        page.click(f"#tabs [data-tab={tab}]")
        with page.expect_download() as d:
            page.click(f"[data-act={act}]")
        files[act] = tmp_path / f"{act}.json"
        d.value.save_as(files[act])
    for act, picker in (("saveTrip", "loadTrip"), ("backup", "restore")):
        page.evaluate("localStorage.clear()")
        page.evaluate("RT.state.trip = null")
        page.click("#tabs [data-tab=trip]" if act == "saveTrip" else "#tabs [data-tab=settings]")
        page.set_input_files(f"input[data-act={picker}]", files[act])
        page.wait_for_selector("#view .dayhead")
        s = saved(page)
        assert s["booked"] is True and s["book_by"] == "2027-10-05", act
    s = trip_mod.load(files["saveTrip"]).days[1].stops[1]
    assert s.booked and s.book_by.isoformat() == "2027-10-05"


def test_an_unbooked_timed_entry_without_a_date_warns_once_until_it_is_ticked(page):
    w = warnings(page)
    assert len(w) == 1 and w[0]["level"] == "WARN" and w[0]["subject"] == saved(page)["name"]
    page.click(".finding:has-text('booking') [data-act=go]")  # the way to the list is on the warning itself
    page.check(f"{ROW} input[type=checkbox]")
    page.click("#tabs [data-tab=trip]")
    assert page.locator(".finding:has-text('booking')").count() == 0, "cleared without Check plan"
    page.click("#tabs [data-tab=budget]")
    page.uncheck(f"{ROW} input[type=checkbox]")
    page.click(f"{ROW} summary")
    set_date(page, "book_by", "2027-10", "09")
    assert warnings(page) == [], "a book-by date clears it too"


def test_ticking_keeps_the_measured_drive_times(page):
    page.evaluate("RT.state.routes[RT.state.trip.days[1].date] = { legs: [] }")
    page.click("#tabs [data-tab=budget]")
    page.check(f"{ROW} input[type=checkbox]")
    assert page.evaluate("!!RT.state.routes[RT.state.trip.days[1].date]")


def items(page, *stops):
    """The booking list for one day of timed entries with these booking fields."""
    return page.evaluate("""([list, now]) => { const at = { lat: 35.9, lon: -83.9, address: "A", type: "Stop" };
        const t = { name: "T", days: [{ date: "2027-10-15", title: "D", tz: "America/New_York", stops: [{ ...at, name: "Home", type: "Home", depart: "08:00" },
            ...list.map((x, i) => ({ ...at, name: "S" + i, timed_entry: "10:00", arrive: "09:00", ...x })), { ...at, name: "Home", type: "Home" }] }] };
        return RT.bookingItems(t, new Date(now)).map(x => ({ name: x.s.name, state: x.state, label: x.label, cancel: x.cancelText })); }""", [list(stops), NOW])


def test_the_list_runs_by_nearest_date_with_plain_labels(page):
    r = items(page, {}, {"booked": True}, {"book_by": "2027-10-13"}, {"book_by": "2027-10-04"}, {"book_by": "2027-09-28"}, {"book_by": "2027-10-01"},
              {"booked": True, "cancel_by": "2027-10-03T18:00"}, {"book_by": "2027-10-08"}, {"book_by": "2027-10-09"})
    assert [x["name"] for x in r] == ["S4", "S5", "S6", "S3", "S7", "S8", "S2", "S0", "S1"]
    by = {x["name"]: x for x in r}
    assert by["S4"]["label"] == "Overdue" and by["S5"]["label"] == "Due today" and by["S3"]["label"] == "Due in 3 days"
    assert by["S7"]["state"] == "soon" and by["S8"]["state"] == "open"
    assert by["S6"]["label"] == by["S1"]["label"] == "Booked" and "Oct 3" in by["S6"]["cancel"] and "6:00 p.m." in by["S6"]["cancel"]


def test_a_booked_item_is_never_overdue(page):
    assert items(page, {"booked": True, "book_by": "2027-09-01"})[0]["label"] == "Booked"


def test_a_past_cancellation_time_is_hidden_and_not_overdue(page):
    r = items(page, {"cancel_by": "2027-10-01T11:59"}, {"cancel_by": "2027-10-01T12:01"}, {"cancel_by": "2027-09-30"}, {"cancel_by": "2027-10-01"})
    by = {x["name"]: x for x in r}
    assert by["S0"]["cancel"] == by["S2"]["cancel"] == "" and by["S0"]["state"] != "overdue" and by["S2"]["state"] != "overdue"
    assert by["S1"]["cancel"] and by["S3"]["cancel"], "a date without a time lasts to the end of that day"


def test_one_stop_is_listed_once(page):
    n = page.evaluate("""() => { const t = RT.state.trip, d = t.days[1], e = d.stops[d.stops.length - 1]; Object.assign(e, { type: "Campground", checkin: true, booking_url: "https://camp.example/" });
        t.days[2].stops[0] = { ...t.days[2].stops[0], ...JSON.parse(JSON.stringify(e)) }; return RT.bookingItems(t).filter(x => x.s.type === "Campground").length; }""")
    assert n == 1


def test_dates_save_and_clear_with_the_apps_own_controls(page):
    open_dates(page)
    assert page.locator("#view input[type=date], #view input[type=time]").count() == 0
    page.evaluate("window.__row = document.querySelector(\"#view [data-book='1.1']\")")
    page.select_option(f"{ROW} [data-datebook=cancel_by] [data-tpart=h]", "6")  # the time first: nothing is lost
    page.select_option(f"{ROW} [data-datebook=cancel_by] [data-tpart=ap]", "PM")
    assert "cancel_by" not in saved(page)
    set_date(page, "cancel_by", "2027-10", "12")
    assert saved(page)["cancel_by"] == "2027-10-12T18:00"
    page.select_option(f"{ROW} [data-datebook=cancel_by] [data-tpart=h]", "")
    assert saved(page)["cancel_by"] == "2027-10-12"
    set_date(page, "book_by", "2027-10", "05")
    assert saved(page)["book_by"] == "2027-10-05"
    assert "Due in 4 days" in page.inner_text(ROW), "the label follows without leaving the page"
    page.select_option(f"{ROW} [data-datebook=book_by] [data-dpart=m]", "")
    assert "book_by" not in saved(page) and "Due" not in page.inner_text(f"{ROW} .booktag")
    assert page.evaluate("window.__row.isConnected"), "the row was rebuilt while it was being set"


def test_a_day_the_month_does_not_have_moves_to_its_last_day(page):
    page.evaluate("() => { const t = RT.state.trip; t.days[1].stops[1].book_by = '2027-10-31'; t.days.forEach((d, i) => d.date = '2027-11-1' + i); }")
    open_dates(page)
    page.select_option(f"{ROW} [data-datebook=book_by] [data-dpart=m]", "2027-11")
    assert saved(page)["book_by"] == "2027-11-30" and page.input_value(f"{ROW} [data-datebook=book_by] [data-dpart=d]") == "30"


@pytest.mark.parametrize("w,h", [(412, 839), (360, 740), (834, 1194), (1280, 900)])
def test_boxes_are_44_pixels_and_nothing_overlaps(page, w, h):
    page.set_viewport_size({"width": w, "height": h})
    page.evaluate("RT.state.profile.interests.push('fishing')")
    page.evaluate("Object.assign(RT.state.trip.days[1].stops[1], { name: 'A very long place name that wraps on a phone screen, with an annex', book_by: '2027-10-05', cancel_by: '2027-10-12T18:00' })")
    page.click("#tabs [data-tab=budget]")
    page.evaluate("document.querySelectorAll('.booklist details').forEach(d => d.open = true)")
    r = page.evaluate("""() => { const box = e => e.getBoundingClientRect(), bad = [];
        document.querySelectorAll(".booklist input[type=checkbox]").forEach(e => { const b = box(e); if (b.height < 44 || b.width < 44) bad.push("small box " + b.height); });
        document.querySelectorAll(".booklist li").forEach(li => { const L = box(li), els = [...li.querySelectorAll("select, input, .booklink, .booktag, summary")].map(e => [e, box(e)]).filter(([, b]) => b.width);
          els.forEach(([e, b], i) => { if (b.left < L.left - 1 || b.right > L.right + 1) bad.push("outside its row: " + e.outerHTML.slice(0, 80));
            els.slice(i + 1).forEach(([f, c]) => { if (b.left < c.right - 1 && c.left < b.right - 1 && b.top < c.bottom - 1 && c.top < b.bottom - 1) bad.push("overlap: " + e.outerHTML.slice(0, 60) + " / " + f.outerHTML.slice(0, 60)); }); }); });
        return { bad, boxes: document.querySelectorAll(".booklist input[type=checkbox]").length, wide: document.documentElement.scrollWidth - innerWidth }; }""")
    assert r["bad"] == [] and r["wide"] <= 0 and r["boxes"] >= 4


def test_no_box_character_is_left_and_the_fishing_box_ticks(page):
    page.evaluate("RT.state.profile.interests.push('fishing')")
    page.click("#tabs [data-tab=budget]")
    assert "☐" not in page.inner_text("#view")
    page.check("#view [data-license]")
    page.reload()
    page.click("#tabs [data-tab=budget]")
    assert page.is_checked("#view [data-license]")


def alarms(cal):
    return [b for b in cal.split("BEGIN:VEVENT")[1:] if "BEGIN:VALARM" in b]


def test_open_deadlines_are_in_the_calendar_with_a_reminder(page, tmp_path):
    page.evaluate("""() => { const d = RT.state.trip.days; Object.assign(d[1].stops[1], { book_by: "2027-10-05", cancel_by: "2027-10-12T18:00" });
        const h = d[0].stops[d[0].stops.length - 1]; Object.assign(h, { booked: true, book_by: "2027-10-04", cancel_by: "2027-09-30T18:00" });
        Object.assign(d[1].stops[2], { timed_entry: "12:00", book_by: "2027-09-01" }); }""")
    cal = page.evaluate("RT.ics(RT.state.trip)")
    al = alarms(cal)
    assert len(al) == 2, "booked, past, and overdue dates stay out"
    assert "SUMMARY:Book by today: " in al[0] and "DTSTART:20271005T130000Z" in al[0]
    assert "SUMMARY:Free cancellation ends: " in al[1] and "DTSTART:20271012T220000Z" in al[1]
    assert all("ACTION:DISPLAY" in a and "TRIGGER:-P1D" in a and "DESCRIPTION:" in a for a in al)
    ids = re.findall(r"^UID:(.+?)\r?$", cal, re.M)
    assert len(ids) == len(set(ids))
    p = tmp_path / "t.json"
    p.write_text(page.evaluate("RT.tripJson(RT.state.trip, RT.state.profile)"), encoding="utf-8")
    cli = export.ics(trip_mod.load(p), now=datetime(2027, 10, 1, 16, tzinfo=timezone.utc))
    key = lambda a: re.findall(r"^(?:UID|DTSTART|DTEND|SUMMARY|TRIGGER):.*?(?=\r?$)", a, re.M)
    assert [key(a) for a in alarms(cli)] == [key(a) for a in al], "both versions write the same reminders"


def test_a_deadline_less_than_a_day_away_still_reminds(page):
    page.evaluate("RT.state.trip.days[1].stops[1].book_by = '2027-10-02'")
    assert "TRIGGER:-PT1H" in alarms(page.evaluate("RT.ics(RT.state.trip)"))[0]


def test_the_command_line_check_warns_the_same_way(page, tmp_path):
    p = tmp_path / "t.json"
    def found():
        p.write_text(page.evaluate("RT.tripJson(RT.state.trip, RT.state.profile)"), encoding="utf-8")
        return [f for f in check.check_trip(trip_mod.load(p)) if f.check == "booking"]
    assert len(found()) == 1 and found()[0].level == "WARN"
    page.evaluate("RT.state.trip.days[1].stops[1].booked = true")
    assert found() == []


def test_an_ai_answer_never_marks_a_stop_booked_or_sets_its_dates(page):
    r = page.evaluate("""async () => { const t = RT.state.trip, p = RT.state.profile; p.aiKey = "k";
        const h = t.days[0].stops[t.days[0].stops.length - 1]; Object.assign(h, { booked: true, cancel_by: "2027-10-12T18:00" });
        const lie = s => ({ ...s, booked: true, book_by: "2027-10-02", cancel_by: "2027-10-03", id: "ai-made-this-id" });
        const days = JSON.parse(JSON.stringify(t.days)).map(d => ({ ...d, stops: d.stops.map(lie) }));
        days[2].stops.splice(1, 0, lie(days[0].stops[days[0].stops.length - 1])); // the booked hotel again, on another day
        days[2].stops.splice(1, 0, lie({ name: "Brand new", address: "B", lat: 35.7, lon: -83.5 }));
        RT.services.aiText = async () => JSON.stringify({ name: "x", states: ["TN"], days });
        const flat = x => x.days.flatMap((d, i) => d.stops.map(s => [i, s.name, s.booked, s.book_by, s.cancel_by, s.id]));
        return { fix: flat(await RT.services.aiFix(p, t, [], {})), draft: flat(await RT.services.aiDraft(p, null, "2027-10-15", 3, "")), hotel: h.id }; }""")
    assert all(x[2] is None and x[3] is None and x[4] is None for x in r["draft"])
    kept = [x for x in r["fix"] if x[2] or x[3] or x[4]]
    assert len(kept) == 1 and kept[0][0] == 0 and kept[0][5] == r["hotel"], "the traveler's own booking stays on its own night"
    ids = [x[5] for x in r["fix"]]
    assert len(set(ids)) == len(ids) and "ai-made-this-id" not in ids + [x[5] for x in r["draft"]]


def test_a_booking_warning_is_not_sent_to_the_ai(page):
    page.evaluate("() => { RT.state.profile.aiKey = 'k'; RT.services.aiFix = async (p, t, f) => { window.__sent = f.map(x => x.check); throw new Error('stop'); }; RT.state.trip.days[0].stops[0].arrive = '09:00'; RT.state.trip.days[0].stops[0].depart = '08:00'; }")
    assert len(warnings(page)) == 1
    page.click("[data-act=aiFix]")
    page.wait_for_function("window.__sent")
    sent = page.evaluate("window.__sent")
    assert "order" in sent and "booking" not in sent


def test_booking_values_a_file_cannot_have_are_dropped(page):
    s = page.evaluate("""() => { const t = RT.state.trip, s = t.days[1].stops[1]; Object.assign(s, { booked: "yes", book_by: "2027-02-31", cancel_by: "<b>soon</b>" }); RT.tidyStops(t); return s; }""")
    assert "booked" not in s and "book_by" not in s and "cancel_by" not in s


def test_a_copied_night_is_not_booked(page):
    page.evaluate("() => { const d = RT.state.trip.days; Object.assign(d[d.length - 1].stops.slice(-1)[0], { booked: true, cancel_by: '2027-10-12' }); }")
    page.click("#tabs [data-tab=trip]")
    page.click("[data-act=addDay]")
    assert page.evaluate("RT.state.trip.days.slice(-1)[0].stops.every(s => !s.booked && !s.cancel_by)")


def test_setting_a_timed_entry_on_the_itinerary_warns_as_soon_as_the_stop_is_closed(page):
    page.evaluate("RT.state.trip.days[1].stops[1].timed_entry = ''")
    page.click("#tabs [data-tab=trip]")
    page.click("[data-act=toggleStop][data-d='1'][data-s='1']")
    page.select_option("[data-timetrip='days.1.stops.1.timed_entry'] [data-tpart=h]", "11")
    page.click("[data-act=toggleStop][data-d='1'][data-s='1']")
    assert page.locator(".finding:has-text('booking')").count() == 1
