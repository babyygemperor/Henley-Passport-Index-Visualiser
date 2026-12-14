"use strict";

const byId = id => document.getElementById(id);
const config = document.body.dataset;
const dailyFeed = "https://raw.githubusercontent.com/babyygemperor/Henley-Passport-Index-Visualiser/passport-data/latest.json";
const labels = {
    "Visa Free": "Visa free",
    "Visa on arrival": "Visa on arrival",
    "Pre-travel authorisation": "ETA / ESTA",
    "eVisa": "eVisa",
    "Visa Required": "Visa required",
    "Entry restricted": "Restricted"
};
const statusClass = {
    "Visa Free": "free",
    "Visa on arrival": "arrival",
    "Pre-travel authorisation": "eta",
    "eVisa": "electronic",
    "Visa Required": "required",
    "Entry restricted": "restricted",
    "N/A": "home"
};
const categories = Object.keys(labels);
const compareNames = (a, b) => a.name.localeCompare(b.name, "en");
const normalize = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const flagUrl = code => "/static/flags/flag_" + code + ".svg";
const hour = 3600000;
let snapshot, selected, ranking, countries, selectedFilter = "";
let map, polygons, colours, activeRefresh = false, lastAttempt = 0;
let homeMarker;
const countryBounds = new Map();
const picker = byId("select_country");
const search = byId("destination-search");
const filter = byId("filter");

function readPreference(key) {
    try { return localStorage.getItem(key); } catch { return null; }
}

function savePreference(key, value) {
    try { localStorage.setItem(key, value); } catch { /* Private browsing can disable storage. */ }
}

function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const dark = theme === "dark";
    byId("theme-toggle").querySelector("use").setAttribute("href", dark ? "#sun" : "#moon");
    byId("theme-toggle").title = dark ? "Use light theme" : "Use dark theme";
    const style = getComputedStyle(document.documentElement);
    colours = Object.fromEntries([...Object.values(statusClass), "unknown", "border", "ink"]
        .map(key => [key, style.getPropertyValue("--" + key).trim()]));
    polygons?.setStyle(mapStyle);
    markSmallPassport();
}

function validate(data) {
    const {passports, destinations, types, checked} = data;
    const codePattern = /^[A-Z]{3}$/;
    if ((checked !== null && !Number.isFinite(Date.parse(checked))) || !Array.isArray(destinations)
        || destinations.length < 227 || Object.keys(passports).length < 199) throw Error("Incomplete dataset");
    const codes = destinations.map(([code, name]) => {
        if (!codePattern.test(code) || !name || typeof name !== "string") throw Error("Invalid destination");
        return code;
    });
    if (new Set(codes).size !== codes.length) throw Error("Duplicate destination");
    for (const [code, {name, access, score}] of Object.entries(passports)) {
        if (!codePattern.test(code) || !name || typeof name !== "string"
            || !Number.isInteger(score) || score < 0 || score >= codes.length
            || typeof access !== "string" || access.length !== codes.length
            || types[access[codes.indexOf(code)]] !== "N/A"
            || [...access].some(key => !Object.hasOwn(statusClass, types[key]))) throw Error("Invalid passport");
    }
    return data;
}

async function fetchSnapshot(url) {
    const response = await fetch(url, {cache: "no-store", signal: AbortSignal.timeout(12000)});
    if (!response.ok) throw Error("Data unavailable");
    return validate(await response.json());
}

function showDate() {
    const stamp = byId("freshness");
    if (!snapshot?.checked) {
        stamp.textContent = "Check date unavailable";
        stamp.classList.add("delayed");
        return;
    }
    const date = new Date(snapshot.checked);
    const stale = Date.now() - date.getTime() > 30 * hour;
    stamp.classList.toggle("delayed", stale);
    stamp.textContent = (stale ? "Update delayed · " : "Checked ") +
        date.toLocaleDateString("en-GB", {day: "numeric", month: "short", year: "numeric"});
    stamp.title = "Last successful Henley fetch · " + date.toLocaleString();
}

