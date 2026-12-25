# Roadmap

Planned for later versions, in suggested order:

1. **Road closures and work zones:** read state Work Zone Data Exchange (WZDx) feeds
   from the USDOT feed registry and NPS alerts (free NPS API key) and flag closures on
   a planned route, beside the road notes you can add by hand since v0.9.0. Coverage varies by state.
2. **Fuel prices:** weekly regional retail gasoline prices from the EIA open data API
   (free key) instead of a typed price.
3. **GPX export** for offline navigation apps.
4. **Scheduled reminder emails** (the calendar file has carried reminders for booking
   deadlines since v0.8.7): a GitHub Actions workflow that emails a pre-trip reminder
   48 hours before departure and a morning brief each trip day, with credentials in
   GitHub Secrets.
5. **Claude skill package:** the master prompt and engine packaged as a Claude skill
   so an assistant can run the interview, the checks, and the exports.
6. **More port parking prices** for the Cruise Cost page: Galveston, New Orleans, and
   other home ports, each after its port page is read.
7. More catalog destinations and community contributions (see CATALOG.md). The
   thinnest entries were deepened in October 2026; six to eight stops per entry is
   the target.
