import { marked, type Token } from "marked";
import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import {
	extractOccurrences,
	type GraphDoc,
	isReadingPoint,
	normalizeAddress,
	readingLinks,
	sentenceRanges,
} from "../src/links";

// [address, path on https://saagarpatel.dev/writing/the-handoff, or null]
// biome-ignore format: one case to a line
const ADDRESSES: Array<[string, string | null]> = [
	["/writing/x", "/writing/x"], ["https://saagarpatel.dev/writing/x", "/writing/x"], ["https://www.saagarpatel.dev/writing/x", "/writing/x"], ["x", "/writing/x"], ["./x", "/writing/x"], ["../notes/y", "/notes/y"],
	["/writing/x/", "/writing/x"], ["/writing/x#part", "/writing/x"], ["/writing/x?utm=1", "/writing/x"], ["/notes/y.html#a?b", "/notes/y"], ["/book/", "/book"], ["/", "/"], ["/writing/index.html", "/writing"],
	["https://saagarpatel.dev:443/writing/x", "/writing/x"], ["http://www.saagarpatel.dev:80/writing/x", "/writing/x"],
	["https://saagarpatel.dev:8443/writing/x", null], ["https://example.com/writing/x", null], ["mailto:a@b.c", null], ["javascript:alert(1)", null], ["http://[bad", null],
];

describe("normalizeAddress", () => {
	const base = "https://saagarpatel.dev/writing/the-handoff";
	it.each(ADDRESSES)("%s", (href, want) => {
		expect(normalizeAddress(href, base, "saagarpatel.dev")).toBe(want);
	});

	it("compares the port of a site that has one", () => {
		const on = (href: string) =>
			normalizeAddress(href, "https://x.dev:8443/b", "x.dev:8443");
		expect(on("https://x.dev:8443/a")).toBe("/a");
		expect(on("https://x.dev/a")).toBeNull();
	});
});

// biome-ignore format: one case to a line
const SPLITS: Array<[string, string[]]> = [
	['He said "Stop." Then left.', ['He said "Stop."', "Then left."]],
	["(See below.) Then more.", ["(See below.)", "Then more."]],
	["Wait... what? Yes.", ["Wait... what?", "Yes."]],
	["Wait... Then went.", ["Wait...", "Then went."]],
	["Use e.g. Python or i.e. Rust. Done.", ["Use e.g. Python or i.e. Rust.", "Done."]],
	['Who wrote "Why Not?" He did.', ['Who wrote "Why Not?"', "He did."]],
	['Read "Why Not?" and more.', ['Read "Why Not?" and more.']],
	["Steps: 1. Mix. 2. Bake.", ["Steps: 1. Mix.", "2. Bake."]],
	["“Really?” she asked. “Yes.”", ["“Really?” she asked.", "“Yes.”"]],
	["He asked “why?” She left.", ["He asked “why?”", "She left."]],
	["It was fast... and then slow. End.", ["It was fast... and then slow.", "End."]],
	["End of line.\u00a0Next.", ["End of line.", "Next."]],
	["'Why?' she asked. Then left.", ["'Why?' she asked.", "Then left."]],
	["‘Why?’ she asked. Then left.", ["‘Why?’ she asked.", "Then left."]],
	["'Why?' She asked.", ["'Why?'", "She asked."]],
	["Dr. Smith and J. R. Smith saw Fig. 3, No. 5 and (see below.) Next.", ["Dr. Smith and J. R. Smith saw Fig. 3, No. 5 and (see below.)", "Next."]],
];

describe("sentenceRanges", () => {
	it.each(SPLITS)("%s", (text, want) => {
		expect(sentenceRanges(text).map(([a, b]) => text.slice(a, b))).toEqual(
			want,
		);
	});
});

