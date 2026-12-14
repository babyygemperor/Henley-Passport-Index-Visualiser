const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {test} = require("node:test");
const vm = require("node:vm");
const data = require("../static/data/latest.json");

// Load the browser scripts in the same scope without a DOM.
const context = vm.createContext({});
const load = name => vm.runInContext(readFileSync(require.resolve("../static/" + name + ".js"), "utf8")
    + "\n" + name.split("/").pop(), context);
const geography = load("data/geography");
const movement = load("movement");
const comparison = load("comparison");

test("five passports sharing second place are followed by seventh place", () => {
    const destinations = Array.from({length: 10}, (_, i) => ["D" + i, "Destination " + i]);
    const passports = Object.fromEntries([8, 9, 8, 10, 9, 9, 9, 9, 7].map((score, i) =>
        ["P" + i, {name: "Passport " + i, score, access: "1".repeat(score).padEnd(10, "2")}]));
    const rows = comparison.rankPassports({passports, destinations, types: data.types});
    assert.deepEqual(Array.from(rows, p => p.rank), [1, 2, 2, 2, 2, 2, 7, 7, 9]);
});

test("mobility ties are alphabetical even when Henley scores differ", () => {
    const fixture = {
        destinations: [["FRA", "France"], ["JPN", "Japan"]],
        types: data.types,
        passports: {
            USA: {name: "United States", access: "11", score: 2},
            DEU: {name: "Germany", access: "12", score: 1},
            CAN: {name: "Canada", access: "12", score: 1}
        }
    };
    const rows = comparison.rankPassports(fixture);
    assert.deepEqual(Array.from(rows, p => [p.code, p.atlas, p.rank]), [
        ["DEU", 2, 1], ["USA", 2, 1], ["CAN", 1, 3]
    ]);
});

test("world coverage includes all destinations and uses an independent world denominator", () => {
    const {world, destinations} = geography;
    assert.deepEqual(Object.keys(destinations).sort(), data.destinations.map(([code]) => code).sort());
    assert.equal(geography.year, 2026);
    assert.equal(destinations.TGO.population, 8780006);
    assert.equal(destinations.GLP.population, 372453 + 337711);
    assert.equal(destinations.MAF.population, 44447);
    for (const key of ["area", "population"]) {
        const values = Object.values(destinations).map(d => d[key]);
        assert.ok(values.every(value => Number.isFinite(value) && value > 0));
        const covered = values.reduce((a, b) => a + b, 0);
        assert.ok(covered < world[key] && covered > world[key] * 0.99);
    }
});

test("citizenships take the best points per route and count each reachable place once", () => {
    const codes = ["DEU", "CAN", "FRA", "JPN", "XXX", "YYY", "ZZZ", "AAA", "BBB"];
    const fixture = {
        destinations: codes.map(code => [code, code]), types: data.types,
        passports: {DEU: {access: "721115326"}, CAN: {access: "271142332"}}
    };
    const geo = {destinations: Object.fromEntries(codes.map((code, i) =>
        [code, {area: 2 ** i, population: 10 * 2 ** i}]))};
    // Both homes count in coverage. France earns two, not three. Japan,
    // XXX and YYY earn one each. eVisa, visa required and restricted earn zero.
    for (const selected of [["DEU", "CAN"], ["CAN", "DEU"], ["CAN", "DEU", "CAN"]]) {
        const result = comparison.metrics(fixture, selected, geo, "CAN");
        assert.equal(result.atlas, 5);
        assert.equal(result.reachable, 6);
        assert.equal(result.area, 63);
        assert.equal(result.population, 630);
        // ZZZ is an eVisa for both passports, AAA only for CAN.
        assert.deepEqual({...result.withEVisa}, {reachable: 8, area: 255, population: 2550});
        assert.deepEqual([...result.improved], ["FRA", "YYY"]);
    }
    delete geo.destinations.ZZZ;
    const partial = comparison.metrics(fixture, ["DEU"], geo);
    assert.ok(Number.isFinite(partial.area) && Number.isNaN(partial.withEVisa.area));
    delete geo.destinations.DEU;
    const missing = comparison.metrics(fixture, ["DEU"], geo);
    assert.ok(Number.isNaN(missing.population) && Number.isNaN(missing.area));
    assert.equal(missing.atlas, 5);
});

