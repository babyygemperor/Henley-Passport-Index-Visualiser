from __future__ import annotations

import json
import os
import re
import threading
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
from flask import Flask, jsonify, redirect, render_template, request
from flask_cors import CORS

from dataset_constants import (
    DATASET_VERSION_FILENAME, LATEST_COUNTS_FILENAME, LATEST_REQUIREMENTS_FILENAME,
    MIN_DESTINATIONS, MIN_PASSPORTS,
)
from generate_dataset import build_site_snapshot

DEFAULT_HOST = "0.0.0.0"
DEFAULT_PORT = 7319
MAX_DATA_AGE = timedelta(hours=30)

COUNTRY_NAME_ALIASES = {
    "Czech Republic": "Czechia",
    "Saint Kitts and Nevis": "St. Kitts and Nevis",
    "Saint Lucia": "St. Lucia",
    "Saint Vincent and the Grenadines": "St. Vincent and the Grenadines",
    "The Bahamas": "Bahamas",
    "United States Virgin Islands": "US Virgin Islands",
}

app = Flask(__name__, static_folder='static')
CORS(app)
BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / 'static'
DATA_DIR = Path(os.environ.get("DATA_DIR", BASE_DIR))
DATASET_VERSION_PATH = DATA_DIR / DATASET_VERSION_FILENAME
DATASET_LOCK = threading.RLock()
DATASET_STATE: dict[str, object] | None = None
DATASET_SIGNATURE: tuple[object, ...] | None = None


def normalize_country_name(value: str | None) -> str:
    normalized = unicodedata.normalize('NFD', (value or ''))
    normalized = ''.join(character for character in normalized if unicodedata.category(character) != 'Mn')
    normalized = normalized.lower()
    normalized = re.sub(r'\([^)]*\)', ' ', normalized)
    normalized = re.sub(r'^the\s+', '', normalized)
    normalized = re.sub(r'\bsaint\b', 'st', normalized)
    normalized = re.sub(r"[.'&,/\\-]", ' ', normalized)
    normalized = re.sub(r'\s+', ' ', normalized)
    return normalized.strip()


def build_normalized_country_lookup(countries: list[str], country_set: set[str]) -> dict[str, str]:
    normalized_country_lookup = {
        normalize_country_name(country): country
        for country in countries
    }

    for alias, canonical in COUNTRY_NAME_ALIASES.items():
        if canonical in country_set:
            normalized_country_lookup[normalize_country_name(alias)] = canonical

    return normalized_country_lookup


def get_dataset_signature() -> tuple[object, ...]:
    if DATASET_VERSION_PATH.exists():
        return ("marker", DATASET_VERSION_PATH.stat().st_mtime_ns)

    return (
        "csv",
        (BASE_DIR / LATEST_REQUIREMENTS_FILENAME).stat().st_mtime_ns,
        (BASE_DIR / LATEST_COUNTS_FILENAME).stat().st_mtime_ns,
    )


def load_dataset_state() -> dict[str, object]:
    # Use the image's seed only until the first completed refresh in the volume.
    refreshed = DATASET_VERSION_PATH.exists()
    directory = DATA_DIR if refreshed else BASE_DIR
    df = pd.read_csv(directory / LATEST_REQUIREMENTS_FILENAME)
    score_df = pd.read_csv(directory / LATEST_COUNTS_FILENAME)
    country_frame = (
        df[['Origin', 'Origin Code']]
        .dropna(subset=['Origin', 'Origin Code'])
        .drop_duplicates()
        .sort_values('Origin')
    )
    country_records = (
        country_frame
        .rename(columns={'Origin': 'name', 'Origin Code': 'code'})
        .to_dict('records')
    )
    countries = [record['name'] for record in country_records]
    country_set = set(countries)
    # Keep null home entries in /country for older clients.
    snapshot = build_site_snapshot(
        df.fillna({"Requirement": "N/A"}).to_dict('records'), score_df.to_dict('records')
    )
    snapshot["checked"] = None
    if refreshed:
        snapshot["checked"] = json.loads(DATASET_VERSION_PATH.read_text())["completed_at"]
    else:
        seed = json.loads((STATIC_DIR / "data/latest.json").read_text())
        if seed["passports"] == snapshot["passports"] and seed["destinations"] == snapshot["destinations"]:
            snapshot["checked"] = seed["checked"]

    print(
        f"Loaded dataset with {len(country_records)} passports "
        f"from {LATEST_REQUIREMENTS_FILENAME} and {LATEST_COUNTS_FILENAME}"
    )

    return {
        "snapshot": snapshot,
        "df": df,
        "score_df": score_df,
        "country_records": country_records,
        "countries": countries,
        "country_set": country_set,
        "normalized_country_lookup": build_normalized_country_lookup(countries, country_set),
    }