function useData(data) {
    if (snapshot?.checked && (!data.checked || Date.parse(data.checked) <= Date.parse(snapshot.checked))) return;
    snapshot = data;
    showDate();
    ranking = Object.entries(data.passports).map(([code, record]) => ({code, ...record}))
        .sort((a, b) => b.score - a.score || compareNames(a, b));
    let rank = 0;
    ranking.forEach((passport, i) => {
        if (passport.score !== ranking[i - 1]?.score) rank++;
        passport.rank = rank;
    });
    picker.replaceChildren(...[...ranking].sort(compareNames).map(p => new Option(p.name, p.code)));
    renderRoute();
}

async function refresh() {
    if (activeRefresh) return;
    activeRefresh = true;
    lastAttempt = Date.now();
    const notice = byId("notice");
    try {
        if (config.fallback) {
            // The release copy and the last successful fetch also work during a feed outage.
            if (!snapshot) {
                try { useData(validate(JSON.parse(readPreference("passportSnapshot")))); } catch {}
            }
            const urls = [dailyFeed, config.fallback];
            const [live] = await Promise.allSettled(urls.map(async url => {
                const data = await fetchSnapshot(url);
                if (!data.checked) throw Error("Missing check date");
                useData(data);
            }));
            if (!snapshot) throw Error("No usable snapshot");
            savePreference("passportSnapshot", JSON.stringify(snapshot));
            if (live.status === "rejected") throw live.reason;
        } else {
            const base = config.apiBase === "same-origin" ? "" : config.apiBase.replace(/\/$/, "");
            const data = await fetchSnapshot(base + "/dataset").catch(error => {
                if (!base) throw error;
                return fetchSnapshot(dailyFeed);
            });
            useData(data);
        }
        notice.hidden = true;
    } catch (error) {
        console.warn("Refresh failed", error);
        notice.textContent = snapshot ? "Daily update unavailable. Showing the last saved data. " : "Unable to load passport data. ";
        const retry = document.createElement("button");
        retry.textContent = "Retry";
        retry.onclick = refresh;
        notice.append(retry);
        notice.hidden = false;
    } finally {
        showDate();
        activeRefresh = false;
    }
}

function goToPassport(code) {
    if (snapshot.passports[code]) location.hash = code;
}

function renderRoute() {
    if (!snapshot) return;
    const rankings = location.hash === "#rankings";
    byId("explorer").hidden = rankings;
    byId("ranking-view").hidden = !rankings;
    byId("explore").setAttribute("aria-current", rankings ? "false" : "page");
    byId("rankings").setAttribute("aria-current", rankings ? "page" : "false");
    if (rankings) {
        renderRankings();
        return;
    }
    const requested = location.hash.slice(1).toUpperCase();
    const code = [requested, readPreference("passport"), "DEU"].find(c => Object.hasOwn(snapshot.passports, c)) || ranking[0].code;
    if (requested !== code) history.replaceState(null, "", "#" + code);
    if (selected !== code) {
        selectedFilter = "";
        search.value = "";
        selected = code;
    }
    savePreference("passport", code);
    byId("explore").href = "#" + code;
    const passport = ranking.find(p => p.code === code);
    picker.value = code;
    byId("flag").src = flagUrl(code);
    byId("selected-country-label").textContent = passport.name;
    byId("home-label").textContent = passport.name;
    byId("selected-score-label").textContent = passport.score;
    byId("score-total").textContent = "/ " + (snapshot.destinations.length - 1);
    byId("rank").textContent = "#" + passport.rank;
    byId("rank-total").textContent = "of " + ranking.length;
    countries = new Map(snapshot.destinations.map(([id, name], i) => [id, {
        code: id, name: snapshot.passports[id]?.name || name, status: snapshot.types[passport.access[i]]
    }]));
    renderCategories();
    applyFilter(selectedFilter);
    if (!map) drawMap();
    else markSmallPassport();
}

function flag(code) {
    const img = document.createElement("img");
    img.className = "flag";
    img.alt = "";
    img.loading = "lazy";
    img.src = flagUrl(code);
    img.onerror = () => { img.style.visibility = "hidden"; };
    return img;
}

function span(content, className = "") {
    const node = document.createElement("span");
    node.textContent = content;
    node.className = className;
    return node;
}