test("eVisa coverage adds no points and never counts a shared route twice", () => {
    const fixture = {
        destinations: ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF", "GGG"].map(c => [c,c]),
        types: data.types,
        passports: {AAA: {access: "7334526"}, BBB: {access: "1713526"}}
    };
    const geo = {destinations: Object.fromEntries(fixture.destinations.map(([code], i) =>
        [code, {area: 2 ** i, population: 10 * 2 ** i}]))};
    const single = comparison.metrics(fixture, ["AAA"], geo);
    assert.equal(single.atlas, 2);
    assert.equal(single.reachable, 3); // home, visa on arrival and ETA
    assert.equal(single.area, 25);
    assert.deepEqual({...single.withEVisa}, {reachable: 5, area: 31, population: 310});
    const pair = comparison.metrics(fixture, ["AAA", "BBB"], geo);
    assert.equal(pair.reachable, 5);
    assert.equal(pair.atlas, 4);
    assert.deepEqual(pair.withEVisa, single.withEVisa);
});

test("combined points retain existing routes to another home, regardless of passport order", () => {
    const pair = comparison.metrics(data, ["DEU", "FRA"], geography);
    const reverse = comparison.metrics(data, ["FRA", "DEU"], geography, "DEU");
    assert.deepEqual(pair, reverse);
    assert.ok(pair.improved.has("DEU"));
    assert.ok(pair.atlas >= comparison.atlasScore(data, "DEU") + 2);
    const germanRussian = comparison.metrics(data, ["DEU", "RUS"], geography);
    assert.ok(germanRussian.improved.has("BLR"));
    const four = comparison.metrics(data, ["DEU", "RUS", "USA", "IND"], geography);
    for (const key of ["atlas", "reachable", "population", "area"]) {
        assert.ok(four[key] >= germanRussian[key]);
    }
});

test("every standalone score still matches Henley plus movement bonuses", () => {
    for (const p of comparison.rankPassports(data, geography)) {
        let score = p.score;
        const covered = new Set([p.code]);
        data.destinations.forEach(([code], i) => {
            const free = "145".includes(p.access[i]);
            const rule = movement.lookup(p.code, code);
            if (rule && !rule.conditional) score += free ? 1 : 2;
            if (free || (rule && !rule.conditional)) covered.add(code);
        });
        assert.equal(p.atlas, score, p.code);
        assert.equal(p.reachable, covered.size, p.code);
        assert.equal(p.population, [...covered].reduce((sum, code) => sum + geography.destinations[code].population, 0));
        data.destinations.forEach(([code], i) => {
            if (data.types[p.access[i]] === "eVisa") covered.add(code);
        });
        assert.equal(p.withEVisa.reachable, covered.size, p.code);
        assert.equal(p.withEVisa.population, [...covered].reduce((sum, code) => sum + geography.destinations[code].population, 0));
        const area = [...covered].reduce((sum, code) => sum + geography.destinations[code].area, 0);
        assert.ok(Math.abs(p.withEVisa.area - area) < 0.001, p.code);
    }
});

test("picker gains equal actual additional points for every available passport", () => {
    const ranking = comparison.rankPassports(data, geography);
    for (const codes of [["DEU"], ["USA", "IND", "BRA"]]) {
        const current = comparison.metrics(data, codes, geography);
        for (const candidate of ranking) {
            const next = comparison.metrics(data, [...codes, candidate.code], geography);
            assert.equal(comparison.additionalPoints(current, candidate), next.atlas - current.atlas, candidate.code);
        }
    }
});

