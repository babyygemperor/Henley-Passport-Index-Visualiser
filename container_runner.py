from __future__ import annotations

import os
import signal
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent
DEFAULT_REFRESH_TIME = "02:00"
DEFAULT_REFRESH_WORKERS = 16


def read_bool_env(name: str, default: bool) -> bool:
    raw_value = os.environ.get(name)
    if raw_value is None:
        return default
    return raw_value.strip().lower() in {"1", "true", "yes", "on"}


def parse_refresh_time(value: str) -> tuple[int, int]:
    try:
        hour_text, minute_text = value.strip().split(":", maxsplit=1)
        hour = int(hour_text)
        minute = int(minute_text)
    except ValueError as exc:
        raise ValueError(f"Invalid DATA_REFRESH_TIME value: {value!r}. Expected HH:MM.") from exc

    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        raise ValueError(f"Invalid DATA_REFRESH_TIME value: {value!r}. Expected HH:MM in 24-hour time.")

    return hour, minute


def get_now() -> datetime:
    return datetime.now().astimezone()


def get_next_refresh_at(now: datetime, hour: int, minute: int) -> datetime:
    scheduled_for = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if scheduled_for <= now:
        scheduled_for += timedelta(days=1)
    return scheduled_for


def run_dataset_refresh(workers: int) -> int:
    command = [
        sys.executable,
        "generate_dataset.py",
        "--latest-only",
        "--output-dir",
        os.environ.get("DATA_DIR", str(BASE_DIR)),
        "--workers",
        str(workers),
    ]
    print(f"[refresh] Starting dataset refresh: {' '.join(command)}", flush=True)
    completed = subprocess.run(command, cwd=BASE_DIR, env=os.environ.copy(), check=False)
    if completed.returncode == 0:
        print("[refresh] Dataset refresh completed successfully.", flush=True)
    else:
        print(f"[refresh] Dataset refresh failed with exit code {completed.returncode}.", flush=True)
    return completed.returncode


def refresh_loop(stop_event: threading.Event, *, hour: int, minute: int, workers: int, run_on_start: bool) -> None:
    if run_on_start and not stop_event.is_set():
        run_dataset_refresh(workers)

    while not stop_event.is_set():
        now = get_now()
        scheduled_for = get_next_refresh_at(now, hour, minute)
        wait_seconds = max(1.0, (scheduled_for - now).total_seconds())
        print(f"[refresh] Next dataset refresh scheduled for {scheduled_for.isoformat()}.", flush=True)
        if stop_event.wait(wait_seconds):
            return
        run_dataset_refresh(workers)


def main() -> int:
    if hasattr(time, "tzset"):
        time.tzset()

    refresh_enabled = read_bool_env("DATA_REFRESH_ENABLED", True)
    run_on_start = read_bool_env("DATA_REFRESH_RUN_ON_START", True)
    refresh_time = os.environ.get("DATA_REFRESH_TIME", DEFAULT_REFRESH_TIME)
    refresh_workers = int(os.environ.get("DATA_REFRESH_WORKERS", str(DEFAULT_REFRESH_WORKERS)))
    refresh_hour, refresh_minute = parse_refresh_time(refresh_time)

    stop_event = threading.Event()
    refresh_thread: threading.Thread | None = None

    if refresh_enabled:
        refresh_thread = threading.Thread(
            target=refresh_loop,
            kwargs={
                "stop_event": stop_event,
                "hour": refresh_hour,
                "minute": refresh_minute,
                "workers": refresh_workers,
                "run_on_start": run_on_start,
            },
            name="dataset-refresh-loop",
            daemon=True,
        )
        refresh_thread.start()
    else:
        print("[refresh] Dataset refresh loop is disabled.", flush=True)

    bind = f"{os.environ.get('HOST', '0.0.0.0')}:{os.environ.get('PORT', '7319')}"
    web_process = subprocess.Popen(
        [sys.executable, "-m", "gunicorn", "--bind", bind, "--threads", "4", "main:app"],
        cwd=BASE_DIR,
    )

    def shutdown(signum: int, _frame: object) -> None:
        print(f"[runner] Received signal {signum}, stopping.", flush=True)
        stop_event.set()
        if web_process.poll() is None:
            web_process.terminate()

    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)

    try:
        return_code = web_process.wait()
    finally:
        stop_event.set()
        if web_process.poll() is None:
            web_process.terminate()
            try:
                web_process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                web_process.kill()
                web_process.wait()
        if refresh_thread is not None:
            refresh_thread.join(timeout=5)

    return return_code


if __name__ == "__main__":
    raise SystemExit(main())
