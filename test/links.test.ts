import { Window } from "happy-dom";
import type { Element } from "happy-dom";
import { marked } from "marked";
import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import {
	extractOccurrences,
	type GraphDoc,
	isReadingPoint,
	normalizeAddress,
	type Occurrence,
	readingLinks,
	splitSentences,
} from "../src/links";

describe("normalizeAddress", () => {
	const base = "https://saagarpatel.dev/writing/the-handoff";
	const host = "saagarpatel.dev";
	const norm = (href: string) => normalizeAddress(href, base, host);

	it("treats absolute, root-relative and relative forms as one address", () => {
		expect(norm("/writing/x")).toBe("/writing/x");
		expect(norm("https://saagarpatel.dev/writing/x")).toBe("/writing/x");
		expect(norm("https://www.saagarpatel.dev/writing/x")).toBe("/writing/x");
		expect(norm("x")).toBe("/writing/x");
		expect(norm("./x")).toBe("/writing/x");
		expect(norm("../notes/y")).toBe("/notes/y");
	});

	it("ignores trailing slash, fragment, query and .html", () => {
		expect(norm("/writing/x/")).toBe("/writing/x");
		expect(norm("/writing/x#part")).toBe("/writing/x");
		expect(norm("/writing/x?utm=1")).toBe("/writing/x");
		expect(norm("/notes/y.html")).toBe("/notes/y");
		expect(norm("/notes/y.html#a?b")).toBe("/notes/y");
		expect(norm("/book/")).toBe("/book");
		expect(norm("/")).toBe("/");
		expect(norm("/writing/index.html")).toBe("/writing");
	});

	it("rejects other sites, other schemes and fragments of the same page", () => {
		expect(norm("https://example.com/writing/x")).toBeNull();
		expect(norm("mailto:a@b.c")).toBeNull();
		expect(norm("javascript:alert(1)")).toBeNull();
		expect(norm("http://[bad")).toBeNull();
	});
});

// biome-ignore format: one case to a line
const SPLITS: Array<[string, string[]]> = [
	['He said "Stop." Then left.', ['He said "Stop."', "Then left."]],
	["(See below.) Then more.", ["(See below.)", "Then more."]],
	["Wait... what? Yes.", ["Wait... what?", "Yes."]],
	["Wait... Then went.", ["Wait...", "Then went."]],
	["Use e.g. Python or i.e. Rust. Done.", ["Use e.g. Python or i.e. Rust.", "Done."]],
	["Version 2.5 is out. Version 3.0 next.", ["Version 2.5 is out.", "Version 3.0 next."]],
	["It costs $3.50 today. Cheap.", ["It costs $3.50 today.", "Cheap."]],
	['Who wrote "Why Not?" He did.', ['Who wrote "Why Not?"', "He did."]],
	['Read "Why Not?" and more.', ['Read "Why Not?" and more.']],
	["Steps: 1. Mix. 2. Bake.", ["Steps: 1. Mix.", "2. Bake."]],
	["It was in 1999. He left.", ["It was in 1999.", "He left."]],
	["Is it so? Yes! Really.", ["Is it so?", "Yes!", "Really."]],
	["Go to example.com. Then stop.", ["Go to example.com.", "Then stop."]],
	["Call at 5 p.m. Tuesday.", ["Call at 5 p.m. Tuesday."]],
	["He was U.S. Army. Then left.", ["He was U.S. Army.", "Then left."]],
	["“Really?” she asked. “Yes.”", ["“Really?” she asked.", "“Yes.”"]],
	["See Fig. 3 and No. 5. Done.", ["See Fig. 3 and No. 5.", "Done."]],
	["Read Sermons vs. Instruments for more. It is long.", ["Read Sermons vs. Instruments for more.", "It is long."]],
	["J. R. Smith wrote it. Done.", ["J. R. Smith wrote it.", "Done."]],
	["He asked “why?” She left.", ["He asked “why?”", "She left."]],
	["It ended (see below.) Next one.", ["It ended (see below.)", "Next one."]],
	["It was fast... and then slow. End.", ["It was fast... and then slow.", "End."]],
	["End of line.\u00a0Next.", ["End of line.", "Next."]],
];

