import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import {
	ageDays,
	createTools,
	shownWord,
	STALE_AFTER_DAYS,
} from "../src/tools";

const DAY = 86_400_000;
const asOf = corpus.projects.generated_at.slice(0, 10);
const at = (days: number) =>
	new Date(Date.parse(asOf) + days * DAY + 3_600_000);

// Words that claim something is going on now.
const CLAIMS = new Set(["active", "fresh", "recent"]);

/** Every value sitting under a key that names a status, lifecycle or freshness. */
function wordsIn(value: unknown, path = "", out: Array<[string, string]> = []) {
	if (Array.isArray(value)) {
		for (const v of value) wordsIn(v, path, out);
	} else if (typeof value === "object" && value !== null) {
		for (const [k, v] of Object.entries(value)) {
			if (
				typeof v === "string" &&
				/^(status|lifecycle|freshness_status)$/.test(k)
			) {
				out.push([`${path}.${k}`, v]);
			} else if (k !== "recorded" && k !== "freshness_recorded") {
				wordsIn(v, `${path}.${k}`, out);
			}
		}
	}
	return out;
}

const recordedCounts = (pick: "status" | "lifecycle") => {
	const m = new Map<string, number>();
	for (const p of Object.values(corpus.projects.curated)) {
		const w = p[pick];
		if (w) m.set(w, (m.get(w) ?? 0) + 1);
	}
	return m;
};

describe("shownWord", () => {
	it("keeps the recorded word up to 31 days and reads unconfirmed after", () => {
		expect(STALE_AFTER_DAYS).toBe(31);
		expect(shownWord("active", "2026-08-22", at(5))).toBe("active");
		expect(shownWord("active", "2026-08-22", at(31))).toBe("active");
		expect(shownWord("active", "2026-08-22", at(32))).toBe("unconfirmed");
		expect(shownWord("fresh", "2026-08-22", at(32))).toBe("unconfirmed");
		expect(shownWord("recent", "2026-08-22", at(32))).toBe("unconfirmed");
	});
	it("leaves words that claim nothing current as they were", () => {
		for (const w of ["stale", "dormant", "archived", "manual-only", null]) {
			expect(shownWord(w, "2026-08-22", at(400))).toBe(w);
		}
	});
	it("does not trust a missing or unreadable date", () => {
		expect(shownWord("active", null, at(0))).toBe("unconfirmed");
		expect(ageDays(null, at(0))).toBeNull();
		// a day ahead is a time-zone edge; further ahead is wrong data
		expect(ageDays("2026-08-22", new Date("2026-08-21T12:00:00Z"))).toBe(0);
		expect(ageDays("2026-08-22", new Date("2026-08-01"))).toBeNull();
		expect(shownWord("active", "2026-08-22", new Date("2026-08-01"))).toBe(
			"unconfirmed",
		);
	});
});

