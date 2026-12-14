from __future__ import annotations

import argparse
import csv
import json
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from time import perf_counter
from typing import Any

from dataset_constants import (
    DATASET_VERSION_FILENAME, LATEST_COUNTS_FILENAME, LATEST_REQUIREMENTS_FILENAME,
    MIN_DESTINATIONS, MIN_PASSPORTS,
)

try:
    import pycountry
except ImportError:
    pycountry = None


API_BASE_URL = "https://api.henleypassportindex.com/api"
REQUEST_TIMEOUT_SECONDS = 30
DEFAULT_WORKERS = 16
DEFAULT_RETRIES = 3
USER_AGENT = "henley-passport-index-visualiser/2.0"

VISA_FREE = "Visa Free"
VISA_ON_ARRIVAL = "Visa on arrival"
PRE_TRAVEL_AUTHORISATION = "Pre-travel authorisation"
E_VISA = "eVisa"
VISA_REQUIRED = "Visa Required"
RESTRICTED = "Entry restricted"
SELF_ENTRY = "N/A"

ACCESS_TYPES = {
    "1": VISA_FREE,
    "2": VISA_REQUIRED,
    "3": E_VISA,
    "4": VISA_ON_ARRIVAL,
    "5": PRE_TRAVEL_AUTHORISATION,
    "6": RESTRICTED,
    "7": SELF_ENTRY,
}

SPECIAL_CODE_TO_ISO3 = {
    "FW": "GLP",
    "XK": "XKX",
}

SPECIAL_NAME_TO_ISO3 = {
    "American Samoa": "ASM",
    "Anguilla": "AIA",
    "Aruba": "ABW",
    "Bermuda": "BMU",
    "Bonaire; St. Eustatius and Saba": "BES",
    "British Virgin Islands": "VGB",
    "Cayman Islands": "CYM",
    "Côte d'Ivoire": "CIV",
    "Cook Islands": "COK",
    "Curacao": "CUW",
    "Falkland Islands": "FLK",
    "Faroe Islands": "FRO",
    "French Guiana": "GUF",
    "French Polynesia": "PYF",
    "French West Indies": "GLP",
    "Gibraltar": "GIB",
    "Greenland": "GRL",
    "Guam": "GUM",
    "Hong Kong (SAR China)": "HKG",
    "Kosovo": "XKX",
    "Macao (SAR China)": "MAC",
    "Mayotte": "MYT",
    "Montserrat": "MSR",
    "New Caledonia": "NCL",
    "Niue": "NIU",
    "Northern Mariana Islands": "MNP",
    "Puerto Rico": "PRI",
    "Reunion": "REU",
    "São Tomé and Príncipe": "STP",
    "St. Helena": "SHN",
    "St. Maarten": "MAF",
    "The Bahamas": "BHS",
    "Turks and Caicos Islands": "TCA",
    "US Virgin Islands": "VIR",
}

PYCOUNTRY_NAME_ALIASES = {
    "Curacao": "Curaçao",
    "Hong Kong (SAR China)": "Hong Kong",
    "Macao (SAR China)": "Macao",
}

THREAD_LOCAL = threading.local()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fetch the latest Henley Passport Index dataset and write CSV outputs."
    )
    parser.add_argument("--output-dir", default=".", help="Directory to write generated CSV files into.")
    parser.add_argument("--site-json", type=Path, help="Also write a complete snapshot for the website.")
    parser.add_argument(
        "--base-url",
        default=API_BASE_URL,
        help="Base API URL. Defaults to the Henley Passport Index API.",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=DEFAULT_WORKERS,
        help="Maximum concurrent passport detail requests.",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=REQUEST_TIMEOUT_SECONDS,
        help="Per-request timeout in seconds.",
    )
    parser.add_argument(
        "--retries",
        type=int,
        default=DEFAULT_RETRIES,
        help="Number of automatic retries for transient HTTP failures.",
    )
    parser.add_argument(
        "--latest-only",
        action="store_true",
        help="Only update visa_requirements.csv and visa_free_statistics.csv without dated snapshots.",
    )
    return parser.parse_args()


