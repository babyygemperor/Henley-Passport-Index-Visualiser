const appConfig = (() => {
    const {dataset} = document.body;

    return {
        apiBase: normalizeApiBase(dataset.apiBase || ""),
        worldGeoJson: resolveAssetUrl(dataset.worldGeojson || "/static/world.geojson"),
        flagRoot: ensureTrailingSlash(resolveAssetUrl(dataset.flagRoot || "/static/flags/"))
    };
})();

const STATUS_META = {
    "Selected passport": {
        className: "self",
        color: "#1fa8ff",
        shortLabel: "Selected"
    },
    "Visa Free": {
        className: "visa-free",
        color: "#12a87d",
        shortLabel: "Visa free"
    },
    "Pre-travel authorisation": {
        className: "pre-travel-auth",
        color: "#5e6ad2",
        shortLabel: "ETA / ESTA"
    },
    "eVisa": {
        className: "e-visa",
        color: "#f0b44c",
        shortLabel: "eVisa"
    },
    "Visa Required": {
        className: "visa-required",
        color: "#e45d5d",
        shortLabel: "Visa required"
    },
    "No Data": {
        className: "no-data",
        color: "#8c96a9",
        shortLabel: "No data"
    }
};

const STATUS_ORDER = {
    "Visa Free": 0,
    "Pre-travel authorisation": 1,
    "eVisa": 2,
    "Visa Required": 3,
    "No Data": 4
};

const COUNTRY_NAME_ALIASES = {
    "Czech Republic": "Czechia",
    "Saint Kitts and Nevis": "St. Kitts and Nevis",
    "Saint Lucia": "St. Lucia",
    "Saint Vincent and the Grenadines": "St. Vincent and the Grenadines",
    "Sint Maarten": "St. Maarten",
    "The Bahamas": "Bahamas",
    "United States Virgin Islands": "US Virgin Islands"
};

const elements = {
    form: document.getElementById("passport-form"),
    select: document.getElementById("select_country"),
    submitButton: document.getElementById("show-map-btn"),
    themeToggle: document.getElementById("theme-toggle"),
    passportCount: document.getElementById("passport-count"),
    selectedCountryLabel: document.getElementById("selected-country-label"),
    selectedScoreLabel: document.getElementById("selected-score-label"),
    mapTitle: document.getElementById("map-title"),
    summaryContent: document.getElementById("summary-content"),
    listCount: document.getElementById("list-count"),
    visaList: document.getElementById("visa-list")
};

let map = null;
let geoJsonLayer = null;
let countryRecords = [];
let countries = [];
let countrySet = new Set();
let normalizedCountryLookup = new Map();
let sourceCountryByCode = new Map();
let worldGeoJsonPromise = null;
let activeRequestId = 0;
let currentMapState = {
    selectedCountry: null,
    visaData: []
};

function ensureTrailingSlash(value) {
    return value.endsWith("/") ? value : `${value}/`;
}

function getWindowOrigin() {
    const origin = window.location?.origin;
    return origin && origin !== "null" ? origin : "";
}

function normalizeApiBase(value = "") {
    const trimmedValue = String(value || "").trim();
    if (!trimmedValue) {
        return "";
    }

    if (trimmedValue === "local" || trimmedValue === "same-origin") {
        return "";
    }

    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmedValue);
    const looksLikeHost = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/.*)?$/i.test(trimmedValue);
    const candidate = hasScheme
        ? trimmedValue
        : looksLikeHost
            ? `http://${trimmedValue}`
            : trimmedValue;

    try {
        return new URL(candidate).toString().replace(/\/$/, "");
    } catch (error) {
        console.warn("Invalid API base supplied, falling back to same-origin requests.", trimmedValue, error);
        return "";
    }
}

function resolveAssetUrl(value = "") {
    const trimmedValue = String(value || "").trim();
    if (!trimmedValue) {
        return "";
    }

    try {
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmedValue)) {
            return new URL(trimmedValue).toString();
        }

        const origin = getWindowOrigin();
        if (origin) {
            return new URL(trimmedValue, `${origin}/`).toString();
        }
    } catch (error) {
        console.warn("Invalid asset URL supplied.", trimmedValue, error);
    }

    return trimmedValue;
}

