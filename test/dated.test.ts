import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import {
	ageDays,
	createTools,
	dateOf,
	STALE_AFTER_DAYS,
	shownWord,
} from "../src/tools";
import { daysAfter, invented, LIST_DATE } from "./dated-fixture";

// Every clock below starts from the date of the data it reads, so a refreshed
// corpus moves both together.
const dated = (value: unknown): string => {
	const date = dateOf(value);
	if (!date) throw new Error(`no date in the baked corpus: ${String(value)}`);
	return date;
};
const repos = corpus.repoProfiles;
if (!repos) throw new Error("no repo profiles baked");
const projectDate = dated(corpus.projects.generated_at);
const repoDate = dated(repos.index.generated_at);
const atProjects = (days: number) => daysAfter(projectDate, days);
const atRepos = (days: number) => daysAfter(repoDate, days);
const atList = (days: number) => daysAfter(LIST_DATE, days);

// Words that claim something is going on now.
const CLAIMS = new Set(["active", "fresh", "recent", "current"]);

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

describe("shownWord", () => {
	const recorded = "2026-08-22";
	const daysOn = (days: number) => daysAfter(recorded, days);

	it("keeps the recorded word up to 31 days and reads unconfirmed after", () => {
		expect(STALE_AFTER_DAYS).toBe(31);
		expect(shownWord("active", recorded, daysOn(5))).toBe("active");
		expect(shownWord("active", recorded, daysOn(31))).toBe("active");
		expect(shownWord("active", recorded, daysOn(32))).toBe("unconfirmed");
		expect(shownWord("fresh", recorded, daysOn(32))).toBe("unconfirmed");
		expect(shownWord("recent", recorded, daysOn(32))).toBe("unconfirmed");
	});
	it("leaves words that claim nothing current as they were", () => {
		for (const w of ["stale", "dormant", "archived", "manual-only", null]) {
			expect(shownWord(w, recorded, daysOn(400))).toBe(w);
		}
	});
	it("does not trust a missing or unreadable date", () => {
		expect(shownWord("active", null, daysOn(0))).toBe("unconfirmed");
		expect(ageDays(null, daysOn(0))).toBeNull();
		// a day ahead is a time-zone edge; further ahead is wrong data
		expect(ageDays(recorded, new Date("2026-08-21T12:00:00Z"))).toBe(0);
		expect(ageDays(recorded, new Date("2026-08-01"))).toBeNull();
		expect(shownWord("active", recorded, new Date("2026-08-01"))).toBe(
			"unconfirmed",
		);
	});
	it("takes no impossible calendar date, and takes leap days", () => {
		for (const bad of [
			"2026-02-30",
			"2026-02-29",
			"2026-04-31",
			"2026-13-01",
			"2026-00-10",
			"2026-01-00",
			"2100-02-29",
		]) {
			expect(dateOf(`${bad}T00:00:00Z`), bad).toBeNull();
		}
		for (const good of ["2028-02-29", "2000-02-29", "2026-12-31"]) {
			expect(dateOf(good)).toBe(good);
		}
		const t = createTools(invented("2026-02-30T00:00:00Z"), () =>
			daysAfter("2026-03-02", 1),
		);
		const list = t.listProjects();
		expect([list.as_of, list.age_days]).toEqual([null, null]);
		expect(list.projects[0]?.status).toBe("unconfirmed");
	});
});

