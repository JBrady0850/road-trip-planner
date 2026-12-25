/* Prices for the Cruise Cost page. `read` is the day the source was read; prices change, so
   the page shows that date beside each one. A port or line that is not here has no sourced
   price: the traveler types one, and the page never guesses.
   ports: parking at a home port. perDay in dollars; byLine: lines with their own garage price;
   flatFee: charged once; estimateFor: lines whose own garage sets another price.
   gratuity: dollars a person a day in the lowest stateroom tier; included: part of the fare;
   confirm: thin sourcing, so the page says to confirm it; site: the line's own site.
   rental, tollsPerWay, hotelNight: planning values, not quotes. */
window.RT_CRUISE_COSTS = {
  ports: {
    "fort-lauderdale": { perDay: 25, source: "porteverglades.net", read: "2026-12-25" },
    "miami": { perDay: 28, byLine: { "Norwegian": 35 }, estimateFor: ["Royal Caribbean"], note: "The garage at Terminal AA charges $35 a day.", source: "PortMiami parking page", read: "2026-12-25" },
    "port-canaveral": { perDay: 20, note: "Tax is extra; the port's page does not show the rate.", source: "portcanaveral.com", read: "2026-12-25" },
    "tampa": { perDay: 18, flatFee: 9.99, note: "Sources disagree: cruisehive.com says $15 a day. The higher price is used.", source: "cruzely.com", read: "2026-12-25" },
    "jacksonville": { perDay: 17, note: "Tax included.", source: "jaxport.com", read: "2026-12-25" }
  },
  gratuity: {
    "Azamara": { rate: 0, included: true, site: "https://www.azamara.com/", source: "thepointsguy.com, travelmarketreport.com, explorajourneys.com, eatsleepcruise.com, seadream.com", read: "2026-12-25" },
    "Carnival": { rate: 17, site: "https://www.carnival.com/", source: "cruisehive.com, cruisecritic.com", read: "2026-12-25" },
    "Celebrity": { rate: 19.5, site: "https://www.celebritycruises.com/", source: "moneywise.com, foxnews.com", read: "2026-12-25" },
    "Crystal": { rate: 0, included: true, confirm: true, site: "https://www.crystalcruises.com/", source: "one 2019 article", read: "2026-12-25" },
    "Cunard": { rate: 18, site: "https://www.cunard.com/", source: "cunard.com", read: "2026-12-25" },
    "Disney": { rate: 16, site: "https://disneycruise.disney.go.com/", source: "plandisney.disney.go.com", read: "2026-12-25" },
    "Explora Journeys": { rate: 0, included: true, site: "https://explorajourneys.com/", source: "thepointsguy.com, travelmarketreport.com, explorajourneys.com, eatsleepcruise.com, seadream.com", read: "2026-12-25" },
    "Holland America": { rate: 18, site: "https://www.hollandamerica.com/", source: "cruisehive.com", read: "2026-12-25" },
    "MSC": { rate: 17, site: "https://www.msccruisesusa.com/", source: "cruisehive.com, foxnews.com", read: "2026-12-25" },
    "Norwegian": { rate: 20, site: "https://www.ncl.com/", source: "ncl.com", read: "2026-12-25" },
    "Oceania": { rate: 0, included: true, site: "https://www.oceaniacruises.com/", source: "thepointsguy.com, travelmarketreport.com, explorajourneys.com, eatsleepcruise.com, seadream.com", read: "2026-12-25" },
    "Princess": { rate: 18, site: "https://www.princess.com/", source: "eatsleepcruise.com", read: "2026-12-25" },
    "Regent": { rate: 0, included: true, site: "https://www.rssc.com/", source: "thepointsguy.com, travelmarketreport.com, explorajourneys.com, eatsleepcruise.com, seadream.com", read: "2026-12-25" },
    "Royal Caribbean": { rate: 18.5, site: "https://www.royalcaribbean.com/", source: "eatsleepcruise.com, cruiseradio.net", read: "2026-12-25" },
    "Seabourn": { rate: 0, included: true, site: "https://www.seabourn.com/", source: "thepointsguy.com, travelmarketreport.com, explorajourneys.com, eatsleepcruise.com, seadream.com", read: "2026-12-25" },
    "SeaDream": { rate: 0, included: true, site: "https://seadream.com/", source: "thepointsguy.com, travelmarketreport.com, explorajourneys.com, eatsleepcruise.com, seadream.com", read: "2026-12-25" },
    "Silversea": { rate: 0, included: true, site: "https://www.silversea.com/", source: "thepointsguy.com, travelmarketreport.com, explorajourneys.com, eatsleepcruise.com, seadream.com", read: "2026-12-25" },
    "Viking": { rate: 20, site: "https://www.vikingcruises.com/", source: "eatsleepcruise.com", read: "2026-12-25" },
    "Virgin": { rate: 22, site: "https://www.virginvoyages.com/", source: "moneywise.com, cruisecritic.com", read: "2026-12-25" }
  },
  rental: { perDay: 60, days: 1, dropFee: 150, mpg: 28 }, // one-way car: a day each way
  tollsPerWay: 20,
  hotelNight: 108
};