describe("splitSentences", () => {
	it.each(SPLITS)("%s", (text, want) => {
		expect(splitSentences(text)).toEqual(want);
	});
});

const pairs = (md: string) =>
	extractOccurrences(md).map((o) => [o.href, o.sentence]);

// Each case: a name, the Markdown, and the exact [href, sentence] list.
// biome-ignore format: one case to a line
const CASES: Array<[string, string, string[][]]> = [
	// The five review findings.
	["reference links", "See [the note][n], [n][] and [n].\n\n[n]: /notes/n", [["/notes/n", "See the note, n and n."], ["/notes/n", "See the note, n and n."], ["/notes/n", "See the note, n and n."]]],
	["definition after use, first one wins", "[a][x]\n\n[x]: /one\n[x]: /two", [["/one", "a"]]],
	["autolink", "See <https://saagarpatel.dev/notes/n>.", [["https://saagarpatel.dev/notes/n", "See https://saagarpatel.dev/notes/n."]]],
	["bare address", "Go to https://saagarpatel.dev/notes/n. Then stop.", [["https://saagarpatel.dev/notes/n", "Go to https://saagarpatel.dev/notes/n."]]],
	["escaped brackets", "\\[literal](/notes/n) and [real](/r).", [["/r", "[literal](/notes/n) and real."]]],
	["four-backtick fence holding a three-backtick line", "````md\n```\n[example](/notes/n)\n```\n[more](/m)\n````\n\nSee [real](/r).", [["/r", "See real."]]],
	["tilde fence and a longer closing run", "~~~\n[x](/c)\n~~~~\n\n[y](/y).", [["/y", "y."]]],
	["indented code", "Text.\n\n    [x](/code)\n\nThen [y](/y).", [["/y", "Then y."]]],
	["fence nested in a list and a quote", "- item\n\n  ```\n  [x](/c)\n  ```\n\n> ```\n> [q](/q)\n> ```\n\n[z](/z)", [["/z", "z"]]],
	["label ends the sentence", "Read [this note.](/notes/n) Then stop.", [["/notes/n", "Read this note."]]],
	["inline code stays literal", "See [the note](/notes/n) for `<T>` and `**x**`.", [["/notes/n", "See the note for <T> and **x**."]]],
	["brackets in code spans", "Use `[y](/span)` text. Then [z](/z).", [["/z", "Then z."]]],
	["soft break in a quote", "> See [this](/notes/n)\n> for context.", [["/notes/n", "See this for context."]]],
	// Neighbours.
	["emphasis, strong, strike", "See **[A](/a)**, *[B](/b)* and ~~[C](/c)~~ __now__. Next.", [["/a", "See A, B and C now."], ["/b", "See A, B and C now."], ["/c", "See A, B and C now."]]],
	["list item with a continuation", "- Read [A](/a) first. Then stop.\n- [B](/b)\n  continued here.\n1. Task [C](/c).", [["/a", "Read A first."], ["/b", "B continued here."], ["/c", "Task C."]]],
	["table cells", "| Name | Notes |\n|---|---|\n| [A](/a) | The first one, see [B](/b). Not this. |\n", [["/a", "A"], ["/b", "The first one, see B."]]],
	["html anchors", "See <a href=\"/a\">the *note*</a>. Then <a href='/b'>b</a> or <a class=x href=/c>c</a>.", [["/a", "See the note."], ["/b", "Then b or c."], ["/c", "Then b or c."]]],
	["html block and comment", "<p>See <a href=\"/a?x=1&amp;y=2\">A</a> here.</p>\n\n<!-- [x](/c) <a href=\"/d\">d</a> -->\n\nEnd.", [["/a?x=1&y=2", "See A here."]]],
	["html anchors nested or never closed", "See <a href=\"/h\">one <a href=\"/i\">two</a> three</a> and <a href=\"/j\">four", [["/h", "See one two three and four"], ["/i", "See one two three and four"], ["/j", "See one two three and four"]]],
	["data-href is not href", "<a data-href=\"/old\" href=\"/new\">note</a> and <a data-href=\"/only\">x</a>.", [["/new", "note and x."]]],
	["character references in raw HTML", "<p>Bad &#1114112; and &#x41; <a href=\"/x&#x2F;y&amp;z\">a</a></p>", [["/x/y&z", "Bad \uFFFD and A a"]]],
	["adjacent paragraphs in a div", "<div><p>Related</p><p>Read <a href=\"/n\">this</a>.</p></div>", [["/n", "Read this."]]],
	["br is a space; script, style and comments give nothing", "a<br>b <a href=\"/a\">c</a>\n\n<script>var x = 1;</script>\n\n<style>.e{}</style>\n\n<!-- f -->", [["/a", "a b c"]]],
	["an anchor around blocks is one link", "<div><a href=\"/h\"><p>One.</p><p>Two.</p></a></div>", [["/h", "One."]]],
	["parenthetical sentence", "Before. (The [note](/n) goes deeper.) After.", [["/n", "The note goes deeper."]]],
];

