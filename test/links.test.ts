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

describe("extractOccurrences", () => {
	const sentences = (md: string) =>
		extractOccurrences(md).map((o) => [o.href, o.sentence]);

	it("returns the sentence with the Markdown markers removed", () => {
		expect(
			sentences(
				"Intro line.\n\nSee **[Sermons vs. Instruments](/writing/s)** and *more* `code`. Then stop.",
			),
		).toEqual([["/writing/s", "See Sermons vs. Instruments and more code."]]);
		expect(sentences("A __bold__ [link](/a) in snake_case words.")).toEqual([
			["/a", "A bold link in snake_case words."],
		]);
	});

	it("takes the item for a list link and the cell for a table link", () => {
		expect(
			sentences(
				"- Read [A](/a) first. Then stop.\n- [B](/b)\n  continued here.\n",
			),
		).toEqual([
			["/a", "Read A first."],
			["/b", "B continued here."],
		]);
		expect(
			sentences(
				"| Name | Notes |\n|---|---|\n| [A](/a) | The first one, see [B](/b). Not this. |\n",
			),
		).toEqual([
			["/a", "A"],
			["/b", "The first one, see B."],
		]);
	});

	it("handles quotes, headings, block quotes and two links in a sentence", () => {
		expect(sentences("He said “read [this](/a).” Then left.")).toEqual([
			["/a", "He said “read this.”"],
		]);
		expect(sentences("## Start with [A](/a)\n\nBody.")).toEqual([
			["/a", "Start with A"],
		]);
		expect(sentences("> Quoted [A](/a) line. More.\n> Next line.")).toEqual([
			["/a", "Quoted A line."],
		]);
		expect(sentences('Both [A](/a) and [B](/b "title") matter. Yes.')).toEqual([
			["/a", "Both A and B matter."],
			["/b", "Both A and B matter."],
		]);
	});

	it("unwraps a sentence that is one whole parenthetical", () => {
		expect(sentences("Before. (The [note](/n) goes deeper.) After.")).toEqual([
			["/n", "The note goes deeper."],
		]);
		expect(sentences("Seen in (the [note](/n)) here. After.")).toEqual([
			["/n", "Seen in (the note) here."],
		]);
	});

	it("skips images and fenced code, and brackets inside code spans", () => {
		expect(
			sentences(
				"![chart](/a.png) here.\n\n```\n[x](/code)\n```\n\nUse `[y](/span)` text. Then [z](/z).",
			),
		).toEqual([["/z", "Then z."]]);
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

// ---- every linking sentence in the real corpus ----

/** Plain text of a Markdown body, one string per block, by a route
 * independent of the extractor: markers are stripped by simple replaces. */
function plainBlocks(body: string): string[] {
	const out: string[] = [];
	let paragraph: string[] = [];
	let fence = false;
	const flush = () => {
		if (paragraph.length) out.push(paragraph.join(" "));
		paragraph = [];
	};
	for (const line of body.split("\n")) {
		if (/^\s*```/.test(line)) {
			flush();
			fence = !fence;
			continue;
		}
		if (fence) continue;
		if (!line.trim()) {
			flush();
			continue;
		}
		if (/^\s*([-*+]|\d+[.)]|#|\||>)/.test(line)) flush();
		paragraph.push(line.trim());
	}
	flush();
	return out.map((block) =>
		block
			.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
			.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
			.replace(/^\s*(?:[-*+]|\d+[.)]|#+|>)\s+/, "")
			.replace(/[*`]/g, "")
			.replace(/(^|\W)_+|_+(?=\W|$)/g, "$1")
			.replace(/<[^>]+>/g, "")
			.replace(/\s+/g, " ")
			.trim(),
	);
}

describe("every linking sentence in the corpus", () => {
	const g = readingLinks(Object.values(corpus.documents), corpus.index.site);

	it("is word for word from its source, starts and ends cleanly, and keeps no markers", () => {
		expect(g.links.length).toBeGreaterThan(0);
		const problems: string[] = [];
		for (const link of g.links) {
			const body = corpus.documents[link.from]?.body_markdown ?? "";
			const blocks = plainBlocks(body);
			const where = `${link.from} > ${link.to}: ${link.sentence}`;
			if (!link.sentence.trim()) problems.push(`empty: ${where}`);
			if (/[[\]*`<>]|\]\(|\uE000|\uE001|\uE002/.test(link.sentence)) {
				problems.push(`marker left: ${where}`);
			}
			// The words appear in order in one block (a cell or a whole paragraph).
			// A whole-parenthetical sentence loses only its outer brackets.
			const block = blocks.find((b) =>
				b
					.replace(/\s*\|\s*/g, " | ")
					.includes(link.sentence.replace(/\s+/g, " ")),
			);
			if (!block) {
				problems.push(`not in source: ${where}`);
				continue;
			}
			const spaced = block.replace(/\s*\|\s*/g, " | ");
			const at = spaced.indexOf(link.sentence);
			const before = spaced.slice(0, at).trimEnd();
			const after = spaced.slice(at + link.sentence.length).trimStart();
			const startsLikeSentence =
				/^[\p{Lu}\p{N}"“‘'([]/u.test(link.sentence) || before === "";
			const endsLikeSentence =
				/[.!?…"”’)\]:]$/.test(link.sentence) ||
				after === "" ||
				after.startsWith("|");
			if (!startsLikeSentence) problems.push(`bad start: ${where}`);
			if (!endsLikeSentence) problems.push(`bad end: ${where}`);
			if (
				before &&
				!/[.!?…:"”’)|(\]]$/.test(before) &&
				!/^[(“"‘]/.test(link.sentence)
			) {
				problems.push(`cut mid-sentence at start: ${where}`);
			}
			if (
				after &&
				!/^[\p{Lu}\p{N}"“‘'([|]/u.test(after) &&
				// the closing bracket of a whole-parenthetical sentence
				!(before.endsWith("(") && after.startsWith(")")) &&
				!/[|]$/.test(spaced.slice(0, at + link.sentence.length))
			) {
				problems.push(`cut mid-sentence at end: ${where}`);
			}
		}
		expect(problems).toEqual([]);
	});

	it("is the text of a document that really contains the link target", () => {
		for (const link of g.links) {
			const body = corpus.documents[link.from]?.body_markdown ?? "";
			const slug = link.to.split("/").slice(1).join("/");
			expect(body, `${link.from} > ${link.to}`).toContain(slug);
		}
	});
});
