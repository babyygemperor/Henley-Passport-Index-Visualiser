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
Object.assign(labels, {
    movement: "Freedom of movement", conditional: "Conditional", unlisted: "Not listed",
    all: "All passports", some: "Some passports",
    different: "Different rules", "N/A": "Home"
});
const groupClass = {
    movement: "movement", conditional: "conditional", unlisted: "unlisted",
    all: "movement", some: "arrival",
    ...Object.fromEntries(comparison.accents.map(key => [key, key]))
};
const colourClass = status => statusClass[status] || groupClass[status] || "unknown";
const compareNames = (a, b) => a.name.localeCompare(b.name, "en");
const normalize = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const flagUrl = code => "/static/flags/flag_" + code + ".svg";
const hour = 3600000;
let snapshot, selected, ranking, countries, selectedFilter = "";
let selection = [], comparing = false, mobility = false, inbound = false;
let places, choices;
let map, polygons, colours, activeRefresh = false, lastAttempt = 0;
const homeMarkers = new Map();
const countryBounds = new Map();
const picker = byId("select_country");
const addPicker = byId("add-passport");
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
    colours = Object.fromEntries([...Object.values(statusClass), ...Object.values(groupClass), "unknown", "border", "ink"]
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
    ranking = Object.entries(data.passports).map(([code, record]) => ({
        code, ...record, atlas: comparison.atlasScore(data, code)
    })).sort((a, b) => b.atlas - a.atlas || b.score - a.score || compareNames(a, b));
    let rank = 0;
    ranking.forEach((passport, i) => {
        if (passport.atlas !== ranking[i - 1]?.atlas) rank++;
        passport.rank = rank;
    });
    places = Object.fromEntries(data.destinations.map(([code, name], i) => {
        const visitors = ranking.filter(p => comparison.entryAccess.has(data.types[p.access[i]])).length;
        return [code, {code, name: data.passports[code]?.name || name, visitors}];
    }));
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

function route(codes, showMovement = mobility, byDestination = inbound) {
    return (byDestination ? "#destination/" : "#") + codes.join("+") + (showMovement ? "/movement" : "");
}

function goToCountry(code) {
    if (Object.hasOwn(choices, code)) location.hash = route([code]);
}

function renderSelection() {
    const noun = inbound ? "destination" : "passport";
    const options = Object.values(choices).sort(compareNames);
    picker.replaceChildren(...options.map(p => new Option(p.name, p.code)));
    picker.setAttribute("aria-label", "Choose " + noun);
    byId("picker-title").textContent = inbound ? "Destination" : "Passport";
    const toolbar = byId("passports");
    toolbar.setAttribute("aria-label", "Compared " + noun + "s");
    toolbar.hidden = !comparing;
    byId("end-compare").hidden = !comparing;
    byId("explorer").classList.toggle("comparing", comparing);
    byId("compare-picker").hidden = selection.length >= comparison.limit;
    byId("compare-label").textContent = comparing ? "Add " + noun : "Compare";
    addPicker.setAttribute("aria-label", "Add " + noun + " to comparison");
    addPicker.replaceChildren(new Option("Add a " + noun, ""), ...options
        .filter(p => !selection.includes(p.code)).map(p => new Option(p.name, p.code)));
    addPicker.options[0].disabled = true;
    toolbar.replaceChildren();
    if (!comparing) return;
    selection.forEach((code, index) => {
        const p = choices[code];
        const card = span("", "compare-card " + comparison.accents[index]);
        const name = span(p.name, "compare-name");
        name.title = p.name;
        const details = span("");
        details.append(name, span(inbound ? p.visitors + " with access" : "Atlas " + p.atlas + " · Rank #" + p.rank, "compare-stats"));
        const remove = document.createElement("button");
        remove.textContent = "×";
        remove.setAttribute("aria-label", "Remove " + p.name);
        remove.onclick = () => { location.hash = route(selection.filter(c => c !== code)); };
        card.append(flag(code), details, remove);
        toolbar.append(card);
        labels[comparison.accents[index]] = mobility ? code + " only" : "Best with " + code;
    });
}

function renderRoute() {
    if (!snapshot) return;
    const rankings = location.hash === "#rankings";
    const byDestination = location.hash.startsWith("#destination/");
    byId("explorer").hidden = rankings;
    byId("ranking-view").hidden = !rankings;
    byId("explore").setAttribute("aria-current", !rankings && !byDestination ? "page" : "false");
    byId("destinations").setAttribute("aria-current", byDestination ? "page" : "false");
    byId("rankings").setAttribute("aria-current", rankings ? "page" : "false");
    if (rankings) {
        if (document.body.classList.contains("expanded")) expandMap(false);
        renderRankings();
        return;
    }
    choices = byDestination ? places : Object.fromEntries(ranking.map(p => [p.code, p]));
    const state = comparison.parse(location.hash, choices, readPreference("passport") || "DEU");
    const changed = inbound !== byDestination || selection.join() !== state.codes.join();
    if (changed || mobility !== state.mobility) {
        selectedFilter = "";
        if (changed) search.value = "";
        byId("details").close();
        polygons?.eachLayer(layer => layer.closeTooltip());
    }
    inbound = byDestination;
    selection = state.codes;
    comparing = selection.length > 1;
    mobility = state.mobility;
    const code = selection[0];
    selected = code;
    const url = route(selection);
    if (location.hash !== url) history.replaceState(null, "", url);
    if (!inbound) savePreference("passport", code);
    const passports = selection.filter(c => snapshot.passports[c]);
    byId("explore").href = route(passports.length ? passports : [readPreference("passport") || "DEU"], mobility, false);
    byId("destinations").href = route(selection, mobility, true);
    byId("entry-view").setAttribute("aria-pressed", !mobility);
    byId("movement-view").setAttribute("aria-pressed", mobility);
    renderSelection();
    const country = choices[code];
    picker.value = code;
    byId("flag").src = flagUrl(code);
    byId("selected-country-label").textContent = country.name;
    byId("home-label").textContent = comparing ? (inbound ? "Selected destinations" : "Selected passports") : country.name;
    countries = comparison.destinations(snapshot, selection, mobility, inbound);
    byId("rank-stat").hidden = inbound;
    byId("movement-stat").hidden = !inbound;
    byId("score-title").textContent = inbound ? "With access" : "Atlas score";
    byId("selected-score-label").textContent = inbound ? country.visitors : country.atlas;
    byId("score-total").textContent = inbound ? "/ " + (ranking.length - Number(!!snapshot.passports[code])) : "pts";
    if (inbound) {
        byId("movement-count").textContent = [...countries.values()].filter(row =>
            comparison.movementStatus(row.results[0].rule) === "movement").length;
    } else {
        byId("rank").textContent = "#" + country.rank;
        byId("rank-total").textContent = "of " + ranking.length;
    }
    const listTitle = inbound ? "Passports" : "Destinations";
    byId("list-title").textContent = listTitle;
    search.placeholder = "Search " + listTitle.toLowerCase();
    search.setAttribute("aria-label", search.placeholder);
    byId("visa-list").setAttribute("aria-label", listTitle + " and entry rules");
    byId("atlas").setAttribute("aria-label", inbound ? "Incoming passport map" : "Passport access map");
    const note = byId("list-note");
    note.hidden = !mobility && !comparing && !inbound;
    note.textContent = mobility
        ? "Selected agreements only. Unlisted routes may have rights. Reviewed " + movement.reviewed + "."
        : comparing ? "Map colours show the best rule available in each row."
        : "Entry into " + country.name + " by passport. Access includes visa-free entry, visas on arrival and ETA / ESTA.";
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
        link.append(span("#" + p.rank), name, span(p.score), span(p.atlas));
        return link;
    });
    list.replaceChildren(...(rows.length ? rows : [span("No matching passports", "empty")]));
}

