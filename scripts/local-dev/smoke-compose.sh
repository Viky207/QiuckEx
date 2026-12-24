#!/usr/bin/env bash
set -euo pipefail

# Local Docker Compose stack smoke test.
# Boots the full local stack, waits for /health/ready to return 200,
# and exercises a live DB-backed route through the Supabase gateway.

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
BACKEND_URL="${BACKEND_URL:-http://localhost:4000}"
GATEWAY_URL="${GATEWAY_URL:-http://localhost:8000}"
MAX_ATTEMPTS="${MAX_ATTEMPTS:-60}"
SLEEP_SECONDS="${SLEEP_SECONDS:-3}"

echo "[smoke-compose] Starting local stack via ${COMPOSE_FILE}..."
docker compose -f "${COMPOSE_FILE}" up -d

echo "[smoke-compose] Waiting for Supabase gateway at ${GATEWAY_URL}/health..."
for attempt in $(seq 1 "${MAX_ATTEMPTS}"); do
  if curl -fsS "${GATEWAY_URL}/health" >/dev/null 2>&1; then
    echo "[smoke-compose] Supabase gateway is healthy."
    break
  fi
  if [ "${attempt}" -eq "${MAX_ATTEMPTS}" ]; then
    echo "[smoke-compose] ERROR: Supabase gateway did not become healthy in time." >&2
    docker compose -f "${COMPOSE_FILE}" logs --tail=50 supabase-gateway supabase-rest supabase-auth
    exit 1
  fi
  sleep "${SLEEP_SECONDS}"
done

echo "[smoke-compose] Waiting for backend readiness at ${BACKEND_URL}/health/ready..."
for attempt in $(seq 1 "${MAX_ATTEMPTS}"); do
  http_code="$(curl -s -o /dev/null -w '%{http_code}' "${BACKEND_URL}/health/ready" || true)"
  if [ "${http_code}" = "200" ]; then
    echo "[smoke-compose] Backend /health/ready returned 200."
    break
  fi
  if [ "${attempt}" -eq "${MAX_ATTEMPTS}" ]; then
    echo "[smoke-compose] ERROR: Backend /health/ready returned ${http_code:-none} after ${MAX_ATTEMPTS} attempts." >&2
    docker compose -f "${COMPOSE_FILE}" logs --tail=80 backend
    exit 1
  fi
  sleep "${SLEEP_SECONDS}"
done

echo "[smoke-compose] Verifying PostgREST OpenAPI schema via gateway..."
curl -fsS "${GATEWAY_URL}/rest/v1/" >/dev/null
echo "[smoke-compose] PostgREST gateway responded cleanly."

echo "[smoke-compose] Exercising live DB-backed backend route (GET /usernames/check?username=smoke_test_probe)..."
db_status="$(curl -s -o /dev/null -w '%{http_code}' "${BACKEND_URL}/usernames/check?username=smoke_test_probe" || true)"
if [ "${db_status}" -lt 200 ] || [ "${db_status}" -ge 500 ]; then
  echo "[smoke-compose] ERROR: DB-backed route failed with HTTP ${db_status}." >&2
  docker compose -f "${COMPOSE_FILE}" logs --tail=80 backend
  exit 1
fi

echo "[smoke-compose] PASS: Local Docker Compose stack is healthy (DB-backed route HTTP ${db_status})."
