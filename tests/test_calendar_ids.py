"""The calendar file keeps one permanent ID for each stop, so an app that matches events by
ID can update them on a second import. Times are written in UTC."""
import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

from roadtrip import export, trip as trip_mod

APP = (Path(__file__).resolve().parents[1] / "app" / "index.html").as_uri()
HOME = '{ label: "Knoxville, TN", lat: 35.96, lon: -83.92, state: "Tennessee" }'


@pytest.fixture()
def page():
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page()
        pg.set_default_timeout(5000)
        pg.route("https://**", lambda r: r.abort())
        pg.goto(APP)
        pg.evaluate("localStorage.clear()")
        pg.reload()
        yield pg
        b.close()


def draft(page, start="2027-10-15"):
    page.evaluate("""start => { RT.state.profile.home = %s;
        RT.state.trip = RT.draftTrip(RT.state.profile, RT_CATALOG.find(d => d.id === "tn-smokies"), start, 3, RT_CATALOG); }""" % HOME, start)
    page.click("#tabs [data-tab=trip]")


def events(cal):
    """{summary: [event as a dict]} in file order."""
    out = {}
    for block in cal.split("BEGIN:VEVENT")[1:]:
        ev = dict(line.split(":", 1) for line in block.split("BEGIN:VALARM")[0].split("END:VEVENT")[0].strip().splitlines())
        out.setdefault(ev["SUMMARY"], []).append(ev)
    return out


def uids(cal):
    return re.findall(r"^UID:(.+?)\r?$", cal, re.M)


def two_stops(date, tz, arrive, depart="", extra=None):
    return {"name": "T", "states": [], "days": [{"date": date, "title": "D", "tz": tz, "stops": [
        {"name": "Home", "address": "Knoxville, TN", "lat": 35.96, "lon": -83.92, "type": "Home", "arrive": "", "depart": "08:00"},
        {"name": "Museum", "address": "1 Main St", "lat": 35.9, "lon": -83.9, "type": "Stop", "arrive": arrive, "depart": depart, **(extra or {})}]}]}


def test_moving_adding_and_removing_stops_keeps_every_other_id(page):
    draft(page)
    before = events(page.evaluate("RT.ics(RT.state.trip)"))
    r = page.evaluate("""() => { const t = RT.state.trip, d = t.days.find(x => x.stops.length > 3), gone = d.stops[2].name;
        [d.stops[1], d.stops[2]] = [d.stops[2], d.stops[1]]; d.stops.splice(1, 1);
        t.days[0].stops.splice(1, 0, RT.mkStop("New place", "2 Side St", 35.8, -83.7, { arrive: "10:00" })); return { gone, cal: RT.ics(t) }; }""")
    after = events(r["cal"])
    assert "New place" in after and r["gone"] not in after
    for name, evs in after.items():
        if name != "New place":
            assert [e["UID"] for e in evs] == [e["UID"] for e in before[name]], name


def test_no_two_events_share_an_id_even_after_add_a_day(page):
    draft(page)
    page.click("[data-act=addDay]")
    page.evaluate("() => { const d = RT.state.trip.days, x = d[d.length - 1].stops; x[1].arrive = '15:00'; }")
    ids = uids(page.evaluate("RT.ics(RT.state.trip)"))
    assert len(ids) == len(set(ids)) > 3
    stops = page.evaluate("RT.state.trip.days.flatMap(d => d.stops.map(s => s.id))")
    assert all(stops) and len(stops) == len(set(stops)), "a copied stop has its own id"


def test_the_continuity_fix_gives_the_copied_stop_its_own_id(page):
    draft(page)
    ids = page.evaluate("""() => { const t = RT.state.trip; t.days[1].stops[0].address = "Elsewhere, TN";
        const f = RT.checkTrip(t, RT.state.profile, {}).find(x => x.check === "continuity"); if (!RT.quickFix(t, f, RT.state.profile, {})) return [];
        return t.days.flatMap(d => d.stops.map(s => s.id)); }""")
    assert len(ids) > 3 and all(ids) and len(ids) == len(set(ids))


def test_a_trip_saved_by_v086_gets_ids_and_keeps_them_after_a_reload(page):
    draft(page)
    page.evaluate("""() => { const s = JSON.parse(localStorage.getItem("rtp:v1")); s.trip.days.forEach(d => d.stops.forEach(x => { delete x.id; })); localStorage.setItem("rtp:v1", JSON.stringify(s)); }""")
    page.reload()
    first = uids(page.evaluate("RT.ics(RT.state.trip)"))
    page.reload()
    assert uids(page.evaluate("RT.ics(RT.state.trip)")) == first
    assert len(first) == len(set(first)) > 3 and not any(re.match(r"\d{4}-\d\d-\d\d-", u) for u in first)


def test_a_repeated_or_unusable_id_in_a_file_is_replaced(page):
    t = two_stops("2027-07-01", "America/New_York", "09:00", extra={"id": "bad\r\nid"})
    t["days"][0]["stops"].append({**t["days"][0]["stops"][1], "name": "B", "id": "abcdef123456"})
    t["days"][0]["stops"].append({**t["days"][0]["stops"][1], "name": "C", "id": "abcdef123456"})
    ids = uids(page.evaluate("t => RT.ics(t)", t))
    assert len(set(ids)) == 3 and "abcdef123456@road-trip-planner" in ids and not any("bad" in i for i in ids)