function renderCategories() {
    const distribution = byId("distribution");
    const buttons = byId("categories");
    buttons.replaceChildren();
    distribution.replaceChildren();
    filter.replaceChildren(new Option(inbound ? "All passports" : "All destinations", ""));
    if (comparing) filter.add(new Option(labels.different, "different"));
    labels.all = inbound ? "All destinations" : "All passports";
    labels.some = inbound ? "Some destinations" : "Some passports";
    const accents = comparison.accents.slice(0, selection.length);
    if (comparing && !mobility) {
        for (const key of accents) filter.add(new Option(labels[key] + " only", key));
    }
    const groups = !mobility ? comparison.preference : comparing
        ? ["all", ...accents, ...(selection.length > 2 ? ["some"] : []), "conditional", "unlisted"]
        : ["movement", "conditional", "unlisted"];
    for (const status of groups) {
        const count = [...countries.values()].filter(d => d.status === status).length;
        if ((status === "Entry restricted" || (comparing && status === "conditional")) && !count) continue;
        const segment = span("", colourClass(status));
        segment.style.flexGrow = count;
        if (count) distribution.append(segment);
        const button = document.createElement("button");
        button.dataset.status = status;
        button.append(span("", "dot " + colourClass(status)), span(status === "movement" ? "Free movement" : labels[status]), span(count, "value"));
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
    chip.textContent = selectedFilter ? labels[selectedFilter] + "  ×" : "";
    for (const btn of byId("categories").children) {
        btn.setAttribute("aria-pressed", btn.dataset.status === selectedFilter);
    }
    polygons?.setStyle(mapStyle);
    renderDestinations();
}

function matches(entry) {
    if (!selectedFilter) return true;
    if (!mobility && comparison.accents.includes(selectedFilter)) return entry?.best === selectedFilter;
    return selectedFilter === "different" ? entry?.differs : entry?.status === selectedFilter;
}

function ruleBadge(result) {
    const status = comparison.displayStatus(result, mobility);
    const badge = span("", "badge " + colourClass(status));
    const text = comparing && status === "movement" ? "Free movement" : labels[status];
    badge.append(span("", "dot"), text);
    return badge;
}

function resultText(result) {
    const right = comparison.movementStatus(result.rule);
    if (result.status === "N/A") return "Home";
    if (right === "movement") {
        return labels.movement + " · " + labels[result.status] + (result.rule.residence ? " · Apply for residence" : "");
    }
    return labels[result.status] + (mobility || result.rule ? " · " + labels[right] : "");
}

function secondaryRule(result) {
    if (result.rule?.residence) return labels[result.status] + " · Apply for residence";
    if (mobility || (result.rule && !result.rule.conditional)) return labels[result.status];
    return result.rule ? labels.conditional : "";
}

function compareHeader() {
    const head = span("", "matrix-row matrix-head");
    head.append(span(inbound ? "Passport" : "Destination"));
    selection.forEach((code, index) => {
        const col = span("", "matrix-origin " + comparison.accents[index]);
        col.title = choices[code].name;
        col.append(span("", "dot"), code);
        head.append(col);
    });
    return head;
}

function renderDestinations() {
    const query = normalize(search.value);
    const entries = [...countries.values()].filter(d => (comparing || d.code !== selected) && matches(d)
        && normalize(d.name + " " + d.code).includes(query));
    const priority = entry => entry.results.some(r => r.rule && !r.rule.conditional) ? 2
        : entry.results.some(r => r.rule) ? 1 : 0;
    entries.sort(mobility ? (a, b) => priority(b) - priority(a) || compareNames(a, b) : compareNames);
    byId("list-count").textContent = entries.length;
    const list = byId("visa-list");
    const fragment = document.createDocumentFragment();
    if (comparing) {
        list.style.setProperty("--columns", selection.length);
        fragment.append(compareHeader());
    }
    for (const entry of entries) {
        const {code, name, results} = entry;
        const row = document.createElement(comparing ? "button" : "div");
        row.className = "destination" + (comparing ? " matrix-row" : "");
        const title = document.createElement(!comparing && choices[code] ? "a" : "span");
        title.className = "destination-name";
        title.append(flag(code), span(name, "name"));
        if (title.tagName === "A") {
            title.href = route([code]);
            title.title = "View " + name + (inbound ? " as a destination" : " passport");
        }
        row.append(title);
        if (comparing) {
            row.setAttribute("aria-label", name + ". " + results.map((r, i) => selection[i] + ": " + resultText(r)).join(". "));
            row.onclick = () => showDetails(entry);
            for (const r of results) {
                const cell = span("", "matrix-cell");
                cell.append(ruleBadge(r));
                const note = secondaryRule(r);
                if (note && r.status !== "N/A") cell.append(span(note, "right-note"));
                row.append(cell);
            }
        } else {
            const r = results[0];
            const badge = ruleBadge(r);
            if (r.rule || mobility) {
                const button = document.createElement("button");
                button.className = "rule-info";
                button.append(badge);
                button.append(span(secondaryRule(r) + " ↗", "right-note"));
                button.onclick = () => showDetails(entry);
                row.append(button);
            } else row.append(badge);
        }
        fragment.append(row);
    }
    if (!entries.length) fragment.append(span(inbound ? "No matching passports" : "No matching destinations", "empty"));
    list.replaceChildren(fragment);
    list.scrollTop = 0;
}

function paragraph(text) {
    const p = document.createElement("p");
    p.textContent = text;
    return p;
}

function showDetails(entry) {
    const body = byId("detail-content");
    body.replaceChildren();
    byId("detail-title").textContent = entry?.name || (mobility ? "Freedom of movement" : "Entry rules");
    if (!entry) {
        if (inbound) body.append(paragraph("Destinations shows entry rules for each incoming passport. The access count uses Henley entry rules and excludes the destination's own passport."));
        body.append(paragraph("Atlas awards 2 points for freedom of movement and 1 for visa-free entry, visa on arrival or ETA / ESTA. Each route counts once. The original Henley score is shown in Rankings."));
        body.append(paragraph("Free movement includes nationality-based residence routes. Where marked, you must apply and receive approval before settling or working. Routes limited to particular jobs, worker categories or quotas are conditional and earn no bonus."));
        body.append(paragraph(mobility
            ? "Comparison colours show who has documented freedom of movement. Conditional routes are listed separately."
            : "Comparisons show the best rule in this order: free movement, visa free, visa on arrival, ETA / ESTA, eVisa, visa required, restricted. Selected countries are marked separately."));
    } else {
        for (const r of entry.results) {
            const heading = span("", "country");
            const column = inbound ? r.destination : r.origin;
            heading.append(flag(column), inbound ? "To " + places[column].name : snapshot.passports[column].name);
            body.append(heading, paragraph(resultText(r)));
            if (!r.rule) continue;
            const link = document.createElement("a");
            link.href = r.rule.url;
            link.target = "_blank";
            link.rel = "noopener";
            link.textContent = r.rule.name + " ↗";
            body.append(link, paragraph(r.rule.text));
        }
    }
    body.append(paragraph("Movement agreements reviewed " + movement.reviewed + ". Coverage is partial. Check eligibility with the destination authorities."));
    byId("details").showModal();
}

function mapStyle(feature) {
    const entry = countries.get(feature.properties.ISO_A3);
    const home = selection.includes(feature.properties.ISO_A3);
    const muted = !home && !matches(entry);
    return {
        fillColor: home ? colours.home : colours[colourClass(entry?.status)],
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
        if (!item) tip.append(span(selection.includes(code) ? "Selected destination" : "No data", "tooltip-status"));
        else for (const r of item.results) {
            const prefix = inbound ? "To " + r.destination + " · " : comparing ? r.origin + " · " : "";
            tip.append(span(prefix + resultText(r), "tooltip-status"));
        }
        return tip;
    }, {sticky: true, direction: "top"});
    layer.on("mouseover", () => layer.setStyle({color: colours.ink, weight: 1.5, fillOpacity: 1}));
    layer.on("mouseout", () => layer.setStyle(mapStyle(feature)));
    layer.on("click", () => {
        if (comparing || mobility) {
            if (countries.has(code)) showDetails(countries.get(code));
        } else goToCountry(code);
    });
    layer.on("add", () => {
        const el = layer.getElement();
        el.dataset.code = code;
        if (!places[code]) el.style.cursor = "default";
    });
}

