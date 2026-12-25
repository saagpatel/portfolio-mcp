// Reading the links Saagar wrote: which pieces of writing link to which, and
// the sentence each link sits in. Pure: no I/O, no SDK, no DOM, so the server,
// the tests and the in-iframe app all use the same code.
//
// Points are the essays, the notes and the numbered book chapters. The book's
// colophon, preface and afterword, the list pages and About are left out: they
// link to nearly everything and would turn the picture to mush.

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

// A link's words are wrapped in private-use characters while a block is split
// into sentences: OPEN, then one character that numbers the link, then the
// words, then CLOSE. None of them is a letter, digit or space.
const OPEN = "\uE000";
const CLOSE = "\uE001";
const NUMBER_BASE = 0xe100;
const MARKS = /[\uE000-\uE001\uE100-\uEFFF]/g;
const OPENED = new RegExp(`${OPEN}[\uE100-\uEFFF]`, "g");

const LINK =
	/(!?)\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

/** Words that end in a period without ending a sentence. */
const ABBREVIATIONS = new Set([
	"e.g",
	"i.e",
	"vs",
	"cf",
	"approx",
	"mr",
	"mrs",
	"ms",
	"dr",
	"inc",
	"ltd",
	"u.s",
	"a.m",
	"p.m",
]);

/** Abbreviations that only count when a number follows: "No. 5", "Ch. 2". */
const NUMBERED = new Set([
	"no",
	"nos",
	"fig",
	"figs",
	"vol",
	"ch",
	"sec",
	"eq",
]);

