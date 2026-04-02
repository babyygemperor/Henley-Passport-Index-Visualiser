# Visa Requirements Map

This project is a Flask web application hosted on https://passports.aamin.dev that visualises the visa requirements for each country. It allows you to select a country and see the visa requirements for that country. The requirements are displayed on a world map and also in a list. The visa requirements are shown using colour-coded regions on the world map: blue for the selected country, green for visa-free countries, yellow for countries requiring an eVisa, red for countries requiring a visa, and grey for countries for which there is no data.

## Getting Started

### Prerequisites

- Python 3.8 or later
- Flask 1.1.2 or later
- pandas 1.1.5 or later
- numpy 1.19.5 or later
- folium 0.12.1 or later
- Jinja2 2.11.3 or later

### Installation

1. Clone the repository to your local machine:

```bash
git clone https://github.com/babyygemperor/Henley-Passport-Index-Visualiser.git
```

2. Navigate into the project directory:

```bash
cd Henley-Passport-Index-Visualiser
```

3. Install the necessary dependencies:

```bash
pip install -r requirements.txt
```

### Running the Application

Run the application using the command:

```bash
python main.py
```

The application will start a server that you can access through your browser at `localhost:7319`.

### Environments

Two frontend API environments are supported:

- `local`: points the UI at the same local Flask origin for local debugging on `localhost:7319`.
- `prod`: points the UI at `https://passportsservice.aamin.dev`.

The Flask app reads these variables:

```bash
APP_ENV=local|prod
PASSPORTS_API_BASE_URL=same-origin|https://passportsservice.aamin.dev
```

`PASSPORTS_API_BASE_URL` is optional and overrides the default URL for the selected environment.

Example local run:

```bash
APP_ENV=local PASSPORTS_API_BASE_URL=same-origin python main.py
```

Example prod-backed run:

```bash
APP_ENV=prod PASSPORTS_API_BASE_URL=https://passportsservice.aamin.dev python main.py
```

Ready-to-use environment files are included in [.env.local](/Users/aamingem/PycharmProjects/Henley%20Passport%20Index%20Visualiser/.env.local) and [.env.prod](/Users/aamingem/PycharmProjects/Henley%20Passport%20Index%20Visualiser/.env.prod). Matching example files are also included in [.env.local.example](/Users/aamingem/PycharmProjects/Henley%20Passport%20Index%20Visualiser/.env.local.example) and [.env.prod.example](/Users/aamingem/PycharmProjects/Henley%20Passport%20Index%20Visualiser/.env.prod.example).

### Running with Docker

Build the image:

```bash
docker build -t henley-passport-index .
```

Run the container on port `7319`:

```bash
docker run --rm -p 7319:7319 henley-passport-index
```

Or use Docker Compose:

```bash
docker compose up --build
```

The Docker container now runs a lightweight supervisor that:

- starts the Flask app on port `7319`
- refreshes the CSV dataset once when the container starts
- refreshes the dataset again every night
- lets the Flask app pick up the refreshed CSV files automatically without a container restart

Nightly refresh settings are controlled with environment variables:

```bash
TZ=UTC
DATA_REFRESH_ENABLED=1
DATA_REFRESH_RUN_ON_START=1
DATA_REFRESH_TIME=02:00
DATA_REFRESH_WORKERS=16
```

`DATA_REFRESH_TIME` uses 24-hour `HH:MM` format in the container timezone.

To run Docker against the prod API instead of the local container API:

```bash
APP_ENV=prod PASSPORTS_API_BASE_URL=https://passportsservice.aamin.dev docker compose up --build
```

Or use the provided env files directly:

```bash
docker compose --env-file .env.local up --build
docker compose --env-file .env.prod up --build
```

Example: run the nightly refresh at `03:15` New York time inside the container:

```bash
TZ=America/New_York DATA_REFRESH_TIME=03:15 docker compose up --build
```

### Refreshing the Dataset

To refresh the latest CSV files in place without creating dated snapshots:

```bash
python generate_dataset.py --latest-only --workers 16
```

The generator now fetches passport detail pages concurrently, retries transient HTTP failures, and writes the CSV files atomically so it is suitable for unattended overnight runs.

Example cron entry:

```cron
0 2 * * * cd /path/to/Henley-Passport-Index-Visualiser && /usr/bin/python3 generate_dataset.py --latest-only --workers 16 >> /tmp/henley-passport-refresh.log 2>&1
```

## Structure of the Application

- `main.py`: The main Python script that handles the data processing and runs the server.
- `visa_requirements.csv`: The csv file that contains the visa requirements data.
- `visa_free_statistics.csv`: The csv file that contains the visa-free score for each country.
- `world.geojson`: The GeoJSON data that contains the geographical boundaries of each country.
- `templates/index.html`: The main HTML file that renders the web page.
- `static/styles.css`: The CSS file that styles the web page.
- `static/flags`: The directory containing the flag images for each country.

## Contributing

Pull requests are welcome. For major changes, please open an issue first to discuss what you would like to change.

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- Thanks to [OpenStreetMap](https://www.openstreetmap.org/) for the base maps.
- Thanks to [flagcdn](https://flagcdn.com/) for the flag icons.