test("comparison links retain order, ignore duplicates and cap at four", () => {
    const state = comparison.parse("#ind+DEU+IND+XXX+USA+AUS+NZL/movement", data.passports, "JPN");
    assert.deepEqual([...state.codes], ["IND", "DEU", "USA", "AUS"]);
    assert.equal(state.mobility, true);
    assert.deepEqual([...comparison.parse("#XXX", data.passports, "JPN").codes], ["JPN"]);
});

test("links preserve passport mode, direction and movement view", () => {
    for (const [hash, mode] of [
        ["#DEU", "single"], ["#DEU+RUS", "combine"], ["#compare/DEU+RUS", "compare"],
        ["#destination/DEU+RUS", "compare"], ["#destination/DEU", "single"]
    ]) {
        for (const suffix of ["", "/movement"]) {
            const state = comparison.parse(hash + suffix, data.passports, "JPN");
            assert.equal(state.mode, mode);
            assert.equal(comparison.route(state.codes, state), hash + suffix);
        }
    }
    const single = comparison.parse("#compare/DEU+DEU+XXX", data.passports, "JPN");
    assert.equal(comparison.route(single.codes, single), "#DEU");
});

test("combined rows identify all best passports, while comparison retains individual rules", () => {
    const codes = ["DEU", "RUS", "FRA"];
    const compare = comparison.destinations(data, codes, true);
    const combined = comparison.destinations(data, codes, true, false, true);
    assert.equal(compare.get("BLR").status, "second");
    assert.equal(combined.get("BLR").status, "movement");
    assert.deepEqual(Array.from(combined.get("BLR").winners, r => r.origin), ["RUS"]);
    assert.equal(compare.get("ITA").status, "some");
    assert.deepEqual(Array.from(combined.get("ITA").winners, r => r.origin), ["DEU", "FRA"]);
    assert.equal(combined.get("LIE").status, "conditional");
    assert.equal(combined.get("DEU").status, "N/A");
    assert.equal(combined.get("JPN").status, "unlisted");
    for (const mobility of [false, true]) {
        for (const row of comparison.destinations(data, codes, mobility, false, true).values()) {
            assert.ok(row.winners.length, row.code);
            const matches = row.results.filter(r => comparison.displayStatus(r, mobility) === row.status);
            assert.deepEqual(row.winners, matches);
        }
    }
});