function buildUrl(path) {
    if (!appConfig.apiBase) {
        return path;
    }

    try {
        return new URL(path, `${appConfig.apiBase}/`).toString();
    } catch (error) {
        console.error("Failed to build request URL.", {path, apiBase: appConfig.apiBase, error});
        throw error;
    }
}

function getThemeColor(variableName, fallback) {
    const value = getComputedStyle(document.documentElement).getPropertyValue(variableName).trim();
    return value || fallback;
}

function normalizeCountryCode(value = "") {
    return String(value || "").trim().toUpperCase();
}

function normalizeCountryName(value = "") {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/\([^)]*\)/g, " ")
        .replace(/^the\s+/, "")
        .replace(/\bsaint\b/g, "st")
        .replace(/[.'&,/\\-]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function escapeHtml(value = "") {
    return String(value).replace(/[&<>"']/g, (character) => {
        const entityMap = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        };
        return entityMap[character];
    });
}

function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    elements.themeToggle.textContent = theme === "dark" ? "Use light theme" : "Use dark theme";
}

function initializeTheme() {
    const storedTheme = localStorage.getItem("themePreference");
    const systemTheme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

    setTheme(storedTheme || systemTheme);

    if (window.matchMedia) {
        const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
        const handleSystemChange = (event) => {
            if (!localStorage.getItem("themePreference")) {
                setTheme(event.matches ? "dark" : "light");
            }
        };

        if (typeof mediaQuery.addEventListener === "function") {
            mediaQuery.addEventListener("change", handleSystemChange);
        } else if (typeof mediaQuery.addListener === "function") {
            mediaQuery.addListener(handleSystemChange);
        }
    }
}

function toggleTheme() {
    const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("themePreference", nextTheme);
    setTheme(nextTheme);

    if (map !== null) {
        renderMap(currentMapState.selectedCountry, currentMapState.visaData).catch((error) => {
            console.error(error);
        });
    }
}

function normalizeCountryRecord(record) {
    if (typeof record === "string") {
        return {
            name: record.trim(),
            code: ""
        };
    }

    const name = String(record?.name || record?.country || record?.Origin || "").trim();
    const code = normalizeCountryCode(
        record?.code ||
        record?.country_A3 ||
        record?.origin_A3 ||
        record?.originCode ||
        record?.["Origin Code"]
    );

    return {name, code};
}

function normalizeVisaEntry(entry = {}) {
    const country = String(entry.country || entry.Destination || "").trim();
    const countryCode = normalizeCountryCode(entry.country_A3 || entry["Destination Code"] || entry.destinationCode);
    const originCode = normalizeCountryCode(entry.origin_A3 || entry["Origin Code"] || entry.originCode);
    const status = String(entry.status || entry.Requirement || entry.requirement || "No Data").trim() || "No Data";

    return {
        ...entry,
        country,
        country_A3: countryCode,
        status,
        origin_A3: originCode,
        "Origin Code": originCode
    };
}

function getDisplayStatus(entry, selectedCountry) {
    if (!entry) {
        return "No Data";
    }

    const entryCountry = resolveCountryName(entry.country, entry.country_A3) || entry.country;
    if (entryCountry === selectedCountry) {
        return "Selected passport";
    }

    if (
        entry.status === "Visa Free" ||
        entry.status === "Pre-travel authorisation" ||
        entry.status === "eVisa" ||
        entry.status === "Visa Required"
    ) {
        return entry.status;
    }

    return "No Data";
}

function getFlagUrl(code) {
    return code ? `${appConfig.flagRoot}flag_${code}.svg` : "";
}

function rebuildCountryLookup() {
    normalizedCountryLookup = new Map();
    sourceCountryByCode = new Map();

    for (const record of countryRecords) {
        normalizedCountryLookup.set(normalizeCountryName(record.name), record.name);

        if (record.code) {
            sourceCountryByCode.set(record.code, record.name);
        }
    }

    for (const [alias, canonical] of Object.entries(COUNTRY_NAME_ALIASES)) {
        if (countrySet.has(canonical)) {
            normalizedCountryLookup.set(normalizeCountryName(alias), canonical);
        }
    }
}

