# Passport Atlas

[Explore the map](https://passports.aamin.dev/) or [compare passport rankings](https://passports.aamin.dev/#rankings). Choose a passport on the map or in the selector, then use the legend to filter destinations. Each passport has a direct link, for example [India](https://passports.aamin.dev/#IND).

The access score uses the [Henley Passport Index](https://www.henleyglobal.com/passport-index/methodology) visa-free indicator. Visa-free entry, visa on arrival and travel authorisations (ETA/ESTA) count towards the score. eVisas, advance visas, restrictions and the passport's own country do not. Always check official entry rules before travelling.

## Daily updates

[Refresh passport data](https://github.com/babyygemperor/Henley-Passport-Index-Visualiser/actions/workflows/refresh.yml) is scheduled for 02:17 UTC every day. It also runs when the generator or workflow changes on `main`. Use **Run workflow** on `main` to refresh manually.

The job fetches the complete Henley matrix and validates the passports, destinations, entry categories and ISO codes before publishing [latest.json](https://raw.githubusercontent.com/babyygemperor/Henley-Passport-Index-Visualiser/passport-data/latest.json) on the `passport-data` branch. A failed fetch leaves the previous version in place. The workflow needs Actions enabled and write access to that branch.

GitHub Pages serves `index.html` from `main`. The browser checks the feed on load, hourly while visible and when returning after five minutes. It keeps the newest verified copy across the feed, browser storage and the bundled release snapshot. **Checked** shows the last successful fetch from Henley, even when no rules changed. The site marks data over 30 hours old as delayed. The public site runs independently of the Flask service.

## Local development

Use Python 3.11 and run the following in the project directory.

```bash
python3.11 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python -m unittest discover -s tests
python main.py
```

Open [localhost:7319](http://localhost:7319/). Flask uses `templates/index.html` with the same scripts, map and styles as Pages. The local `/dataset` endpoint reads the CSVs and reloads them after a successful refresh. The existing `/countries`, `/country` and `/score` endpoints remain available.

To regenerate the two local CSV files and the bundled Pages fallback, run

```bash
python generate_dataset.py --latest-only --workers 16 --site-json static/data/latest.json
```

Omit `--site-json` for CSV-only updates. Omit `--latest-only` to also keep dated CSVs. The generator uses the repository CSVs as ISO code seeds. Install `pycountry` to resolve additional codes.

## Docker

```bash
docker compose --env-file .env.local up --build
```

`APP_ENV=local` uses the same origin. `APP_ENV=prod` targets `https://passportsservice.aamin.dev`. `PASSPORTS_API_BASE_URL` overrides either setting. See [.env.local.example](.env.local.example) and [.env.prod.example](.env.prod.example).

The container has its own refresh schedule. Defaults are `TZ=UTC`, `DATA_REFRESH_ENABLED=1`, `DATA_REFRESH_RUN_ON_START=1`, `DATA_REFRESH_TIME=02:00` and `DATA_REFRESH_WORKERS=16`. Set the time in 24-hour format in the container timezone.

## Map assets

`static/countries.geojson` is a simplified copy of `static/world.geojson`. To regenerate it with Mapshaper, run

```bash
mapshaper static/world.geojson -simplify 9% keep-shapes -o force precision=0.0001 format=geojson static/countries.geojson
```

[Leaflet](static/vendor/leaflet/LICENSE) and [DM Sans](static/vendor/dm-sans/LICENSE) are served locally. Flags are from [FlagCDN](https://flagcdn.com/).

## Contributing

Pull requests are welcome. For major changes, please open an issue first to discuss what you would like to change.

## License

This project is licensed under the MIT License.
