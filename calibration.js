"use strict";

/*
  Game-measured round-trip flight times (hours, excluding turnaround).
  Loaded after main.js. If the selected route is listed here, its measured
  time is used; every other route keeps the original formula in main.js.
  Delete this file and its <script> tag in index.html to revert.
*/
const GAME_ROUTE_OVERRIDES = {
  "BUD-IST": { flightHours: 3 + 20 / 60 },
  "CEB-IST": { flightHours: 23 + 10 / 60 },
  "IST-NRT": { flightHours: 21 + 25 / 60 }
};

const baseFlightHoursFromDistance = flightHoursFromDistance;

function gameOverrideForCurrentRoute(distanceKm) {
  const a = airportState && airportState.origin;
  const b = airportState && airportState.destination;

  if (!a || !b) {
    return null;
  }

  const key = [a.iata, b.iata].sort().join("-");
  const override = GAME_ROUTE_OVERRIDES[key];

  if (!override) {
    return null;
  }

  const routeKm = calculateGreatCircleDistance(a.lat, a.lon, b.lat, b.lon);

  return Math.abs(routeKm - distanceKm) < 0.5 ? override : null;
}

flightHoursFromDistance = function (distanceKm) {
  const override = gameOverrideForCurrentRoute(distanceKm);

  return override
    ? override.flightHours
    : baseFlightHoursFromDistance(distanceKm);
};
