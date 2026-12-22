"use strict";

/*
  Keep this file in the same folder as index.html, site.css, calibration.js
  and airports.csv. Serve over HTTP (GitHub Pages or a local server).
*/

const CSV_FILE = "airports.csv";

const SPEED_KMH = 9360 / 22;
const EARTH_RADIUS_KM = 6371;

const SEARCH_RESULT_LIMIT = 75;
const AIRPORT_MATCH_TOLERANCE_KM = 100;
const DEFAULT_AIRPORT_MATCH_LIMIT = 10;

const EXCLUDED_AIRPORT_TYPES = new Set(["heliport", "closed", "seaplanebase"]);

let airports = [];
let routeLayer = null;

const airportState = { origin: null, destination: null };

const $ = (id) => document.getElementById(id);

const dataStatus = $("data-status");
const dataStatusText = $("data-status-text");
const originInput = $("origin-input");
const destinationInput = $("destination-input");
const originResults = $("origin-results");
const destinationResults = $("destination-results");
const originClearButton = $("origin-clear-btn");
const destinationClearButton = $("destination-clear-btn");
const swapButton = $("swap-route-btn");
const turnoverButton = $("turnover-btn");
const distanceDisplay = $("distance-display");
const timeDisplay = $("time-display");
const turnaroundDisplay = $("turnaround-display");
const totalBlockDisplay = $("total-block-display");
const solveDistanceInput = $("solve-dist-input");
const solveTimeInput = $("solve-time-input");
const solveTimeOutput = $("solve-time-output");
const solveDistanceOutput = $("solve-dist-output");
const airportFinderDistanceInput = $("airport-finder-distance");
const airportFinderButton = $("airport-finder-btn");
const airportFinderOutput = $("airport-finder-output");
const airportBTypeSelect = $("airport-b-type");
const airportBResultCountSelect = $("airport-b-result-count");
const mapView = $("map-view");

/* ---------- Maps ---------- */

const map = L.map("map", { worldCopyJump: true }).setView([20, 0], 2);

const openStreetMap = L.tileLayer(
  "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
  { maxZoom: 19, attribution: "&copy; OpenStreetMap contributors" }
);

const satelliteMap = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  { attribution: "Tiles &copy; Esri" }
);

const baseGlobeLayer = L.layerGroup();
const satelliteGlobeLayer = L.layerGroup();

satelliteMap.addTo(map);

const layerControl = L.control
  .layers(
    {
      "Basic Globe": baseGlobeLayer,
      "Satellite Globe": satelliteGlobeLayer,
      "Basic map": openStreetMap,
      "Satellite map": satelliteMap
    },
    null,
    { position: "topright" }
  )
  .addTo(map);
mapView.appendChild(layerControl.getContainer().parentElement);

const markerGroup = L.layerGroup().addTo(map);

let cesiumViewer = null;
let globeVisible = false;
let cesiumImageryMode = "base";
let cesiumOriginEntity = null;
let cesiumDestinationEntity = null;
let cesiumRouteEntity = null;

function createCesiumViewer() {
  if (cesiumViewer || typeof Cesium === "undefined") {
    return cesiumViewer;
  }

  cesiumViewer = new Cesium.Viewer("cesiumContainer", {
    animation: false,
    baseLayerPicker: false,
    navigationHelpButton: false,
    sceneModePicker: false,
    homeButton: true,
    geocoder: false,
    fullscreenButton: false,
    timeline: false,
    infoBox: true,
    selectionIndicator: true,
    shouldAnimate: false,
    requestRenderMode: true,
    maximumRenderTimeChange: Infinity,
    baseLayer: new Cesium.ImageryLayer(
      new Cesium.OpenStreetMapImageryProvider({
        url: "https://tile.openstreetmap.org/"
      })
    )
  });

  cesiumViewer.scene.globe.enableLighting = false;
  cesiumViewer.scene.globe.showGroundAtmosphere = true;

  cesiumViewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(114.1694, 22.3193, 18000000),
    orientation: {
      heading: 0,
      pitch: Cesium.Math.toRadians(-90),
      roll: 0
    }
  });

  cesiumViewer.scene.requestRender();
  return cesiumViewer;
}