def build_session(retries: int, workers: int) -> Any:
    import requests
    from requests.adapters import HTTPAdapter
    from urllib3.util.retry import Retry

    retry_policy = Retry(
        total=retries,
        connect=retries,
        read=retries,
        backoff_factor=0.5,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset({"GET"}),
        raise_on_status=False,
    )

    adapter = HTTPAdapter(
        max_retries=retry_policy,
        pool_connections=workers,
        pool_maxsize=workers,
    )

    session = requests.Session()
    session.headers.update(
        {
            "Accept": "application/json",
            "User-Agent": USER_AGENT,
        }
    )
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    return session


def get_thread_session(retries: int, workers: int) -> Any:
    session = getattr(THREAD_LOCAL, "session", None)
    if session is None:
        session = build_session(retries=retries, workers=workers)
        THREAD_LOCAL.session = session
    return session


def fetch_json(url: str, *, timeout: float, retries: int, workers: int) -> Any:
    response = get_thread_session(retries=retries, workers=workers).get(url, timeout=timeout)
    response.raise_for_status()
    return response.json()


def fetch_passports(*, base_url: str, timeout: float, retries: int, workers: int) -> list[dict[str, str]]:
    data = fetch_json(
        f"{base_url.rstrip('/')}/passports",
        timeout=timeout,
        retries=retries,
        workers=workers,
    )
    passports = [
        {"code": item["code"], "country": item["name"]}
        for item in data
        if item.get("code") and item.get("name")
    ]
    return sorted(passports, key=lambda item: item["country"])


def fetch_passport_countries(
    passport: dict[str, str],
    *,
    base_url: str,
    timeout: float,
    retries: int,
    workers: int,
) -> list[dict[str, Any]]:
    payload = fetch_json(
        f"{base_url.rstrip('/')}/passports/{passport['code']}/countries",
        timeout=timeout,
        retries=retries,
        workers=workers,
    )
    return payload.get("default") or []


def fetch_all_passport_countries(
    passports: list[dict[str, str]],
    *,
    base_url: str,
    timeout: float,
    retries: int,
    workers: int,
) -> dict[str, list[dict[str, Any]]]:
    if not passports:
        return {}

    capped_workers = max(1, min(workers, len(passports)))
    results: dict[str, list[dict[str, Any]]] = {}

    with ThreadPoolExecutor(max_workers=capped_workers) as executor:
        future_map = {
            executor.submit(
                fetch_passport_countries,
                passport,
                base_url=base_url,
                timeout=timeout,
                retries=retries,
                workers=capped_workers,
            ): passport
            for passport in passports
        }

        for future in as_completed(future_map):
            passport = future_map[future]
            results[passport["code"]] = future.result()

    return results


def find_first_existing_path(paths: list[Path]) -> Path | None:
    return next((path for path in paths if path.exists()), None)


def load_seed_iso3_mappings(
    seed_requirements_paths: list[Path],
    seed_counts_paths: list[Path],
) -> tuple[dict[str, str], dict[str, str]]:
    name_to_iso3 = dict(SPECIAL_NAME_TO_ISO3)
    raw_code_to_iso3 = dict(SPECIAL_CODE_TO_ISO3)

    requirements_seed_path = find_first_existing_path(seed_requirements_paths)
    if requirements_seed_path is not None:
        with requirements_seed_path.open(newline="", encoding="utf-8") as seed_file:
            for row in csv.DictReader(seed_file):
                origin_name = (row.get("Origin") or "").strip()
                origin_code = (row.get("Origin Code") or "").strip()
                destination_name = (row.get("Destination") or "").strip()
                destination_code = (row.get("Destination Code") or "").strip()

                if origin_name and origin_code:
                    name_to_iso3[origin_name] = origin_code
                if destination_name and destination_code:
                    name_to_iso3[destination_name] = destination_code

    counts_seed_path = find_first_existing_path(seed_counts_paths)
    if counts_seed_path is not None:
        with counts_seed_path.open(newline="", encoding="utf-8") as counts_file:
            for row in csv.DictReader(counts_file):
                origin_name = (row.get("Origin") or "").strip()
                raw_code = (row.get("Origin Code") or "").strip()
                iso3_code = name_to_iso3.get(origin_name)

                if raw_code and iso3_code:
                    raw_code_to_iso3[raw_code] = iso3_code

    return name_to_iso3, raw_code_to_iso3


def resolve_with_pycountry_code(raw_code: str) -> str | None:
    if pycountry is None or len(raw_code) != 2:
        return None

    match = pycountry.countries.get(alpha_2=raw_code)
    return match.alpha_3 if match is not None else None


