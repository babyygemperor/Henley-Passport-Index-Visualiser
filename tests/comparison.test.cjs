const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {test} = require("node:test");
const vm = require("node:vm");
const data = require("../static/data/latest.json");

// Load the two browser scripts in the same scope without a DOM.
const context = vm.createContext({});
const load = name => vm.runInContext(readFileSync(require.resolve("../static/" + name + ".js"), "utf8")
    + "\n" + name, context);
const movement = load("movement");
const comparison = load("comparison");

test("five passports sharing second place are followed by seventh place", () => {
    const passports = Object.fromEntries([8, 9, 8, 10, 9, 9, 9, 9, 7].map((score, i) =>
        ["P" + i, {name: "Passport " + i, score}]));
    const rows = comparison.rankPassports({passports, destinations: []});
    assert.deepEqual(Array.from(rows, p => p.rank), [1, 2, 2, 2, 2, 2, 7, 7, 9]);
});

test("Atlas ties are alphabetical even when Henley scores differ", () => {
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

test("comparison links retain order, ignore duplicates and cap at four", () => {
    const state = comparison.parse("#ind+DEU+IND+XXX+USA+AUS+NZL/movement", data.passports, "JPN");
    assert.deepEqual([...state.codes], ["IND", "DEU", "USA", "AUS"]);
    assert.equal(state.mobility, true);
    assert.deepEqual([...comparison.parse("#XXX", data.passports, "JPN").codes], ["JPN"]);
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
