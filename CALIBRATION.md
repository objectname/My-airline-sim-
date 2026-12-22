# Calibration notes

Weekly fit = flights per week x round trip / 168h. N flights per week need a round trip of at most 168/N hours (7 -> 24h, 20 -> 8h24m).

## Measured in game (from IST)
| Route | Distance km | Round trip flight | Turnaround | Result |
|---|---|---|---|---|
| IST-BUD | 1,018 | 3h20m (1:40 each way) | n/a | in calibration.js |
| IST-DXB | 3,028 | about 6h48m | n/a | 20 flights, 99% (166h) |
| IST-NRT | 8,981 | 21h25m (10:05 + 11:20) | 2:00 | 7 flights, 98% (164h) |
| IST-MNL | 9,135 | a little over 24h total | n/a | 7 flights do not fit |
| IST-CEB | 9,685 | 23h10m (11:00 + 12:10) | 2:00 | total 25h10m |
| IST-PHX | 10,788 | about 24h40m | 2h30m (page band) | 6 flights, 97% (163h) |

Only BUD, NRT and CEB are used in calibration.js (exact times). DXB, MNL and PHX are approximate and are not used.

## Findings
- Before the update, 9,360 km = 22h flight + 2h turnaround = 24h, filling 7 round trips at 100%.
- The game uses real routes and winds, so times differ by direction (CEB 11:00 out, 12:10 back) and by route.
- The formula (9360/22 = 425.4545 km/h plus turnaround bands) can be 20-40 minutes off per round trip.

## Add a route
In calibration.js add a key with the two IATA codes in alphabetical order, e.g. "IST-XXX": { flightHours: 10 + 5/60 + 11 + 20/60 }, where the value is the sum of both flight legs, excluding turnaround.