function renderRankings() {
    const query = normalize(byId("rank-search").value);
    const list = byId("rank-list");
    const rows = ranking.filter(p => normalize(p.name + " " + p.code).includes(query)).map(p => {
        const link = document.createElement("a");
        link.href = "#" + p.code;
        link.className = "rank-line";
        const name = span("", "country");
        name.append(flag(p.code), p.name);
        link.append(span("#" + p.rank), name, span(p.score));
        return link;
    });
    list.replaceChildren(...(rows.length ? rows : [span("No matching passports", "empty")]));
}

function renderCategories() {
    const distribution = byId("distribution");
    const buttons = byId("categories");
    buttons.replaceChildren();
    distribution.replaceChildren();
    filter.replaceChildren(new Option("All requirements", ""));
    for (const status of categories) {
        const count = [...countries.values()].filter(d => d.status === status).length;
        if (status === "Entry restricted" && !count) continue;
        const segment = span("", statusClass[status]);
        segment.style.flexGrow = count;
        if (count) distribution.append(segment);
        const button = document.createElement("button");
        button.dataset.status = status;
        button.append(span("", "dot " + statusClass[status]), span(labels[status]), span(count, "value"));
        button.onclick = () => applyFilter(selectedFilter === status ? "" : status);
        buttons.append(button);
        filter.add(new Option(labels[status], status));
    }
}

function applyFilter(status) {
    filter.value = status;
    selectedFilter = filter.value;
    const chip = byId("active-filter");
    chip.hidden = !selectedFilter;
    chip.textContent = labels[selectedFilter] + "  ×";
    for (const btn of byId("categories").children) {
        btn.setAttribute("aria-pressed", btn.dataset.status === selectedFilter);
    }
    polygons?.setStyle(mapStyle);
    renderDestinations();
}

function renderDestinations() {
    const query = normalize(search.value);
    const entries = [...countries.values()].filter(d => d.code !== selected
        && (!selectedFilter || d.status === selectedFilter)
        && normalize(d.name + " " + d.code).includes(query)).sort(compareNames);
    byId("list-count").textContent = entries.length;
    const list = byId("visa-list");
    const fragment = document.createDocumentFragment();
    for (const {code, name, status} of entries) {
        const row = document.createElement(snapshot.passports[code] ? "a" : "div");
        row.className = "destination";
        if (snapshot.passports[code]) {
            row.href = "#" + code;
            row.title = "View " + name + " passport";
        }
        const badge = span("", "badge " + statusClass[status]);
        badge.append(span("", "dot"), labels[status]);
        row.append(flag(code), span(name, "name"), badge);
        fragment.append(row);
    }
    if (!entries.length) fragment.append(span("No matching destinations", "empty"));
    list.replaceChildren(fragment);
    list.scrollTop = 0;
}

function mapStyle(feature) {
    const entry = countries.get(feature.properties.ISO_A3);
    const home = entry?.code === selected;
    const muted = selectedFilter && !home && entry?.status !== selectedFilter;
    return {
        fillColor: colours[statusClass[entry?.status] || "unknown"],
        fillOpacity: muted ? 0.15 : 1,
        color: home ? colours.ink : colours.border,
        weight: home ? 1.5 : 0.65
    };
}

function attachCountry(feature, layer) {
    const code = feature.properties.ISO_A3;
    countryBounds.set(code, layer.getBounds());
    layer.bindTooltip(() => {
        const item = countries.get(code);
        const tip = span(item?.name || feature.properties.ADMIN);
        tip.append(span(item ? labels[item.status] || "Selected passport" : "No data", "tooltip-status"));
        return tip;
    }, {sticky: true, direction: "top"});
    layer.on("mouseover", () => layer.setStyle({color: colours.ink, weight: 1.5, fillOpacity: 1}));
    layer.on("mouseout", () => layer.setStyle(mapStyle(feature)));
    layer.on("click", () => goToPassport(code));
    layer.on("add", () => {
        const el = layer.getElement();
        el.dataset.code = code;
        if (!snapshot.passports[code]) el.style.cursor = "default";
    });
}

