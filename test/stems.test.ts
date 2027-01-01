import { describe, expect, it } from "vitest";
import { makeStemmer, NO_FOLD, tokenize } from "../src/bm25";
import { corpus } from "../src/corpus";
import { createTools } from "../src/tools";

// Thirty singular/plural pairs chosen from words the corpus really uses. Both
// halves must return the same first five pages, unless the pair has a reason
// written down in EXCUSED. If more than three pairs need one, the rule is not
// good enough: stop and rework it rather than add excuses.
const PAIRS: ReadonlyArray<readonly [string, string]> = [
	["receipt", "receipts"],
	["memory", "memories"],
	["repository", "repositories"],
	["policy", "policies"],
	["boundary", "boundaries"],
	["summary", "summaries"],
	["dependency", "dependencies"],
	["story", "stories"],
	["query", "queries"],
	["directory", "directories"],
	["identity", "identities"],
	["entry", "entries"],
	["copy", "copies"],
	["agent", "agents"],
	["model", "models"],
	["harness", "harnesses"],
	["discipline", "disciplines"],
	["benchmark", "benchmarks"],
	["handoff", "handoffs"],
	["session", "sessions"],
	["artifact", "artifacts"],
	["verdict", "verdicts"],
	["ledger", "ledgers"],
	["branch", "branches"],
	["schema", "schemas"],
	["pipeline", "pipelines"],
	["analysis", "analyses"],
	["registry", "registries"],
	["category", "categories"],
	["snapshot", "snapshots"],
];

const EXCUSED: Readonly<Record<string, string>> = {
	"analysis|analyses":
		"irregular plural: the rule drops s or es, which gives analyse or analys, and neither is a word in the corpus",
};

const tools = createTools(corpus);
const top5 = (q: string) =>
	tools.search(q, { limit: 5 }).results.map((r) => r.id);

describe("plural pairs over the baked corpus", () => {
	it("has thirty pairs and at most three excuses", () => {
		expect(PAIRS).toHaveLength(30);
		expect(Object.keys(EXCUSED).length).toBeLessThanOrEqual(3);
	});

	for (const [one, many] of PAIRS) {
		const key = `${one}|${many}`;
		if (EXCUSED[key]) {
			it(`${one} and ${many} differ, and the reason holds`, () => {
				expect(EXCUSED[key]).toBeTruthy();
				expect(top5(one)).not.toEqual(top5(many));
			});
		} else {
			it(`${one} and ${many} return the same first five pages`, () => {
				const first = top5(one);
				expect(first.length).toBeGreaterThan(0);
				expect(top5(many)).toEqual(first);
			});
		}
	}

	it("no longer returns nothing for memories", () => {
		expect(tools.search("memories").count).toBeGreaterThan(0);
	});

	it("finds from the singular what the corpus only writes in the plural", () => {
		for (const [one, many] of [
			["fingerprint", "fingerprints"],
			["expectation", "expectations"],
		] as const) {
			expect(top5(many).length).toBeGreaterThan(0);
			expect(top5(one)).toEqual(top5(many));
		}
	});

	it("finds nothing for words that only look like a short word plus es", () => {
		for (const q of ["runes", "canes", "Andes", "doe", "thi"]) {
			expect(tools.search(q).count, q).toBe(0);
		}
		for (const q of ["boxes", "branches"]) {
			expect(tools.search(q).count, q).toBeGreaterThan(0);
		}
	});

	it("keeps a snippet on the word that matched", () => {
		const hit = tools.search("memories", { limit: 1 }).results[0];
		expect(hit?.snippet.toLowerCase()).toMatch(/memor(y|ies)/);
	});

	it("does not fold any exception-list word in the real corpus", () => {
		const vocab = new Set<string>();
		for (const d of Object.values(corpus.documents)) {
			for (const t of tokenize(
				`${d.title} ${d.description} ${d.body_markdown}`,
			))
				vocab.add(t);
		}
		const stem = makeStemmer(vocab);
		for (const word of NO_FOLD) expect(stem(word)).toBe(word);
	});
});
