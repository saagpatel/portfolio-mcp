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

	it("keeps every look-alike on the list apart with both words in the corpus", () => {
		// Written out here, not read from NO_FOLD: dropping a word there fails.
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["news", "new"],
			["https", "http"],
			["bites", "bit"],
			["scrapes", "scrap"],
			["statistics", "statistic"],
			["axes", "axe"],
			["odds", "odd"],
			["sometimes", "sometime"],
			["seconds", "second"],
			["bounds", "bound"],
			["generals", "general"],
			["lasts", "last"],
			["grounds", "ground"],
			["theses", "these"],
			["theirs", "their"],
			["ours", "our"],
			["yours", "your"],
		];
		expect([...NO_FOLD].sort()).toEqual(pairs.map(([many]) => many).sort());
		const both = makeStemmer(new Set(pairs.flat()));
		for (const [many, one] of pairs) {
			expect(both(many)).toBe(many);
			expect(both(one)).toBe(one);
		}
	});

	it("does not reach an excepted word the corpus lacks, from either side", () => {
		const back = makeStemmer(new Set(["theses", "theirs", "yours"]));
		for (const w of ["these", "their", "your"]) expect(back(w)).toBe(w);
		const forward = makeStemmer(new Set(["these", "their", "our", "your"]));
		for (const w of ["theses", "theirs", "ours", "yours"]) {
			expect(forward(w)).toBe(w);
		}
	});

	it("lets exact words break only true ties, not near ones", () => {
		// "b" says it once less, so it scores a hair below "a".
		const idx = new Bm25([
			{ id: "a", title: "", text: "memory ".repeat(1000) },
			{ id: "b", title: "", text: "memories ".repeat(999) },
		]);
		const hits = idx.search("memories");
		const [first, second] = hits;
		expect(first?.score).toBeGreaterThan(second?.score ?? 0);
		expect((first?.score ?? 0) - (second?.score ?? 0)).toBeLessThan(5e-7);
		expect(hits.map((h) => h.id)).toEqual(["a", "b"]);
	});

	it("drops es only after an ending that takes it, in both directions", () => {
		const forward = makeStemmer(
			new Set(["run", "can", "and", "box", "branch"]),
		);
		for (const w of ["runes", "canes", "andes"]) expect(forward(w)).toBe(w);
		expect(forward("boxes")).toBe("box");
		expect(forward("branches")).toBe("branch");
		const back = makeStemmer(new Set(["nodes", "boxes", "branches"]));
		expect(back("nod")).toBe("nod");
		expect(back("branch")).toBe("branches");
	});

	it("does not reach a word ending in s from three letters", () => {
		const back = makeStemmer(new Set(["does", "this", "lens"]));
		for (const w of ["doe", "thi", "len"]) expect(back(w)).toBe(w);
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
