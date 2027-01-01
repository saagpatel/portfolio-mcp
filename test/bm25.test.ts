import { describe, expect, it } from "vitest";
import { Bm25, makeStemmer, NO_FOLD, snippet, tokenize } from "../src/bm25";

describe("tokenize", () => {
	it("lowercases and splits on non-alphanumerics", () => {
		expect(tokenize("Hello, World! v2")).toEqual(["hello", "world", "v2"]);
	});
	it("returns [] for empty input", () => {
		expect(tokenize("")).toEqual([]);
	});
});

describe("Bm25", () => {
	const docs = [
		{
			id: "a",
			title: "Verification capital",
			text: "the scarce resource is verification not production",
		},
		{ id: "b", title: "The flywheel", text: "a flywheel of builds and checks" },
		{ id: "c", title: "Rust memory", text: "ownership and borrowing in rust" },
	];
	const idx = new Bm25(docs);

	it("ranks the title match first", () => {
		const hits = idx.search("verification");
		expect(hits[0]?.id).toBe("a");
	});
	it("returns nothing for an out-of-corpus term", () => {
		expect(idx.search("kubernetes")).toEqual([]);
	});
	it("respects the limit", () => {
		expect(idx.search("the", 1).length).toBeLessThanOrEqual(1);
	});
});

describe("snippet", () => {
	it("centers on the query term with ellipses", () => {
		const s = snippet("alpha beta gamma delta epsilon", "gamma", 5);
		expect(s).toContain("gamma");
		expect(s.startsWith("…")).toBe(true);
	});
	it("falls back to the head when no term matches", () => {
		expect(snippet("alpha beta", "zeta")).toBe("alpha beta");
	});
	it("returns '' for empty body", () => {
		expect(snippet("", "x")).toBe("");
	});
});

describe("plural folding", () => {
	const vocab = new Set([
		"memory",
		"memories",
		"receipt",
		"receipts",
		"box",
		"boxes",
		"class",
		"new",
		"news",
		"http",
		"https",
		"bit",
		"bites",
		"status",
	]);
	const stem = makeStemmer(vocab);

	it("folds ies to y, then drops s, then drops es, only to a form in the vocabulary", () => {
		expect(stem("memories")).toBe("memory");
		expect(stem("receipts")).toBe("receipt");
		expect(stem("boxes")).toBe("box");
		expect(stem("gadgets")).toBe("gadgets"); // gadget is not in the vocabulary
	});

	it("leaves short words, ss endings and words already folded alone", () => {
		expect(stem("its")).toBe("its");
		expect(stem("class")).toBe("class");
		expect(stem("status")).toBe("status");
		expect(stem("memory")).toBe("memory");
	});

	it("never joins the words on the exception list to their shorter look-alike", () => {
		// Without the list, the rule would fold each of these.
		const plain = (w: string) => {
			const bare = makeStemmer(new Set([...vocab, "statist", "scrap"]));
			return NO_FOLD.has(w) ? bare(w) : w;
		};
		for (const w of NO_FOLD) expect(plain(w)).toBe(w);
		expect(stem("news")).toBe("news");
		expect(stem("https")).toBe("https");
		expect(stem("bites")).toBe("bites");
		const noList = makeStemmer(new Set(["new", "http", "bit"]));
		expect(noList("slides")).toBe("slides"); // unrelated control: no form in vocabulary
	});

	it("keeps look-alikes apart even when the shorter word is in the corpus", () => {
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["axes", "axe"],
			["odds", "odd"],
			["sometimes", "sometime"],
			["seconds", "second"],
			["bounds", "bound"],
			["generals", "general"],
			["lasts", "last"],
			["grounds", "ground"],
		];
		const both = makeStemmer(new Set(pairs.flat()));
		for (const [many, one] of pairs) {
			expect(both(many)).toBe(many);
			expect(both(one)).toBe(one);
		}
	});

	it("finds a plural from its singular and the reverse, exact matches breaking ties", () => {
		const idx = new Bm25([
			{ id: "a", title: "One", text: "memory of a harbour" },
			{ id: "b", title: "Two", text: "memories of a harbour" },
			{ id: "c", title: "Three", text: "nothing relevant" },
		]);
		expect(idx.search("memories").map((h) => h.id)).toEqual(["b", "a"]);
		expect(idx.search("memory").map((h) => h.id)).toEqual(["a", "b"]);
		expect(idx.search("memory")[0]?.score).toBeCloseTo(
			idx.search("memories")[0]?.score ?? 0,
			6,
		);
	});

	it("finds a plural the corpus never writes in the singular", () => {
		const only = makeStemmer(new Set(["fingerprints", "queries", "nodes"]));
		expect(only("fingerprint")).toBe("fingerprints");
		expect(only("query")).toBe("queries");
		expect(only("node")).toBe("nodes");
		expect(only("nod")).toBe("nod");
		expect(only("new")).toBe("new");
		const idx = new Bm25([{ id: "a", title: "One", text: "fingerprints" }]);
		expect(idx.search("fingerprint").map((h) => h.id)).toEqual(["a"]);
	});

	it("remembers nothing a query brings, however many new words arrive", () => {
		const idx = new Bm25([
			{ id: "a", title: "One", text: "memories and fingerprints" },
		]);
		const before = idx.stem.remembered();
		for (let i = 0; i < 1000; i++) {
			idx.search(`unseen${i}s another${i}`);
			snippet(`body${i}s`, `typed${i}s`, 20, idx.stem);
		}
		expect(idx.stem.remembered()).toBe(before);
	});

	it("centers the snippet on the word that matched, not the word typed", () => {
		const stem = makeStemmer(new Set(["memory", "memories"]));
		const body = `${"filler ".repeat(60)}the memories live here ${"tail ".repeat(60)}`;
		const s = snippet(body, "memory", 20, stem);
		expect(s).toContain("memories");
	});
});