function resolveCountryName(countryName, countryCode = "") {
    const normalizedCode = normalizeCountryCode(countryCode);
    if (normalizedCode && sourceCountryByCode.has(normalizedCode)) {
        return sourceCountryByCode.get(normalizedCode);
    }

    if (!countryName) {
        return null;
    }

    if (countrySet.has(countryName)) {
        return countryName;
    }

    const aliasMatch = COUNTRY_NAME_ALIASES[countryName];
    if (aliasMatch && countrySet.has(aliasMatch)) {
        return aliasMatch;
    }

    return normalizedCountryLookup.get(normalizeCountryName(countryName)) || null;
}

function metricCardMarkup(label, count, className, note) {
    return `
        <article class="metric-card">
            <span class="metric-label">
                <span class="metric-dot ${className}"></span>
                ${label}
            </span>
            <strong class="metric-value">${count}</strong>
            <span class="metric-note">${note}</span>
        </article>
    `;
}

function updateHeaderStats(country = "None", score = "--") {
    elements.selectedCountryLabel.textContent = country;
    elements.selectedScoreLabel.textContent = score;
    elements.mapTitle.textContent = country === "None" ? "World map" : `${country} passport access`;
}

function renderSummaryPlaceholder(title, copy) {
    elements.summaryContent.className = "summary-placeholder";
    elements.summaryContent.innerHTML = `
        <div>
            <p class="panel-eyebrow">Passport Summary</p>
            <h2 class="panel-title">${escapeHtml(title)}</h2>
            <p class="summary-copy">${escapeHtml(copy)}</p>
        </div>
    `;
}

function renderListPlaceholder(message) {
    elements.visaList.innerHTML = `
        <div class="list-empty">
            <p>${escapeHtml(message)}</p>
        </div>
    `;
}

function sortVisaEntries(selectedCountry, left, right) {
    const leftStatus = getDisplayStatus(left, selectedCountry);
    const rightStatus = getDisplayStatus(right, selectedCountry);

    if (STATUS_ORDER[leftStatus] !== STATUS_ORDER[rightStatus]) {
        return STATUS_ORDER[leftStatus] - STATUS_ORDER[rightStatus];
    }

    return left.country.localeCompare(right.country);
}

function countStatuses(visaData, selectedCountry) {
    const counts = {
        "Visa Free": 0,
        "Pre-travel authorisation": 0,
        "eVisa": 0,
        "Visa Required": 0,
        "No Data": 0
    };

    for (const entry of visaData) {
        const status = getDisplayStatus(entry, selectedCountry);
        if (status === "Selected passport") {
            continue;
        }
        counts[status] += 1;
    }

    return counts;
}

function renderSummary(visaData, selectedCountry, visaFreeScore) {
    const counts = countStatuses(visaData, selectedCountry);
    const destinationCount = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const originCode = visaData[0] ? visaData[0].origin_A3 : "";
    const flagMarkup = originCode
        ? `<img src="${escapeHtml(getFlagUrl(originCode))}" alt="${escapeHtml(selectedCountry)} flag">`
        : `<span class="flag-fallback">${escapeHtml(selectedCountry.slice(0, 2).toUpperCase())}</span>`;

    elements.summaryContent.className = "";
    elements.summaryContent.innerHTML = `
        <div class="country-summary-head">
            <div class="flag-frame">
                ${flagMarkup}
            </div>
            <div>
                <p class="panel-eyebrow">Selected Passport</p>
                <div class="summary-heading-row">
                    <h2 class="summary-country">${escapeHtml(selectedCountry)}</h2>
                    <span class="score-badge">Score ${escapeHtml(visaFreeScore)}</span>
                </div>
                <p class="summary-copy">
                    The current dataset covers ${destinationCount} destinations. Entry requirements are grouped by
                    access type in the breakdown below.
                </p>
            </div>
        </div>
        <div class="summary-metrics">
            ${metricCardMarkup("Visa free", counts["Visa Free"], "visa-free", "Direct entry")}
            ${metricCardMarkup("ETA / ESTA", counts["Pre-travel authorisation"], "pre-travel-auth", "Pre-travel clearance")}
            ${metricCardMarkup("eVisa", counts["eVisa"], "e-visa", "Government eVisa")}
            ${metricCardMarkup("Visa required", counts["Visa Required"], "visa-required", "Visa before travel")}
            ${metricCardMarkup("No data", counts["No Data"], "no-data", "Unclassified")}
        </div>
    `;
}