describe("extractOccurrences", () => {
	it.each(CASES)("%s", (_name, md, want) => {
		expect(pairs(md)).toEqual(want);
	});

	it("marks a sentence that is only the link's words as bare", () => {
		expect(
			extractOccurrences("[A](/a)\n\nSee [B](/b).").map((o) => o.bare),
		).toEqual([true, false]);
	});
});

const doc = (
	id: string,
	type: GraphDoc["type"],
	body: string,
	title = id,
): GraphDoc => ({
	id,
	type,
	title,
	url: `https://saagarpatel.dev/${id}`,
	body_markdown: body,
});

// One block per line of the contract in links.ts, expected values by hand.
// biome-ignore format: one case to a line
const CONTRACT: Array<[string, string, Array<[string, string, boolean]>]> = [
	// A link is an anchor with an href and something to see.
	["kinds of link", "[a](/a), <https://x.dev/b>, [c][r] and <a href=/d>d</a>.\n\n[r]: /c", [["/a", "a, https://x.dev/b, c and d.", false], ["https://x.dev/b", "a, https://x.dev/b, c and d.", false], ["/c", "a, https://x.dev/b, c and d.", false], ["/d", "a, https://x.dev/b, c and d.", false]]],
	["not links", "`[x](/x)` \\[y](/y) <!-- [z](/z) --> ![i](/i.png) <a data-href=/q>q</a> [u][nope]", []],
	// An anchor that spans blocks is one link, in the first block with something to see.
	["one link across blocks", '<div><a href="/n"><p></p><p>One. Two.</p></a></div>', [["/n", "One.", true]]],
	["two anchors are two links", '<div><a href="/a"><p>A.</p></a><a href="/a"><p>B.</p></a></div>', [["/a", "A.", true], ["/a", "B.", true]]],
	// The sentence is the one holding the link's first character.
	["its own sentence, not the paragraph or the label", "Start. Read [the note](/n). Stop.", [["/n", "Read the note.", false]]],
	["a paragraph at a time", "One [a](/a).\n\nTwo.", [["/a", "One a.", false]]],
	["a link in a heading and again below it", "## [N](/n)\n\nSee [the note](/n) for more.", [["/n", "N", true], ["/n", "See the note for more.", false]]],
	["<br> is a space, not a stop", "First line.<br>See [n](/n) here. And a link<br>[m](/m) goes on", [["/n", "See n here.", false], ["/m", "And a link m goes on", false]]],
	// Bare: no words outside the link's own words.
	["a label of two sentences is bare", "[Why now? What changed?](/n)", [["/n", "Why now?", true]]],
	["words around the link are not bare", "[A](/a) is good. See [B](/b) and [C](/c).", [["/a", "A is good.", false], ["/b", "See B and C.", false], ["/c", "See B and C.", false]]],
	// Generated and empty anchors are skipped; authored links survive.
	["footnote in a table cell and a link in its body", "| a | b |\n|---|---|\n| See [n](/n).[^1] | x |\n\n[^1]: Body with [m](/m).", [["/n", "See n.", false], ["/m", "Body with m.", false]]],
	["empty anchors", '<a href="/e"></a> <a href="/f"> </a>', []],
	// Images give their words, are never links, and count as something to see.
	["an image in a sentence", "![chart](/c.png) and [a](/a)", [["/a", "chart and a", false]]],
	["an image as the link", "[![the chart](/c.png)](/a)", [["/a", "the chart", true]]],
	["an image with no words", '<a href="/g"><img alt="" src="/i.png"></a>', [["/g", "/g", true]]],
	["an image link spanning blocks", '<div><a href="/n"><p>See <img alt="chart" src="/i"> here.</p></a></div>', [["/n", "See chart here.", true]]],
];

