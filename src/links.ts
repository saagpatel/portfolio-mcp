// Reading the links Saagar wrote: which pieces of writing link to which, and
// the sentence each link sits in. Pure: no I/O, no SDK, no DOM, so the server,
// the tests and the in-iframe app all use the same code.
//
// Points are the essays, the notes and the numbered book chapters. The book's
// colophon, preface and afterword, the list pages and About are left out: they
// link to nearly everything and would turn the picture to mush.

import type { Nodes as HastNodes } from "hast";
import { fromHtml } from "hast-util-from-html";
import { toHtml } from "hast-util-to-html";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { toHast } from "mdast-util-to-hast";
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

// The Markdown is parsed (CommonMark plus GFM) and read as blocks of visible
// words with the character range of each link; sentences are cut by offset.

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
			// So is the number of an item in a list that follows a colon.
			if (/^\d{1,2}$/.test(raw) && /:\s*$/.test(before.slice(0, -raw.length))) {
				continue;
			}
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
	images: number[]; // where in the text each image sat
}

// Elements that start and end a block of words. Everything else is inline.
const BLOCKS = new Set(
	"address article aside blockquote caption dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table tbody td tfoot th thead tr ul".split(
		" ",
	),
);

/** The blocks of a document, read from the HTML tree a browser builds from the
 * page a site would make of the Markdown. */
function blocksOf(markdown: string): Block[] {
	const mdast = fromMarkdown(markdown, {
		extensions: [gfm()],
		mdastExtensions: [gfmFromMarkdown()],
	});
	// The page a site would serve, read back the way a browser reads it.
	const page = toHtml(toHast(mdast, { allowDangerousHtml: true }), {
		allowDangerousHtml: true,
	});
	const tree = fromHtml(page, { fragment: true });
	const out: Block[] = [];
	let cur: Block = { text: "", spans: [], images: [] };
	// Anchors still open, with their block and where they began in it.
	const open: Array<{
		block: Block;
		start: number;
		href: string;
		seen: boolean;
	}> = [];
	const flush = (a: (typeof open)[number]): void => {
		const { block, start, href } = a;
		if (
			!a.seen &&
			(block.text.slice(start).trim() || block.images.some((i) => i >= start))
		) {
			block.spans.push({ start, end: block.text.length, href });
			a.seen = true;
		}
	};
	const boundary = (): void => {
		for (const a of open) if (a.block === cur) flush(a);
		if (cur.text.trim() || cur.spans.length) {
			cur.spans.sort((x, y) => x.start - y.start);
			out.push(cur);
		}
		cur = { text: "", spans: [], images: [] };
		for (const a of open) {
			a.block = cur;
			a.start = 0;
		}
	};
	const walk = (n: HastNodes): void => {
		if (n.type === "text") cur.text += n.value.replace(/\s+/g, " ");
		else if (n.type === "root") for (const c of n.children) walk(c);
		else if (n.type === "element") {
			const tag = n.tagName;
			const props = n.properties;
			if (tag === "script" || tag === "style" || tag === "template") return;
			if (
				tag === "a" &&
				(props.dataFootnoteRef !== undefined ||
					props.dataFootnoteBackref !== undefined)
			)
				return;
			if (tag === "br") cur.text += " ";
			else if (tag === "img") {
				cur.images.push(cur.text.length);
				cur.text += String(props.alt ?? "");
			} else {
				const block = BLOCKS.has(tag);
				if (block) boundary();
				const href = tag === "a" ? props.href : undefined;
				const anchor =
					typeof href === "string"
						? {
								block: cur,
								start: cur.text.length,
								href,
								seen: false,
							}
						: undefined;
				if (anchor) open.push(anchor);
				for (const c of n.children) walk(c);
				if (anchor) {
					flush(anchor);
					open.splice(open.indexOf(anchor), 1);
				}
				if (block) boundary();
			}
		}
	};
	walk(tree);
	boundary();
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

/** Every link in a Markdown body, in order, with the sentence it sits in.
 * The contract, one line each (tests in test/links.test.ts hold each line):
 * - A link is an anchor with an href and something to see (words or an image)
 *   in the page a browser builds: Markdown, reference, auto and raw HTML links
 *   count; code, escaped brackets, comments, scripts and styles do not.
 * - An anchor that spans blocks is one link, set in the first block with
 *   something of it to see.
 * - The sentence is the one in that block holding the link's first character:
 *   plain words, spaces collapsed, an all-parenthetical sentence unwrapped.
 * - It is bare when the sentence has no words outside the link's own words.
 * - Generated anchors (footnote reference and back reference) and anchors with
 *   nothing to see are skipped.
 * - An image gives its alt text to the sentence, is never a link itself, and
 *   counts as something to see inside an anchor. */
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
			const [from, to] = range ?? [0, text.length];
			const own = text.slice(from, to);
			// What the sentence says outside the link's own words.
			const outside =
				text.slice(from, Math.min(to, span.start)) +
				text.slice(Math.max(from, span.end), to);
			const sentence =
				unwrapParens(own.replace(/\s+/g, " ").trim()) || span.href;
			found.push({
				href: span.href,
				sentence,
				bare: plain(outside) === "",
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
