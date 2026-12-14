// Mapshaper retains the parent-country grouping from world.geojson.
// Assign the existing polygons to the matching Henley destinations.
const {readFileSync, writeFileSync} = require("node:fs");
const {resolve} = require("node:path");
const path = resolve(__dirname, "../static/countries.geojson");
const {features} = JSON.parse(readFileSync(path, "utf8"));
const names = new Map(require("../static/data/latest.json").destinations);

function split(parentCode, code, [west, south, east, north]) {
    if (features.some(f => f.properties.ISO_A3 === code)) return;
    const parent = features.find(f => f.properties.ISO_A3 === parentCode);
    const inside = polygon => polygon[0].every(([x, y]) =>
        x >= west && x <= east && y >= south && y <= north);
    const coordinates = parent.geometry.coordinates.filter(inside);
    if (!coordinates.length || !names.has(code)) throw Error("Cannot split " + code);
    parent.geometry.coordinates = parent.geometry.coordinates.filter(p => !inside(p));
    features.push({
        type: "Feature",
        geometry: {type: "MultiPolygon", coordinates},
        properties: {ADMIN: names.get(code), ISO_A3: code}
    });
}

split("FRA", "GUF", [-55, 1, -51, 6]);
split("FRA", "GLP", [-63, 14, -60, 17]);
split("FRA", "REU", [55, -22, 56, -20]);
split("FRA", "MYT", [44, -14, 46, -12]);
split("NLD", "BES", [-69, 11, -68, 13]);

const rows = features.map(f => JSON.stringify(f)).join(",\n");
writeFileSync(path, '{"type":"FeatureCollection", "features": [\n' + rows + '\n]}');