@pytest.mark.parametrize("date,tz,want", [
    ("2027-07-01", "America/New_York", "20270701T130000Z"), ("2027-01-15", "America/New_York", "20270115T140000Z"),
    ("2027-03-14", "America/New_York", "20270314T130000Z"), ("2027-11-07", "America/New_York", "20271107T140000Z"),
    ("2027-07-01", "America/Phoenix", "20270701T160000Z"), ("2027-07-01", "Pacific/Honolulu", "20270701T190000Z")])
def test_nine_in_the_morning_is_written_in_utc_in_both_versions(page, tmp_path, date, tz, want):
    t = two_stops(date, tz, "09:00", "10:30")
    ev = events(page.evaluate("t => RT.ics(t)", t))["Museum"][0]
    assert ev["DTSTART"] == want and ev["DTEND"].endswith("3000Z")
    p = tmp_path / "t.json"
    p.write_text(json.dumps({"format": "road-trip-planner/1", "trip": t, "rules": {}}), encoding="utf-8")
    assert events(export.ics(trip_mod.load(p)))["Museum"][0]["DTSTART"] == want


def test_an_unknown_time_zone_keeps_the_local_clock_time(page):
    t = two_stops("2027-07-01", "", "09:00")
    for s in t["days"][0]["stops"]:
        s["lat"], s["lon"] = 20.5, -87.0  # Cozumel, outside the app's zone map
    assert events(page.evaluate("t => RT.ics(t)", t))["Museum"][0]["DTSTART"] == "20270701T090000"
    t["days"][0]["tz"] = "Not/AZone"
    assert events(page.evaluate("t => RT.ics(t)", t))["Museum"][0]["DTSTART"] == "20270701T090000"


def test_a_later_export_has_a_higher_sequence(page):
    t = two_stops("2027-07-01", "America/New_York", "09:00")
    a, b = page.evaluate("t => [RT.ics(t, '', new Date('2027-01-01T00:00:00Z')), RT.ics(t, '', new Date('2027-01-01T00:00:05Z'))]", t)
    a, b = events(a)["Museum"][0], events(b)["Museum"][0]
    assert 0 < int(a["SEQUENCE"]) < int(b["SEQUENCE"]) < 2**31
    assert b["LAST-MODIFIED"] == b["DTSTAMP"] == "20270101T000005Z"


def test_the_command_line_uses_the_same_ids_as_the_app(page, tmp_path):
    draft(page)
    p = tmp_path / "t.json"
    p.write_text(page.evaluate("RT.tripJson(RT.state.trip, RT.state.profile)"), encoding="utf-8")
    cal = export.ics(trip_mod.load(p))
    assert uids(cal) == uids(page.evaluate("RT.ics(RT.state.trip)"))
    assert "SEQUENCE:" in cal and "LAST-MODIFIED:" in cal


def test_the_command_line_gives_a_file_without_ids_steady_ones(tmp_path):
    raw = {"trip": {"name": "T"}, "days": [two_stops("2027-07-01", "America/New_York", "09:00")["days"][0], two_stops("2027-07-02", "America/New_York", "09:00")["days"][0]]}
    raw["days"][0]["stops"].insert(1, {"name": "Cafe", "address": "3 Main St", "arrive": "08:30"})
    p = tmp_path / "t.json"
    p.write_text(json.dumps(raw), encoding="utf-8")
    first = events(export.ics(trip_mod.load(p)))
    st = raw["days"][0]["stops"]
    st[1], st[2] = st[2], st[1]
    p.write_text(json.dumps(raw), encoding="utf-8")
    second = events(export.ics(trip_mod.load(p)))
    assert first["Cafe"][0]["UID"] == second["Cafe"][0]["UID"]
    assert [e["UID"] for e in first["Museum"]] == [e["UID"] for e in second["Museum"]]
    assert len({e["UID"] for v in second.values() for e in v}) == 3


def ai_fix(page, change):
    """Run Fix with AI with an answer built from the current trip by the JavaScript `change`."""
    return page.evaluate("""async change => { const t = RT.state.trip, days = JSON.parse(JSON.stringify(t.days)); (new Function("days", change))(days);
        const answer = { name: t.name, states: t.states, days: days.map(d => ({ ...d, stops: d.stops.map(s => ({ ...s, id: "ai-made-this-id", booked: true, book_by: "2027-01-01", cancel_by: "2027-01-02" })) })) };
        RT.services.aiText = async () => JSON.stringify(answer); RT.state.profile.aiKey = "k";
        return await RT.services.aiFix(RT.state.profile, t, [], {}); }""", change)


def test_fix_with_ai_keeps_each_id_when_a_day_gets_shorter(page):
    draft(page)
    old = page.evaluate("RT.state.trip.days.map(d => d.stops.map(s => s.id))")
    new = ai_fix(page, "const d = days.find(x => x.stops.length > 3); d.stops.splice(1, 1);")
    i = next(k for k, d in enumerate(old) if len(d) > 3)
    assert [s["id"] for s in new["days"][i]["stops"]] == [old[i][0]] + old[i][2:], "the night's hotel keeps its own id, not the morning's"


def test_let_the_app_schedule_it_keeps_the_ids_of_places_it_keeps(page):
    draft(page)
    r = page.evaluate("""() => { const t = RT.state.trip, ids = x => Object.fromEntries(x.days.flatMap(d => d.stops.slice(1, -1)).map(s => [s.name, s.id]));
        return [ids(t), ids(RT.scheduleTrip(RT.state.profile, RT_CATALOG, t))]; }""")
    both = set(r[0]) & set(r[1])
    assert both and all(r[0][n] and r[0][n] == r[1][n] for n in both)
