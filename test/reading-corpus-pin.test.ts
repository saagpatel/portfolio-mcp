import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import { components, hub, islands, reachability } from "../src/graph";
import { buildReadingGraph } from "./helpers";

// PINNED TO THE CORPUS COMMIT BELOW. This is the one test that states exact
// counts of the baked corpus. A re-bake PR holds only the pin and the corpus, so
// it cannot update these numbers: while PINNED_COMMIT is not the commit in
// corpus.source.json the exact-count test is skipped, and the next ordinary PR
// runs it with PINNED_COMMIT set to the new commit, reads the numbers it prints,
// checks them against `npm run corpus:diff`, and updates PIN. The algorithms are
// tested on made-up graphs in graph.test.ts and do not depend on these numbers.
const PINNED_COMMIT = "a904d63f3e9a5623e0cfe376762ae7a63f886a68";
const PIN = {
	points: 76,
	links: 74,
	loneEssays: [
		"writing/a-ledger-of-nos",
		"writing/autobiography-with-no-delete-key",
		"writing/ghost-in-the-tauri-repos",
		"writing/grader-earns-the-right-to-grade",
		"writing/losing-loudly",
		"writing/off-family-judge",
		"writing/permission-to-ignore",
		"writing/premium-model-wont-do-the-premium-job",
		"writing/thousand-tiny-catastrophes",
		"writing/verification-capital",
		"writing/who-audits-the-auditor",
		"writing/words-we-had-to-invent",
	],
	lonePoints: 26, // the 12 essays, plus notes and chapters with no link to or from another point
	essayPairs: 1035, // 46 essays, every unordered pair
	essayPairsJoined: 466, // joined when links are walked either way: 45 in 100
	essayPairsForwardOnly: 108, // of 2070 ordered pairs, following links forward only: 5 in 100
	largestGroup: 43,
	hub: { id: "writing/most-of-your-findings-are-false", cutsOff: 6 },
};

const { commit } = JSON.parse(readFileSync("corpus.source.json", "utf8"));

describe("reading graph over the baked corpus", () => {
	it("has points, and every link joins two of them", () => {
		const g = buildReadingGraph(
			Object.values(corpus.documents),
			corpus.index.site,
		);
		const ids = new Set(g.points.map((p) => p.id));
		expect(ids.size).toBeGreaterThan(0);
		for (const l of g.links) {
			expect(ids.has(l.from) && ids.has(l.to)).toBe(true);
		}
	});

	it.skipIf(commit !== PINNED_COMMIT)(
		`matches the counts pinned at ${PINNED_COMMIT.slice(0, 7)} (the pin is older than the corpus when this is skipped)`,
		() => {
			const g = buildReadingGraph(
				Object.values(corpus.documents),
				corpus.index.site,
			);
			const essays = g.points
				.filter((p) => p.type === "essay")
				.map((p) => p.id);
			const pairs = reachability(g.core, essays);
			const top = hub(g.core);
			const actual = {
				points: g.points.length,
				links: g.links.length,
				loneEssays: islands(g.core).filter((id) => essays.includes(id)),
				lonePoints: islands(g.core).length,
				essayPairs: pairs.pairs,
				essayPairsJoined: pairs.joinedEitherWay,
				essayPairsForwardOnly: pairs.reachableForward,
				largestGroup: components(g.core)[0]?.length,
				hub: top && { id: top.id, cutsOff: top.cutsOff },
			};
			expect(actual).toEqual(PIN);
			// 45 in 100 essay pairs join when links may be walked both ways.
			expect(Math.round((100 * pairs.joinedEitherWay) / pairs.pairs)).toBe(45);
		},
	);
});