function renderVisaList(visaData, selectedCountry) {
    const entries = visaData
        .filter((entry) => {
            if (!entry.country) {
                return false;
            }

            const entryCountry = resolveCountryName(entry.country, entry.country_A3) || entry.country;
            return entryCountry !== selectedCountry;
        })
        .sort((left, right) => sortVisaEntries(selectedCountry, left, right));

    elements.listCount.textContent = `${entries.length} destinations`;
    elements.visaList.innerHTML = "";

    if (!entries.length) {
        renderListPlaceholder("No destinations were returned for this passport.");
        return;
    }

    const fragment = document.createDocumentFragment();

    for (const entry of entries) {
        const status = getDisplayStatus(entry, selectedCountry);
        const statusMeta = STATUS_META[status];
        const button = document.createElement("button");
        const targetCountry = resolveCountryName(entry.country, entry.country_A3);
        const canNavigate = Boolean(targetCountry);
        const flagMarkup = entry.country_A3
            ? `<img class="country-flag" src="${escapeHtml(getFlagUrl(entry.country_A3))}" alt="${escapeHtml(entry.country)} flag">`
            : `<span class="country-flag country-flag-fallback">${escapeHtml(entry.country.slice(0, 2).toUpperCase())}</span>`;

        button.type = "button";
        button.className = "visa-list-item";
        button.disabled = !canNavigate;

        if (canNavigate) {
            button.addEventListener("click", () => fetchCountryData(targetCountry));
        }

        button.innerHTML = `
            <span class="destination-meta">
                ${flagMarkup}
                <span class="country-copy">
                    <span class="country-name">${escapeHtml(entry.country)}</span>
                    <span class="country-hint">${canNavigate ? "Open this passport" : "Not available as a source passport"}</span>
                </span>
            </span>
            <span class="status-pill ${statusMeta.className}">${statusMeta.shortLabel}</span>
        `;

        fragment.appendChild(button);
    }

    elements.visaList.appendChild(fragment);
}

function buildFeatureStyle(feature, selectedCountry, dataByCode) {
    const featureCode = normalizeCountryCode(feature.properties.ISO_A3);
    const targetCountry = resolveCountryName(feature.properties.ADMIN, featureCode);
    const isNavigable = Boolean(targetCountry);

    if (!selectedCountry) {
        return {
            fillColor: isNavigable
                ? getThemeColor("--map-selectable", "#c6cfdd")
                : getThemeColor("--map-neutral", "#e0e5ec"),
            color: isNavigable ? "rgba(18, 31, 59, 0.52)" : "rgba(18, 31, 59, 0.2)",
            weight: isNavigable ? 0.9 : 0.55,
            fillOpacity: isNavigable ? 0.84 : 0.56
        };
    }

    const entry = dataByCode.get(featureCode);
    const status = getDisplayStatus(entry, selectedCountry);
    const color = STATUS_META[status].color;

    return {
        fillColor: color,
        color: isNavigable ? "rgba(18, 31, 59, 0.58)" : "rgba(18, 31, 59, 0.24)",
        weight: status === "Selected passport" ? 1.35 : 0.7,
        fillOpacity: status === "No Data" ? 0.5 : status === "Selected passport" ? 0.9 : 0.8
    };
}

function getFallbackFeatureStyle(selectedCountry = null) {
    if (!selectedCountry) {
        return {
            fillColor: getThemeColor("--map-neutral", "#e0e5ec"),
            color: "rgba(18, 31, 59, 0.2)",
            weight: 0.55,
            fillOpacity: 0.56
        };
    }

    return {
        fillColor: STATUS_META["No Data"].color,
        color: "rgba(18, 31, 59, 0.24)",
        weight: 0.7,
        fillOpacity: 0.5
    };
}

