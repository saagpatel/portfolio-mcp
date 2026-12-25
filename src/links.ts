// The links between essays, notes and numbered book chapters (not the colophon,
// preface, afterword, list pages or About: they link to nearly everything), and
// the sentence behind each. Pure; the Markdown parser is a dev dependency, so
// this runs when the reading graph is built, not in the Worker.

import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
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
	// The port counts: another service on the same host is not this site.
	const host = url.host.toLowerCase().replace(/^www\./, "");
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
		// A lowercase word after a full stop or a closing quote carries on.
		if (/[a-z]/.test(next) && (last === "." || /["'”’]/.test(m[2]))) continue;
		const before = text.slice(start, m.index + m[1].length - 1);
		const raw = before.match(/[\p{L}\p{N}.]+$/u)?.[0] ?? "";
		if (last === "." && m[1].length === 1) {
			const lower = raw.toLowerCase();
			if (ABBREVIATIONS.has(lower)) continue;
			if (NUMBERED.has(lower) && /^\d/.test(next)) continue;
			// "J. R. Smith", "J.R.R. Tolkien": capital letters are initials. "Plan B.
			// Then" stays whole too: a sentence too long beats a name cut in two.
			if (/^(?:\p{Lu}\.)*\p{Lu}$/u.test(raw)) continue;
			// A list number ("3. Next"), or one after a colon, is not an end.
			if (/^\d+$/.test(raw) && before.trim() === raw) continue;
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

/** Whether raw HTML opens an anchor. Comments, quoted values and elements that
 * hold plain text do not count. */
function hasAnchorTag(html: string): boolean {
	const tag =
		/<!--[\s\S]*?(?:-->|$)|<(?:textarea|title|script|style)\b[\s\S]*?(?:<\/(?:textarea|title|script|style)|$)|<([a-z][^\s/>]*)(?:"[^"]*"|'[^']*'|[^"'>])*/gi;
	return [...html.matchAll(tag)].some((m) => m[1]?.toLowerCase() === "a");
}

/** Read Markdown as blocks of visible words (paragraphs, headings, table
 * cells) with the character range of each link. Only Markdown links are read:
 * raw HTML gives no text, and a raw anchor or a footnote is refused. */
function blocksOf(markdown: string, name: string): Block[] {
	const tree = fromMarkdown(markdown, {
		extensions: [gfm()],
		mdastExtensions: [gfmFromMarkdown()],
	});
	const refuse = (what: string): never => {
		throw new Error(`${name} has ${what}; write a Markdown link instead`);
	};
	const defs = new Map<string, string>(); // the first definition wins
	const find = (n: Nodes): void => {
		if (n.type === "definition" && !defs.has(n.identifier)) {
			defs.set(n.identifier, n.url);
		}
		if ("children" in n) for (const c of n.children) find(c);
	};
	find(tree);
	const raw = (html: string): void => {
		if (hasAnchorTag(html)) refuse("a raw HTML anchor");
	};
	const out: Block[] = [];
	const read = (nodes: readonly Nodes[]): Block => {
		const block: Block = { text: "", spans: [] };
		const walk = (n: Nodes): void => {
			switch (n.type) {
				case "text":
				case "inlineCode":
					block.text += n.value.replace(/\s+/g, " ");
					break;
				case "break":
					block.text += " ";
					break;
				case "image":
				case "imageReference":
					block.text += n.alt ?? "";
					break;
				case "html":
					raw(n.value);
					break;
				case "footnoteReference":
					refuse("a footnote");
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
		return block;
	};
	const visit = (n: Nodes): void => {
		if (
			n.type === "paragraph" ||
			n.type === "heading" ||
			n.type === "tableCell"
		) {
			out.push(read(n.children));
		} else if (n.type === "html") raw(n.value);
		else if (n.type === "footnoteDefinition") refuse("a footnote");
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

/** Every link in a Markdown body, in order, with the sentence it sits in.
 * The contract, one line each (test/links.test.ts holds each line):
 * - A link is a Markdown link: inline, reference or auto. Images, code and
 *   escaped brackets are not links.
 * - Capital letters with periods are initials, so a name is never cut.
 * - The sentence is the one in the paragraph, heading or table cell holding
 *   the link's first character: plain words, spaces collapsed, a whole
 *   parenthetical unwrapped.
 * - A link is bare when its sentence has no words outside the link's own.
 * - An image gives its alt text to the sentence; raw HTML gives no text.
 * - A raw HTML anchor or a footnote throws, naming the document. */
export function extractOccurrences(
	markdown: string,
	name = "the document",
): Occurrence[] {
	const found: Occurrence[] = [];
	const plain = (s: string) =>
		s
			.replace(/[\s\p{P}\p{S}]+/gu, " ")
			.trim()
			.toLowerCase();
	for (const { text, spans } of blocksOf(markdown, name)) {
		const ranges = sentenceRanges(text);
		for (const span of spans) {
			const range = ranges.find(([, end]) => end > span.start) ?? ranges.at(-1);
			const [from, to] = range ?? [0, text.length];
			// What the sentence says outside the link's own words.
			const outside =
				text.slice(from, Math.min(to, span.start)) +
				text.slice(Math.max(from, span.end), to);
			const sentence =
				unwrapParens(text.slice(from, to).replace(/\s+/g, " ").trim()) ||
				span.href;
			found.push({ href: span.href, sentence, bare: plain(outside) === "" });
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
	const siteHost = new URL(site).host.toLowerCase().replace(/^www\./, "");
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
		for (const occ of extractOccurrences(d.body_markdown, d.id)) {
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