// One group per line of the contract in links.ts: [name, Markdown, [href,
// sentence, bare]...], expected values written by hand.
// biome-ignore format: one case to a line
const CONTRACT: Array<[string, string, Array<[string, string, boolean]>]> = [
	// A link is a Markdown link: inline, reference or auto.
	["kinds of link", "[a](/a), [b][r] and <https://x.dev/c>.\n\n[r]: /b", [["/a", "a, b and https://x.dev/c.", false], ["/b", "a, b and https://x.dev/c.", false], ["https://x.dev/c", "a, b and https://x.dev/c.", false]]],
	["a definition after use, the first wins", "[a][x]\n\n[x]: /one\n[x]: /two", [["/one", "a", true]]],
	["not links", "`[x](/x)` \\[y](/y) ![i](/i.png) [u][nope]\n\n    [c](/code)\n\n```\n[f](/fence)\n```\n\n````\n```\n[g](/g)\n```\n````", []],
	["links inside emphasis and code", "**[*a* `b`](/a)** and *see [c](/c)*.", [["/a", "a b and see c.", false], ["/c", "a b and see c.", false]]],
	// The sentence is the one in the paragraph, heading or cell with the link's first character.
	["its own sentence, not the paragraph or the label", "Start. Read [the note](/n). Stop.", [["/n", "Read the note.", false]]],
	["a paragraph, a heading and a cell each on their own", "## Start with [a](/a)\n\nBody [b](/b). More.\n\n| h |\n|---|\n| See [c](/c). Not this. |", [["/a", "Start with a", false], ["/b", "Body b.", false], ["/c", "See c.", false]]],
	["a list item and a quote", "- Read [a](/a) first. Then stop.\n1. [b](/b)\n   continued.\n\n> See [c](/c)\n> for context.", [["/a", "Read a first.", false], ["/b", "b continued.", false], ["/c", "See c for context.", false]]],
	["a link in a heading and again below it", "## [N](/n)\n\nSee [the note](/n) for more.", [["/n", "N", true], ["/n", "See the note for more.", false]]],
	["next to punctuation and quotes", "He said “read [this](/a).” Then [b](/b), (see [c](/c)), \"[d](/d)\" and [e](/e)'s.", [["/a", "He said “read this.”", false], ["/b", "Then b, (see c), \"d\" and e's.", false], ["/c", "Then b, (see c), \"d\" and e's.", false], ["/d", "Then b, (see c), \"d\" and e's.", false], ["/e", "Then b, (see c), \"d\" and e's.", false]]],
	["a name with initials is never cut", "Read the essay by [J. Smith](/a) for context. Ask [A. B. Lee](/b).\n\nRead [I. M. Pei](/c) and [J.R.R. Tolkien](/d) too.", [["/a", "Read the essay by J. Smith for context.", false], ["/b", "Ask A. B. Lee.", false], ["/c", "Read I. M. Pei and J.R.R. Tolkien too.", false], ["/d", "Read I. M. Pei and J.R.R. Tolkien too.", false]]],
	["a label that ends the sentence", "Read [this note.](/n) Then stop.", [["/n", "Read this note.", false]]],
	["a speech tag after a straight or a curly quote", "'Why?' she asked [him](/a). ‘Why?’ she asked [her](/b).", [["/a", "'Why?' she asked him.", false], ["/b", "‘Why?’ she asked her.", false]]],
	["a whole parenthetical is unwrapped, a part is not", "Before. (The [note](/n) goes deeper.) After. Seen in (the [m](/m)) here.", [["/n", "The note goes deeper.", false], ["/m", "Seen in (the m) here.", false]]],
	// Bare: no words outside the link's own words.
	["a label of two sentences is bare", "[Why now? What changed?](/n)", [["/n", "Why now?", true]]],
	["words around the link are not bare", "[A](/a) is good. See [B](/b) and [C](/c).", [["/a", "A is good.", false], ["/b", "See B and C.", false], ["/c", "See B and C.", false]]],
	// Images give their alt text; raw HTML gives no text.
	["an image in a sentence", "![chart](/c.png) and [a](/a)", [["/a", "chart and a", false]]],
	["an image as the link, with and without alt text", "[![the chart](/c.png)](/a)\n\n[![](/d.png)](/b)", [["/a", "the chart", true], ["/b", "/b", true]]],
	["a placeholder is no text", "Use <repo> and <owner/name> with [a](/a).", [["/a", "Use and <owner/name> with a.", false]]],
	["a sentence that starts with a lowercase name", "Setup finished. [iOS](/a) does the rest, e.g. this, etc. and so on.", [["/a", "iOS does the rest, e.g. this, etc. and so on.", false]]],
];

