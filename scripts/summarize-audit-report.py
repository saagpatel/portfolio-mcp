"""Summarise an mcp-audit JSON report and fail unless the audit was connected.

Usage: summarize-audit-report.py REPORT.json [SERVER_NAME]
Exit 0 only when the report holds exactly one audit for SERVER_NAME and its
connection_status is "connected"; any other report exits 1, whatever its grade.
"""
import json
import sys

FINDING_LISTS = ("permissions", "injection_findings", "ssrf_findings", "trifecta_findings", "shadow_findings")


def finding_lists(audit):
    for key, value in audit.items():
        if (key in FINDING_LISTS or key.endswith("_findings")) and isinstance(value, list) and value:
            yield key, value


def main(argv):
    path = argv[1]
    name = argv[2] if len(argv) > 2 else "saagarpatel-portfolio"
    with open(path, encoding="utf-8") as report_file:
        data = json.load(report_file)
    audits = data.get("audits", []) if isinstance(data, dict) else []
    print("top-level keys:", list(data) if isinstance(data, dict) else type(data).__name__)
    matching = [a for a in audits if isinstance(a, dict) and a.get("server", {}).get("name") == name]
    for audit in matching:
        print(f"\nSERVER: {name}")
        print(f"  connection: {audit.get('connection_status')}")
        print(f"  risk_score: {audit.get('risk_score')}")
        for key, value in finding_lists(audit):
            print(f"  {key}: {len(value)}")
            for finding in value:
                if isinstance(finding, dict):
                    tool = finding.get("tool_name") or finding.get("tool") or finding.get("resource") or ""
                    where = f" ({tool})" if tool else ""
                    print(
                        f"    - [{finding.get('severity', '?')}] "
                        f"{finding.get('rule_id', finding.get('id', ''))}{where}: "
                        f"{finding.get('title', finding.get('message', ''))}"
                    )
    if len(audits) != 1 or len(matching) != 1:
        print(f"!! expected exactly one audit for {name}, found {len(matching)} of {len(audits)}")
        return 1
    if matching[0].get("connection_status") != "connected":
        print(f"!! audit did not connect (connection_status={matching[0].get('connection_status')})")
        return 1
    return 0


sys.exit(main(sys.argv))
