"use strict";

const comparison = (() => {
    const limit = 4;
    const preference = ["movement", "Visa Free", "Visa on arrival", "Pre-travel authorisation",
        "eVisa", "Visa Required", "Entry restricted"];
    const entryAccess = new Set(["Visa Free", "Visa on arrival", "Pre-travel authorisation"]);
    const accents = ["first", "second", "third", "fourth"];

    function parse(hash, choices, fallback) {
        const [codes, view] = hash.slice(1).replace(/^destination\//, "").split("/");
        const valid = code => Object.hasOwn(choices, code);
        const selected = [...new Set(codes.toUpperCase().split("+").filter(valid))].slice(0, limit);
        if (!selected.length) selected.push(valid(fallback) ? fallback : Object.keys(choices)[0]);
        return {codes: selected, mobility: view === "movement"};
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

    // Keep the original Henley score intact. An eligible movement route is
    // worth two points in total, even if the visit already earned one.
    function atlasScore(data, origin) {
        const passport = data.passports[origin];
        let score = passport.score;
        data.destinations.forEach(([code], i) => {
            if (movementStatus(movement.lookup(origin, code)) !== "movement") return;
            score += entryAccess.has(data.types[passport.access[i]]) ? 1 : 2;
        });
        return score;
    }

    function rankPassports(data) {
        const rows = Object.entries(data.passports).map(([code, passport]) => ({
            ...passport, code, atlas: atlasScore(data, code)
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

    function destinations(data, codes, mobility, inbound = false) {
        const indices = new Map(data.destinations.map(([code], i) => [code, i]));
        const rows = inbound ? Object.entries(data.passports).map(([code, p]) => [code, p.name]) : data.destinations;
        return new Map(rows.map(([code, name]) => {
            const results = codes.map(choice => {
                const origin = inbound ? code : choice;
                const destination = inbound ? choice : code;
                const status = data.types[data.passports[origin].access[indices.get(destination)]];
                return {origin, destination, status, rule: movement.lookup(origin, destination)};
            });
            const keys = results.map(r => displayStatus(r, mobility));
            const home = keys.includes("N/A");
            const status = mobility ? group(keys) : home ? "N/A" : preference.find(key => keys.includes(key));
            const winners = keys.filter(key => key === status).length;
            const best = winners === keys.length ? "all" : winners === 1 ? accents[keys.indexOf(status)] : "some";
            return [code, {
                code, name: data.passports[code]?.name || name, results,
                status, best: home || mobility ? null : best,
                differs: !home && (new Set(keys).size > 1 || (!mobility && new Set(results.map(r => r.status)).size > 1))
            }];
        }));
    }

    return {limit, accents, preference, parse, destinations, movementStatus, displayStatus, atlasScore, rankPassports, entryAccess};
})();
