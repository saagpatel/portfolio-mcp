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
 * grounds (reasons)/ground. Each is exercised in test/bm25.test.ts. Found by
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
]);

/**
 * Plural folding for words of four or more letters that end in s but not ss:
 * try ies to y, then drop s, then drop es, and accept only a form that occurs
 * in the corpus vocabulary. Anything else stays as written.
 */
export const makeStemmer = (vocab: ReadonlySet<string>) => {
	const cache = new Map<string, string>();
	return (word: string): string => {
		const hit = cache.get(word);
		if (hit !== undefined) return hit;
		let out = word;
		if (
			word.length >= 4 &&
			word.endsWith("s") &&
			!word.endsWith("ss") &&
			!NO_FOLD.has(word)
		) {
			const candidates = [
				word.endsWith("ies") ? `${word.slice(0, -3)}y` : "",
				word.slice(0, -1),
				word.endsWith("es") ? word.slice(0, -2) : "",
			];
			out = candidates.find((c) => c.length >= 3 && vocab.has(c)) ?? word;
		}
		cache.set(word, out);
		return out;
	};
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
	readonly stem: (word: string) => string;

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
		const key = (score: number): number => Number(score.toFixed(6));
		return [...scores.entries()]
			.map(([id, score]) => ({ id, score }))
			.sort(
				(a, b) =>
					key(b.score) - key(a.score) ||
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
