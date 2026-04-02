FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TZ=UTC \
    APP_ENV=local \
    PASSPORTS_API_BASE_URL=same-origin \
    DATA_REFRESH_ENABLED=1 \
    DATA_REFRESH_RUN_ON_START=1 \
    DATA_REFRESH_TIME=02:00 \
    DATA_REFRESH_WORKERS=16 \
    HOST=0.0.0.0 \
    PORT=7319

WORKDIR /app

COPY requirements.txt .
RUN apt-get update \
    && apt-get install -y --no-install-recommends tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 7319

CMD ["python", "container_runner.py"]
