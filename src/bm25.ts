// Dependency-free BM25 over the corpus. The corpus is tiny (~48 docs) and the
// consumer is an LLM that supplies its own semantics, so lexical ranking is
// enough to narrow; the agent does the rest. Titles are boosted so a query that
// matches a title outranks an incidental body mention. Tokenization is lowercase
// alphanumerics. Plurals are folded by a small rule (see stemmer below); no
// outside stemming package is used.

const K1 = 1.5;
const B = 0.75;
const TITLE_BOOST = 3; // title terms counted this many times

export const tokenize = (s: string): string[] =>
	s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** Words the plural rule must never fold, because the shorter form the rule
 * would reach is a different word or a different thing: news/new, https/http,
 * bites/bit, scrapes/scrap, statistics/statist, axes (of a chart)/axe,
 * odds/odd, sometimes/sometime, seconds (of time)/second (after first),
 * bounds (limits)/bound, generals (officers)/general, lasts (endures)/last,
 * grounds (reasons)/ground, theses/these, and the possessives theirs/their,
 * ours/our, yours/your. Each is exercised in test/bm25.test.ts. Found by
 * reading every fold over the baked corpus; a re-baked corpus can add more. */
export const NO_FOLD: ReadonlySet<string> = new Set([
	"news",
	"https",
	"bites",
	"scrapes",
	"statistics",
	"axes",
	"odds",
	"sometimes",
	"seconds",
	"bounds",
	"generals",
	"lasts",
	"grounds",
	"theses",
	"theirs",
	"ours",
	"yours",
]);

/** Dropping es leaves an English singular only after these endings; without
 * the check "runes" would find "run" and "nod" would find "nodes". */
const TAKES_ES = /(?:[sxzo]|ch|sh)$/;

/** The shorter forms a plural might have come from, in the order tried. */
const shorterForms = (word: string): string[] => {
	if (
		word.length < 4 ||
		!word.endsWith("s") ||
		word.endsWith("ss") ||
		NO_FOLD.has(word)
	)
		return [];
	const bare = word.slice(0, -2);
	return [
		word.endsWith("ies") ? `${word.slice(0, -3)}y` : "",
		word.slice(0, -1),
		word.endsWith("es") && TAKES_ES.test(bare) ? bare : "",
	].filter((c) => c.length >= 3);
};

export interface Stemmer {
	(word: string): string;
	/** How many words it holds; fixed once built. */
	remembered(): number;
}

/**
 * Plural folding for words of four or more letters that end in s but not ss:
 * try ies to y, then drop s, then drop es (after s, x, z, ch, sh or o), and accept only a form that occurs
 * in the corpus vocabulary. A plural the corpus never writes in the singular is
 * reached the other way round: its singular of four letters or more folds to it.
 * Anything else stays as written.
 *
 * Everything remembered comes from the vocabulary and is built here. A word
 * from a query is never stored, so what visitors type cannot pile up.
 */
export const makeStemmer = (vocab: ReadonlySet<string>): Stemmer => {
	const fold = (word: string): string =>
		shorterForms(word).find((c) => vocab.has(c)) ?? word;
	const known = new Map<string, string>();
	for (const word of vocab) known.set(word, fold(word));
	for (const word of vocab) {
		if (known.get(word) !== word) continue;
		for (const one of shorterForms(word)) {
			// This way round the word need not be a plural at all ("does",
			// "this"), and three letters are too easily another word.
			if (one.length >= 4 && !known.has(one)) known.set(one, word);
		}
	}
	return Object.assign((word: string) => known.get(word) ?? fold(word), {
		remembered: () => known.size,
	});
};

export interface SearchDoc {
	id: string;
	title: string;
	text: string; // description + body
}

export interface SearchHit {
	id: string;
	score: number;
}

export class Bm25 {
	private postings = new Map<string, Map<string, number>>(); // term -> (docId -> tf)
	private docLen = new Map<string, number>();
	private exact = new Map<string, Set<string>>(); // docId -> words as written
	private avgdl = 0;
	private readonly N: number;
	/** Folds a word to the form the index holds. */
	readonly stem: Stemmer;

	constructor(docs: SearchDoc[]) {
		const vocab = new Set<string>();
		const raw = docs.map((d) => {
			const boostedTitle = Array<string>(TITLE_BOOST)
				.fill(d.title)
				.flatMap(tokenize);
			const tokens = [...boostedTitle, ...tokenize(d.text)];
			for (const t of tokens) vocab.add(t);
			return { id: d.id, tokens };
		});
		this.stem = makeStemmer(vocab);
		for (const { id, tokens: written } of raw) {
			this.exact.set(id, new Set(written));
			const tokens = written.map(this.stem);
			this.docLen.set(id, tokens.length);
			for (const t of tokens) {
				let m = this.postings.get(t);
				if (!m) {
					m = new Map();
					this.postings.set(t, m);
				}
				m.set(id, (m.get(id) ?? 0) + 1);
			}
		}
		this.N = docs.length;
		let total = 0;
		for (const l of this.docLen.values()) total += l;
		this.avgdl = this.N ? total / this.N : 0;
	}

	search(query: string, limit = 10): SearchHit[] {
		const written = [...new Set(tokenize(query))];
		const terms = [...new Set(written.map(this.stem))];
		const scores = new Map<string, number>();
		for (const t of terms) {
			const m = this.postings.get(t);
			if (!m) continue;
			const df = m.size;
			const idf = Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
			for (const [id, tf] of m) {
				const dl = this.docLen.get(id) ?? 0;
				const denom = tf + K1 * (1 - B + (B * dl) / (this.avgdl || 1));
				scores.set(
					id,
					(scores.get(id) ?? 0) + idf * ((tf * (K1 + 1)) / (denom || 1)),
				);
			}
		}
		// Exact matches only break ties: a page that holds the words as typed
		// comes first among pages the folded search scores the same.
		const exactCount = (id: string): number => {
			const words = this.exact.get(id);
			return words ? written.filter((w) => words.has(w)).length : 0;
		};
		return [...scores.entries()]
			.map(([id, score]) => ({ id, score }))
			.sort(
				(a, b) =>
					b.score - a.score ||
					exactCount(b.id) - exactCount(a.id) ||
					(a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
			)
			.slice(0, limit);
	}
}

/**
 * A query-centered excerpt of a body, with ellipses when trimmed. The excerpt
 * centers on the first word that matched, which is the word as written in the
 * body when `stem` folds it to the same form as a query word.
 */
export const snippet = (
	body: string,
	query: string,
	radius = 160,
	stem: (word: string) => string = (w) => w,
): string => {
	if (!body) return "";
	const wanted = new Set(tokenize(query).map(stem));
	let pos = -1;
	for (const m of body.toLowerCase().matchAll(/[a-z0-9]+/g)) {
		if (wanted.has(stem(m[0]))) {
			pos = m.index;
			break;
		}
	}
	if (pos < 0) {
		const head = body.slice(0, radius * 2).trim();
		return body.length > radius * 2 ? `${head}…` : head;
	}
	const start = Math.max(0, pos - radius);
	const end = Math.min(body.length, pos + radius);
	return `${start > 0 ? "…" : ""}${body.slice(start, end).trim()}${end < body.length ? "…" : ""}`;
};
