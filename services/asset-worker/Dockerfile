FROM python:3.13-slim AS runtime
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    ASSET_CACHE_DIR=/app/data/cdn_cache

RUN useradd --create-home --shell /usr/sbin/nologin appuser \
    && pip install --no-cache-dir uv==0.6.12

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

COPY app ./app
RUN mkdir -p /app/data/cdn_cache && chown -R appuser:appuser /app

USER appuser
EXPOSE 4003
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:4003/health', timeout=3)"

CMD [".venv/bin/uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "4003"]
