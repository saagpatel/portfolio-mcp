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

describe("splitSentences", () => {
	it("does not cut at abbreviations, initials, numbers or inside quotes", () => {
		expect(
			splitSentences("Read Sermons vs. Instruments for more. It is long."),
		).toEqual(["Read Sermons vs. Instruments for more.", "It is long."]);
		expect(splitSentences("Use e.g. this one, i.e. that one. Done.")).toEqual([
			"Use e.g. this one, i.e. that one.",
			"Done.",
		]);
		expect(splitSentences("Dr. Smith said no. Then left.")).toEqual([
			"Dr. Smith said no.",
			"Then left.",
		]);
		expect(splitSentences("J. R. Smith wrote it. Done.")).toEqual([
			"J. R. Smith wrote it.",
			"Done.",
		]);
		expect(splitSentences("Version 2.5 shipped. Good.")).toEqual([
			"Version 2.5 shipped.",
			"Good.",
		]);
		expect(splitSentences("He asked “why?” She left.")).toEqual([
			"He asked “why?”",
			"She left.",
		]);
		expect(splitSentences("It ended (see below.) Next one.")).toEqual([
			"It ended (see below.)",
			"Next one.",
		]);
		expect(splitSentences("It was fast... and then slow. End.")).toEqual([
			"It was fast... and then slow.",
			"End.",
		]);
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
	["heading", "## Start with [A](/a)\n\nBody.", [["/a", "Start with A"]]],
	["images are not links", "![chart](/a.png) and ![r][ref] here.\n\n[ref]: /r", []],
	["an image inside a link", "[![the chart](/a.png)](/a)", [["/a", "the chart"]]],
	["unresolved reference", "See [x][nope] and [y].", []],
	["html anchors", "See <a href=\"/a\">the *note*</a>. Then <a href='/b'>b</a> or <a class=x href=/c>c</a>.", [["/a", "See the note."], ["/b", "Then b or c."], ["/c", "Then b or c."]]],
	["html block and comment", "<p>See <a href=\"/a?x=1&amp;y=2\">A</a> here.</p>\n\n<!-- [x](/c) <a href=\"/d\">d</a> -->\n\nEnd.", [["/a?x=1&y=2", "See A here."]]],
	["html anchors nested or never closed", "See <a href=\"/h\">one <a href=\"/i\">two</a> three</a> and <a href=\"/j\">four", [["/h", "See one two three and four"], ["/i", "See one two three and four"], ["/j", "See one two three and four"]]],
	["data-href is not href", "<a data-href=\"/old\" href=\"/new\">note</a> and <a data-href=\"/only\">x</a>.", [["/new", "note and x."]]],
	["character references in raw HTML", "<p>Bad &#1114112; and &#x41; <a href=\"/x&#x2F;y&amp;z\">a</a></p>", [["/x/y&z", "Bad \uFFFD and A a"]]],
	["adjacent paragraphs in a div", "<div><p>Related</p><p>Read <a href=\"/n\">this</a>.</p></div>", [["/n", "Read this."]]],
	["a heading and a list item in raw HTML", "<h2>Title</h2><ul><li>One</li><li>See <a href=\"/n\">n</a>.</li></ul>", [["/n", "See n."]]],
	["br is a space; script, style and comments give nothing", "a<br>b <a href=\"/a\">c</a>\n\n<script>var x = 1;</script>\n\n<style>.e{}</style>\n\n<!-- f -->", [["/a", "a b c"]]],
	["an image gives its words but no link", "<p><img src=\"/i.png\" alt=\"chart\"> and <a href=\"/a\"><img src=\"/j.png\" alt=\"icon\"></a></p>", [["/a", "chart and icon"]]],
	["an anchor around blocks is one link", "<div><a href=\"/h\"><p>One.</p><p>Two.</p></a></div>", [["/h", "One."]]],
	["an anchor with nothing to see", "<a href=\"/h\"></a>Text <a href=\"/i\"> </a>here.", []],
	["two links in one sentence", 'Both [A](/a) and [B](/b "title") matter. Yes.', [["/a", "Both A and B matter."], ["/b", "Both A and B matter."]]],
	["sentence ends in a quote", "He said “read [this](/a).” Then left.", [["/a", "He said “read this.”"]]],
	["a speech tag after the quote", "“Is it [this](/a)?” she asked. “Yes.”", [["/a", "“Is it this?” she asked."]]],
	["abbreviations", "Compare Dr. Smith, e.g. [A](/a) and vs. [B](/b), see Fig. 2. Then end.", [["/a", "Compare Dr. Smith, e.g. A and vs. B, see Fig. 2."], ["/b", "Compare Dr. Smith, e.g. A and vs. B, see Fig. 2."]]],
	["parenthetical sentence", "Before. (The [note](/n) goes deeper.) After.", [["/n", "The note goes deeper."]]],
	["parentheses inside a sentence", "Seen in (the [note](/n)) here. After.", [["/n", "Seen in (the note) here."]]],
	["rich text", "See **[Sermons vs. Instruments](/w/s)** and *more* `code`. Then stop. A __bold__ [link](/a) in snake_case.", [["/w/s", "See Sermons vs. Instruments and more code."], ["/a", "A bold link in snake_case."]]],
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

	it("lets a later sentence that explains the link replace a bare one", () => {
		const body =
			'<div><p>Related</p><p><a href="/notes/n">Note n</a></p></div>\n\nSee <a href="/notes/n">the note</a> for more.';
		const one = doc("writing/one", "essay", body);
		const two = doc("notes/n", "note", "Hello.");
		const out = readingLinks([one, two], "https://saagarpatel.dev");
		expect(out.links.map((l) => l.sentence)).toEqual([
			"See the note for more.",
		]);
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
/** The anchors of the page marked renders, read from a parsed document. */
function anchors(md: string): Element[] {
	if (!rendered.has(md)) {
		const doc = new Window().document;
		doc.body.innerHTML = marked.parse(md, { async: false });
		for (const img of doc.querySelectorAll("img")) {
			img.replaceWith(doc.createTextNode(img.getAttribute("alt") ?? ""));
		}
		rendered.set(md, [...doc.querySelectorAll("a[href]")]);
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

	it("reads single-quoted and unquoted raw HTML the way the page does", () => {
		const raw =
			"See <a href='/a'>A</a> and <a href=/b>B</a> and <a HREF=\"/c\">C</a>.";
		expect(extractOccurrences(raw).map((o) => o.href)).toEqual([
			"/a",
			"/b",
			"/c",
		]);
		expect(mismatches(raw, extractOccurrences(raw))).toEqual([]);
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