function setCesiumImagery(mode) {
  if (!cesiumViewer || cesiumImageryMode === mode) {
    return;
  }

  const provider =
    mode === "satellite"
      ? new Cesium.UrlTemplateImageryProvider({
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          maximumLevel: 19,
          tilingScheme: new Cesium.WebMercatorTilingScheme()
        })
      : new Cesium.OpenStreetMapImageryProvider({
          url: "https://tile.openstreetmap.org/"
        });

  cesiumViewer.imageryLayers.removeAll();
  cesiumViewer.imageryLayers.addImageryProvider(provider);
  cesiumImageryMode = mode;
  cesiumViewer.scene.requestRender();
}

function airportPopupHtml(airport) {
  return (
    `<strong>${escapeHtml(airport.city)}</strong><br>` +
    `${escapeHtml(airport.name)}<br>` +
    `${escapeHtml(airport.iata)} / ${escapeHtml(airport.icao)}`
  );
}

function cesiumAirportEntity(label, airport, color) {
  return cesiumViewer.entities.add({
    name: `Airport ${label}: ${airport.iata}`,
    description: airportPopupHtml(airport),
    position: Cesium.Cartesian3.fromDegrees(airport.lon, airport.lat, 500),
    point: {
      pixelSize: 11,
      color,
      outlineColor: Cesium.Color.BLACK,
      outlineWidth: 2,
      disableDepthTestDistance: Number.POSITIVE_INFINITY
    },
    label: {
      text: `${label}: ${airport.iata}`,
      font: "bold 13px sans-serif",
      fillColor: color,
      outlineColor: Cesium.Color.BLACK,
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset: new Cesium.Cartesian2(0, -24),
      disableDepthTestDistance: Number.POSITIVE_INFINITY
    }
  });
}

function updateCesiumRoute(origin, destination) {
  if (!cesiumViewer) {
    return;
  }

  for (const entity of [
    cesiumOriginEntity,
    cesiumDestinationEntity,
    cesiumRouteEntity
  ]) {
    if (entity) {
      cesiumViewer.entities.remove(entity);
    }
  }

  cesiumOriginEntity = null;
  cesiumDestinationEntity = null;
  cesiumRouteEntity = null;

  if (!origin || !destination) {
    cesiumViewer.scene.requestRender();
    return;
  }

  cesiumOriginEntity = cesiumAirportEntity("A", origin, Cesium.Color.LIME);
  cesiumDestinationEntity = cesiumAirportEntity("B", destination, Cesium.Color.CYAN);

  cesiumRouteEntity = cesiumViewer.entities.add({
    name: `${origin.iata} to ${destination.iata}`,
    polyline: {
      positions: Cesium.Cartesian3.fromDegreesArray([
        origin.lon,
        origin.lat,
        destination.lon,
        destination.lat
      ]),
      width: 4,
      arcType: Cesium.ArcType.GEODESIC,
      material: new Cesium.PolylineGlowMaterialProperty({
        glowPower: 0.22,
        color: Cesium.Color.CYAN
      })
    }
  });

  if (globeVisible) {
    cesiumViewer.flyTo(
      [cesiumOriginEntity, cesiumDestinationEntity, cesiumRouteEntity],
      { duration: 1.1 }
    );
  }

  cesiumViewer.scene.requestRender();
}

function setMapMode(mode) {
  globeVisible = mode === "base-globe" || mode === "satellite-globe";
  mapView.classList.toggle("globe-visible", globeVisible);

  if (globeVisible) {
    createCesiumViewer();
    setCesiumImagery(mode === "satellite-globe" ? "satellite" : "base");

    window.setTimeout(() => {
      cesiumViewer.resize();
      cesiumViewer.scene.requestRender();
      updateCesiumRoute(airportState.origin, airportState.destination);
    }, 250);
  } else {
    map.invalidateSize();
  }
}

map.on("baselayerchange", (event) => {
  if (event.layer === baseGlobeLayer) {
    setMapMode("base-globe");
  } else if (event.layer === satelliteGlobeLayer) {
    setMapMode("satellite-globe");
  } else if (event.layer === openStreetMap) {
    setMapMode("openstreetmap");
  } else if (event.layer === satelliteMap) {
    setMapMode("satellite-map");
  }
});

/* ---------- Status and CSV parsing ---------- */

function setStatus(message, mode = "loading") {
  dataStatus.classList.remove("ready", "error");

  if (mode === "ready" || mode === "error") {
    dataStatus.classList.add(mode);
  }

  dataStatusText.textContent = message;
}