describe("the contract of extractOccurrences", () => {
	it.each(CONTRACT)("%s", (_name, md, want) => {
		expect(
			extractOccurrences(md).map((o) => [o.href, o.sentence, o.bare]),
		).toEqual(want);
	});
});

describe("readingLinks over made-up documents", () => {
	const docs = [
		doc(
			"writing/one",
			"essay",
			"Start. See [two](/writing/two/) and [again](https://saagarpatel.dev/writing/two#part?x=1), also [the note](../notes/n.html) and [self](/writing/one).",
		),
		doc(
			"writing/two",
			"essay",
			"Back to [one](one). And [Ch. 2](/book/2-the-second).",
		),
		doc(
			"notes/n",
			"note",
			"Nothing here but [a repo](https://github.com/x/y).",
		),
		doc(
			"book/2-the-second",
			"chapter",
			"Chapter. See [the colophon](/book/colophon).",
		),
		doc(
			"book/colophon",
			"chapter",
			"Links to [everything](/writing/one) and [n](/notes/n).",
		),
		doc("book/preface", "chapter", "[One](/writing/one)."),
		doc("book/afterword", "chapter", "[One](/writing/one)."),
		doc("writing/index", "page", "[One](/writing/one) [Two](/writing/two)."),
		doc("about/index", "page", "[One](/writing/one)."),
	];
	const g = readingLinks(docs, "https://saagarpatel.dev");

	it("keeps essays, notes and numbered chapters as points, and nothing else", () => {
		expect(g.points.map((p) => p.id)).toEqual([
			"book/2-the-second",
			"notes/n",
			"writing/one",
			"writing/two",
		]);
		expect(isReadingPoint({ id: "book/colophon", type: "chapter" })).toBe(
			false,
		);
		expect(isReadingPoint({ id: "book/12-x", type: "chapter" })).toBe(true);
		expect(isReadingPoint({ id: "writing/index", type: "page" })).toBe(false);
	});

	it.each([
		[
			"a label of two sentences",
			"[Why now? What changed?](/notes/n)\n\nRead [the note](/notes/n) for the timings.",
			"Read the note for the timings.",
		],
		[
			"a bare heading link",
			"## [N](/notes/n)\n\nSee [the note](/notes/n) for more.",
			"See the note for more.",
		],
		[
			"a bare link in a div",
			'<div><p>Related</p><p><a href="/notes/n">Note n</a></p></div>\n\nSee <a href="/notes/n">the note</a> for more.',
			"See the note for more.",
		],
	])("lets a sentence with words of its own beat %s", (_name, body, want) => {
		const docs = [
			doc("writing/one", "essay", body),
			doc("notes/n", "note", "Hello."),
		];
		const out = readingLinks(docs, "https://saagarpatel.dev");
		expect(out.links.map((l) => l.sentence)).toEqual([want]);
	});

	it("makes one link per ordered pair, whatever the address form, without self links", () => {
		expect(g.links.map((l) => `${l.from}>${l.to}`)).toEqual([
			"writing/one>notes/n",
			"writing/one>writing/two",
			"writing/two>book/2-the-second",
			"writing/two>writing/one",
		]);
		const sentence = "See two and again, also the note and self.";
		expect(g.links.find((l) => l.to === "writing/two")?.sentence).toBe(
			sentence,
		);
		expect(g.links.find((l) => l.to === "notes/n")?.sentence).toBe(sentence);
	});
});

// ---- checked against a second Markdown parser and a real HTML document ----

