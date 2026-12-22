# Airline Simulator Calculator

Calculator for The Airline Simulator: distance, round-trip flight time, turnaround and weekly-flight fit between two airports. Works on desktop and mobile (layout switches at 850px).

## Files
| File | Purpose |
|---|---|
| index.html | Page layout |
| site.css | Desktop and mobile styles |
| main.js | Airport search, maps and globe, distance and time formulas |
| calibration.js | Game-measured flight times for specific routes |
| airports.csv | Airport database |
| _config.yml | Jekyll config for GitHub Pages |
| CALIBRATION.md | Measured game data and how to add routes |

## Run locally
The page loads airports.csv over HTTP, so double-clicking index.html will not work.

    python3 -m http.server 8000

Then open http://localhost:8000.

## Publish
Settings > Pages > Deploy from a branch > main > / (root). Jekyll leaves index.html as it is because it has no front matter.
