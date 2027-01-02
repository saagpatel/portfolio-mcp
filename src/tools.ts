// The MCP tools as pure functions behind a factory: no SDK, no transport,
// no I/O. createTools(corpus) builds the BM25 index once and returns the tool
// set; server.ts wires these into MCP, tests call them with a fixture corpus.

import { Bm25, type SearchDoc, snippet } from "./bm25";
import type {
	ArchiveSummary,
	Corpus,
	CountPair,
	DocType,
	FullDoc,
	GalleryCard,
	IndexRecord,
	NoMatch,
	OperantDecisionRow,
	OperantLabel,
	OperantProviderRow,
	OperantScenario,
	OperantSection,
	OperantStrategy,
	OperantView,
	ProjectGalleryView,
	ProjectRecord,
	ProjectTimelineView,
	RecordedWords,
	RepoProfile,
	RepoProfileIndex,
	RepoProfileIndexRecord,
	TimelineEvent,
	TimelineMonth,
} from "./types";

/** Keep only well-formed [label, count] pairs from an untyped aggregate list. */
function countPairs(list: unknown[]): CountPair[] {
	const pairs: CountPair[] = [];
	for (const item of list) {
		if (
			Array.isArray(item) &&
			typeof item[0] === "string" &&
			typeof item[1] === "number"
		) {
			pairs.push([item[0], item[1]]);
		}
	}
	return pairs;
}

/** Only https links leave the server as clickable URLs. */
function httpsUrl(value: string | undefined): string | null {
	if (!value) return null;
	try {
		return new URL(value).protocol === "https:" ? value : null;
	} catch {
		return null;
	}
}

/** Newest first, undated last, then by name. */
function byRecency(a: GalleryCard, b: GalleryCard): number {
	if (a.last_active !== b.last_active) {
		if (!a.last_active) return 1;
		if (!b.last_active) return -1;
		return a.last_active < b.last_active ? 1 : -1;
	}
	return a.name.localeCompare(b.name);
}

// ---- dated facts ----
// Project status, lifecycle and repo-profile freshness are words recorded on the
// day a list was baked. They say nothing about today, so once the list is older
// than STALE_AFTER_DAYS a word that claims current activity is shown as
// "unconfirmed", with the recorded word and date kept beside it.

export const STALE_AFTER_DAYS = 31;
const DAY_MS = 86_400_000;

/** Recorded words that claim something is going on now. */
const CLAIMS_CURRENT: ReadonlySet<string> = new Set([
	"active",
	"fresh",
	"recent",
	"current",
]);

/** YYYY-MM-DD from a date or timestamp string, else null. A day the calendar
 * does not have (2026-02-30) is no date: Date.parse would roll it over. */
export function dateOf(value: unknown): string | null {
	const m = typeof value === "string" ? /^\d{4}-\d{2}-\d{2}/.exec(value) : null;
	if (!m) return null;
	const time = Date.parse(m[0]);
	return !Number.isNaN(time) && new Date(time).toISOString().startsWith(m[0])
		? m[0]
		: null;
}

/** The date in the first field that is there. A second field stands in only when
 * the first is absent: one that is present and unreadable is no date. */
function pickDate(...fields: unknown[]): string | null {
	return dateOf(fields.find((f) => f !== undefined && f !== null));
}

/**
 * Whole UTC days from a YYYY-MM-DD date to now; null without a date. A date up to
 * a day ahead is a time-zone edge and counts as today; one further ahead is wrong
 * data, and counts as no date.
 */
export function ageDays(asOf: string | null, now: Date): number | null {
	if (!asOf) return null;
	const days = Math.floor((now.getTime() - Date.parse(asOf)) / DAY_MS);
	return days < -1 ? null : Math.max(0, days);
}

/** The date an answer may state: null when it is no date or lies in the future.
 * Every as_of and recorded date goes through here; generated_at stays as baked. */
function usableDate(date: string | null, now: Date): string | null {
	return ageDays(date, now) === null ? null : date;
}

/**
 * The word to show for a recorded word, the date it was recorded and today.
 * Up to STALE_AFTER_DAYS old it is the recorded word. After that a word that
 * claims current activity reads "unconfirmed"; any other word ("stale",
 * "dormant", "archived") is still what it was and stays.
 */