describe("dated project facts on the baked corpus", () => {
	it("gives as_of and age_days on every project and repo view", () => {
		const t = createTools(corpus, () => at(5));
		const repos = t.listRepoProfiles();
		if (!repos.available) throw new Error("no profiles baked");
		for (const view of [
			t.listProjects(),
			t.projectGallery(),
			t.projectTimeline(),
			repos,
		]) {
			expect(view.as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			expect(view.age_days).toBe(ageDays(view.as_of, at(5)));
		}
		const ids = Object.keys(corpus.repoProfiles?.profiles ?? {});
		const one = t.getRepoProfile(ids[0] ?? "");
		expect(one).toMatchObject({
			dated: { as_of: expect.any(String), age_days: expect.any(Number) },
		});
	});

	it("gives the date of the stored data on search, list_corpus, get_profile and OPERANT", () => {
		const t = createTools(corpus, () => at(5));
		const generated = corpus.index.generated?.slice(0, 10);
		expect(t.search("memory").as_of).toBe(generated);
		expect(t.listCorpus().as_of).toBe(generated);
		expect(t.getProfile().as_of).toBe(generated);
		const op = t.getOperantResults();
		expect(op.available).toBe(true);
		expect(op.as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});

	it("shows recorded words at 5 and 31 days, and no note", () => {
		for (const days of [5, 31]) {
			const t = createTools(corpus, () => at(days));
			const list = t.listProjects();
			expect(list.note).toBeNull();
			for (const p of list.projects) {
				expect(p.recorded).toBeUndefined();
				expect(p.status).toBe(corpus.projects.curated[p.slug]?.status);
			}
		}
	});

	it("shows no plain active, fresh or recent at 32 days, in any view", () => {
		const t = createTools(corpus, () => at(32));
		const views = [
			t.listProjects(),
			t.projectGallery(),
			t.projectTimeline(),
			t.listRepoProfiles(),
		];
		for (const view of views) {
			const words = wordsIn(view).filter(([, w]) => CLAIMS.has(w));
			expect(words).toEqual([]);
		}
		// the archive lifecycle counts too
		const archive = t.projectGallery().archive;
		expect(archive.lifecycle.map(([w]) => w)).not.toContain("active");
		expect(archive.lifecycle.map(([w]) => w)).toContain("unconfirmed");
		expect(archive.unconfirmed_words).toContain("active");
	});

	it("keeps the recorded word and date beside every replaced word", () => {
		const t = createTools(corpus, () => at(40));
		const list = t.listProjects();
		expect(list.note).toContain("40 days old");
		const recStatus = recordedCounts("status");
		const claiming = [...recStatus]
			.filter(([w]) => CLAIMS.has(w))
			.reduce((n, [, c]) => n + c, 0);
		const replaced = list.projects.filter((p) => p.status === "unconfirmed");
		expect(replaced).toHaveLength(claiming);
		for (const p of replaced) {
			expect(p.recorded).toMatchObject({
				status: corpus.projects.curated[p.slug]?.status,
				as_of: asOf,
			});
		}
		// a stale word stays stale and carries no recorded block when nothing else changed
		const stale = list.projects.find(
			(p) => p.status === "stale" && p.lifecycle !== "unconfirmed",
		);
		expect(stale?.recorded).toBeUndefined();
		// timeline events and gallery cards carry the same
		const card = t.projectGallery().cards.find((c) => c.recorded);
		expect(card?.recorded?.as_of).toBe(asOf);
		const event = t
			.projectTimeline()
			.months.flatMap((m) => m.events)
			.find((e) => e.recorded);
		expect(event?.recorded?.as_of).toBe(asOf);
	});

	it("filters on the recorded word, so asking for active still finds them", () => {
		const t = createTools(corpus, () => at(60));
		const expected = recordedCounts("status").get("active") ?? 0;
		expect(expected).toBeGreaterThan(0);
		const list = t.listProjects({ status: "active" });
		expect(list.count).toBe(expected);
		expect(list.projects.every((p) => p.status === "unconfirmed")).toBe(true);
		expect(t.projectGallery({ status: "active" }).count).toBe(expected);
		const life = recordedCounts("lifecycle").get("active") ?? 0;
		expect(t.projectGallery({ lifecycle: "active" }).count).toBe(life);
	});

	it("answers archived with the words that do match, and the wider archive count", () => {
		const t = createTools(corpus, () => at(60));
		const list = t.listProjects({ status: "archived" });
		expect(list.count).toBe(0);
		const none = list.no_match;
		expect(none?.asked).toBe("archived");
		const total = Object.keys(corpus.projects.curated).length;
		expect(none?.status_words.reduce((n, [, c]) => n + c, 0)).toBe(
			Object.values(corpus.projects.curated).filter((p) => p.status).length,
		);
		expect(none?.lifecycle_words.length).toBeGreaterThan(0);
		const wider = (
			corpus.projects.archive.lifecycle as [string, number][]
		).find(([w]) => w === "archived")?.[1];
		expect(wider).toBeGreaterThan(0);
		expect(none?.note).toContain(`${wider} projects in the wider archive`);
		expect(none?.note).toContain("counted in archive but not listed");
		expect(none?.note).toContain(`None of the ${total} listed projects`);
		expect(t.projectGallery({ status: "archived" }).no_match?.asked).toBe(
			"archived",
		);
		expect(
			t.projectGallery({ lifecycle: "archived" }).no_match?.note,
		).toContain("wider archive");
		// a filter that matches has no such block
		expect(t.listProjects({ status: "stale" }).no_match).toBeUndefined();
	});

	it("matches unconfirmed as a filter once the words read that way", () => {
		const t = createTools(corpus, () => at(60));
		const shown = t
			.listProjects()
			.projects.filter((p) => p.status === "unconfirmed").length;
		expect(shown).toBeGreaterThan(0);
		expect(t.listProjects({ status: "unconfirmed" }).count).toBe(shown);
		expect(t.projectGallery({ status: "unconfirmed" }).count).toBe(shown);
		expect(
			t.projectGallery({ lifecycle: "unconfirmed" }).count,
		).toBeGreaterThan(0);
	});

	it("does not call a word absent when only the pair of filters is", () => {
		const base = { stack: [], last_active: asOf, tests: true, ci: true };
		const t = createTools(
			{
				...corpus,
				projects: {
					...corpus.projects,
					curated: {
						one: { ...base, status: "stale", lifecycle: "dormant" },
						two: { ...base, status: "recent", lifecycle: "manual-only" },
					},
				},
			},
			() => at(60),
		);
		const none = t.projectGallery({
			status: "stale",
			lifecycle: "manual-only",
		}).no_match;
		expect(none?.note).not.toContain("None of the");
		expect(none?.note).toContain("No listed project has both");
		// a lifecycle word asked as a status is said to be one
		expect(t.listProjects({ status: "dormant" }).no_match?.note).toContain(
			"It is a lifecycle word here: 1 listed projects",
		);
	});

	it("reads the clock on every call, not once at start", () => {
		let now = at(5);
		const t = createTools(corpus, () => now);
		expect(t.listProjects().age_days).toBe(5);
		now = at(90);
		const later = t.listProjects();
		expect(later.age_days).toBe(90);
		expect(later.projects.some((p) => p.status === "unconfirmed")).toBe(true);
	});

	it("returns the stored repo profile as baked, with one new key beside it", () => {
		const profiles = corpus.repoProfiles?.profiles ?? {};
		const id = Object.keys(profiles)[0] ?? "";
		const stored = profiles[id];
		const t = createTools(corpus, () => at(60));
		const got = t.getRepoProfile(id);
		if ("error" in got) throw new Error(got.error);
		const { dated, ...rest } = got;
		expect(rest).toEqual(stored);
		expect(rest.freshness.status).toBe(stored?.freshness.status);
		expect(dated.age_days).toBeGreaterThan(STALE_AFTER_DAYS);
		expect(dated.freshness).toEqual({
			status: "unconfirmed",
			recorded: stored?.freshness.status,
		});
		expect(dated.note).toContain("This profile was recorded on");
	});

	it("keeps every profile's own checksum true once dated is set aside", () => {
		// portfolio-index, scripts/build-repo-profiles.py, with_payload_hash:
		// SHA-256 of sorted, compact JSON with integrity.payload_sha256 null.
		const sorted = (v: unknown): unknown => {
			if (Array.isArray(v)) return v.map(sorted);
			if (typeof v !== "object" || v === null) return v;
			return Object.fromEntries(
				Object.entries(v)
					.sort(([a], [b]) => (a < b ? -1 : 1))
					.map(([k, x]) => [k, sorted(x)]),
			);
		};
		const ids = Object.keys(corpus.repoProfiles?.profiles ?? {});
		expect(ids.length).toBeGreaterThan(0);
		const t = createTools(corpus, () => at(60));
		for (const id of ids) {
			const answer = JSON.parse(JSON.stringify(t.getRepoProfile(id)));
			const { dated, ...profile } = answer;
			expect(dated).toBeDefined();
			const want = profile.integrity.payload_sha256;
			profile.integrity.payload_sha256 = null;
			const got = createHash("sha256")
				.update(JSON.stringify(sorted(profile)))
				.digest("hex");
			expect(got, id).toBe(want);
		}
	});

	it("marks repo-profile freshness unconfirmed in the list and keeps the recorded word", () => {
		const t = createTools(corpus, () => at(60));
		const listed = t.listRepoProfiles();
		if (!listed.available) throw new Error("no profiles baked");
		for (const p of listed.profiles) {
			expect(p.freshness_status).toBe("unconfirmed");
			expect(p.freshness_recorded).toBe("fresh");
		}
		const young = createTools(corpus, () => at(5)).listRepoProfiles();
		if (!young.available) throw new Error("no profiles baked");
		expect(young.profiles.every((p) => p.freshness_status === "fresh")).toBe(
			true,
		);
	});
});