const rendered = new Map<string, Element[]>();
// This oracle decides which anchors a page has, their order, and that each
// sentence holds its anchor's opening words inside the anchor's block. It cannot
// decide where a sentence starts or ends: those are held by the hand-written
// tables above (CASES, CONTRACT, SPLITS), not by the corpus.
/** The visible anchors of the page marked renders, read from a parsed document. */
function anchors(md: string): Element[] {
	if (!rendered.has(md)) {
		const doc = new Window().document;
		doc.body.innerHTML = marked.parse(md, { async: false });
		// Decide what is visible before images turn into their words.
		const visible = [...doc.querySelectorAll("a[href]")].filter(
			(a) => words(a.textContent) || a.querySelector("img"),
		);
		for (const img of doc.querySelectorAll("img")) {
			img.replaceWith(doc.createTextNode(img.getAttribute("alt") ?? ""));
		}
		rendered.set(md, visible);
	}
	return rendered.get(md) ?? [];
}
const words = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();

/** Problems in the occurrences of one document: each must be its own anchor's
 * href, with a sentence that holds the anchor's words and sits in its block. */
function mismatches(md: string, found: Occurrence[]): string[] {
	const list = anchors(md);
	if (list.length !== found.length) return [`${list.length} anchors`];
	return list.flatMap((a, i) => {
		const block = a.closest("p,li,td,th,h1,h2,h3,h4,h5,h6");
		const sentence = found[i]?.sentence ?? "";
		const text = words(a.textContent);
		// The sentence holds the opening words of the anchor (a link can run on).
		const ok =
			found[i]?.href === a.getAttribute("href") &&
			sentence.includes(text.slice(0, 12)) &&
			(!block || words(block.textContent).includes(sentence));
		return ok ? [] : [`${a.getAttribute("href")}: ${sentence}`];
	});
}

describe("links against a rendered page", () => {
	const md = "Read [alpha](/a) first. Then [beta](/b) later.";

	it("ties each sentence to its own anchor, so swapped sentences fail", () => {
		const found = extractOccurrences(md);
		expect(mismatches(md, found)).toEqual([]);
		const swapped = [
			{ ...found[0], sentence: found[1].sentence },
			{ ...found[1], sentence: found[0].sentence },
		] as Occurrence[];
		expect(mismatches(md, swapped).length).toBe(2);
	});

	it("agrees on empty anchors and image links, and cannot see a cut sentence", () => {
		const html =
			'<a href="/e"></a> and <a href="/i"><img alt="" src="/i.png"></a>.';
		expect(mismatches(html, extractOccurrences(html))).toEqual([]);
		const md = "Start. Read [the note](/n). Stop.";
		const found = extractOccurrences(md);
		expect(found[0].sentence).toBe("Read the note.");
		// A whole-paragraph sentence passes the oracle: it only has to be inside the block.
		expect(
			mismatches(md, [
				{ ...found[0], sentence: "Start. Read the note. Stop." },
			]),
		).toEqual([]);
	});
});

describe("links in the real corpus", { timeout: 60_000 }, () => {
	const docs = Object.values(corpus.documents);
	const g = readingLinks(docs, corpus.index.site);
	const site = new URL(corpus.index.site).hostname;

	it("finds every href the rendered page has, in order, with its own sentence", () => {
		let total = 0;
		for (const d of docs) {
			const found = extractOccurrences(d.body_markdown);
			expect(mismatches(d.body_markdown, found), d.id).toEqual([]);
			total += found.length;
		}
		expect(total).toBeGreaterThan(1000);
	});

	it("makes exactly the links the rendered pages make between points", () => {
		const points = docs.filter(isReadingPoint);
		const idAt = new Map(
			points.map((d) => [normalizeAddress(d.url, d.url, site), d.id]),
		);
		const want = new Set<string>();
		for (const d of points) {
			for (const a of anchors(d.body_markdown)) {
				const to = idAt.get(
					normalizeAddress(a.getAttribute("href") ?? "", d.url, site),
				);
				if (to && to !== d.id) want.add(`${d.id}>${to}`);
			}
		}
		expect(new Set(g.links.map((l) => `${l.from}>${l.to}`))).toEqual(want);
	});
});