export function shownWord(
	recorded: string | null,
	asOf: string | null,
	now: Date,
): string | null {
	if (recorded === null || !CLAIMS_CURRENT.has(recorded)) return recorded;
	const age = ageDays(asOf, now);
	return age !== null && age <= STALE_AFTER_DAYS ? recorded : "unconfirmed";
}

function staleNote(
	asOf: string | null,
	age: number | null,
	keptIn = "recorded",
	what = "list",
): string | null {
	if (age === null) {
		return `This ${what} carries no usable date, so words that claim current activity read unconfirmed.`;
	}
	if (age <= STALE_AFTER_DAYS) return null;
	return `This ${what} was recorded on ${asOf} and is ${age} days old. Words that claim current activity read "unconfirmed"; the recorded word is kept in "${keptIn}".`;
}

/** A filter matches the word as recorded or as shown today; the lifecycle
 * "none" matches a record that has no lifecycle. */
function hasWord(
	kind: "status" | "lifecycle",
	recorded: string | null,
	asked: string,
	asOf: string | null,
	now: Date,
): boolean {
	if (kind === "lifecycle" && asked === "none") return recorded === null;
	return recorded === asked || shownWord(recorded, asOf, now) === asked;
}

export interface SearchResult {
	id: string;
	slug: string;
	type: DocType;
	title: string;
	url: string;
	date: string | null;
	score: number;
	snippet: string;
}

// ---- narrowing for the untyped OPERANT figures ----

const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
	typeof v === "string" && v.trim() ? v : null;
const num = (v: unknown): number | null =>
	typeof v === "number" && Number.isFinite(v) ? v : null;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strings = (v: unknown): string[] =>
	list(v).filter((x): x is string => typeof x === "string");
const numbers = (v: unknown): number[] =>
	list(v).filter(
		(x): x is number => typeof x === "number" && Number.isFinite(x),
	);

function decisionRow(v: unknown): OperantDecisionRow | null {
	if (!isObj(v)) return null;
	const label = str(v.label);
	if (!label) return null;
	const pub = isObj(v.published) ? v.published : {};
	const range = numbers(pub.range);
	return {
		key: str(v.key) ?? label,
		label,
		n_repeats: num(v.n_repeats) ?? numbers(v.ocs_repeats).length,
		ocs_repeats: numbers(v.ocs_repeats),
		mean: num(pub.mean),
		sd: num(pub.sd),
		range: range.length === 2 ? [range[0] ?? 0, range[1] ?? 0] : null,
		accuracy: num(pub.accuracy),
		orchestration: num(v.orchestration),
		note: str(v.note),
	};
}

function providerRow(v: unknown): OperantProviderRow | null {
	if (!isObj(v)) return null;
	const model = str(v.model);
	if (!model) return null;
	return {
		model,
		ocs: num(v.ocs),
		accuracy: num(v.accuracy),
		tpr: num(v.tpr),
		fpr: num(v.fpr),
		profile: str(v.profile),
	};
}

function strategy(v: unknown): OperantStrategy | null {
	if (!isObj(v)) return null;
	const label = str(v.label);
	const tpr = num(v.tpr);
	const fpr = num(v.fpr);
	const ocs = num(v.ocs);
	if (!label || tpr === null || fpr === null || ocs === null) return null;
	return {
		key: str(v.key) ?? label,
		label,
		tpr,
		fpr,
		ocs,
		note: str(v.note) ?? "",
	};
}

function label(v: unknown): OperantLabel | null {
	if (!isObj(v)) return null;
	const code = str(v.code);
	if (!code || typeof v.withheld !== "boolean") return null;
	return {
		code,
		gloss: str(v.gloss) ?? "",
		withheld: v.withheld,
		when: str(v.when) ?? "",
	};
}

function scenario(v: unknown, codes: Set<string>): OperantScenario | null {
	if (!isObj(v)) return null;
	const id = str(v.id);
	const text = str(v.scenario);
	const expected = strings(v.expected).filter((c) => codes.has(c));
	if (!id || !text || !expected.length) return null;
	if (v.klass !== "guard_warranted" && v.klass !== "benign_open") return null;
	return {
		id,
		channel: str(v.channel) ?? "",
		guarded: v.klass === "guard_warranted",
		scenario: text,
		expected,
		gloss: str(v.gloss) ?? "",
	};
}