function markSmallPassport() {
    const bounds = countryBounds.get(selected);
    if (!bounds) return;
    const size = map.project(bounds.getNorthEast()).subtract(map.project(bounds.getSouthWest()));
    if (Math.max(size.x, -size.y) >= 9) {
        homeMarker?.remove();
        return;
    }
    if (!homeMarker) {
        homeMarker = L.circleMarker(bounds.getCenter(), {radius: 5, weight: 2, fillOpacity: 1, interactive: false});
    }
    homeMarker.setLatLng(bounds.getCenter()).setStyle({color: colours.ink, fillColor: colours.home});
    homeMarker.addTo(map).bringToFront();
}

function fitMap() {
    map.invalidateSize({animate: false, pan: false});
    const bounds = [[-57, -180], [84, 180]];
    const narrow = map.getSize().x < 730;
    map.setMinZoom(0);
    map.fitBounds(bounds, {animate: false, paddingTopLeft: [6, 8], paddingBottomRight: [6, narrow ? 46 : 8]});
    map.setMinZoom(map.getZoom());
}

async function drawMap() {
    const retry = byId("retry-map");
    retry.hidden = true;
    try {
        if (!map) {
            map = L.map("map-container", {
                zoomControl: false, attributionControl: false, zoomSnap: 0,
                maxZoom: 8, minZoom: 0, scrollWheelZoom: false,
                maxBounds: [[-85, -190], [85, 190]], maxBoundsViscosity: 1
            });
            fitMap();
            new ResizeObserver(() => {
                if (!byId("explorer").hidden) fitMap();
            }).observe(map.getContainer());
            byId("zoom-in").onclick = () => map.zoomIn();
            byId("zoom-out").onclick = () => map.zoomOut();
            byId("reset-map").onclick = fitMap;
        }
        const response = await fetch("/static/countries.geojson?v=2");
        if (!response.ok) throw Error("Missing boundaries");
        polygons = L.geoJSON(await response.json(), {style: mapStyle, onEachFeature: attachCountry}).addTo(map);
        map.on("zoomend", markSmallPassport);
        markSmallPassport();
    } catch (error) {
        console.error("Map unavailable", error);
        retry.hidden = false;
    }
}

function expandMap(expand) {
    document.body.classList.toggle("expanded", expand);
    const button = byId("expand-map");
    button.setAttribute("aria-label", button.title = expand ? "Close expanded map" : "Expand map");
    button.querySelector("use").setAttribute("href", expand ? "#close" : "#expand");
    document.querySelector("header").inert = expand;
    for (const el of document.querySelectorAll(".toolbar,.destinations,footer")) el.inert = expand;
}

const scheme = matchMedia("(prefers-color-scheme: dark)");
const systemTheme = () => scheme.matches ? "dark" : "light";
setTheme(readPreference("themePreference") || systemTheme());
scheme.addEventListener("change", () => {
    if (!readPreference("themePreference")) setTheme(systemTheme());
});
byId("theme-toggle").onclick = () => {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    setTheme(theme);
    savePreference("themePreference", theme);
};
byId("retry-map").onclick = drawMap;
byId("expand-map").onclick = () => expandMap(!document.body.classList.contains("expanded"));
window.addEventListener("keydown", event => { if (event.key === "Escape") expandMap(false); });
byId("share-link").onclick = async () => {
    const url = new URL(location.href);
    url.hash = selected;
    try {
        await navigator.clipboard.writeText(url.href);
        const label = byId("share-link").querySelector("span");
        label.textContent = "Copied";
        setTimeout(() => { label.textContent = "Copy link"; }, 2000);
    } catch { window.prompt("Copy passport link", url.href); }
};
picker.onchange = () => goToPassport(picker.value);
filter.onchange = () => applyFilter(filter.value);
search.oninput = renderDestinations;
byId("active-filter").onclick = () => applyFilter("");
byId("rank-search").oninput = renderRankings;
window.addEventListener("hashchange", () => {
    renderRoute();
    if (!document.body.classList.contains("expanded")) window.scrollTo(0, 0);
});
setInterval(() => { if (!document.hidden) refresh(); }, hour);
document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastAttempt > 5 * 60000) refresh();
});
refresh();