function buildFeatureHoverStyle(feature, selectedCountry, dataByCode) {
    const baseStyle = buildFeatureStyle(feature, selectedCountry, dataByCode);

    return {
        ...baseStyle,
        color: getThemeColor("--accent-strong", "#2147aa"),
        weight: (baseStyle.weight || 0.7) + 0.55,
        fillOpacity: Math.min(0.96, (baseStyle.fillOpacity || 0.8) + 0.08)
    };
}

function ensureMap() {
    if (map !== null) {
        return map;
    }

    map = L.map("map-container", {
        center: [20, 10],
        zoom: 2.15,
        minZoom: 2,
        zoomSnap: 0.25,
        maxBounds: [[-80, -185], [85, 185]],
        maxBoundsViscosity: 0.6,
        worldCopyJump: false,
        zoomControl: false,
        attributionControl: false
    });

    L.control.zoom({position: "bottomright"}).addTo(map);

    return map;
}

function loadWorldGeoJson() {
    if (!worldGeoJsonPromise) {
        worldGeoJsonPromise = fetch(appConfig.worldGeoJson).then((response) => {
            if (!response.ok) {
                throw new Error("Could not load map geometry.");
            }
            return response.json();
        });
    }

    return worldGeoJsonPromise;
}

async function renderMap(selectedCountry, visaData) {
    ensureMap();
    currentMapState = {
        selectedCountry,
        visaData: visaData || []
    };

    if (geoJsonLayer !== null) {
        geoJsonLayer.remove();
        geoJsonLayer = null;
    }

    const dataByCode = new Map(
        (visaData || [])
            .filter((entry) => entry && entry.country_A3)
            .map((entry) => [normalizeCountryCode(entry.country_A3), entry])
    );
    const geoJsonData = await loadWorldGeoJson();

    geoJsonLayer = L.geoJSON(geoJsonData, {
        interactive: true,
        style(feature) {
            try {
                return buildFeatureStyle(feature, selectedCountry, dataByCode);
            } catch (error) {
                console.warn("Failed to build feature style.", {
                    country: selectedCountry || "(initial map)",
                    featureName: feature?.properties?.ADMIN,
                    featureCode: feature?.properties?.ISO_A3,
                    error
                });
                return getFallbackFeatureStyle(selectedCountry);
            }
        },
        onEachFeature(feature, layer) {
            try {
                const mapCountryName = feature.properties.ADMIN;
                const targetCountry = resolveCountryName(mapCountryName, feature.properties.ISO_A3);

                layer.bindTooltip(targetCountry || mapCountryName, {
                    sticky: true,
                    direction: "auto",
                    offset: [0, -4]
                });

                if (targetCountry) {
                    layer.on("mouseover", () => {
                        try {
                            map.getContainer().style.cursor = "pointer";
                            layer.setStyle(buildFeatureHoverStyle(feature, selectedCountry, dataByCode));
                            if (typeof layer.bringToFront === "function") {
                                layer.bringToFront();
                            }
                        } catch (error) {
                            console.warn("Failed to apply hover style.", {
                                country: selectedCountry || "(initial map)",
                                featureName: feature?.properties?.ADMIN,
                                featureCode: feature?.properties?.ISO_A3,
                                error
                            });
                        }
                    });
                    layer.on("mouseout", () => {
                        map.getContainer().style.cursor = "";
                        if (geoJsonLayer !== null) {
                            geoJsonLayer.resetStyle(layer);
                        }
                    });
                    layer.on("click", () => fetchCountryData(targetCountry));
                }
            } catch (error) {
                console.warn("Failed to attach feature interactions.", {
                    country: selectedCountry || "(initial map)",
                    featureName: feature?.properties?.ADMIN,
                    featureCode: feature?.properties?.ISO_A3,
                    error
                });
            }
        }
    }).addTo(map);

    requestAnimationFrame(() => {
        map.setView([20, 10], 2.15, {animate: false});
        map.invalidateSize();
    });
}

function setLoadingState(isLoading) {
    elements.submitButton.disabled = isLoading;
    elements.submitButton.textContent = isLoading ? "Loading..." : "Update view";
}

async function postJson(path, payload) {
    const response = await fetch(buildUrl(path), {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(payload)
    });

    if (!response.ok) {
        throw new Error(`Request failed for ${path}`);
    }

    return response.json();
}