def resolve_with_pycountry(name: str) -> str | None:
    if pycountry is None:
        return None

    candidate = PYCOUNTRY_NAME_ALIASES.get(name, name)

    direct_match = (
        pycountry.countries.get(name=candidate)
        or pycountry.countries.get(official_name=candidate)
        or pycountry.countries.get(common_name=candidate)
    )
    if direct_match is not None:
        return direct_match.alpha_3

    try:
        fuzzy_matches = pycountry.countries.search_fuzzy(candidate)
    except LookupError:
        return None

    return fuzzy_matches[0].alpha_3 if fuzzy_matches else None


def build_iso3_lookup(
    entries: set[tuple[str, str]],
    *,
    seed_name_to_iso3: dict[str, str],
    seed_raw_code_to_iso3: dict[str, str],
) -> dict[tuple[str, str], str]:
    iso3_lookup: dict[tuple[str, str], str] = {}
    unresolved: list[tuple[str, str]] = []

    for name, raw_code in sorted(entries, key=lambda item: (item[0], item[1])):
        if raw_code in SPECIAL_CODE_TO_ISO3:
            iso3_lookup[(name, raw_code)] = SPECIAL_CODE_TO_ISO3[raw_code]
            continue

        if raw_code in seed_raw_code_to_iso3:
            iso3_lookup[(name, raw_code)] = seed_raw_code_to_iso3[raw_code]
            continue

        if name in seed_name_to_iso3:
            iso3_lookup[(name, raw_code)] = seed_name_to_iso3[name]
            continue

        pycountry_code_iso3 = resolve_with_pycountry_code(raw_code)
        if pycountry_code_iso3 is not None:
            iso3_lookup[(name, raw_code)] = pycountry_code_iso3
            continue

        pycountry_iso3 = resolve_with_pycountry(name)
        if pycountry_iso3 is not None:
            iso3_lookup[(name, raw_code)] = pycountry_iso3
            continue

        unresolved.append((name, raw_code))

    if unresolved:
        unresolved_preview = ", ".join(f"{name} [{code}]" for name, code in unresolved[:10])
        raise RuntimeError(
            "Could not resolve ISO3 codes for API entries. "
            f"Unresolved examples: {unresolved_preview}. "
            "Keep the existing seed CSV files in the repo or install pycountry for bootstrap resolution."
        )

    return iso3_lookup


def classify_requirement(origin_country: str, destination: dict[str, Any]) -> str:
    destination_country = destination.get("name", "")
    pivot = destination.get("pivot") or {}
    visa_access_id = str(pivot.get("visa_access_id"))

    if origin_country == destination_country or visa_access_id == "7":
        return SELF_ENTRY

    return ACCESS_TYPES[visa_access_id]


def validate_matrix(passports, passport_destinations):
    # Henley currently covers 199 passports and 227 destinations. Reject
    # truncated but otherwise successful API responses before replacing data.
    origins = {p["code"] for p in passports}
    if len(origins) < MIN_PASSPORTS or len(origins) != len(passports) or origins != set(passport_destinations):
        raise ValueError("Incomplete or duplicate passport list")

    expected = None
    for origin, destinations in passport_destinations.items():
        codes = {d["code"] for d in destinations}
        if expected is None:
            expected = codes
        if len(codes) < MIN_DESTINATIONS or len(codes) != len(destinations) or codes != expected or not origins <= codes:
            raise ValueError(f"Incomplete or duplicate destinations for {origin}")
        for destination in destinations:
            pivot = destination["pivot"]
            access = str(pivot["visa_access_id"])
            if (not destination["name"] or access not in ACCESS_TYPES
                    or (access == "7" and destination["code"] != origin)
                    or str(pivot["is_visa_free"]) not in {"0", "1"}):
                raise ValueError(f"Invalid requirement for {origin} to {destination['code']}")