describe("the contract of extractOccurrences", () => {
	it.each(CONTRACT)("%s", (_name, md, want) => {
		expect(
			extractOccurrences(md).map((o) => [o.href, o.sentence, o.bare]),
		).toEqual(want);
	});

	it("refuses raw HTML and footnotes, naming the document, but not placeholders", () => {
		for (const md of [
			'See <a href="/n">n</a>.',
			"Read <textarea>[sample](/x)</textarea> now.",
			"<div>\n\n[n](/n)\n\n</div>",
			"<!-- [z](/z) -->",
			"Text.[^1]\n\n[^1]: Note.",
		]) {
			expect(() => extractOccurrences(md, "writing/x")).toThrow(
				/^writing\/x has .*; write it in Markdown instead$/,
			);
		}
		expect(() => extractOccurrences("Run it in <repo>/<stack>.")).not.toThrow();
	});
});

const doc = (id: string, type: GraphDoc["type"], body: string): GraphDoc => ({
	id,
	type,
	title: id,
	url: `https://saagarpatel.dev/${id}`,
	body_markdown: body,
});

// biome-ignore format: one document to a line
const DOCS = [
	doc("writing/one", "essay", "Start. See [two](/writing/two/) and [again](https://www.saagarpatel.dev/writing/two#part?x=1), also [the note](../notes/n.html), [other](https://saagarpatel.dev:8443/writing/two) and [self](/writing/one)."),
	doc("writing/two", "essay", "Back to [one](one). And [Ch. 2](/book/2-the-second)."),
	doc("notes/n", "note", "Nothing here but [a repo](https://github.com/x/y)."),
	doc("book/2-the-second", "chapter", "See [the colophon](/book/colophon)."),
	doc("book/colophon", "chapter", "Links to [everything](/writing/one)."),
	doc("writing/index", "page", "[One](/writing/one)."),
];
const SITE = "https://saagarpatel.dev";

describe("readingLinks over made-up documents", () => {
	const g = readingLinks(DOCS, SITE);

	it("keeps essays, notes and numbered chapters as points, and one link per ordered pair", () => {
		expect(g.points.map((p) => p.id)).toEqual([
			"book/2-the-second",
			"notes/n",
			"writing/one",
			"writing/two",
		]);
		expect(isReadingPoint({ id: "book/12-x", type: "chapter" })).toBe(true);
		expect(g.links.map((l) => `${l.from}>${l.to}`)).toEqual([
			"writing/one>notes/n",
			"writing/one>writing/two",
			"writing/two>book/2-the-second",
			"writing/two>writing/one",
		]);
		expect(g.links[1].sentence).toBe(
			"See two and again, also the note, other and self.",
		);
	});

	it.each(["[Why now? What changed?](/notes/n)", "## [N](/notes/n)"])(
		"lets a sentence with words of its own beat %s",
		(first) => {
			const body = `${first}\n\nRead [the note](/notes/n) for the timings.`;
			const out = readingLinks(
				[doc("writing/one", "essay", body), doc("notes/n", "note", "Hi.")],
				SITE,
			);
			expect(out.links.map((l) => l.sentence)).toEqual([
				"Read the note for the timings.",
			]);
		},
	);

	it("names the document whose Markdown it refuses", () => {
		const bad = doc("writing/one", "essay", "A footnote.[^1]\n\n[^1]: x");
		expect(() => readingLinks([bad], SITE)).toThrow("writing/one");
	});
});

// ---- the real corpus against a second Markdown parser ----
// marked decides which links a document has and in what order. It cannot
// decide where a sentence starts or ends: the tables above hold that.

/** One spelling for both parsers. A lone percent sign stays as it is. */
const readable = (href: string): string => {
	try {
		return decodeURI(href);
	} catch {
		return href;
	}
};

const markedHrefs = (md: string): string[] => {
	const out: string[] = [];
	marked.walkTokens(marked.lexer(md), (t: Token) => {
		if (t.type === "link") out.push(readable(t.href));
	});
	return out;
};

describe("links in the real corpus", { timeout: 60_000 }, () => {
	const docs = Object.values(corpus.documents);

	it("compares a link with a lone percent sign", () => {
		const md = "Read [this](/notes/100%) and [that](/notes/a%20b).";
		const found = extractOccurrences(md).map((o) => readable(o.href));
		expect(found).toEqual(["/notes/100%", "/notes/a b"]);
		expect(markedHrefs(md)).toEqual(found);
	});

	it("finds the hrefs the second parser finds, in the same order, in every document", () => {
		let total = 0;
		for (const d of docs) {
			const found = extractOccurrences(d.body_markdown, d.id).map((o) =>
				readable(o.href),
			);
			expect(found, d.id).toEqual(markedHrefs(d.body_markdown));
			total += found.length;
		}
		expect(total).toBeGreaterThan(1000);
	});
});
