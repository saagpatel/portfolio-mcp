// An invented project list over the real corpus, for assertions that need a
// certain mix of words or a certain date. The baked data changes with every
// refresh; this does not.
import { corpus } from "../src/corpus";
import type { Corpus } from "../src/types";

export const DAY = 86_400_000;

/** A clock `days` after a YYYY-MM-DD date, an hour past midnight UTC. */
export const daysAfter = (date: string, days: number): Date =>
	new Date(Date.parse(date) + days * DAY + 3_600_000);

export const LIST_DATE = "2026-03-01";

const project = (status: string, lifecycle: string) => ({
	stack: ["TypeScript"],
	status,
	lifecycle,
	last_active: "2026-02-20",
	tests: true,
	ci: true,
});

export function invented(generatedAt = `${LIST_DATE}T00:00:00Z`): Corpus {
	return {
		...corpus,
		projects: {
			...corpus.projects,
			generated_at: generatedAt,
			curated: {
				one: project("active", "active"),
				two: project("recent", "manual-only"),
				three: project("stale", "active"),
				four: project("stale", "dormant"),
			},
			archive: {
				...corpus.projects.archive,
				total: 20,
				lifecycle: [
					["dormant", 8],
					["active", 6],
					["archived", 4],
					["manual-only", 2],
				],
			},
		},
	};
}
