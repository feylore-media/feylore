#!/usr/bin/env bash
set -uo pipefail

test_log=.vitest-integration-ingestion-media.log
diagnostic_log=.vitest-integration-ingestion-media-diagnostics.log
json_report=.vitest-integration-ingestion-media-results.json
junit_report=.vitest-integration-ingestion-media-junit.xml

: > "$test_log"
: > "$diagnostic_log"

sample_runtime_state() {
  while true; do
    {
      printf '\n=== Runtime snapshot %s ===\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
      if [ -n "${DATABASE_URL:-}" ]; then
        psql "$DATABASE_URL" -X -A -t -F '|' -c "
          SELECT clock_timestamp(), datname, pid, coalesce(application_name, ''), state,
                 coalesce(wait_event_type, ''), coalesce(wait_event, ''),
                 coalesce((clock_timestamp() - query_start)::text, ''),
                 pg_blocking_pids(pid)
          FROM pg_stat_activity
          WHERE datname IS NOT NULL
            AND pid <> pg_backend_pid()
            AND backend_type = 'client backend'
          ORDER BY query_start NULLS LAST;
        " 2>&1 || true
        psql "$DATABASE_URL" -X -A -t -F '|' -c "
          SELECT clock_timestamp(), 'lock-count', mode, granted, count(*)
          FROM pg_locks
          GROUP BY mode, granted
          ORDER BY mode, granted;
        " 2>&1 || true
      fi
      ps -eo pid,ppid,stat,etime,pcpu,pmem,comm --sort=-pcpu | head -n 20 || true
    } >> "$diagnostic_log"
    sleep 15
  done
}

sample_runtime_state &
sampler_pid=$!
stop_sampler() {
  kill "$sampler_pid" >/dev/null 2>&1 || true
  wait "$sampler_pid" >/dev/null 2>&1 || true
}
trap stop_sampler EXIT

echo "Running ingestion media/storage integration tests (45 minute diagnostic bound)."
timeout --signal=TERM --kill-after=30s 45m \
  pnpm exec vitest run --config vitest.integration.ingestion-media.config.ts \
    --reporter=default --reporter=verbose --reporter=github-actions \
    --reporter=json --reporter=junit \
    --outputFile.json="$json_report" \
    --outputFile.junit="$junit_report" 2>&1 | tee "$test_log"
test_status=${PIPESTATUS[0]}

if [ "$test_status" -eq 0 ]; then
  node scripts/assert-no-skipped-tests.mjs "$json_report"
  test_status=$?
elif [ "$test_status" -eq 124 ] || [ "$test_status" -eq 137 ]; then
  echo "::error::Ingestion media/storage tests exceeded the 45 minute diagnostic bound."
fi

exit "$test_status"
