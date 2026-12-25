import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(__dirname, "..", "scripts", "check_reproducible_build.py");

describe("scripts/check_reproducible_build.py", () => {
	it("rejects an absolute --subdir such as the original checkout", () => {
		const r = spawnSync(
			"python3",
			[
				"-I",
				SCRIPT,
				"--build",
				"true {out}",
				"--subdir",
				join(__dirname, ".."),
			],
			{
				encoding: "utf8",
			},
		);
		expect(r.status).toBe(2);
		expect(r.stderr).toContain("--subdir");
	});
	it("rejects a --subdir that climbs out of the clone", () => {
		const r = spawnSync(
			"python3",
			["-I", SCRIPT, "--build", "true {out}", "--subdir", "../x"],
			{
				encoding: "utf8",
			},
		);
		expect(r.status).toBe(2);
	});
});