/** Remove the Markdown markers around words and keep the words. */
function cleanMarkers(text: string): string {
	return text
		.replace(/<\/?[a-zA-Z][^>]*>/g, "")
		.replace(/\[\^[^\]]*\]/g, "")
		.replace(/`+([^`]*)`+/g, "$1")
		.replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
		.replace(/\*\*([^*]+)\*\*/g, "$1")
		.replace(/(^|[^\w*])__([^_]+)__(?=[^\w]|$)/g, "$1$2")
		.replace(/(^|[^\w*])\*(?!\s)([^*]+?)(?<!\s)\*(?=[^\w*]|$)/g, "$1$2")
		.replace(/(^|[^\w])_(?!\s)([^_]+?)(?<!\s)_(?=[^\w]|$)/g, "$1$2")
		.replace(/~~([^~]+)~~/g, "$1")
		.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1")
		.replace(/\s+/g, " ")
		.trim();
}

/** Split already-cleaned text into sentences without cutting inside an
 * abbreviation, an initial, a number or a closing quote. */
export function splitSentences(text: string): string[] {
	const out: string[] = [];
	let start = 0;
	const stop = /([.!?…]+)(["'”’)\]]*)(\s+)/g;
	for (let m = stop.exec(text); m; m = stop.exec(text)) {
		const end = m.index + m[1].length + m[2].length;
		const after = text.slice(end + m[3].length);
		const next = after.replace(/^[("“‘'[\uE000\uE100-\uEFFF]+/, "")[0];
		if (!next) continue;
		const last = m[1].slice(-1);
		if (/[a-z]/.test(next) && last === ".") continue;
		const before = text
			.slice(start, m.index + m[1].length - 1)
			.replace(MARKS, "");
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
		out.push(text.slice(start, end));
		start = end + m[3].length;
	}
	if (start < text.length) out.push(text.slice(start));
	return out;
}

export interface Occurrence {
	href: string;
	sentence: string;
	/** True when the sentence is only the link's own words. */
	bare: boolean;
}

// Brackets inside an inline code span are text, not a link: hide them while
// links are matched, then put them back.
const CODE_HIDE: Record<string, string> = {
	"[": "\uE010",
	"]": "\uE011",
	"(": "\uE012",
	")": "\uE013",
};
const CODE_SHOW = Object.fromEntries(
	Object.entries(CODE_HIDE).map(([k, v]) => [v, k]),
);
const hideCodeBrackets = (block: string): string =>
	block.replace(
		/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g,
		(_m, _ticks, inner: string) =>
			inner.replace(/[[\]()]/g, (c) => CODE_HIDE[c] ?? c),
	);
const showCodeBrackets = (text: string): string =>
	text.replace(/[\uE010-\uE013]/g, (c) => CODE_SHOW[c] ?? c);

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

/** One block of text a link can sit in: a paragraph, a list item, a heading,
 * a quote line, or one table cell. */
function blocksOf(markdown: string): string[] {
	const blocks: string[] = [];
	let paragraph: string[] = [];
	let item: string[] | null = null;
	let fence = "";
	const flush = (): void => {
		if (paragraph.length) blocks.push(paragraph.join(" "));
		if (item?.length) blocks.push(item.join(" "));
		paragraph = [];
		item = null;
	};
	for (const raw of markdown.split(/\r?\n/)) {
		const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(raw);
		if (marker) {
			if (!fence) {
				flush();
				fence = marker[1][0].repeat(3);
			} else if (raw.trim().startsWith(fence)) fence = "";
			continue;
		}
		if (fence) continue;
		const line = raw.replace(/\s+$/, "");
		if (!line.trim()) {
			flush();
			continue;
		}
		if (/^\s{0,3}(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
			flush();
			continue;
		}
		if (/^\s*\|/.test(line)) {
			flush();
			if (/^\s*\|?\s*:?-{2,}/.test(line) && !/[A-Za-z]/.test(line)) continue;
			for (const cell of line
				.trim()
				.replace(/^\||\|$/g, "")
				.split(/(?<!\\)\|/)) {
				if (cell.trim()) blocks.push(cell.trim());
			}
			continue;
		}
		if (/^\s{0,3}#{1,6}\s/.test(line)) {
			flush();
			blocks.push(line.replace(/^\s{0,3}#{1,6}\s+/, "").replace(/\s+#+$/, ""));
			continue;
		}
		const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
		if (bullet) {
			flush();
			item = [bullet[1].replace(/^\[[ xX]\]\s+/, "")];
			continue;
		}
		const text = line.replace(/^\s*>+\s?/, "").trim();
		if (/^\s*>/.test(line)) {
			// A quote line is its own block, so a cut never crosses into prose.
			flush();
			if (text) paragraph.push(text);
			continue;
		}
		if (item) item.push(text);
		else paragraph.push(text);
	}
	flush();
	return blocks;
}

/** Every link in a Markdown body, in order, with the sentence it sits in:
 * the words of the text, with the Markdown markers removed. */
export function extractOccurrences(markdown: string): Occurrence[] {
	const found: Occurrence[] = [];
	for (const block of blocksOf(markdown)) {
		const hrefs: string[] = [];
		const texts: string[] = [];
		const marked = hideCodeBrackets(block).replace(
			LINK,
			(_whole, bang: string, text: string, href: string) => {
				if (bang) return cleanMarkers(text);
				hrefs.push(href);
				texts.push(cleanMarkers(text));
				return `${OPEN}${String.fromCharCode(NUMBER_BASE + hrefs.length - 1)}${text}${CLOSE}`;
			},
		);
		if (!hrefs.length) continue;
		const cleaned = cleanMarkers(marked);
		const sentences = splitSentences(cleaned);
		hrefs.forEach((href, i) => {
			const mark = `${OPEN}${String.fromCharCode(NUMBER_BASE + i)}`;
			const own = sentences.find((s) => s.includes(mark));
			if (!own) return;
			const sentence = unwrapParens(
				showCodeBrackets(
					own.replace(OPENED, "").replace(new RegExp(CLOSE, "g"), "").trim(),
				),
			);
			const plain = (s: string) =>
				s
					.replace(/[\s\p{P}\p{S}]+/gu, " ")
					.trim()
					.toLowerCase();
			found.push({
				href,
				sentence,
				bare: plain(sentence) === plain(texts[i] ?? ""),
			});
		});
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
