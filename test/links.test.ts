import { marked } from "marked";
import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import {
	extractOccurrences,
	type GraphDoc,
	isReadingPoint,
	normalizeAddress,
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
	["html anchor never closed, or closed twice", "<a href=\"/h\">text\n\n</a>x <a href=\"/i\">y<a href=\"/j\">z</a></a>", [["/h", "text"], ["/i", "x yz"], ["/j", "x yz"]]],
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

// ---- the real corpus, checked against a second Markdown parser ----

const RENDER_HREF = /<a\b[^>]*?\bhref="([^"]*)"/g;
const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"');
const rendered = new Map<string, string>();
const render = (md: string) => {
	if (!rendered.has(md)) rendered.set(md, marked.parse(md, { async: false }));
	return rendered.get(md) ?? "";
};

describe("links in the real corpus", { timeout: 60_000 }, () => {
	const docs = Object.values(corpus.documents);
	const g = readingLinks(docs, corpus.index.site);
	const site = new URL(corpus.index.site).hostname;

	it("finds every href the rendered page has, and no other", () => {
		let total = 0;
		for (const d of docs) {
			const rendered = [...render(d.body_markdown).matchAll(RENDER_HREF)]
				.map((m) => decode(m[1]))
				.sort();
			const found = extractOccurrences(d.body_markdown)
				.map((o) => o.href)
				.sort();
			expect(found, d.id).toEqual(rendered);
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
			for (const m of render(d.body_markdown).matchAll(RENDER_HREF)) {
				const to = idAt.get(normalizeAddress(decode(m[1]), d.url, site));
				if (to && to !== d.id) want.add(`${d.id}>${to}`);
			}
		}
		expect(new Set(g.links.map((l) => `${l.from}>${l.to}`))).toEqual(want);
		expect([g.points.length, g.links.length]).toEqual([76, 74]);
	});

	it("gives every link a sentence that is plain text from its page", () => {
		for (const link of g.links) {
			const page = render(corpus.documents[link.from]?.body_markdown ?? "")
				.replace(/<\/(p|li|h\d|td|th|tr|blockquote|pre)>|<br\s*\/?>/g, " ")
				.replace(/<[^>]*>/g, "")
				.replace(/&#39;/g, "'")
				.replace(/&quot;/g, '"')
				.replace(/&lt;/g, "<")
				.replace(/&gt;/g, ">")
				.replace(/&amp;/g, "&")
				.replace(/\s+/g, " ");
			const words = link.sentence.replace(/\s+/g, " ").trim();
			expect(words, `${link.from} > ${link.to}`).not.toBe("");
			expect(page).toContain(words);
		}
	});
});