def build_dataframes(
    passports: list[dict[str, str]],
    passport_destinations: dict[str, list[dict[str, Any]]],
    iso3_lookup: dict[tuple[str, str], str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    requirement_rows: list[dict[str, Any]] = []
    count_rows: list[dict[str, Any]] = []

    for passport in passports:
        origin_country = passport["country"]
        origin_code = iso3_lookup[(passport["country"], passport["code"])]
        visa_free_count = 0
        visa_required_count = 0

        for destination in passport_destinations.get(passport["code"], []):
            destination_country = destination["name"]
            destination_code = iso3_lookup[(destination_country, destination["code"])]
            requirement = SELF_ENTRY if destination_code == origin_code else classify_requirement(origin_country, destination)

            requirement_rows.append(
                {
                    "Origin": origin_country,
                    "Origin Code": origin_code,
                    "Destination": destination_country,
                    "Destination Code": destination_code,
                    "Requirement": requirement,
                }
            )

            if requirement == SELF_ENTRY:
                continue
            if str(destination["pivot"]["is_visa_free"]) == "1":
                visa_free_count += 1
            else:
                visa_required_count += 1

        count_rows.append(
            {
                "Origin": origin_country,
                "Origin Code": passport["code"],
                "Visa Free": visa_free_count,
                "Visa Required": visa_required_count,
            }
        )

    return requirement_rows, count_rows


def build_site_snapshot(requirements, counts):
    # A single ordered destination index keeps the whole matrix small enough
    # to download once and switch passports instantly.
    destinations = {}
    passports = {}
    matrix = {}
    symbols = {label: key for key, label in ACCESS_TYPES.items()}
    for row in requirements:
        origin, code = row["Origin Code"], row["Destination Code"]
        passports[origin] = row["Origin"]
        destinations[code] = row["Destination"]
        matrix.setdefault(origin, {})[code] = symbols[row["Requirement"]]
    codes = sorted(destinations)
    scores = {row["Origin"]: row["Visa Free"] for row in counts}
    if len(passports) != len(counts) or len(codes) * len(passports) != len(requirements):
        raise ValueError("Conflicting ISO codes in snapshot")
    records = {}
    for origin, name in passports.items():
        entries = "".join(matrix[origin][code] for code in codes)
        if entries.count("7") != 1 or matrix[origin][origin] != "7":
            raise ValueError(f"Invalid home destination for {origin}")
        records[origin] = {"name": name, "score": scores[name], "access": entries}
    return {
        "checked": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "destinations": [[code, destinations[code]] for code in codes],
        "passports": records,
        "types": ACCESS_TYPES,
    }


def write_csv_atomic(rows: list[dict[str, Any]], fieldnames: list[str], destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)

    with NamedTemporaryFile(
        mode="w",
        delete=False,
        dir=destination.parent,
        prefix=f".{destination.name}.",
        suffix=".tmp",
        encoding="utf-8",
        newline="",
    ) as temp_file:
        temp_path = Path(temp_file.name)

    try:
        with temp_path.open("w", newline="", encoding="utf-8") as output_file:
            writer = csv.DictWriter(output_file, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)
        temp_path.replace(destination)
    finally:
        if temp_path.exists():
            temp_path.unlink()


def write_json_atomic(payload: dict[str, Any], destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)

    with NamedTemporaryFile(
        mode="w",
        delete=False,
        dir=destination.parent,
        prefix=f".{destination.name}.",
        suffix=".tmp",
        encoding="utf-8",
        newline="",
    ) as temp_file:
        temp_path = Path(temp_file.name)

    try:
        with temp_path.open("w", encoding="utf-8") as output_file:
            json.dump(payload, output_file, indent=2, sort_keys=True)
            output_file.write("\n")
        temp_path.replace(destination)
    finally:
        if temp_path.exists():
            temp_path.unlink()


def write_dataset_version_marker(output_dir: Path, written_paths: list[Path]) -> Path:
    marker_path = output_dir / DATASET_VERSION_FILENAME
    write_json_atomic(
        {
            "completed_at": datetime.now(timezone.utc).isoformat(),
            "written_files": [path.name for path in written_paths],
        },
        marker_path,
    )
    return marker_path


def write_outputs(
    requirement_rows: list[dict[str, Any]],
    count_rows: list[dict[str, Any]],
    *,
    output_dir: Path,
    latest_only: bool,
) -> list[Path]:
    today_stamp = datetime.today().strftime("%Y-%m-%d")
    written_paths: list[Path] = []
    requirement_fields = [
        "Origin",
        "Origin Code",
        "Destination",
        "Destination Code",
        "Requirement",
    ]
    count_fields = [
        "Origin",
        "Origin Code",
        "Visa Free",
        "Visa Required",
    ]

    latest_requirements_path = output_dir / LATEST_REQUIREMENTS_FILENAME
    latest_counts_path = output_dir / LATEST_COUNTS_FILENAME
    write_csv_atomic(requirement_rows, requirement_fields, latest_requirements_path)
    write_csv_atomic(count_rows, count_fields, latest_counts_path)
    written_paths.extend([latest_requirements_path, latest_counts_path])

    if not latest_only:
        requirements_snapshot_path = output_dir / f"henley-passport-index-{today_stamp}.csv"
        counts_snapshot_path = output_dir / f"henley-passport-index-count-{today_stamp}.csv"
        write_csv_atomic(requirement_rows, requirement_fields, requirements_snapshot_path)
        write_csv_atomic(count_rows, count_fields, counts_snapshot_path)
        written_paths.extend([requirements_snapshot_path, counts_snapshot_path])

    write_dataset_version_marker(output_dir, written_paths)
    return written_paths


def main() -> int:
    args = parse_args()
    output_dir = Path(args.output_dir).resolve()
    project_seed_requirements_path = Path(__file__).resolve().parent / LATEST_REQUIREMENTS_FILENAME
    project_seed_counts_path = Path(__file__).resolve().parent / LATEST_COUNTS_FILENAME
    seed_requirements_paths = [
        output_dir / LATEST_REQUIREMENTS_FILENAME,
        project_seed_requirements_path,
    ]
    seed_counts_paths = [
        output_dir / LATEST_COUNTS_FILENAME,
        project_seed_counts_path,
    ]

    started_at = perf_counter()
    passports = fetch_passports(
        base_url=args.base_url,
        timeout=args.timeout,
        retries=args.retries,
        workers=args.workers,
    )
    passports_elapsed = perf_counter() - started_at
    print(f"Fetched {len(passports)} passports in {passports_elapsed:.2f}s")

    fetch_started_at = perf_counter()
    passport_destinations = fetch_all_passport_countries(
        passports,
        base_url=args.base_url,
        timeout=args.timeout,
        retries=args.retries,
        workers=args.workers,
    )
    fetch_elapsed = perf_counter() - fetch_started_at
    print(
        f"Fetched destination matrices for {len(passport_destinations)} passports in "
        f"{fetch_elapsed:.2f}s using {max(1, min(args.workers, len(passports)))} workers"
    )

    validate_matrix(passports, passport_destinations)
    lookup_started_at = perf_counter()
    country_entries = {(passport["country"], passport["code"]) for passport in passports}
    for destinations in passport_destinations.values():
        for destination in destinations:
            country_entries.add((destination["name"], destination["code"]))

    seed_name_to_iso3, seed_raw_code_to_iso3 = load_seed_iso3_mappings(
        seed_requirements_paths,
        seed_counts_paths,
    )
    iso3_lookup = build_iso3_lookup(
        country_entries,
        seed_name_to_iso3=seed_name_to_iso3,
        seed_raw_code_to_iso3=seed_raw_code_to_iso3,
    )
    requirement_rows, count_rows = build_dataframes(passports, passport_destinations, iso3_lookup)
    snapshot = build_site_snapshot(requirement_rows, count_rows)
    lookup_elapsed = perf_counter() - lookup_started_at
    print(
        f"Resolved {len(iso3_lookup)} country codes and built "
        f"{len(requirement_rows)} requirement rows in {lookup_elapsed:.2f}s"
    )

    write_started_at = perf_counter()
    written_paths = write_outputs(
        requirement_rows,
        count_rows,
        output_dir=output_dir,
        latest_only=args.latest_only,
    )
    if args.site_json:
        write_json_atomic(snapshot, args.site_json)
        print(f"Wrote {args.site_json} (checked {snapshot['checked']})")
    write_elapsed = perf_counter() - write_started_at

    unique_origins = len({row["Origin"] for row in requirement_rows})
    unique_destinations = len({row["Destination"] for row in requirement_rows})
    total_elapsed = perf_counter() - started_at

    print(f"Unique origin countries: {unique_origins}")
    print(f"Unique destination countries: {unique_destinations}")
    print(f"Wrote {len(written_paths)} CSV files in {write_elapsed:.2f}s")
    print(f"Completed dataset refresh in {total_elapsed:.2f}s")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
