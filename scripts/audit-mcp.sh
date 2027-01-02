#!/usr/bin/env bash
# Connected MCPAudit scan of this server against a local wrangler instance.
set -euo pipefail
cd "$(dirname "$0")/.."

CFG=""
LOG=""
WPID=""
REPORT="$(dirname "$0")/../.audit-report.json"

cleanup() {
	if [[ -n "$WPID" ]] && kill -0 "$WPID" 2>/dev/null; then
		kill "$WPID" 2>/dev/null || true
		wait "$WPID" 2>/dev/null || true
	fi
	[[ -z "$CFG" ]] || rm -f "$CFG"
	[[ -z "$LOG" ]] || rm -f "$LOG"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

rm -f "$REPORT"
CFG="$(mktemp -t mcpcfg.XXXXXX)"
LOG="$(mktemp -t wdev.XXXXXX)"
printf '%s' '{ "mcpServers": { "saagarpatel-portfolio": { "type": "http", "url": "http://127.0.0.1:8787/mcp" } } }' >"$CFG"

npx wrangler dev --port 8787 --ip 127.0.0.1 >"$LOG" 2>&1 &
WPID=$!
ready=0
code=000
for _ in $(seq 1 120); do
	code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8787/" 2>/dev/null || true)
	[[ -n "$code" ]] || code=000
	if [[ "$code" != 000 ]]; then ready=1; break; fi
	if ! kill -0 "$WPID" 2>/dev/null; then echo "!! wrangler exited early"; break; fi
	sleep 1
done
echo "wrangler dev ready=$ready (root HTTP $code)"
if [[ "$ready" != 1 ]]; then
	cat "$LOG"
	exit 1
fi

echo "=== mcp-audit connected scan ==="
scanner_status=0
if uvx --from mcp-audits mcp-audit check --config "$CFG" --connect-all \
	--inject-check --ssrf-check --trifecta-check --shadow-check \
	--output-json "$REPORT" --details; then
	scanner_status=0
else
	scanner_status=$?
fi

echo
echo "=== JSON report structure ==="
report_status=0
if [[ -f "$REPORT" ]]; then
python3 - "$REPORT" <<'PY' || report_status=$?
import json, sys
with open(sys.argv[1], encoding="utf-8") as report_file:
    data = json.load(report_file)
print("top-level keys:", list(data) if isinstance(data, dict) else type(data).__name__)
audits = data.get("audits", []) if isinstance(data, dict) else []
if not audits:
    sys.exit("the report names no server")
print("grade:", (data.get("ux_summary") or {}).get("grade"))
print("high-risk servers:", data.get("high_risk_servers"))
for audit in audits:
    server = audit.get("server") or {}
    print(f"\nSERVER: {server.get('name')} ({audit.get('connection_status')})")
    print(f"  tools: {len(audit.get('tools') or [])}")
    print(f"  risk_score: {(audit.get('risk_score') or {}).get('composite')}")
    for kind, findings in audit.items():
        if not kind.endswith("_findings") or not findings:
            continue
        print(f"  {kind}: {len(findings)}")
        for finding in findings:
            print(
                f"    - [{finding.get('severity', '?')}] {finding.get('rule_id', '')}: "
                f"{finding.get('title', finding.get('kind', ''))} "
                f"({finding.get('target_name') or finding.get('tool_name') or 'server'})"
            )
if any(audit.get("connection_status") != "connected" or not audit.get("tools") for audit in audits):
    sys.exit("the scan did not reach the server, so nothing was checked")
PY
else
	echo "scanner did not write a report"
	report_status=1
fi

if [[ "$scanner_status" != 0 ]]; then exit "$scanner_status"; fi
if [[ "$report_status" != 0 ]]; then exit "$report_status"; fi
