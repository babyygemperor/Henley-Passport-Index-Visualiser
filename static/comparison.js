"use strict";

const comparison = (() => {
    const limit = 4;
    const preference = ["movement", "Visa Free", "Visa on arrival", "Pre-travel authorisation",
        "eVisa", "Visa Required", "Entry restricted"];
    const entryAccess = new Set(["Visa Free", "Visa on arrival", "Pre-travel authorisation"]);
    const accents = ["first", "second", "third", "fourth"];

    function parse(hash, choices, fallback) {
        const inbound = hash.startsWith("#destination/");
        const [codes, view] = hash.slice(1).replace(/^(destination|compare)\//, "").split("/");
        const valid = code => Object.hasOwn(choices, code);
        const selected = [...new Set(codes.toUpperCase().split("+").filter(valid))].slice(0, limit);
        if (!selected.length) selected.push(valid(fallback) ? fallback : Object.keys(choices)[0]);
        // Existing + links opened a combined score before modes were split.
        const mode = selected.length === 1 ? "single" :
            inbound || hash.startsWith("#compare/") ? "compare" : "combine";
        return {codes: selected, mobility: view === "movement", inbound, mode};
    }

    function route(codes, {mobility, inbound, mode}) {
        const prefix = inbound ? "#destination/" : codes.length > 1 && mode === "compare" ? "#compare/" : "#";
        return prefix + codes.join("+") + (mobility ? "/movement" : "");
    }

    function movementStatus(rule) {
        if (!rule) return "unlisted";
        return rule.conditional ? "conditional" : "movement";
    }

    function displayStatus(result, mobility) {
        if (result.status === "N/A") return "N/A";
        const right = movementStatus(result.rule);
        return mobility || right === "movement" ? right : result.status;
    }

    function routeResult(data, origin, destination, index) {
        const status = data.types[data.passports[origin].access[index]];
        return {origin, destination, status, rule: movement.lookup(origin, destination)};
    }

    function points(result) {
        const status = displayStatus(result, false);
        return status === "movement" ? 2 : Number(entryAccess.has(status));
    }

    function addPlace(coverage, place) {
        coverage.reachable++;
        // Avoid partial percentages when a new destination lacks geography.
        coverage.population += place?.population ?? NaN;
        coverage.area += place?.area ?? NaN;
    }

    // The map marks every citizenship as home, but another passport may
    // still earn points on that route. Never add two scores for one place.
    function metrics(data, codes, geography, baseline = codes[0]) {
        let atlas = 0;
        const coverage = {reachable: 0, population: 0, area: 0};
        const withEVisa = {...coverage};
        const byDestination = new Uint8Array(data.destinations.length);
        const improved = new Set();
        data.destinations.forEach(([destination], index) => {
            let best = 0, original = 0, hasEVisa = false;
            for (const origin of codes) {
                const result = routeResult(data, origin, destination, index);
                if (result.status === "eVisa") hasEVisa = true;
                const value = points(result);
                if (origin === baseline) original = value;
                best = Math.max(best, value);
            }
            if (best > original) improved.add(destination);
            byDestination[index] = best;
            atlas += best;
            const reachable = best > 0 || codes.includes(destination);
            const place = geography?.destinations[destination];
            if (reachable) addPlace(coverage, place);
            if (reachable || hasEVisa) addPlace(withEVisa, place);
        });
        return {atlas, ...coverage, withEVisa, improved, byDestination};
    }

    function additionalPoints(current, candidate) {
        return candidate.byDestination.reduce((gain, value, i) =>
            gain + Math.max(0, value - current.byDestination[i]), 0);
    }

    function atlasScore(data, origin) {
        return metrics(data, [origin]).atlas;
    }

    function rankPassports(data, geography) {
        const rows = Object.entries(data.passports).map(([code, passport]) => ({
            ...passport, code, ...metrics(data, [code], geography)
        })).sort((a, b) => b.atlas - a.atlas || a.name.localeCompare(b.name, "en"));
        rows.forEach((passport, index) => {
            const previous = rows[index - 1];
            passport.rank = previous?.atlas === passport.atlas ? previous.rank : index + 1;
        });
        return rows;
    }

    function group(keys) {
        if (keys.includes("N/A")) return "N/A";
        if (keys.length === 1) return keys[0];
        const total = keys.filter(key => key === "movement").length;
        if (total === keys.length) return "all";
        if (total === 1) return accents[keys.indexOf("movement")];
        if (total > 1) return "some";
        return keys.includes("conditional") ? "conditional" : "unlisted";
    }

    function destinations(data, codes, mobility, inbound = false, combine = false) {
        const indices = new Map(data.destinations.map(([code], i) => [code, i]));
        const rows = inbound ? Object.entries(data.passports).map(([code, p]) => [code, p.name]) : data.destinations;
        return new Map(rows.map(([code, name]) => {
            const results = codes.map(choice => {
                const origin = inbound ? code : choice;
                const destination = inbound ? choice : code;
                return routeResult(data, origin, destination, indices.get(destination));
            });
            const keys = results.map(r => displayStatus(r, mobility));
            const home = keys.includes("N/A");
            const order = mobility ? ["movement", "conditional", "unlisted"] : preference;
            const status = home ? "N/A" : mobility && !combine ? group(keys) : order.find(key => keys.includes(key));
            const winners = results.filter((_, i) => keys[i] === status);
            const best = winners.length === keys.length ? "all" : winners.length === 1 ? accents[keys.indexOf(status)] : "some";
            return [code, {
                code, name: data.passports[code]?.name || name, results,
                status, best: home || mobility ? null : best, winners,
                differs: !home && (new Set(keys).size > 1 || (!mobility && new Set(results.map(r => r.status)).size > 1))
            }];
        }));
    }

    return {limit, accents, preference, parse, route, destinations, movementStatus, displayStatus,
        metrics, additionalPoints, atlasScore, rankPassports, entryAccess};
})();