describe("a date in the future", () => {
	const future = "2027-06-01";
	const now = () => daysAfter("2026-06-01", 0);
	const ahead = invented(`${future}T00:00:00Z`);
	const id = Object.keys(repos.profiles)[0] ?? "";
	const stored = repos.profiles[id];
	if (!stored) throw new Error("no profile");
	const meta = corpus.operant?.figures.meta;
	const t = createTools(
		{
			...ahead,
			index: { ...corpus.index, generated: future },
			repoProfiles: {
				index: { ...repos.index, generated_at: `${future}T00:00:00Z` },
				profiles: {
					[id]: {
						...stored,
						freshness: { ...stored.freshness, generated_at: future },
					},
				},
			},
			operant: corpus.operant && {
				profiles: { ...corpus.operant.profiles, generated_at: future },
				figures: {
					...corpus.operant.figures,
					meta: { ...(meta as object), generated: future },
				},
			},
		},
		now,
	);

	it("is null in every as_of and recorded date, and generated_at stays", () => {
		const listed = t.listRepoProfiles();
		if (!listed.available) throw new Error("no profiles");
		const profile = t.getRepoProfile(id);
		if ("error" in profile) throw new Error(profile.error);
		const gallery = t.projectGallery();
		const timeline = t.projectTimeline();
		const list = t.listProjects();
		for (const answer of [
			list,
			gallery,
			timeline,
			listed,
			profile.dated,
			t.search("memory"),
			t.listCorpus(),
			t.getProfile(),
			t.getOperantResults(),
		]) {
			expect(answer.as_of).toBeNull();
		}
		expect(list.projects.find((p) => p.recorded)?.recorded?.as_of).toBeNull();
		expect(gallery.cards.find((c) => c.recorded)?.recorded?.as_of).toBeNull();
		const event = timeline.months
			.flatMap((m) => m.events)
			.find((e) => e.recorded);
		expect(event?.recorded?.as_of).toBeNull();
		expect(profile.dated.age_days).toBeNull();
		expect(gallery.generated_at).toBe(`${future}T00:00:00Z`);
		expect(listed.generated_at).toBe(`${future}T00:00:00Z`);
		expect(profile.freshness.generated_at).toBe(future);
	});
});

describe("two date fields", () => {
	const index = "2026-06-01";
	const now = () => daysAfter(index, 4);
	const [id, stored] = Object.entries(repos.profiles)[0] ?? [];
	if (!id || !stored || !corpus.operant) throw new Error("no baked data");
	const operant = corpus.operant;
	const withDates = (own: string | undefined) =>
		createTools(
			{
				...corpus,
				repoProfiles: {
					index: { ...repos.index, generated_at: index },
					profiles: {
						[id]: {
							...stored,
							freshness: {
								...stored.freshness,
								status: "fresh",
								generated_at: own,
							},
						},
					},
				},
				operant: {
					profiles: { ...operant.profiles, generated_at: own },
					figures: { ...operant.figures, meta: { generated: index } },
				},
			},
			now,
		);

	it("reads the second field only when the first is absent", () => {
		const t = withDates(undefined);
		const one = t.getRepoProfile(id);
		expect(one).toMatchObject({
			dated: { as_of: index, age_days: 4, freshness: { status: "fresh" } },
		});
		expect(t.getOperantResults().as_of).toBe(index);
	});

	it("does not fall back when the first is there and is no date", () => {
		for (const bad of ["2026-02-30", "soon", "", "2027-01-01"]) {
			const t = withDates(bad);
			expect(t.getRepoProfile(id), bad).toMatchObject({
				dated: {
					as_of: null,
					age_days: null,
					freshness: { status: "unconfirmed", recorded: "fresh" },
				},
			});
			expect(t.getOperantResults().as_of, bad).toBeNull();
		}
	});

	it("states no impossible or future date for OPERANT's view or a last activity", () => {
		for (const bad of ["2026-02-30", "2027-01-01"]) {
			const data = invented();
			const one = data.projects.curated.one;
			if (!one) throw new Error("fixture");
			data.projects.curated.one = { ...one, last_active: bad };
			const t = createTools(
				{
					...data,
					operant: {
						profiles: operant.profiles,
						figures: { ...operant.figures, meta: { generated: bad } },
					},
				},
				() => daysAfter(LIST_DATE, 5),
			);
			const view = t.operantView();
			expect("meta" in view ? view.meta.generated : "no view").toBeNull();
			const card = t.projectGallery().cards.find((c) => c.slug === "one");
			expect(card?.last_active).toBeNull();
			expect(
				t.listProjects().projects.find((p) => p.slug === "one")?.last_active,
			).toBeNull();
			expect(t.projectTimeline().undated).toEqual(["one"]);
		}
	});
});

