# Passport Atlas

[Explore the map](https://passports.aamin.dev/) or [compare passport rankings](https://passports.aamin.dev/#rankings). Choose a passport on the map or in the selector, then use the legend to filter destinations. Each passport has a direct link, for example [India](https://passports.aamin.dev/#IND).

Rankings use the **mobility score**. Documented freedom of movement earns 2 points per destination. Visa-free entry, visa on arrival and travel authorisations (ETA/ESTA) earn 1 point each. Each destination counts once. Conditional agreements earn no bonus. Always check official entry rules before travelling.

Equal mobility scores share a rank. If five passports tie for second place, the next rank is seventh. Select **Show Henley score** to compare the original [Henley score](https://www.henleyglobal.com/passport-index/methodology) alongside the mobility score without changing the order or ranks.

## Comparing passports and destinations

**Passports** shows where a passport can take you. **Destinations** shows which passports can enter the selected country or territory, including places without a passport of their own. The destination summary counts incoming passports with Henley access, excluding the home passport.

Choose **Compare** to see individual passport scores, coverage and entry rules side by side. Use **Different rules** to narrow the map and list. Choose **Combine** to see one score, total coverage and the best rule for each destination, with the passport codes that qualify. Switch between modes without reselecting your passports. Both modes support up to four passports. Destinations support comparison only.

The entry map shows the best available rule in each row, in order of preference: freedom of movement, visa free, visa on arrival, ETA/ESTA, eVisa, visa required, restricted. Selected countries are marked separately. In the movement view, Compare distinguishes shared and individual rights, while Combine shows the best movement status. Select a country or row for details. Zoom with the mouse wheel or the map controls.

The **Combine** picker previews the additional points each passport would bring to the current selection. The **combined score** takes the maximum points per destination, not the sum of the passport scores. Home gives no points by itself, but another passport can still earn points there. Adding a passport never lowers the score. Select the gain next to the combined score to show the routes that improve on the strongest individual passport (alphabetically first in a tie). The calculation compares recorded routes, not whether a particular citizenship combination is legally available.

**Copy link** preserves the mode, order, direction and view. For example, [compare](http://localhost:7319/#compare/DEU+IND) or [combine](http://localhost:7319/#DEU+IND) German and Indian passports, check [travel to Germany and India](http://localhost:7319/#destination/DEU+IND) or explore [movement rights in Ireland and the UK](http://localhost:7319/#destination/IRL+GBR/movement).

**Freedom of movement** includes selected nationality-based residence routes, such as MERCOSUR and Andean residence. **Apply for residence** means the right to settle or work requires approval. Visitor entry alone is insufficient. The conditional category covers more limited schemes such as specific occupations or quotas. **Not listed** means coverage is unknown.

South American rules are directional. For example, Chile accepts five nationalities under its reciprocity scheme, while Argentina and Uruguay have broader eligibility. The rule for each route links to its source. In the Caribbean, the skills certificate scheme is conditional, while the narrower OECS and CARICOM full movement agreements take precedence where applicable.

The [agreements](static/movement.js) are manually reviewed, with sources and separate rules for each direction when needed. Review the links and update the review date when changing them. The daily Henley refresh covers entry requirements only. Movement coverage is partial, so the mobility score only reflects the recorded agreements.

## World coverage

**Standard coverage** includes home countries, free movement, visa-free entry, visa on arrival and ETA/ESTA. **Incl. eVisa** shows the total after adding destinations accessible by eVisa. Neither measure includes destinations that require a conventional visa or restrict entry across all selected passports.

Each percentage divides the land area or population of the covered destinations by the corresponding world total. Each place counts once, even with multiple passports or movement rights. The totals do not change with map views, filters or searches. **World coverage** in Rankings shows both percentages. Neither coverage nor eVisas change mobility scores or ranks.

[UN DESA, World Population Prospects 2024](https://population.un.org/wpp/) supplies the 2026 mid-year medium projection and density. Land area is estimated in km² by dividing population by density. The denominators sum all 237 UN countries and areas (excluding Antarctica), not just the 227 destinations. The [January 2026 correction for Togo](https://population.un.org/wpp/assets/Files/WPP2024_Release-Note-rev1.pdf) is included in both totals. French West Indies groups Guadeloupe and Martinique as on the map. The app's St. Maarten key (MAF) uses the UN's Sint Maarten (SXM) figures.

This reference table is separate from the daily entry feed. To rebuild it, download the UN [medium projections](https://population.un.org/wpp/assets/Excel%20Files/1_Indicator%20%28Standard%29/CSV_FILES/WPP2024_Demographic_Indicators_Medium.csv.gz) and [interim update](https://population.un.org/wpp/assets/Excel%20Files/1_Indicator%20%28Standard%29/WPP2024_CSV_files_update.zip) and run:

```bash
python scripts/build_geography.py WPP2024_Demographic_Indicators_Medium.csv.gz WPP2024_CSV_files_update.zip --year 2026
```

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
node --test tests/comparison.test.cjs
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
node scripts/split-territories.cjs
```

[Leaflet](static/vendor/leaflet/LICENSE) and [DM Sans](static/vendor/dm-sans/LICENSE) are served locally. Flags are from [FlagCDN](https://flagcdn.com/).

## Contributing

Pull requests are welcome. For major changes, please open an issue first to discuss what you would like to change.

## License

This project is licensed under the MIT License.
