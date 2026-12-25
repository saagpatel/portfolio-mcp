#!/usr/bin/env bash
# Connected MCPAudit check of this server against a local wrangler instance.
# Needs mcp-audit 3 or later (the check command). It connects only to the local
# Worker started here, on a loopback port that wrangler picks for this run. It
# does not discover or read any other MCP configuration on the machine.
# Exit status: the check's own. The policy gate below makes it nonzero (2)
# when the Worker was not connected or any requested check did not complete.
# Findings and the grade do not change the exit status.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

NAME="saagarpatel-portfolio"
REPORT="${AUDIT_REPORT:-$ROOT/.audit-report.json}"
WRANGLER="$ROOT/node_modules/.bin/wrangler"
WPID=""
WORK=""

# shellcheck disable=SC2329 # run through the EXIT trap
cleanup() {
	if [[ -n "$WPID" ]]; then
		kill -TERM "$WPID" 2>/dev/null || true
		for _ in 1 2 3 4 5 6 7 8 9 10; do
			kill -0 "$WPID" 2>/dev/null || break
			sleep 0.5
		done
		kill -KILL "$WPID" 2>/dev/null || true
		wait "$WPID" 2>/dev/null || true
	fi
	[[ -z "$WORK" ]] || rm -rf "$WORK"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ ! -x "$WRANGLER" ]]; then
	echo "!! $WRANGLER not found; run npm ci first" >&2
	exit 1
fi
audit_version="$(mcp-audit --version 2>/dev/null || true)"
if [[ ! "$audit_version" =~ version\ ([0-9]+)\. ]] || ((BASH_REMATCH[1] < 3)); then
	echo "!! mcp-audit 3 or later is required (found: ${audit_version:-none})" >&2
	exit 1
fi

rm -f "$REPORT"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/portfolio-audit.XXXXXX")"
LOG="$WORK/wrangler.log"

# Port 0 asks the system for a free port. Wrangler prints the address it bound, in plain
# text and at its normal log level whatever the caller's settings are.
FORCE_COLOR=0 WRANGLER_LOG=log "$WRANGLER" dev --ip 127.0.0.1 --port 0 --inspector-port 0 \
	--show-interactive-dev-session=false >"$LOG" 2>&1 &
WPID=$!

URL=""
for _ in $(seq 1 120); do
	URL="$(sed -n 's/^.*Ready on \(http:\/\/127\.0\.0\.1:[0-9][0-9]*\)$/\1/p' "$LOG" | head -n 1)"
	[[ -z "$URL" ]] || break
	if ! kill -0 "$WPID" 2>/dev/null; then
		echo "!! wrangler exited before it was ready" >&2
		cat "$LOG" >&2
		exit 1
	fi
	sleep 1
done
if [[ -z "$URL" ]]; then
	echo "!! wrangler did not report an address in 120 seconds" >&2
	cat "$LOG" >&2
	exit 1
fi
echo "wrangler dev (pid $WPID) is listening on $URL"

printf '{ "mcpServers": { "%s": { "type": "http", "url": "%s/mcp" } } }' "$NAME" "$URL" >"$WORK/mcp.json"
printf 'fail_on:\n  coverage: true\n' >"$WORK/policy.yaml"

echo "=== mcp-audit connected check ==="
status=0
mcp-audit check --config "$WORK/mcp.json" --connect-all \
	--inject-check --ssrf-check --trifecta-check --shadow-check \
	--policy "$WORK/policy.yaml" --details \
	--output-json "$WORK/report.json" || status=$?
echo "mcp-audit exit status: $status"
if node -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))' \
	"$WORK/report.json" 2>/dev/null; then
	mv "$WORK/report.json" "$REPORT"
elif [[ "$status" == 0 ]]; then
	echo "!! mcp-audit exited 0 but wrote no readable report" >&2
	status=1
fi
exit "$status"
