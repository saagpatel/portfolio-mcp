import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import { readingLinks } from "../src/links";
import { links, points } from "../src/reading.generated";

describe("src/reading.generated.ts", () => {
	it("is what the reader makes of the corpus now (else run npm run build:reading)", () => {
		const read = readingLinks(
			Object.values(corpus.documents),
			corpus.index.site,
		);
		expect({ points, links }).toEqual(read);
	});

	it("leaves a current file untouched, so a watcher does not build forever", () => {
		const file = "src/reading.generated.ts";
		const before = statSync(file).mtimeMs;
		const run = spawnSync("node", ["scripts/build-reading.mjs"]);
		expect(run.status).toBe(0);
		expect(statSync(file).mtimeMs).toBe(before);
	});

	it("passes the generator's own check", () => {
		const run = spawnSync("node", ["scripts/build-reading.mjs", "--check"], {
			encoding: "utf8",
		});
		expect(run.stderr).toBe("");
		expect(run.status).toBe(0);
	});
});
