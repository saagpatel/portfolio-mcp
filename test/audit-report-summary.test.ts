import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(__dirname, "..", "scripts", "summarize-audit-report.py");
const NAME = "saagarpatel-portfolio";

function run(report: unknown) {
	const dir = mkdtempSync(join(tmpdir(), "audit-summary-"));
	try {
		const file = join(dir, "report.json");
		writeFileSync(file, JSON.stringify(report));
		return spawnSync("python3", ["-I", SCRIPT, file, NAME], {
			encoding: "utf8",
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const audit = (status: string, extra: Record<string, unknown> = {}) => ({
	server: { name: NAME },
	connection_status: status,
	risk_score: 1,
	...extra,
});

describe("scripts/summarize-audit-report.py", () => {
	it("passes a connected audit and prints tool permission findings", () => {
		const r = run({
			audits: [
				audit("connected", {
					permissions: [
						{
							severity: "low",
							rule_id: "PERM-1",
							tool_name: "search_projects",
							title: "reads data",
						},
					],
				}),
			],
		});
		expect(r.status).toBe(0);
		expect(r.stdout).toContain("PERM-1 (search_projects)");
	});
	it("fails a report whose connection failed", () => {
		expect(run({ audits: [audit("failed")] }).status).toBe(1);
	});
	it("fails an empty report", () => {
		expect(run({ audits: [] }).status).toBe(1);
	});
	it("fails when the audit is for another server", () => {
		expect(
			run({ audits: [{ ...audit("connected"), server: { name: "other" } }] })
				.status,
		).toBe(1);
	});
});
