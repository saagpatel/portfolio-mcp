// Reading the links Saagar wrote: which pieces of writing link to which, and
// the sentence each link sits in. Pure: no I/O, no SDK, no DOM, so the server,
// the tests and the in-iframe app all use the same code.
//
// Points are the essays, the notes and the numbered book chapters. The book's
// colophon, preface and afterword, the list pages and About are left out: they
// link to nearly everything and would turn the picture to mush.

import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { type ReadingGraph, readingGraph } from "./graph";
import type { DocType, ReadingLink, ReadingPoint } from "./types";

/** The part of a document the graph needs. */
export interface GraphDoc {
	id: string;
	type: DocType;
	title: string;
	url: string;
	body_markdown: string;
}

/** Essays, notes and numbered chapters (not the colophon, preface or afterword). */
export function isReadingPoint(doc: { id: string; type: DocType }): boolean {
	if (doc.type === "essay" || doc.type === "note") return true;
	return doc.type === "chapter" && /^book\/\d+-/.test(doc.id);
}

// ---- addresses ----

/** A comparable path for an address on the site, or null for anything else. */
export function normalizeAddress(
	href: string,
	baseUrl: string,
	siteHost: string,
): string | null {
	let url: URL;
	try {
		url = new URL(href.trim(), baseUrl);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	const host = url.hostname.toLowerCase().replace(/^www\./, "");
	if (host !== siteHost) return null;
	let path = url.pathname;
	try {
		path = decodeURI(path);
	} catch {
		// keep the raw path
	}
	path = path.replace(/\/index(\.html)?$/, "/").replace(/\.html$/, "");
	if (path.length > 1) path = path.replace(/\/+$/, "");
	return path || "/";
}

// ---- finding links and the sentence behind each ----

// The Markdown is parsed (CommonMark plus GFM, the flavour the site is built
// from). Each paragraph, heading and table cell is flattened to its visible
// words, with the character range of every link, and the sentence around a link
// is cut from those words by offset: nothing is marked inside the text.

/** Words that end in a period without ending a sentence. */
const ABBREVIATIONS = new Set(
	"e.g i.e vs cf approx mr mrs ms dr inc ltd u.s a.m p.m".split(" "),
);

/** Abbreviations that only count when a number follows: "No. 5", "Ch. 2". */
const NUMBERED = new Set("no nos fig figs vol ch sec eq".split(" "));

/** The [start, end) range of each sentence in plain text, without cutting
 * inside an abbreviation, an initial, a number or a closing quote. */
export function sentenceRanges(text: string): Array<[number, number]> {
	const out: Array<[number, number]> = [];
	let start = 0;
	const stop = /([.!?…]+)(["'”’)\]]*)(\s+)/g;
	for (let m = stop.exec(text); m; m = stop.exec(text)) {
		const end = m.index + m[1].length + m[2].length;
		const after = text.slice(end + m[3].length);
		const next = after.replace(/^[("“‘'[]+/, "")[0];
		if (!next) continue;
		const last = m[1].slice(-1);
		// A lowercase word after a full stop, or after a closing quote ("why?" she
		// said), carries on the same sentence.
		if (/[a-z]/.test(next) && (last === "." || /["”’]/.test(m[2]))) continue;
		const before = text.slice(start, m.index + m[1].length - 1);
		const raw = before.match(/[\p{L}\p{N}.]+$/u)?.[0] ?? "";
		if (last === "." && m[1].length === 1) {
			const lower = raw.toLowerCase();
			if (ABBREVIATIONS.has(lower)) continue;
			if (NUMBERED.has(lower) && /^\d/.test(next)) continue;
			// "J. R. Smith": a single capital letter is an initial when it starts
			// the sentence or follows a capitalised word ("see B. Next" is not).
			if (/^\p{Lu}$/u.test(raw)) {
				const earlier = before.slice(0, -raw.length).trimEnd();
				const prior = earlier.match(/[^\s]+$/u)?.[0] ?? "";
				if (!prior || /^\p{Lu}/u.test(prior)) continue;
			}
			// A bare list number such as "3. Next" is not the end of a sentence.
			if (/^\d+$/.test(raw) && before.trim() === raw) continue;
		}
		out.push([start, end]);
		start = end + m[3].length;
	}
	if (start < text.length) out.push([start, text.length]);
	return out;
}

/** Split plain text into sentences. */
export function splitSentences(text: string): string[] {
	return sentenceRanges(text).map(([a, b]) => text.slice(a, b));
}

export interface Occurrence {
	href: string;
	sentence: string;
	/** True when the sentence is only the link's own words. */
	bare: boolean;
}

/** A run of visible words and the links inside it. */
interface Block {
	text: string;
	spans: Array<{ start: number; end: number; href: string }>;
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
};
const decode = (s: string): string =>
	s.replace(/&(#\d+|[a-z]+);/gi, (m, e: string) =>
		e[0] === "#"
			? String.fromCodePoint(Number(e.slice(1)))
			: (ENTITIES[e.toLowerCase()] ?? m),
	);

// Raw HTML: comments, scripts and styles, then a tag, then plain text.
const HTML =
	/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+|</g;
const BLOCKISH =
	/^(p|div|li|ul|ol|br|hr|h[1-6]|tr|td|th|table|blockquote|section|article|pre)$/;
const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

/** Flatten phrasing content, or a raw HTML block, into one Block. */
function readBlock(nodes: readonly Nodes[], defs: Map<string, string>): Block {
	const block: Block = { text: "", spans: [] };
	let anchor: { href: string; start: number } | undefined;
	const add = (s: string): void => {
		block.text += s.replace(/\s+/g, " ");
	};
	const closeAnchor = (): void => {
		if (anchor) block.spans.push({ ...anchor, end: block.text.length });
		anchor = undefined;
	};
	const html = (raw: string): void => {
		for (const m of raw.matchAll(HTML)) {
			const name = m[3]?.toLowerCase();
			if (name === "a") {
				closeAnchor();
				const href = m[2] ? undefined : HREF.exec(m[4]);
				const value = href?.[1] ?? href?.[2] ?? href?.[3];
				if (value !== undefined) {
					anchor = { href: decode(value), start: block.text.length };
				}
			} else if (name) {
				if (BLOCKISH.test(name)) add(" ");
			} else if (!m[0].startsWith("<!--") && !m[1]) add(decode(m[0]));
		}
	};
	const walk = (n: Nodes): void => {
		switch (n.type) {
			case "text":
			case "inlineCode":
				add(n.value);
				break;
			case "break":
				add(" ");
				break;
			case "image":
			case "imageReference":
				add(n.alt ?? "");
				break;
			case "html":
				html(n.value);
				break;
			case "link":
			case "linkReference": {
				const href = n.type === "link" ? n.url : defs.get(n.identifier);
				const start = block.text.length;
				for (const c of n.children) walk(c);
				if (href !== undefined) {
					block.spans.push({ start, end: block.text.length, href });
				}
				break;
			}
			default:
				if ("children" in n) for (const c of n.children) walk(c);
		}
	};
	for (const n of nodes) walk(n);
	closeAnchor(); // a browser keeps an unclosed anchor open to the block's end
	return block;
}

/** The blocks of a document: paragraphs, headings, table cells and raw HTML. */
function blocksOf(markdown: string): Block[] {
	const tree = fromMarkdown(markdown, {
		extensions: [gfm()],
		mdastExtensions: [gfmFromMarkdown()],
	});
	// A reference works wherever its definition is; the first definition wins.
	const defs = new Map<string, string>();
	const find = (n: Nodes): void => {
		if (n.type === "definition" && !defs.has(n.identifier)) {
			defs.set(n.identifier, n.url);
		}
		if ("children" in n) for (const c of n.children) find(c);
	};
	find(tree);
	const out: Block[] = [];
	const visit = (n: Nodes): void => {
		if (
			n.type === "paragraph" ||
			n.type === "heading" ||
			n.type === "tableCell"
		) {
			out.push(readBlock(n.children, defs));
		} else if (n.type === "html") out.push(readBlock([n], defs));
		else if ("children" in n) for (const c of n.children) visit(c);
	};
	visit(tree);
	return out;
}

/** "(A whole aside.)" -> "A whole aside.": drop a pair of brackets only when
 * they wrap the entire sentence. */
function unwrapParens(sentence: string): string {
	if (!sentence.startsWith("(") || !/\)[.!?"”’]*$/.test(sentence))
		return sentence;
	const close = sentence.replace(/[.!?"”’]*$/, "");
	let depth = 0;
	for (let i = 0; i < close.length; i += 1) {
		if (close[i] === "(") depth += 1;
		if (close[i] === ")") depth -= 1;
		if (depth === 0 && i < close.length - 1) return sentence;
	}
	if (depth !== 0) return sentence;
	const tail = sentence.slice(close.length);
	return `${close.slice(1, -1).trim()}${tail}`;
}

/** Every link in a Markdown body, in order, with the sentence it sits in:
 * the visible words, with the Markdown markers removed. */
export function extractOccurrences(markdown: string): Occurrence[] {
	const found: Occurrence[] = [];
	const plain = (s: string) =>
		s
			.replace(/[\s\p{P}\p{S}]+/gu, " ")
			.trim()
			.toLowerCase();
	for (const { text, spans } of blocksOf(markdown)) {
		const ranges = sentenceRanges(text);
		for (const span of spans) {
			const range = ranges.find(([, end]) => end > span.start) ?? ranges.at(-1);
			const own = range ? text.slice(range[0], range[1]) : text;
			const sentence = unwrapParens(own.trim()) || span.href;
			found.push({
				href: span.href,
				sentence,
				bare: plain(sentence) === plain(text.slice(span.start, span.end)),
			});
		}
	}
	return found;
}

// ---- points and links over documents ----

/** The points and the distinct links among them: one link per ordered pair,
 * with the sentence from its first occurrence that says more than the link
 * text. */
export function readingLinks(
	docs: readonly GraphDoc[],
	site: string,
): { points: ReadingPoint[]; links: ReadingLink[] } {
	const siteHost = new URL(site).hostname.toLowerCase().replace(/^www\./, "");
	const pointDocs = docs
		.filter(isReadingPoint)
		.sort((a, b) => a.id.localeCompare(b.id));
	const byPath = new Map<string, string>();
	for (const d of pointDocs) {
		const path = normalizeAddress(d.url, d.url, siteHost);
		if (path) byPath.set(path, d.id);
	}
	const links: ReadingLink[] = [];
	for (const d of pointDocs) {
		const chosen = new Map<string, Occurrence>();
		for (const occ of extractOccurrences(d.body_markdown)) {
			const path = normalizeAddress(occ.href, d.url, siteHost);
			const to = path ? byPath.get(path) : undefined;
			if (!to || to === d.id) continue;
			const prior = chosen.get(to);
			if (!prior || (prior.bare && !occ.bare)) chosen.set(to, occ);
		}
		for (const [to, occ] of [...chosen].sort(([a], [b]) =>
			a.localeCompare(b),
		)) {
			links.push({ from: d.id, to, sentence: occ.sentence });
		}
	}
	const points = pointDocs.map(({ id, title, type, url }) => ({
		id,
		title,
		type,
		url,
	}));
	return { points, links };
}

/** Read the documents and build the graph: what the baked file is made from. */
export function buildReadingGraph(
	docs: readonly GraphDoc[],
	site: string,
): ReadingGraph {
	const { points, links } = readingLinks(docs, site);
	return readingGraph(points, links);
}