test("movement agreements are directional, sourced and separate from visit rules", () => {
    assert.equal(movement.lookup("GBR", "FRA"), undefined);
    assert.equal(movement.lookup("DEU", "DEU"), undefined);
    assert.equal(movement.lookup("DEU", "LIE").conditional, true);
    assert.ok(!movement.lookup("LIE", "DEU").conditional);
    assert.equal(movement.lookup("MHL", "FSM"), undefined);
    for (const [a, b] of [["GBR", "IRL"], ["NPL", "IND"], ["DEU", "FRA"], ["AUS", "NZL"],
        ["QAT", "ARE"], ["USA", "MHL"], ["BLZ", "BRB"], ["ATG", "GRD"]]) {
        for (const rule of [movement.lookup(a, b), movement.lookup(b, a)]) {
            assert.match(rule.url, /^https:\/\//);
            assert.ok(rule.name && rule.text && !rule.conditional);
        }
    }
    const single = comparison.destinations(data, ["DEU"], true);
    assert.equal(single.get("DEU").status, "N/A");
    assert.equal(single.get("FRA").status, "movement");
    assert.equal(single.get("LIE").status, "conditional");
    assert.equal(single.get("JPN").status, "unlisted");
    assert.equal(single.get("FRA").results[0].status, "Visa Free");
});

test("Russia and Belarus have reciprocal movement rights beyond the EAEU labour rule", () => {
    const row = comparison.destinations(data, ["DEU", "RUS"], false).get("BLR");
    assert.deepEqual([...row.results].map(r => comparison.displayStatus(r, false)), ["Visa Free", "movement"]);
    assert.equal(row.status, "movement");
    assert.equal(row.best, "second");
    assert.equal(row.differs, true);
    for (const [from, to] of [["RUS", "BLR"], ["BLR", "RUS"]]) {
        assert.equal(comparison.destinations(data, [to], true, true).get(from).status, "movement");
        assert.equal(comparison.atlasScore(data, from), data.passports[from].score + 1);
        assert.equal(comparison.movementStatus(movement.lookup(from, "KAZ")), "conditional");
    }
});

test("South American eligibility matches destination lists in both directions", () => {
    // Independent destination checklists, including national extensions and
    // non-reciprocal routes. Do not derive expected results from movement.lookup.
    const accepted = {
        ARG: "BOL BRA CHL COL ECU GUY PER PRY SUR URY VEN",
        BOL: "ARG BRA CHL COL ECU PER PRY URY",
        BRA: "ARG BOL CHL COL ECU GUY PER PRY SUR URY VEN",
        CHL: "ARG BOL BRA PRY URY",
        COL: "ARG BOL BRA ECU PER PRY URY",
        ECU: "ARG BOL BRA CHL COL PER PRY URY",
        GUY: "",
        PER: "ARG BOL BRA CHL COL ECU PRY URY",
        PRY: "ARG BOL BRA CHL COL ECU PER URY",
        SUR: "",
        URY: "ARG BOL BRA CHL COL ECU GUY PER PRY SUR VEN",
        VEN: ""
    };
    const codes = Object.keys(accepted);
    for (const dest of codes) {
        const inbound = comparison.destinations(data, [dest], true, true);
        for (const origin of codes) {
            if (origin === dest) continue;
            const full = accepted[dest].split(" ").includes(origin);
            const skilled = [origin, dest].every(c => ["GUY", "SUR"].includes(c));
            const expected = full ? "movement" : skilled ? "conditional" : "unlisted";
            const outbound = comparison.destinations(data, [origin], true).get(dest);
            const route = origin + " to " + dest;
            assert.equal(inbound.get(origin).status, expected, route);
            assert.equal(outbound.status, expected, route);
            if (full) {
                assert.equal(outbound.results[0].rule.residence, true, route);
                assert.equal(comparison.displayStatus(outbound.results[0], false), "movement", route);
            }
        }
    }
    const brazil = comparison.destinations(data, ["DEU", "BRA"], false);
    assert.equal(brazil.get("ARG").status, "movement");
    assert.equal(brazil.get("ARG").best, "second");
    assert.equal(comparison.atlasScore(data, "BRA"), data.passports.BRA.score + 8);
    assert.equal(comparison.destinations(data, ["ARG", "BRA"], true).get("PRY").status, "all");
    assert.match(movement.lookup("COL", "ECU").name, /Andean/);
    assert.match(movement.lookup("VEN", "BRA").name, /neighbouring/);
});

test("limited schemes do not shadow full rights or leak to unrelated territories", () => {
    assert.equal(comparison.movementStatus(movement.lookup("GUY", "JAM")), "conditional");
    assert.equal(comparison.movementStatus(movement.lookup("BLZ", "BRB")), "movement");
    assert.equal(comparison.movementStatus(movement.lookup("ATG", "LCA")), "movement");
    assert.equal(movement.lookup("GUY", "BHS"), undefined);
    assert.equal(movement.lookup("BRA", "GUF"), undefined);
    assert.equal(comparison.movementStatus(movement.lookup("DEU", "GUF")), "movement");
    assert.equal(movement.lookup("ARG", "FLK"), undefined);
    for (const from of Object.keys(data.passports)) {
        for (const [to] of data.destinations) {
            const rule = movement.lookup(from, to);
            if (!rule) continue;
            assert.notEqual(from, to);
            assert.ok(rule.name && rule.text && new URL(rule.url).protocol === "https:");
            assert.ok(!(rule.residence && rule.conditional));
        }
    }
});

test("entry comparison separates each requirement and preserves exact differences", () => {
    const fixture = {
        destinations: ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF", "GGG", "HHH"].map(c => [c,c]),
        types: data.types,
        passports: {AAA: {access: "71111432"}, BBB: {access: "17123432"}, CCC: {access: "11722332"}}
    };
    const rows = comparison.destinations(fixture, ["AAA", "BBB", "CCC"], false);
    assert.deepEqual([...rows.values()].map(row => row.status),
        ["N/A", "N/A", "N/A", "Visa Free", "Visa Free", "Visa on arrival", "eVisa", "Visa Required"]);
    assert.equal(rows.get("DDD").best, "first");
    assert.equal(rows.get("FFF").best, "some");
    assert.equal(rows.get("GGG").differs, false);
    assert.equal(rows.get("AAA").differs, false);
    fixture.passports.CCC.access = "11722532";
    const shared = comparison.destinations(fixture, ["AAA", "BBB", "CCC"], false).get("FFF");
    assert.equal(shared.status, "Visa on arrival");
    assert.equal(shared.differs, true);
});

test("the best rule wins over a visa or restriction, in either column order", () => {
    const fixture = {
        destinations: ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF", "GGG"].map(c => [c,c]),
        types: data.types,
        passports: {AAA: {access: "7134526"}, BBB: {access: "1723266"}}
    };
    for (const codes of [["AAA", "BBB"], ["BBB", "AAA"]]) {
        const rows = comparison.destinations(fixture, codes, false);
        assert.deepEqual([...rows.values()].map(row => row.status), [
            "N/A", "N/A", "eVisa", "Visa on arrival", "Pre-travel authorisation", "Visa Required", "Entry restricted"
        ]);
    }
});

test("full movement beats visa free and counts twice without changing the source", () => {
    const fixture = {
        destinations: [["DEU","Germany"], ["FRA","France"], ["LIE","Liechtenstein"]],
        types: data.types, passports: {DEU: {access: "711", score: 2}, CAN: {access: "111", score: 3}}
    };
    assert.equal(comparison.atlasScore(fixture, "DEU"), 3);
    assert.equal(fixture.passports.DEU.score, 2);
    const rows = comparison.destinations(fixture, ["CAN", "DEU"], false);
    assert.equal(rows.get("FRA").status, "movement");
    assert.equal(rows.get("FRA").best, "second");
    assert.equal(rows.get("FRA").differs, true);
    assert.equal(rows.get("LIE").status, "Visa Free");
    for (const [origin, passport] of Object.entries(data.passports)) {
        const rows = comparison.destinations(data, [origin], false);
        const points = [...rows.values()].reduce((sum, row) => sum + (row.status === "movement" ? 2 :
            Number(comparison.entryAccess.has(row.status))), 0);
        assert.equal(points, comparison.atlasScore(data, origin), passport.name);
    }
});

test("destination view transposes every route including territories and directional rights", () => {
    data.destinations.forEach(([dest], i) => {
        const rows = comparison.destinations(data, [dest], false, true);
        assert.equal(rows.size, Object.keys(data.passports).length);
        for (const [origin, p] of Object.entries(data.passports)) {
            const result = rows.get(origin).results[0];
            assert.equal(result.status, data.types[p.access[i]]);
            assert.equal(result.rule, movement.lookup(origin, dest));
            assert.equal(result.origin, origin);
            assert.equal(result.destination, dest);
        }
    });
    const selected = comparison.destinations(data, ["LIE", "FRA", "ABW"], true, true);
    assert.equal(selected.get("DEU").status, "second");
    assert.deepEqual([...selected.get("DEU").results].map(r => comparison.movementStatus(r.rule)),
        ["conditional", "movement", "unlisted"]);
});

test("movement comparison distinguishes unique, shared and conditional rights", () => {
    const rows = comparison.destinations(data, ["DEU", "IND", "IRL", "AUS"], true);
    assert.equal(rows.get("NPL").status, "second");
    assert.equal(rows.get("GBR").status, "third");
    assert.equal(rows.get("NZL").status, "fourth");
    assert.equal(rows.get("FRA").status, "some");
    assert.equal(rows.get("LIE").status, "conditional");
    assert.equal(rows.get("CAN").status, "unlisted");
    assert.equal(comparison.destinations(data, ["DEU", "IRL"], true).get("FRA").status, "all");
});