async function postText(path, payload, fallbackValue = "0") {
    try {
        const response = await fetch(buildUrl(path), {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            return fallbackValue;
        }

        const value = (await response.text()).trim();
        return value || fallbackValue;
    } catch (error) {
        return fallbackValue;
    }
}

async function fetchCountryData(country = null) {
    const selectedCountry = country || elements.select.value;
    const requestId = ++activeRequestId;

    if (!selectedCountry) {
        return;
    }

    elements.select.value = selectedCountry;
    updateHeaderStats(selectedCountry, "--");
    renderSummaryPlaceholder(`Loading ${selectedCountry}`, "Preparing the map and destination breakdown.");
    renderListPlaceholder("Loading destination breakdown...");
    elements.listCount.textContent = "Loading...";
    setLoadingState(true);

    let loadPhase = "request";

    try {
        const payload = {country: selectedCountry};
        const [rawVisaData, visaFreeScore] = await Promise.all([
            postJson("/country", payload),
            postText("/score", payload)
        ]);
        const visaData = Array.isArray(rawVisaData)
            ? rawVisaData.map((entry) => normalizeVisaEntry(entry))
            : [];

        if (requestId !== activeRequestId) {
            return;
        }

        if (!Array.isArray(visaData) || visaData.length === 0) {
            throw new Error(`No visa data returned for ${selectedCountry}`);
        }

        loadPhase = "summary";
        renderSummary(visaData, selectedCountry, visaFreeScore);

        loadPhase = "list";
        renderVisaList(visaData, selectedCountry);

        loadPhase = "map";
        try {
            await renderMap(selectedCountry, visaData);
        } catch (mapError) {
            console.error("Failed to render selected passport map.", {
                country: selectedCountry,
                apiBase: appConfig.apiBase || "(same-origin)",
                error: mapError
            });

            try {
                await renderMap(null, []);
            } catch (fallbackMapError) {
                console.error("Failed to render fallback map.", {
                    country: selectedCountry,
                    apiBase: appConfig.apiBase || "(same-origin)",
                    error: fallbackMapError
                });
            }
        }

        loadPhase = "header";
        updateHeaderStats(selectedCountry, visaFreeScore);
    } catch (error) {
        console.error("Failed to load passport data.", {
            country: selectedCountry,
            apiBase: appConfig.apiBase || "(same-origin)",
            phase: loadPhase,
            error
        });
        updateHeaderStats(selectedCountry, "--");
        renderSummaryPlaceholder("Could not load this passport", "Please try another country or retry in a moment.");
        renderListPlaceholder("The destination list could not be loaded.");
        elements.listCount.textContent = "Unavailable";
    } finally {
        setLoadingState(false);
    }
}

async function loadCountries() {
    const response = await fetch(buildUrl("/countries"));

    if (!response.ok) {
        throw new Error("Could not load the country list.");
    }

    const payload = await response.json();
    countryRecords = (Array.isArray(payload) ? payload : [])
        .map((record) => normalizeCountryRecord(record))
        .filter((record) => record.name)
        .sort((left, right) => left.name.localeCompare(right.name));
    countries = countryRecords.map((record) => record.name);
    countrySet = new Set(countries);
    rebuildCountryLookup();
    elements.passportCount.textContent = String(countries.length);

    const fragment = document.createDocumentFragment();
    for (const record of countryRecords) {
        fragment.appendChild(new Option(record.name, record.name));
    }

    elements.select.appendChild(fragment);
}

async function initializeApp() {
    initializeTheme();
    updateHeaderStats();
    ensureMap();

    elements.themeToggle.addEventListener("click", toggleTheme);
    elements.form.addEventListener("submit", (event) => {
        event.preventDefault();
        fetchCountryData();
    });

    try {
        await loadCountries();
        await renderMap(null, []);
    } catch (error) {
        console.error("Failed to initialize app.", {
            apiBase: appConfig.apiBase || "(same-origin)",
            worldGeoJson: appConfig.worldGeoJson,
            error
        });
        renderSummaryPlaceholder("Country list unavailable", "The app could not fetch the available passports.");
        renderListPlaceholder("The passport list could not be loaded.");
        elements.listCount.textContent = "Unavailable";
    }
}

document.addEventListener("DOMContentLoaded", initializeApp);