def get_dataset_state() -> dict[str, object]:
    global DATASET_SIGNATURE, DATASET_STATE

    signature = get_dataset_signature()
    if DATASET_STATE is not None and DATASET_SIGNATURE == signature:
        return DATASET_STATE

    with DATASET_LOCK:
        signature = get_dataset_signature()
        if DATASET_STATE is None or DATASET_SIGNATURE != signature:
            DATASET_STATE = load_dataset_state()
            DATASET_SIGNATURE = signature
        return DATASET_STATE


def resolve_country_name(country: str | None, dataset_state: dict[str, object] | None = None) -> str | None:
    if not country:
        return None

    state = dataset_state or get_dataset_state()
    country_set = state["country_set"]
    normalized_country_lookup = state["normalized_country_lookup"]

    if country in country_set:
        return country

    alias_match = COUNTRY_NAME_ALIASES.get(country)
    if alias_match in country_set:
        return alias_match

    return normalized_country_lookup.get(normalize_country_name(country))


def get_asset_version(filename: str) -> str:
    asset_path = STATIC_DIR / filename
    try:
        return str(int(asset_path.stat().st_mtime))
    except FileNotFoundError:
        return "1"


def get_visa_free_score(country):
    state = get_dataset_state()
    canonical_country = resolve_country_name(country, dataset_state=state)
    if canonical_country is None:
        return 0

    score_df = state["score_df"]
    score_series = score_df.loc[score_df['Origin'] == canonical_country, 'Visa Free']
    if score_series.empty:
        return 0

    return int(score_series.iloc[0])


def get_country_requirement_list(country):
    state = get_dataset_state()
    canonical_country = resolve_country_name(country, dataset_state=state)
    if canonical_country is None:
        return []

    df = state["df"]
    country_rows = (
        df[df['Origin'] == canonical_country]
        .drop(columns=['Origin'])
        .rename(columns={
            'Destination': 'country',
            'Destination Code': 'country_A3',
            'Requirement': 'status',
        })
        .copy()
    )
    country_rows['country'] = country_rows['country'].fillna(canonical_country)
    country_rows = country_rows.astype(object).where(pd.notna(country_rows), None)
    return country_rows.to_dict('records')


@app.errorhandler(404)
def page_not_found(e):
    return redirect('/')


@app.route('/countries', methods=['POST', 'GET'])
def get_country_list():
    return jsonify(get_dataset_state()["country_records"])


@app.get('/dataset')
def get_dataset():
    response = jsonify(get_dataset_state()["snapshot"])
    response.cache_control.no_store = True
    return response


@app.get('/health')
def health():
    try:
        page = index()
        snapshot = get_dataset_state()["snapshot"]
        passports = len(snapshot["passports"])
        destinations = len(snapshot["destinations"])
        checked = datetime.fromisoformat(snapshot["checked"].replace("Z", "+00:00"))
        age = datetime.now(timezone.utc) - checked
        assets = ("app.js", "comparison.js", "movement.js", "data/geography.js",
                  "styles.css", "vendor/leaflet/leaflet.js", "countries.geojson")
        ready = (
            'id="map-container"' in page
            and all((STATIC_DIR / name).stat().st_size for name in assets)
            and passports >= MIN_PASSPORTS and destinations >= MIN_DESTINATIONS
            and timedelta(0) <= age <= MAX_DATA_AGE
        )
        response = jsonify(status="ok" if ready else "unhealthy", checked=snapshot["checked"],
                           passports=passports, destinations=destinations)
    except Exception:
        app.logger.exception("Passport health check failed")
        ready = False
        response = jsonify(status="unhealthy")
    response.cache_control.no_store = True
    return response, 200 if ready else 503


@app.route('/country', methods=['POST'])
def get_country_details():
    payload = request.get_json(silent=True) or {}
    return jsonify(get_country_requirement_list(payload.get('country')))


@app.route('/score', methods=['POST'])
def get_country_score():
    payload = request.get_json(silent=True) or {}
    return str(get_visa_free_score(payload.get('country')))


@app.route('/', methods=['GET', 'POST'])
def index():
    return render_template(
        'index.html',
        asset_versions={
            "styles": get_asset_version("styles.css"),
            "app": get_asset_version("app.js"),
        },
    )


if __name__ == '__main__':
    app.run(
        host=os.environ.get('HOST', DEFAULT_HOST),
        port=int(os.environ.get('PORT', DEFAULT_PORT)),
        debug=os.environ.get('FLASK_DEBUG', '0') == '1',
    )