function markSmallPassport() {
    for (const marker of homeMarkers.values()) marker.remove();
    homeMarkers.clear();
    for (const code of selection) {
        const bounds = countryBounds.get(code);
        if (!bounds) continue;
        const size = map.project(bounds.getNorthEast()).subtract(map.project(bounds.getSouthWest()));
        if (Math.max(size.x, -size.y) >= 9) continue;
        const marker = L.circleMarker(bounds.getCenter(), {
            radius: 5, weight: 2, fillOpacity: 1, interactive: false, color: colours.ink, fillColor: colours.home
        }).addTo(map);
        homeMarkers.set(code, marker);
    }
}

function fitMap() {
    map.invalidateSize({animate: false, pan: false});
    const bounds = [[-57, -180], [84, 180]];
    const narrow = map.getSize().x < 730;
    map.setMinZoom(0);
    map.fitBounds(bounds, {animate: false, paddingTopLeft: [6, narrow ? 38 : 8], paddingBottomRight: [6, narrow ? 46 : 8]});
    map.setMinZoom(map.getZoom());
}

async function drawMap() {
    const retry = byId("retry-map");
    retry.hidden = true;
    try {
        if (!map) {
            map = L.map("map-container", {
                zoomControl: false, attributionControl: false, zoomSnap: 0,
                maxZoom: 8, minZoom: 0, scrollWheelZoom: true, wheelPxPerZoomLevel: 110,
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
        const response = await fetch("/static/countries.geojson?v=3");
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
window.addEventListener("keydown", event => {
    if (event.key === "Escape" && !byId("details").open) expandMap(false);
});
byId("share-link").onclick = async () => {
    const url = new URL(location.href);
    url.hash = route(selection);
    try {
        await navigator.clipboard.writeText(url.href);
        const label = byId("share-link").querySelector("span");
        label.textContent = "Copied";
        setTimeout(() => { label.textContent = "Copy link"; }, 2000);
    } catch { window.prompt("Copy passport link", url.href); }
};
picker.onchange = () => goToCountry(picker.value);
addPicker.onchange = () => {
    if (addPicker.value) location.hash = route([...selection, addPicker.value]);
};
byId("end-compare").onclick = () => goToCountry(selected);
byId("entry-view").onclick = () => { location.hash = route(selection, false); };
byId("movement-view").onclick = () => { location.hash = route(selection, true); };
byId("view-help").onclick = () => showDetails();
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