describe("dated project facts on the baked corpus", () => {
	it("gives as_of and age_days on every project and repo view", () => {
		const t = createTools(corpus, () => atProjects(5));
		for (const view of [
			t.listProjects(),
			t.projectGallery(),
			t.projectTimeline(),
		]) {
			expect([view.as_of, view.age_days]).toEqual([projectDate, 5]);
		}
		const r = createTools(corpus, () => atRepos(5));
		const listed = r.listRepoProfiles();
		if (!listed.available) throw new Error("no profiles baked");
		expect([listed.as_of, listed.age_days]).toEqual([repoDate, 5]);
		const [id, stored] = Object.entries(repos.profiles)[0] ?? [];
		const own = dated(stored?.freshness.generated_at);
		const one = createTools(corpus, () => daysAfter(own, 5)).getRepoProfile(
			id ?? "",
		);
		expect(one).toMatchObject({ dated: { as_of: own, age_days: 5 } });
	});

	it("gives the date of the stored data on search, list_corpus, get_profile and OPERANT", () => {
		const generated = dated(corpus.index.generated);
		const t = createTools(corpus, () => daysAfter(generated, 5));
		expect(t.search("memory").as_of).toBe(generated);
		expect(t.listCorpus().as_of).toBe(generated);
		expect(t.getProfile().as_of).toBe(generated);
		const meta = corpus.operant?.figures.meta as { generated?: string };
		const measured = dated(
			corpus.operant?.profiles.generated_at ?? meta.generated,
		);
		const op = createTools(corpus, () =>
			daysAfter(measured, 5),
		).getOperantResults();
		expect(op.available).toBe(true);
		expect(op.as_of).toBe(measured);
	});

	it("shows recorded words at 5 and 31 days, and no note", () => {
		for (const days of [5, 31]) {
			const t = createTools(corpus, () => atProjects(days));
			const list = t.listProjects();
			expect(list.note).toBeNull();
			for (const p of list.projects) {
				expect(p.recorded).toBeUndefined();
				expect(p.status).toBe(corpus.projects.curated[p.slug]?.status);
			}
		}
	});

	it("shows no plain claim of current activity at 32 days, in any view", () => {
		const t = createTools(corpus, () => atProjects(32));
		const views = [
			t.listProjects(),
			t.projectGallery(),
			t.projectTimeline(),
			createTools(corpus, () => atRepos(32)).listRepoProfiles(),
		];
		for (const view of views) {
			const words = wordsIn(view).filter(([, w]) => CLAIMS.has(w));
			expect(words).toEqual([]);
		}
		// the archive lifecycle counts too
		const archive = t.projectGallery().archive;
		for (const [word] of archive.lifecycle) {
			expect(CLAIMS.has(word), word).toBe(false);
		}
	});

	it("keeps the recorded word and date beside every replaced word", () => {
		const data = invented();
		const t = createTools(data, () => atList(40));
		const list = t.listProjects();
		expect(list.note).toContain("40 days old");
		const replaced = list.projects.filter((p) => p.status === "unconfirmed");
		expect(replaced.map((p) => p.slug)).toEqual(["one", "two"]);
		for (const p of replaced) {
			expect(p.recorded).toMatchObject({
				status: data.projects.curated[p.slug]?.status,
				as_of: LIST_DATE,
			});
		}
		// a stale, dormant project is still that, and carries no recorded block
		expect(
			list.projects.find((p) => p.slug === "four")?.recorded,
		).toBeUndefined();
		// timeline events and gallery cards carry the same
		const card = t.projectGallery().cards.find((c) => c.recorded);
		expect(card?.recorded?.as_of).toBe(LIST_DATE);
		const event = t
			.projectTimeline()
			.months.flatMap((m) => m.events)
			.find((e) => e.recorded);
		expect(event?.recorded?.as_of).toBe(LIST_DATE);
		const archive = t.projectGallery().archive;
		expect(archive.lifecycle.map(([w]) => w)).toContain("unconfirmed");
		expect(archive.unconfirmed_words).toEqual(["active"]);
	});

	it("filters on the recorded word, so asking for active still finds them", () => {
		const t = createTools(invented(), () => atList(60));
		const list = t.listProjects({ status: "active" });
		expect(list.projects.map((p) => [p.slug, p.status])).toEqual([
			["one", "unconfirmed"],
		]);
		expect(t.projectGallery({ status: "active" }).count).toBe(1);
		expect(t.projectGallery({ lifecycle: "active" }).count).toBe(2);
	});

	it("answers archived with the words that do match, and the wider archive count", () => {
		const t = createTools(invented(), () => atList(60));
		const list = t.listProjects({ status: "archived" });
		expect(list.count).toBe(0);
		const none = list.no_match;
		expect(none?.asked).toBe("archived");
		expect(none?.status_words).toEqual([
			["stale", 2],
			["active", 1],
			["recent", 1],
		]);
		expect(none?.lifecycle_words.length).toBeGreaterThan(0);
		expect(none?.note).toContain("4 projects in the wider archive of 20");
		expect(none?.note).toContain("counted in archive but not listed");
		expect(none?.note).toContain("None of the 4 listed projects");
		expect(t.projectGallery({ status: "archived" }).no_match?.asked).toBe(
			"archived",
		);
		expect(
			t.projectGallery({ lifecycle: "archived" }).no_match?.note,
		).toContain("wider archive");
		// a filter that matches has no such block
		expect(t.listProjects({ status: "stale" }).no_match).toBeUndefined();
	});

	it("counts both the listed and the rest of a lifecycle asked as a status", () => {
		const t = createTools(invented(), () => atList(60));
		const note = t.listProjects({ status: "dormant" }).no_match?.note;
		expect(note).toContain("1 listed projects have it as their lifecycle");
		expect(note).toContain("7 more in the wider archive of 20");
		expect(note).toContain("counted in archive but not listed");
	});

	it("matches unconfirmed as a filter once the words read that way", () => {
		const t = createTools(invented(), () => atList(60));
		expect(t.listProjects({ status: "unconfirmed" }).count).toBe(2);
		expect(t.projectGallery({ status: "unconfirmed" }).count).toBe(2);
		expect(t.projectGallery({ lifecycle: "unconfirmed" }).count).toBe(2);
	});

	it("does not call a word absent when only the pair of filters is", () => {
		const base = { stack: [], last_active: LIST_DATE, tests: true, ci: true };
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
			() => atList(60),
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
		let now = atList(5);
		const t = createTools(invented(), () => now);
		expect(t.listProjects().age_days).toBe(5);
		now = atList(90);
		const later = t.listProjects();
		expect(later.age_days).toBe(90);
		expect(later.projects.some((p) => p.status === "unconfirmed")).toBe(true);
	});

	it("returns the stored repo profile as baked, with one new key beside it", () => {
		const profiles = corpus.repoProfiles?.profiles ?? {};
		const id = Object.keys(profiles)[0] ?? "";
		const stored = profiles[id];
		const own = dated(stored?.freshness.generated_at);
		const t = createTools(corpus, () => daysAfter(own, 60));
		const got = t.getRepoProfile(id);
		if ("error" in got) throw new Error(got.error);
		const { dated: added, ...rest } = got;
		expect(rest).toEqual(stored);
		expect(rest.freshness.status).toBe(stored?.freshness.status);
		expect(added.age_days).toBe(60);
		const word = String(stored?.freshness.status);
		expect(added.freshness).toEqual({
			status: CLAIMS.has(word) ? "unconfirmed" : word,
			recorded: word,
		});
		expect(added.note).toContain("This profile was recorded on");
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
		const t = createTools(corpus, () => atRepos(60));
		for (const id of ids) {
			const answer = JSON.parse(JSON.stringify(t.getRepoProfile(id)));
			const { dated: added, ...profile } = answer;
			expect(added).toBeDefined();
			const want = profile.integrity.payload_sha256;
			profile.integrity.payload_sha256 = null;
			const got = createHash("sha256")
				.update(JSON.stringify(sorted(profile)))
				.digest("hex");
			expect(got, id).toBe(want);
		}
	});

	it("marks repo-profile freshness unconfirmed in the list and keeps the recorded word", () => {
		const recorded = new Map(
			repos.index.profiles.map((p) => [p.repo_id, p.freshness_status]),
		);
		const old = createTools(corpus, () => atRepos(60)).listRepoProfiles();
		if (!old.available) throw new Error("no profiles baked");
		for (const p of old.profiles) {
			const word = recorded.get(p.repo_id) ?? "";
			const claims = CLAIMS.has(word);
			expect(p.freshness_status).toBe(claims ? "unconfirmed" : word);
			expect(p.freshness_recorded).toBe(claims ? word : undefined);
		}
		const young = createTools(corpus, () => atRepos(5)).listRepoProfiles();
		if (!young.available) throw new Error("no profiles baked");
		for (const p of young.profiles) {
			expect(p.freshness_status).toBe(recorded.get(p.repo_id));
		}
	});
});