function normalizeHeader(header) {
  return String(header).trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizeSearchText(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function normalizeAirportType(value) {
  const normalized = normalizeSearchText(value)
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const aliases = {
    "small": "smallairport",
    "small airport": "smallairport",
    "smallairport": "smallairport",
    "medium": "mediumairport",
    "medium airport": "mediumairport",
    "mediumairport": "mediumairport",
    "large": "largeairport",
    "large airport": "largeairport",
    "largeairport": "largeairport",
    "heliport": "heliport",
    "seaplane": "seaplanebase",
    "seaplane base": "seaplanebase",
    "seaplanebase": "seaplanebase",
    "closed": "closed"
  };

  return aliases[normalized] || normalized || "unknown";
}

function airportTypeLabel(type) {
  const labels = {
    smallairport: "Small airport",
    mediumairport: "Medium airport",
    largeairport: "Large airport"
  };

  return labels[type] || type;
}

function findHeaderIndex(headers, possibleNames) {
  const normalizedHeaders = headers.map(normalizeHeader);

  for (const possibleName of possibleNames) {
    const index = normalizedHeaders.indexOf(normalizeHeader(possibleName));

    if (index !== -1) {
      return index;
    }
  }

  return -1;
}

function parseCsvLine(line) {
  const values = [];
  let value = "";
  let insideQuotes = false;

  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    const nextCharacter = line[index + 1];

    if (character === '"') {
      if (insideQuotes && nextCharacter === '"') {
        value += '"';
        index++;
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (character === "," && !insideQuotes) {
      values.push(value.trim());
      value = "";
    } else {
      value += character;
    }
  }

  values.push(value.trim());
  return values;
}

function parseAirportCsv(csvText) {
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);

  if (lines.length < 2) {
    throw new Error("The CSV does not contain airport data rows.");
  }

  const headers = parseCsvLine(lines[0]);

  const iataIndex = findHeaderIndex(headers, ["iata", "iata_code", "iata code"]);
  const icaoIndex = findHeaderIndex(headers, [
    "icao", "icao_code", "icao code", "gps_code", "gps code", "ident"
  ]);
  const nameIndex = findHeaderIndex(headers, ["name", "airport_name", "airport name"]);
  const cityIndex = findHeaderIndex(headers, [
    "city", "municipality", "served_city", "served city"
  ]);
  const typeIndex = findHeaderIndex(headers, [
    "type", "airport_type", "airport type", "facility_type",
    "facility type", "classification", "class"
  ]);
  const latitudeIndex = findHeaderIndex(headers, [
    "latitude", "latitude_deg", "latitude deg", "lat"
  ]);
  const longitudeIndex = findHeaderIndex(headers, [
    "longitude", "longitude_deg", "longitude deg", "lon", "lng"
  ]);

  if (nameIndex === -1 || latitudeIndex === -1 || longitudeIndex === -1) {
    throw new Error(
      "CSV headers must include airport name, latitude, and longitude."
    );
  }

  const parsedAirports = [];
  const duplicateKeys = new Set();

  for (let rowNumber = 1; rowNumber < lines.length; rowNumber++) {
    const row = parseCsvLine(lines[rowNumber]);
    const cell = (index) => (index >= 0 ? String(row[index] || "").trim() : "");

    const iata = cell(iataIndex);
    const icao = cell(icaoIndex);
    const name = cell(nameIndex);
    const city = cell(cityIndex);
    const type = normalizeAirportType(typeIndex >= 0 ? row[typeIndex] : "unknown");

    const latitude = Number(row[latitudeIndex]);
    const longitude = Number(row[longitudeIndex]);

    const validCoordinates =
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      latitude >= -90 &&
      latitude <= 90 &&
      longitude >= -180 &&
      longitude <= 180;

    if (!name || !validCoordinates || EXCLUDED_AIRPORT_TYPES.has(type)) {
      continue;
    }

    const uniqueKey = [iata || icao || name, latitude, longitude].join("|");

    if (duplicateKeys.has(uniqueKey)) {
      continue;
    }

    duplicateKeys.add(uniqueKey);

    parsedAirports.push({
      iata: iata || "—",
      icao: icao || "—",
      name,
      city: city || "Unknown city",
      type,
      lat: latitude,
      lon: longitude
    });
  }

  return parsedAirports.sort((airportA, airportB) => {
    const byCity = airportA.city.localeCompare(airportB.city);
    return byCity !== 0 ? byCity : airportA.name.localeCompare(airportB.name);
  });
}

async function loadAirportDatabase() {
  setStatus(`Loading ${CSV_FILE}…`);

  try {
    const response = await fetch(CSV_FILE, { cache: "no-store" });

    if (!response.ok) {
      throw new Error(`Could not load ${CSV_FILE}: HTTP ${response.status}.`);
    }

    airports = parseAirportCsv(await response.text());

    if (airports.length === 0) {
      throw new Error("No valid searchable airport records were found.");
    }

    enableInterface();
    populateAirportTypeFilter();

    setStatus(
      `${airports.length.toLocaleString()} eligible airports loaded.`,
      "ready"
    );

    setDefaultAirports();
  } catch (error) {
    console.error(error);

    setStatus(
      `${error.message} Open the site through its web address or a local ` +
        `server, and keep ${CSV_FILE} in the same folder as index.html.`,
      "error"
    );
  }
}

function enableInterface() {
  for (const control of [
    originInput,
    destinationInput,
    originClearButton,
    destinationClearButton,
    swapButton,
    turnoverButton,
    airportFinderButton
  ]) {
    control.disabled = false;
  }

  const placeholder = "Search city, IATA, ICAO, or airport";
  originInput.placeholder = placeholder;
  destinationInput.placeholder = placeholder;
}

function populateAirportTypeFilter() {
  if (!airportBTypeSelect) {
    return;
  }

  const presentTypes = new Set(airports.map((airport) => airport.type));

  airportBTypeSelect.replaceChildren();

  const allOption = document.createElement("option");
  allOption.value = "all";
  allOption.textContent = "All airport sizes";
  airportBTypeSelect.appendChild(allOption);

  for (const type of ["largeairport", "mediumairport", "smallairport"]) {
    if (!presentTypes.has(type)) {
      continue;
    }

    const option = document.createElement("option");
    option.value = type;
    option.textContent = `${airportTypeLabel(type)}s`;
    airportBTypeSelect.appendChild(option);
  }
}

/* ---------- Airport search ---------- */

function airportLabel(airport) {
  return `${airport.city} (${airport.iata}/${airport.icao}) — ${airport.name}`;
}

function airportSearchText(airport) {
  return normalizeSearchText(
    [
      airport.iata,
      airport.icao,
      airport.city,
      airport.name,
      airportTypeLabel(airport.type)
    ].join(" ")
  );
}

function findAirports(query) {
  const normalizedQuery = normalizeSearchText(query);

  if (!normalizedQuery) {
    return airports.slice(0, SEARCH_RESULT_LIMIT);
  }

  const codeMatches = [];
  const cityMatches = [];
  const textMatches = [];

  for (const airport of airports) {
    const iata = normalizeSearchText(airport.iata);
    const icao = normalizeSearchText(airport.icao);
    const city = normalizeSearchText(airport.city);

    if (iata.startsWith(normalizedQuery) || icao.startsWith(normalizedQuery)) {
      codeMatches.push(airport);
    } else if (city.startsWith(normalizedQuery)) {
      cityMatches.push(airport);
    } else if (airportSearchText(airport).includes(normalizedQuery)) {
      textMatches.push(airport);
    }
  }

  return [...codeMatches, ...cityMatches, ...textMatches].slice(
    0,
    SEARCH_RESULT_LIMIT
  );
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightMatch(text, query) {
  const cleanQuery = String(query || "").trim();
  const safeText = escapeHtml(text);

  if (!cleanQuery) {
    return safeText;
  }

  const expression = new RegExp(`(${escapeRegExp(cleanQuery)})`, "ig");
  return safeText.replace(expression, "<mark>$1</mark>");
}

function createAirportPicker(type) {
  const input = type === "origin" ? originInput : destinationInput;
  const resultList = type === "origin" ? originResults : destinationResults;
  const clearButton =
    type === "origin" ? originClearButton : destinationClearButton;

  let matches = [];
  let highlightedIndex = -1;

  function setExpanded(isOpen) {
    resultList.classList.toggle("open", isOpen);
    input.setAttribute("aria-expanded", String(isOpen));
  }

  function renderResults(query = input.value) {
    matches = findAirports(query);
    highlightedIndex = -1;
    resultList.replaceChildren();

    if (matches.length === 0) {
      const emptyMessage = document.createElement("div");
      emptyMessage.className = "airport-empty";
      emptyMessage.textContent = "No eligible airport matches that search.";
      resultList.appendChild(emptyMessage);
      setExpanded(true);
      return;
    }

    matches.forEach((airport, index) => {
      const option = document.createElement("div");

      option.className = "airport-option";
      option.id = `${type}-option-${index}`;
      option.setAttribute("role", "option");

      option.innerHTML = `
        <span class="airport-option-code">
          ${highlightMatch(airport.iata, query)}
        </span>
        <span>
          <span class="airport-option-main">
            ${highlightMatch(airport.city, query)}
          </span>
          <span class="airport-option-detail">
            ${highlightMatch(airport.name, query)}
            · ${highlightMatch(airport.icao, query)}
            · ${escapeHtml(airportTypeLabel(airport.type))}
          </span>
        </span>
      `;

      option.addEventListener("mousedown", (event) => {
        event.preventDefault();
        selectAirport(airport);
      });

      resultList.appendChild(option);
    });

    setExpanded(true);
  }

  function updateKeyboardHighlight() {
    resultList.querySelectorAll(".airport-option").forEach((option, index) => {
      const active = index === highlightedIndex;

      option.classList.toggle("active", active);

      if (active) {
        input.setAttribute("aria-activedescendant", `${type}-option-${index}`);
        option.scrollIntoView({ block: "nearest" });
      }
    });

    if (highlightedIndex === -1) {
      input.removeAttribute("aria-activedescendant");
    }
  }

  function selectAirport(airport) {
    airportState[type] = airport;
    input.value = airportLabel(airport);
    input.classList.remove("invalid");
    setExpanded(false);
    updateRoute();
  }

  function clearAirport() {
    airportState[type] = null;
    input.value = "";
    input.classList.remove("invalid");
    setExpanded(false);
    updateRoute();
  }

  input.addEventListener("focus", () => {
    if (!input.disabled) {
      input.select();
      renderResults("");
    }
  });

  input.addEventListener("input", () => {
    airportState[type] = null;
    input.classList.remove("invalid");
    renderResults(input.value);
  });

  input.addEventListener("keydown", (event) => {
    const listOpen = resultList.classList.contains("open");

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();

      if (!listOpen) {
        renderResults(input.value);
      }

      highlightedIndex =
        event.key === "ArrowDown"
          ? Math.min(highlightedIndex + 1, matches.length - 1)
          : Math.max(highlightedIndex - 1, 0);

      updateKeyboardHighlight();
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();

      if (highlightedIndex >= 0 && matches[highlightedIndex]) {
        selectAirport(matches[highlightedIndex]);
        return;
      }

      if (matches.length === 1) {
        selectAirport(matches[0]);
        return;
      }

      const normalizedInput = normalizeSearchText(input.value);

      const exactCodeMatch = airports.find(
        (airport) =>
          normalizeSearchText(airport.iata) === normalizedInput ||
          normalizeSearchText(airport.icao) === normalizedInput
      );

      if (exactCodeMatch) {
        selectAirport(exactCodeMatch);
      }

      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      setExpanded(false);
      input.blur();
    }
  });

  input.addEventListener("blur", () => {
    window.setTimeout(() => {
      const selectedAirport = airportState[type];

      if (selectedAirport) {
        input.value = airportLabel(selectedAirport);
        input.classList.remove("invalid");
      } else if (input.value.trim()) {
        input.classList.add("invalid");
      }

      setExpanded(false);
    }, 150);
  });

  clearButton.addEventListener("click", () => {
    clearAirport();
    input.focus();
    renderResults("");
  });

  return { selectAirport, clearAirport };
}

const originPicker = createAirportPicker("origin");
const destinationPicker = createAirportPicker("destination");

function findAirportByIata(iataCode) {
  const normalizedIata = String(iataCode).toUpperCase();
  return airports.find((airport) => airport.iata.toUpperCase() === normalizedIata);
}

function setDefaultAirports() {
  const defaultOrigin =
    findAirportByIata("HKG") || findAirportByIata("HND") || airports[0];

  const defaultDestination =
    findAirportByIata("LHR") ||
    findAirportByIata("LAX") ||
    airports[1] ||
    airports[0];

  originPicker.selectAirport(defaultOrigin);
  destinationPicker.selectAirport(defaultDestination);
}

/* ---------- Distance and time ---------- */

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

function calculateGreatCircleDistance(lat1, lon1, lat2, lon2) {
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const deltaPhi = toRadians(lat2 - lat1);
  const deltaLambda = toRadians(lon2 - lon1);

  const a =
    Math.sin(deltaPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;

  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function flightHoursFromDistance(distanceKm) {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    return 0;
  }

  return distanceKm / SPEED_KMH;
}

function turnaroundHoursFromDistance(distanceKm) {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    return 0;
  }

  if (distanceKm < 1500) {
    return 1;
  }

  if (distanceKm < 4000) {
    return 1.5;
  }

  if (distanceKm < 10000) {
    return 2;
  }

  return 2.5;
}

function totalBlockHoursFromDistance(distanceKm) {
  return (
    flightHoursFromDistance(distanceKm) +
    turnaroundHoursFromDistance(distanceKm)
  );
}

function distanceFromTargetBlockHours(targetHours) {
  if (!Number.isFinite(targetHours) || targetHours < 0) {
    return null;
  }

  const distanceBands = [
    { minimum: 0, maximum: 1500, turnaroundHours: 1 },
    { minimum: 1500, maximum: 4000, turnaroundHours: 1.5 },
    { minimum: 4000, maximum: 10000, turnaroundHours: 2 },
    { minimum: 10000, maximum: Infinity, turnaroundHours: 2.5 }
  ];

  for (const band of distanceBands) {
    const distance = (targetHours - band.turnaroundHours) * SPEED_KMH;

    if (
      distance >= band.minimum &&
      (band.maximum === Infinity || distance < band.maximum)
    ) {
      return distance;
    }
  }

  return null;
}

function formatDuration(decimalHours) {
  if (!Number.isFinite(decimalHours) || decimalHours < 0) {
    return "0h 0m";
  }

  const totalMinutes = Math.round(decimalHours * 60);

  return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`;
}

/* ---------- Route drawing ---------- */

function getGeodesicPoints(origin, destination, segments = 140) {
  const lat1 = toRadians(origin.lat);
  const lon1 = toRadians(origin.lon);
  const lat2 = toRadians(destination.lat);
  const lon2 = toRadians(destination.lon);

  const angularDistance =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((lat1 - lat2) / 2) ** 2 +
          Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon1 - lon2) / 2) ** 2
      )
    );

  if (angularDistance < 0.0000001) {
    return [[origin.lat, origin.lon]];
  }

  const points = [];

  for (let index = 0; index <= segments; index++) {
    const fraction = index / segments;
    const a = Math.sin((1 - fraction) * angularDistance) / Math.sin(angularDistance);
    const b = Math.sin(fraction * angularDistance) / Math.sin(angularDistance);

    const x = a * Math.cos(lat1) * Math.cos(lon1) + b * Math.cos(lat2) * Math.cos(lon2);
    const y = a * Math.cos(lat1) * Math.sin(lon1) + b * Math.cos(lat2) * Math.sin(lon2);
    const z = a * Math.sin(lat1) + b * Math.sin(lat2);

    points.push([
      (Math.atan2(z, Math.sqrt(x ** 2 + y ** 2)) * 180) / Math.PI,
      (Math.atan2(y, x) * 180) / Math.PI
    ]);
  }

  return points;
}

function splitAtDateLine(points) {
  const routeParts = [[]];

  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    const previousPoint = points[index - 1];

    if (previousPoint && Math.abs(point[1] - previousPoint[1]) > 180) {
      routeParts.push([]);
    }

    routeParts[routeParts.length - 1].push(point);
  }

  return routeParts.filter((routePart) => routePart.length > 0);
}

function resetRouteDisplay() {
  for (const element of [
    distanceDisplay,
    timeDisplay,
    turnaroundDisplay,
    totalBlockDisplay
  ]) {
    element.textContent = "—";
  }
}

function updateRoute() {
  const origin = airportState.origin;
  const destination = airportState.destination;

  markerGroup.clearLayers();

  if (routeLayer) {
    map.removeLayer(routeLayer);
    routeLayer = null;
  }

  if (!origin || !destination) {
    resetRouteDisplay();
    return;
  }

  const distance = calculateGreatCircleDistance(
    origin.lat,
    origin.lon,
    destination.lat,
    destination.lon
  );

  distanceDisplay.textContent = `${distance.toFixed(2)} km`;
  timeDisplay.textContent = formatDuration(flightHoursFromDistance(distance));
  turnaroundDisplay.textContent = formatDuration(
    turnaroundHoursFromDistance(distance)
  );
  totalBlockDisplay.textContent = formatDuration(
    totalBlockHoursFromDistance(distance)
  );

  markerGroup.addLayer(
    L.marker([origin.lat, origin.lon]).bindPopup(airportPopupHtml(origin))
  );
  markerGroup.addLayer(
    L.marker([destination.lat, destination.lon]).bindPopup(
      airportPopupHtml(destination)
    )
  );

  updateCesiumRoute(origin, destination);

  if (origin.lat === destination.lat && origin.lon === destination.lon) {
    map.setView([origin.lat, origin.lon], 7);
    return;
  }

  routeLayer = L.layerGroup();

  for (const routePart of splitAtDateLine(
    getGeodesicPoints(origin, destination)
  )) {
    L.polyline(routePart, {
      color: "#38bdf8",
      weight: 4,
      opacity: 0.86,
      dashArray: "8, 8",
      lineCap: "round"
    }).addTo(routeLayer);
  }

  routeLayer.addTo(map);

  map.fitBounds(
    L.latLngBounds([
      [origin.lat, origin.lon],
      [destination.lat, destination.lon]
    ]),
    { padding: [55, 55], maxZoom: 6 }
  );
}

/* ---------- Airport B finder ---------- */

function findAirportBMatches(
  originAirport,
  targetDistanceKm,
  airportType = "all",
  resultLimit = DEFAULT_AIRPORT_MATCH_LIMIT
) {
  const matches = [];

  for (const candidateAirport of airports) {
    if (
      candidateAirport.lat === originAirport.lat &&
      candidateAirport.lon === originAirport.lon
    ) {
      continue;
    }

    if (airportType !== "all" && candidateAirport.type !== airportType) {
      continue;
    }

    const actualDistance = calculateGreatCircleDistance(
      originAirport.lat,
      originAirport.lon,
      candidateAirport.lat,
      candidateAirport.lon
    );

    const difference = Math.abs(actualDistance - targetDistanceKm);

    if (difference <= AIRPORT_MATCH_TOLERANCE_KM) {
      matches.push({
        airport: candidateAirport,
        distance: actualDistance,
        difference
      });
    }
  }

  return matches
    .sort((matchA, matchB) =>
      matchA.difference !== matchB.difference
        ? matchA.difference - matchB.difference
        : matchA.distance - matchB.distance
    )
    .slice(0, resultLimit);
}

function showAirportFinderMessage(message) {
  airportFinderOutput.replaceChildren();

  const messageElement = document.createElement("div");
  messageElement.className = "airport-finder-message";
  messageElement.textContent = message;

  airportFinderOutput.appendChild(messageElement);
}

function renderAirportBMatches(matches, targetDistanceKm) {
  airportFinderOutput.replaceChildren();

  if (matches.length === 0) {
    showAirportFinderMessage(
      "No eligible Airport B records were found between " +
        `${(targetDistanceKm - AIRPORT_MATCH_TOLERANCE_KM).toFixed(0)} km and ` +
        `${(targetDistanceKm + AIRPORT_MATCH_TOLERANCE_KM).toFixed(0)} km ` +
        "from Airport A."
    );
    return;
  }

  for (const match of matches) {
    const airport = match.airport;
    const result = document.createElement("button");

    result.type = "button";
    result.className = "airport-match";

    result.innerHTML = `
      <span class="airport-match-code">${escapeHtml(airport.iata)}</span>
      <span class="airport-match-details">
        <span class="airport-match-city">${escapeHtml(airport.city)}</span>
        <span class="airport-match-name">
          ${escapeHtml(airport.name)} · ${escapeHtml(airport.icao)}
        </span>
        <span class="airport-match-name">
          ${escapeHtml(airportTypeLabel(airport.type))}
        </span>
      </span>
      <span class="airport-match-distance">
        ${match.distance.toFixed(0)} km<br>
        ±${match.difference.toFixed(0)}
      </span>
    `;

    result.title =
      `Choose ${airport.city} (${airport.iata}) as Airport B. ` +
      `Actual distance: ${match.distance.toFixed(2)} km. ` +
      `Difference from target: ${match.difference.toFixed(2)} km.`;

    result.addEventListener("click", () => {
      destinationPicker.selectAirport(airport);

      showAirportFinderMessage(
        `${airport.city} (${airport.iata}) is now Airport B. ` +
          `Actual distance from ${airportState.origin.city} ` +
          `(${airportState.origin.iata}): ${match.distance.toFixed(2)} km.`
      );
    });

    airportFinderOutput.appendChild(result);
  }
}

/* ---------- Events ---------- */

swapButton.addEventListener("click", () => {
  const origin = airportState.origin;
  const destination = airportState.destination;

  if (!origin || !destination) {
    return;
  }

  originPicker.selectAirport(destination);
  destinationPicker.selectAirport(origin);
});

turnoverButton.addEventListener("click", updateRoute);

$("solve-time-btn").addEventListener("click", () => {
  const distance = Number(solveDistanceInput.value);

  if (!Number.isFinite(distance) || distance < 0) {
    solveTimeOutput.textContent = "Enter a valid distance of zero or greater.";
    return;
  }

  solveTimeOutput.textContent =
    `Flight: ${formatDuration(flightHoursFromDistance(distance))} | ` +
    `Turnaround: ${formatDuration(turnaroundHoursFromDistance(distance))} | ` +
    `Total: ${formatDuration(totalBlockHoursFromDistance(distance))}`;
});

$("solve-dist-btn").addEventListener("click", () => {
  const targetHours = Number(solveTimeInput.value);

  if (!Number.isFinite(targetHours) || targetHours < 0) {
    solveDistanceOutput.textContent =
      "Enter a valid block time of zero or greater.";
    return;
  }

  const distance = distanceFromTargetBlockHours(targetHours);

  if (distance === null) {
    solveDistanceOutput.textContent =
      "No valid distance exists for that time under the current turnaround bands.";
    return;
  }

  solveDistanceOutput.textContent =
    `${distance.toFixed(2)} km | ` +
    `Turnaround: ${formatDuration(turnaroundHoursFromDistance(distance))} | ` +
    `Total: ${formatDuration(targetHours)}`;
});

airportFinderButton.addEventListener("click", () => {
  const originAirport = airportState.origin;
  const targetDistanceKm = Number(airportFinderDistanceInput.value);

  if (!originAirport) {
    showAirportFinderMessage("Choose Airport A before searching for Airport B.");
    return;
  }

  if (!Number.isFinite(targetDistanceKm) || targetDistanceKm < 0) {
    showAirportFinderMessage("Enter a valid target distance in kilometres.");
    return;
  }

  const selectedAirportType = airportBTypeSelect
    ? airportBTypeSelect.value
    : "all";

  const selectedResultLimit = airportBResultCountSelect
    ? Number(airportBResultCountSelect.value)
    : DEFAULT_AIRPORT_MATCH_LIMIT;

  renderAirportBMatches(
    findAirportBMatches(
      originAirport,
      targetDistanceKm,
      selectedAirportType,
      Number.isFinite(selectedResultLimit)
        ? selectedResultLimit
        : DEFAULT_AIRPORT_MATCH_LIMIT
    ),
    targetDistanceKm
  );
});

for (const [input, button] of [
  [airportFinderDistanceInput, airportFinderButton],
  [solveDistanceInput, $("solve-time-btn")],
  [solveTimeInput, $("solve-dist-btn")]
]) {
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      button.click();
    }
  });
}

document.addEventListener("click", (event) => {
  if (event.target.closest(".airport-picker")) {
    return;
  }

  originResults.classList.remove("open");
  destinationResults.classList.remove("open");
  originInput.setAttribute("aria-expanded", "false");
  destinationInput.setAttribute("aria-expanded", "false");
});

function refreshMaps() {
  map.invalidateSize();

  if (cesiumViewer) {
    cesiumViewer.resize();
    cesiumViewer.scene.requestRender();
  }
}

window.addEventListener("resize", refreshMaps);
window.addEventListener("orientationchange", () => {
  window.setTimeout(refreshMaps, 250);
});

loadAirportDatabase();