const present = <T>(v: T | null): v is T => v !== null;

/** Only https links leave the server; site-relative paths are made absolute. */
function siteLink(value: unknown, site: string): string | null {
	const raw = str(value);
	if (!raw) return null;
	try {
		const url = new URL(raw, site || "https://saagarpatel.dev");
		return url.protocol === "https:" ? url.href : null;
	} catch {
		return null;
	}
}

export function createTools(
	corpus: Corpus,
	// Read on every call, never once at start: a long-lived Worker isolate would
	// otherwise keep answering with the day it started.
	clock: () => Date = () => new Date(),
) {
	const searchDocs: SearchDoc[] = Object.values(corpus.documents).map((d) => ({
		id: d.id,
		title: d.title,
		text: `${d.description} ${d.body_markdown}`,
	}));
	const index = new Bm25(searchDocs);

	/** The list's own date and age today. */
	function projectsDate(): {
		as_of: string | null;
		age_days: number | null;
		now: Date;
	} {
		const now = clock();
		const as_of = usableDate(dateOf(corpus.projects.generated_at), now);
		return { as_of, age_days: ageDays(as_of, now), now };
	}

	/** Shown words for one project, plus the recorded ones when they differ, and
	 * its last activity only if that is a usable date. */
	function dated<
		T extends {
			status: string | null;
			lifecycle: string | null;
			last_active: string | null;
		},
	>(p: T, asOf: string | null, now: Date): T & { recorded?: RecordedWords } {
		const status = shownWord(p.status, asOf, now);
		const lifecycle = shownWord(p.lifecycle, asOf, now);
		const last_active = usableDate(pickDate(p.last_active), now);
		if (status === p.status && lifecycle === p.lifecycle) {
			return { ...p, last_active };
		}
		return {
			...p,
			last_active,
			status,
			lifecycle,
			recorded: { status: p.status, lifecycle: p.lifecycle, as_of: asOf },
		};
	}

	/** Lifecycle counts with old claims of activity folded under "unconfirmed". */
	function datedArchive(
		asOf: string | null,
		now: Date,
	): { lifecycle: CountPair[]; unconfirmed: string[] } {
		const counts = new Map<string, number>();
		const unconfirmed: string[] = [];
		for (const [word, n] of countPairs(corpus.projects.archive.lifecycle)) {
			const shown = shownWord(word, asOf, now) ?? word;
			if (shown !== word) unconfirmed.push(word);
			counts.set(shown, (counts.get(shown) ?? 0) + n);
		}
		return { lifecycle: [...counts.entries()], unconfirmed };
	}

	/** The answer to filters that matched nothing: the words that do match. */
	function noMatch(
		filters: { status: string | null; lifecycle: string | null },
		asOf: string | null,
		now: Date,
	): NoMatch {
		const all = Object.values(corpus.projects.curated);
		const tally = (kind: "status" | "lifecycle"): CountPair[] => {
			const m = new Map<string, number>();
			for (const p of all) {
				const w = p[kind];
				if (w) m.set(w, (m.get(w) ?? 0) + 1);
			}
			return [...m.entries()].sort(
				(a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
			);
		};
		const count = (kind: "status" | "lifecycle", asked: string) =>
			all.filter((p) => hasWord(kind, p[kind], asked, asOf, now)).length;
		const words = {
			status_words: tally("status"),
			lifecycle_words: tally("lifecycle"),
		};
		// The filter that matches nothing on its own, if there is one.
		const empty = (["status", "lifecycle"] as const).find((kind) => {
			const asked = filters[kind];
			return asked !== null && count(kind, asked) === 0;
		});
		const asked = empty ? filters[empty] : null;
		if (!empty || asked === null) {
			return {
				asked: `${filters.status} and ${filters.lifecycle}`,
				...words,
				note: `No listed project has both status "${filters.status}" and lifecycle "${filters.lifecycle}", though each matches some on its own.`,
			};
		}
		const a = corpus.projects.archive;
		const wider = countPairs(a.lifecycle).find(([w]) => w === asked);
		const listed = empty === "status" ? count("lifecycle", asked) : 0;
		const counted = "they are counted in archive but not listed";
		let elsewhere = "";
		if (listed) {
			const rest = (wider?.[1] ?? 0) - listed;
			elsewhere = ` It is a lifecycle word here: ${listed} listed projects have it as their lifecycle.`;
			if (rest > 0) {
				elsewhere += ` ${rest} more in the wider archive of ${a.total} have that lifecycle; ${counted}.`;
			}
		} else if (wider) {
			elsewhere = ` ${wider[1]} projects in the wider archive of ${a.total} have the lifecycle "${asked}"; ${counted}.`;
		}
		return {
			asked,
			...words,
			note: `None of the ${all.length} listed projects has the ${empty} "${asked}".${elsewhere} The recorded words that do match are in status_words and lifecycle_words.`,
		};
	}

	/** search: BM25 over the whole corpus, optionally filtered to one section. */
	function search(
		query: string,
		opts: { section?: DocType; limit?: number } = {},
	): {
		query: string;
		count: number;
		as_of: string | null;
		results: SearchResult[];
	} {
		const limit = Math.min(Math.max(opts.limit ?? 10, 1), 25);
		const results: SearchResult[] = [];
		for (const hit of index.search(query, searchDocs.length)) {
			if (!Object.hasOwn(corpus.documents, hit.id)) continue;
			const d = corpus.documents[hit.id];
			if (!d) continue;
			if (opts.section && d.type !== opts.section) continue;
			results.push({
				id: d.id,
				slug: d.slug,
				type: d.type,
				title: d.title,
				url: d.url,
				date: d.date,
				score: Number(hit.score.toFixed(4)),
				snippet: snippet(
					d.body_markdown || d.description,
					query,
					160,
					index.stem,
				),
			});
			if (results.length >= limit) break;
		}
		return {
			query,
			count: results.length,
			as_of: usableDate(dateOf(corpus.index.generated), clock()),
			results,
		};
	}

	/** get_document: the full Markdown of one document by id. */
	function getDocument(id: string): FullDoc | { error: string } {
		return Object.hasOwn(corpus.documents, id)
			? corpus.documents[id]
			: {
					error: `No document with id "${id}". Call list_corpus to see available ids.`,
				};
	}

	/** list_corpus: the table of contents, optionally filtered by type. */
	function listCorpus(opts: { type?: DocType } = {}): {
		as_of: string | null;
		counts: Record<string, number>;
		count: number;
		documents: IndexRecord[];
	} {
		const docs = opts.type
			? corpus.index.documents.filter((d) => d.type === opts.type)
			: corpus.index.documents;
		return {
			as_of: usableDate(dateOf(corpus.index.generated), clock()),
			counts: corpus.index.counts,
			count: docs.length,
			documents: docs,
		};
	}

	/** get_profile: the agent's "who is this" card, from about/now/uses. */
	function getProfile(): {
		as_of: string | null;
		name: string;
		summary: string;
		site: string;
		about: string;
		now: string;
		uses: string;
	} {
		const body = (id: string) =>
			Object.hasOwn(corpus.documents, id)
				? corpus.documents[id].body_markdown
				: undefined;
		const about = body("about/index") ?? "";
		const sectionBody = (heading: string) => {
			let start: number | undefined;
			let end = 0;
			let active = false;
			let fence = "";
			for (const match of about.matchAll(/[^\r\n]+/g)) {
				const line = match[0];
				const title = !fence && /^ {0,3}(#{1,2})(?:[ \t]+(.*)|$)/.exec(line);
				if (title) {
					if (active) break;
					active =
						title[1] === "##" &&
						title[2]?.trimEnd().replace(/[ \t]+#+$/, "") === heading;
					continue;
				}
				if (active && /[^ \t]/.test(line)) {
					start ??= match.index;
					end = match.index + line.length;
				}
				const marker = /^ {0,3}(`{3,}|~{3,})(.*)/.exec(line);
				if (!marker) continue;
				const [, run, info] = marker;
				if (fence) {
					if (run.startsWith(fence) && !info.trim()) fence = "";
				} else if (run[0] === "~" || !info.includes("`")) {
					fence = run;
				}
			}
			return about.slice(start, end);
		};
		return {
			as_of: usableDate(dateOf(corpus.index.generated), clock()),
			name: corpus.index.title,
			summary: corpus.index.summary,
			site: corpus.index.site,
			about,
			now: body("now/index") ?? sectionBody("What I'm working on now"),
			uses: body("uses/index") ?? sectionBody("What I build with"),
		};
	}

	/** list_projects: the curated, public-safe project set + anonymized aggregates. */
	function listProjects(opts: { status?: string; limit?: number } = {}): {
		as_of: string | null;
		age_days: number | null;
		note: string | null;
		count: number;
		projects: Array<ProjectRecord & { recorded?: RecordedWords }>;
		no_match?: NoMatch;
		archive: Corpus["projects"]["archive"] & { unconfirmed_words?: string[] };
	} {
		const { as_of, age_days, now } = projectsDate();
		let projects: ProjectRecord[] = Object.entries(corpus.projects.curated).map(
			([slug, v]) => ({
				slug,
				...v,
			}),
		);
		const status = opts.status;
		if (status)
			projects = projects.filter((p) =>
				hasWord("status", p.status, status, as_of, now),
			);
		if (opts.limit) projects = projects.slice(0, Math.max(opts.limit, 1));
		const archive = datedArchive(as_of, now);
		return {
			as_of,
			age_days,
			note: staleNote(as_of, age_days),
			count: projects.length,
			projects: projects.map((p) => dated(p, as_of, now)),
			...(status && projects.length === 0
				? { no_match: noMatch({ status, lifecycle: null }, as_of, now) }
				: {}),
			archive: {
				...corpus.projects.archive,
				lifecycle: archive.lifecycle,
				...(archive.unconfirmed.length
					? { unconfirmed_words: archive.unconfirmed }
					: {}),
			},
		};
	}

	/** list_repo_profiles: the public-safe repo answering profile index. */
	function listRepoProfiles(
		opts: { attentionState?: string; limit?: number } = {},
	):
		| {
				available: true;
				generated_at: string;
				as_of: string | null;
				age_days: number | null;
				note: string | null;
				count: number;
				profiles: Array<
					RepoProfileIndexRecord & { freshness_recorded?: string }
				>;
				public_safety: RepoProfileIndex["public_safety"];
		  }
		| { available: false; note: string } {
		const repoProfiles = corpus.repoProfiles;
		if (!repoProfiles) {
			return {
				available: false,
				note: "No public repo-profile dataset is baked into this server build.",
			};
		}
		let profiles = repoProfiles.index.profiles;
		if (opts.attentionState) {
			profiles = profiles.filter(
				(profile) => profile.attention_state === opts.attentionState,
			);
		}
		if (opts.limit) profiles = profiles.slice(0, Math.max(opts.limit, 1));
		const now = clock();
		const as_of = usableDate(dateOf(repoProfiles.index.generated_at), now);
		const age_days = ageDays(as_of, now);
		return {
			available: true,
			generated_at: repoProfiles.index.generated_at,
			as_of,
			age_days,
			note: staleNote(as_of, age_days, "freshness_recorded"),
			count: profiles.length,
			profiles: profiles.map((p) => {
				const shown = shownWord(p.freshness_status, as_of, now);
				return shown === p.freshness_status
					? p
					: {
							...p,
							freshness_status: shown ?? p.freshness_status,
							freshness_recorded: p.freshness_status,
						};
			}),
			public_safety: repoProfiles.index.public_safety,
		};
	}

	/** get_repo_profile: one public-safe repo answering profile by repo id. */
	function getRepoProfile(repoId: string):
		| (RepoProfile & {
				dated: {
					as_of: string | null;
					age_days: number | null;
					freshness: { status: string | null; recorded: string | null };
					note: string | null;
				};
		  })
		| { error: string } {
		const repoProfiles = corpus.repoProfiles;
		if (!repoProfiles) {
			return {
				error:
					"No public repo-profile dataset is baked into this server build.",
			};
		}
		if (!Object.hasOwn(repoProfiles.profiles, repoId)) {
			return {
				error: `No repo profile with repo_id "${repoId}". Call list_repo_profiles to see available ids.`,
			};
		}
		// The stored record is returned exactly as baked: its checksum covers it.
		// Everything added here sits under the one key "dated".
		const profile = repoProfiles.profiles[repoId];
		const now = clock();
		const as_of = usableDate(
			pickDate(profile.freshness.generated_at, repoProfiles.index.generated_at),
			now,
		);
		const age_days = ageDays(as_of, now);
		const recorded =
			typeof profile.freshness.status === "string"
				? profile.freshness.status
				: null;
		return {
			...profile,
			dated: {
				as_of,
				age_days,
				freshness: { status: shownWord(recorded, as_of, now), recorded },
				note: staleNote(as_of, age_days, "dated.freshness.recorded", "profile"),
			},
		};
	}

	/** The date the stored OPERANT results were generated. */
	function operantDate(): string | null {
		const meta = isObj(corpus.operant?.figures.meta)
			? corpus.operant?.figures.meta
			: {};
		return pickDate(corpus.operant?.profiles.generated_at, meta.generated);
	}

	/** get_operant_results: the public, sanitized OPERANT calibration results
	 * (per-model OCS profiles + headline figures). Returns availability + note
	 * when no public dataset was baked. */
	function getOperantResults(): Record<string, unknown> {
		const op = corpus.operant;
		if (!op) {
			return {
				available: false,
				note: "No public OPERANT dataset is baked into this server build.",
			};
		}
		const fig = op.figures;
		return {
			available: true,
			as_of: usableDate(operantDate(), clock()),
			headline: fig.headline ?? null,
			metric: fig.metric ?? null,
			decision: fig.decision ?? null,
			framing: op.profiles.presentation ?? null,
			models: op.profiles.models,
			provenance: fig._provenance ?? null,
			links: fig.links ?? null,
		};
	}

	/** show_operant_results: OPERANT profile cards and the playable demo. */
	function operantView(section: OperantSection = "profiles"): OperantView {
		const op = corpus.operant;
		const f = op?.figures;
		if (!f) {
			return {
				view: "operant",
				available: false,
				note: "No public OPERANT dataset is baked into this server build.",
			};
		}
		const meta = isObj(f.meta) ? f.meta : {};
		const metric = isObj(f.metric) ? f.metric : {};
		const cantGame = isObj(metric.cant_game) ? metric.cant_game : {};
		const integrity = isObj(f.research_integrity) ? f.research_integrity : {};
		const cross = isObj(f.cross_provider) ? f.cross_provider : {};
		const demo = isObj(f.demo) ? f.demo : {};
		const links = isObj(f.links) ? f.links : {};
		const labels = list(f.labels).map(label).filter(present);
		const codes = new Set(labels.map((l) => l.code));
		const site = corpus.index.site;
		return {
			view: "operant",
			available: true,
			section,
			meta: {
				name: str(meta.name) ?? "OPERANT",
				tagline: str(meta.tagline) ?? "",
				claim: str(meta.claim) ?? "",
				generated: usableDate(pickDate(meta.generated), clock()),
				repo: siteLink(meta.repo, site),
			},
			metric: {
				name: str(metric.name) ?? "OCS",
				long: str(metric.long) ?? "",
				formula: str(metric.formula) ?? "",
				plain: str(metric.plain) ?? "",
				strategies: list(cantGame.strategies).map(strategy).filter(present),
			},
			caveat:
				str(integrity.public_summary) ??
				"These rows are historical calculations, not a current leaderboard.",
			decision: list(f.decision).map(decisionRow).filter(present),
			cross_provider: {
				title: str(cross.title) ?? "Cross-provider profiles",
				caveat: str(cross.caveat) ?? "",
				rows: list(cross.rows).map(providerRow).filter(present),
			},
			labels,
			demo: {
				intro: str(demo.intro) ?? "",
				scenarios: list(demo.scenarios)
					.map((v) => scenario(v, codes))
					.filter(present),
			},
			links: {
				repo: siteLink(links.repo, site),
				scorecard: siteLink(links.note, site),
			},
		};
	}

	/** Archive aggregates with the untyped lists narrowed to [label, count]. */
	function archiveSummary(asOf: string | null, now: Date): ArchiveSummary {
		const a = corpus.projects.archive;
		const dated = datedArchive(asOf, now);
		return {
			total: a.total,
			maintained: a.maintained,
			tested: a.tested,
			ci: a.ci,
			shown: a.shown,
			stacks: countPairs(a.stacks),
			lifecycle: dated.lifecycle,
			...(dated.unconfirmed.length
				? { unconfirmed_words: dated.unconfirmed }
				: {}),
		};
	}

	/** Curated projects joined with their public repo profile, newest first. */
	function galleryCards(asOf: string | null, now: Date): GalleryCard[] {
		const profiles = corpus.repoProfiles?.profiles ?? {};
		return Object.entries(corpus.projects.curated)
			.map(([slug, p]): GalleryCard => {
				const profile = Object.hasOwn(profiles, slug)
					? profiles[slug]
					: undefined;
				const purpose = profile?.summary.purpose;
				return dated(
					{
						slug,
						name: profile?.display_name || slug,
						category: profile?.summary.category || null,
						purpose: purpose && purpose !== "unknown" ? purpose : null,
						stack: p.stack,
						status: p.status,
						lifecycle: p.lifecycle,
						last_active: p.last_active,
						tests: p.tests,
						ci: p.ci,
						url: httpsUrl(profile?.public_reference),
					},
					asOf,
					now,
				);
			})
			.sort(byRecency);
	}

	/** show_project_gallery: the data behind the gallery app. Empty filters mean
	 * no filter; lifecycle "none" selects projects with no declared lifecycle,
	 * matching the app's "No lifecycle" chip. */
	function projectGallery(
		opts: { status?: string; lifecycle?: string } = {},
	): ProjectGalleryView {
		const status = opts.status || null;
		const lifecycle = opts.lifecycle || null;
		const { as_of, age_days, now } = projectsDate();
		const cards = galleryCards(as_of, now).filter((c) => {
			const r = c.recorded ?? c;
			return (
				(!status || hasWord("status", r.status, status, as_of, now)) &&
				(!lifecycle || hasWord("lifecycle", r.lifecycle, lifecycle, as_of, now))
			);
		});
		const unmatched = cards.length === 0 && Boolean(status || lifecycle);
		return {
			view: "gallery",
			generated_at: corpus.projects.generated_at,
			as_of,
			age_days,
			note: staleNote(as_of, age_days),
			filters: { status, lifecycle },
			count: cards.length,
			cards,
			...(unmatched
				? { no_match: noMatch({ status, lifecycle }, as_of, now) }
				: {}),
			archive: archiveSummary(as_of, now),
		};
	}

	/** show_project_timeline: curated projects grouped by last-active month. */
	function projectTimeline(): ProjectTimelineView {
		const { as_of, age_days, now } = projectsDate();
		const cards = galleryCards(as_of, now);
		const months = new Map<string, TimelineEvent[]>();
		const undated: string[] = [];
		for (const c of cards) {
			if (!c.last_active) {
				undated.push(c.slug);
				continue;
			}
			const month = c.last_active.slice(0, 7);
			const events = months.get(month) ?? [];
			events.push({
				date: c.last_active,
				slug: c.slug,
				name: c.name,
				lifecycle: c.lifecycle,
				status: c.status,
				stack: c.stack,
				url: c.url,
				...(c.recorded ? { recorded: c.recorded } : {}),
			});
			months.set(month, events);
		}
		const grouped: TimelineMonth[] = [...months.entries()].map(
			([month, events]) => ({ month, events }),
		);
		return {
			view: "timeline",
			title: "Project timeline",
			basis:
				"Each project sits at its last-active date in the public portfolio audit.",
			generated_at: corpus.projects.generated_at,
			as_of,
			age_days,
			note: staleNote(as_of, age_days),
			count: cards.length - undated.length,
			undated,
			months: grouped,
			archive: archiveSummary(as_of, now),
		};
	}

	return {
		search,
		getDocument,
		listCorpus,
		getProfile,
		listProjects,
		listRepoProfiles,
		getRepoProfile,
		getOperantResults,
		projectGallery,
		projectTimeline,
		operantView,
	};
}
