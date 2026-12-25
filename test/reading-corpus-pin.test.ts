import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import { components, hub, islands, reachability } from "../src/graph";
import { buildReadingGraph } from "../src/links";

// PINNED TO THE CURRENT CORPUS. This is the one test that states exact counts
// of the baked corpus. When a re-bake changes the links (a repaired link, a new
// essay), it will fail on purpose: run `npm run test -- test/reading-corpus-pin`,
// read the numbers it prints, check that each change matches the re-bake (see
// `npm run corpus:diff`), then update the PIN object below in the same PR as
// the re-bake. The algorithms themselves are tested on made-up graphs in
// graph.test.ts and do not depend on these numbers.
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
	lonePoints: 26, // the 12 essays, plus notes and chapters with no links
	essayPairs: 1035, // 46 essays, every unordered pair
	essayPairsJoined: 466, // joined when links are walked either way: 45 in 100
	essayPairsForwardOnly: 108, // of 2070 ordered pairs, following links forward only: 5 in 100
	largestGroup: 43,
	hub: { id: "writing/most-of-your-findings-are-false", cutsOff: 6 },
};

describe("PINNED TO THE CURRENT CORPUS: reading graph counts", () => {
	it("matches the pinned counts (update PIN after a re-bake, see the comment above)", () => {
		const g = buildReadingGraph(
			Object.values(corpus.documents),
			corpus.index.site,
		);
		const essays = g.points.filter((p) => p.type === "essay").map((p) => p.id);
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
	});
});
