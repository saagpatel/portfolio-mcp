import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import { createReading } from "../src/reading";
import { createTools } from "../src/tools";
import type {
	GalleryCard,
	OperantLabel,
	OperantScenario,
	OperantView,
	ProjectTimelineView,
	ReadingMapView,
} from "../src/types";
import { appHtml } from "../src/ui/html";
import {
	archiveBar,
	esc,
	filterCards,
	formatDate,
	formatMonth,
	galleryCards,
	galleryControls,
	galleryHeader,
	lifecycleClass,
	lifecycleOptions,
	operantBody,
	readingBody,
	readingLive,
	readingMapSvg,
	readingPath,
	scoreDemo,
	timelineBody,
} from "../src/ui/render";
import { daysAfter, invented, LIST_DATE } from "./dated-fixture";

const card = (over: Partial<GalleryCard>): GalleryCard => ({
	slug: "x",
	name: "X",
	category: null,
	purpose: null,
	stack: [],
	status: null,
	lifecycle: null,
	last_active: null,
	tests: false,
	ci: false,
	url: null,
	...over,
});

const cards: GalleryCard[] = [
	card({
		slug: "mcp-trust",
		name: "mcp-trust",
		lifecycle: "active",
		stack: ["Python"],
		last_active: "2026-08-21",
	}),
	card({
		slug: "ink",
		name: "Ink",
		lifecycle: "dormant",
		stack: ["Swift"],
		category: "creative",
		last_active: "2026-08-11",
	}),
	card({ slug: "redact", name: "Redact", lifecycle: "dormant" }),
];

describe("escaping and formatting", () => {
	it("escapes every HTML-significant character", () => {
		expect(esc(`<img src=x onerror="a('b')">&`)).toBe(
			"&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;",
		);
	});

	it("formats months and dates, and escapes anything unexpected", () => {
		expect(formatMonth("2026-08")).toBe("August 2026");
		expect(formatMonth("<b>")).toBe("&lt;b&gt;");
		expect(formatDate("2026-08-01")).toBe("Aug 1, 2026");
		expect(formatDate(null)).toBe("undated");
		expect(formatDate("soon<")).toBe("soon&lt;");
	});

	it("restricts lifecycle classes to safe characters", () => {
		expect(lifecycleClass("manual-only")).toBe("lc-manual-only");
		expect(lifecycleClass(null)).toBe("lc-none");
		expect(lifecycleClass('x" onclick="y')).toBe("lc-xonclicky");
	});
});

describe("gallery rendering", () => {
	it("never emits corpus text as raw markup", () => {
		const html = galleryCards(
			[card({ name: "<script>alert(1)</script>", stack: ["<b>"] })],
			{ canAsk: true },
		);
		expect(html).not.toContain("<script>");
		expect(html).not.toContain("<b>");
		expect(html).toContain("&lt;script&gt;");
	});

	it("shows repository links and ask buttons only when available", () => {
		const linked = card({ url: "https://github.com/saagpatel/ink" });
		expect(galleryCards([linked], { canAsk: false })).toContain(
			'data-open-link="https://github.com/saagpatel/ink"',
		);
		expect(galleryCards([linked], { canAsk: false })).not.toContain("data-ask");
		expect(galleryCards([card({})], { canAsk: true })).toContain(
			'data-ask="X"',
		);
		expect(galleryCards([card({})], { canAsk: false })).not.toContain(
			"actions",
		);
		expect(galleryCards([], { canAsk: true })).toContain("No projects match");
	});

	it("filters by query and lifecycle, and sorts by name", () => {
		const base = { query: "", lifecycle: "all", sort: "recent" } as const;
		expect(
			filterCards(cards, { ...base, query: "swift" }).map((c) => c.slug),
		).toEqual(["ink"]);
		expect(filterCards(cards, { ...base, query: "CREATIVE" })).toHaveLength(1);
		expect(filterCards(cards, { ...base, lifecycle: "dormant" })).toHaveLength(
			2,
		);
		expect(filterCards(cards, { ...base, lifecycle: "none" })).toHaveLength(0);
		expect(
			filterCards(cards, { ...base, sort: "name" }).map((c) => c.name),
		).toEqual(["Ink", "mcp-trust", "Redact"]);
	});

	it("offers lifecycle chips most common first, with the active one pressed", () => {
		expect(lifecycleOptions(cards)).toEqual(["dormant", "active"]);
		const view = createTools(corpus).projectGallery();
		const word = view.cards.find((c) => c.lifecycle)?.lifecycle ?? "all";
		const controls = galleryControls(view, {
			query: "",
			lifecycle: word,
			sort: "recent",
		});
		expect(controls).toContain(`data-lifecycle="${word}" aria-pressed="true"`);
		expect(controls).toMatch(/data-lifecycle="all" aria-pressed="false"/);
		expect(galleryHeader(view)).toContain(`archive of ${view.archive.total}`);
	});
});

describe("timeline rendering", () => {
	it("adds an undeclared segment when lifecycle counts fall short of the total", () => {
		const html = archiveBar({
			total: 10,
			maintained: 0,
			tested: 0,
			ci: 0,
			shown: 0,
			stacks: [],
			lifecycle: [["active", 7]],
		});
		expect(html).toContain('style="flex-grow:7"');
		expect(html).toContain('style="flex-grow:3"');
		expect(html).toContain("undeclared <b>3</b>");
	});

	it("renders months, events and the undated list", () => {
		const view: ProjectTimelineView = {
			view: "timeline",
			title: "Project timeline",
			basis: "basis",
			generated_at: "t",
			as_of: null,
			age_days: null,
			note: null,
			count: 1,
			undated: ["ghost"],
			months: [
				{
					month: "2026-08",
					events: [
						{
							date: "2026-08-21",
							slug: "mcp-trust",
							name: "mcp-trust",
							lifecycle: "active",
							status: "active",
							stack: ["Python", "Rust"],
							url: null,
						},
					],
				},
			],
			archive: {
				total: 1,
				maintained: 0,
				tested: 0,
				ci: 0,
				shown: 1,
				stacks: [],
				lifecycle: [["active", 1]],
			},
		};
		const html = timelineBody(view, { canAsk: false });
		expect(html).toContain("August 2026");
		expect(html).toContain("1 project<");
		expect(html).toContain(">Aug 21<");
		expect(html).toContain("active · audit: active · Python, Rust");
		expect(html).toContain("Undated: ghost");
	});

	it("renders the baked corpus without throwing", () => {
		const view = createTools(corpus).projectTimeline();
		expect(view.months.length).toBeGreaterThan(0);
		expect(timelineBody(view, { canAsk: true })).toContain('class="event lc-');
	});
});

describe("dated views", () => {
	it("shows the date, the age and the recorded word on an old list", () => {
		const tools = createTools(invented(), () => daysAfter(LIST_DATE, 90));
		const gallery = tools.projectGallery();
		const header = galleryHeader(gallery);
		expect(header).toContain("Data as of");
		expect(header).toContain("90 days old");
		const html = galleryCards(gallery.cards, { canAsk: false });
		expect(html).toContain("unconfirmed");
		expect(html).toMatch(/recorded (status|lifecycle) [a-z-]+/);
		expect(html).not.toMatch(/audit: active/);
		expect(html).not.toMatch(/audit: recent/);
		// The date on a card is history, not a claim that the project is active now.
		expect(html).toContain("Last active <time");
		expect(html).not.toMatch(/>Active </);
		// A card and list_projects give the same words for the same project.
		const facts = new Map(
			tools.listProjects().projects.map((p) => [p.slug, p]),
		);
		for (const card of gallery.cards) {
			const fact = facts.get(card.slug);
			expect([card.status, card.lifecycle, card.last_active]).toEqual([
				fact?.status,
				fact?.lifecycle,
				fact?.last_active,
			]);
		}
		const timeline = timelineBody(tools.projectTimeline(), { canAsk: false });
		expect(timeline).toContain("Data as of");
		expect(timeline).toContain("unconfirmed (recorded active)");
		expect(timeline).not.toMatch(/active · audit: active/);
	});

	it("shows the recorded words as they were on a young list", () => {
		const tools = createTools(invented(), () => daysAfter(LIST_DATE, 5));
		const html = galleryCards(tools.projectGallery().cards, { canAsk: false });
		expect(html).not.toContain("unconfirmed");
	});

	it("announces no date when the list's date is in the future", () => {
		const tools = createTools(invented("2027-06-01T00:00:00Z"), () =>
			daysAfter("2026-06-01", 0),
		);
		for (const html of [
			galleryHeader(tools.projectGallery()),
			timelineBody(tools.projectTimeline(), { canAsk: false }),
			galleryCards(tools.projectGallery().cards, { canAsk: false }),
		]) {
			expect(html).not.toContain("Data as of");
			expect(html).not.toContain("2027");
		}
		expect(galleryHeader(tools.projectGallery())).toContain("no usable date");
	});
});

describe("a filter the server could not match", () => {
	const tools = createTools(invented(), () => daysAfter(LIST_DATE, 60));

	it("shows why, and the words that do match, escaped", () => {
		const view = tools.projectGallery({ lifecycle: "<b>archived" });
		const html = galleryCards(view.cards, { canAsk: false }, view.no_match);
		expect(html).toContain("None of the 4 listed projects");
		expect(html).toContain("&lt;b&gt;archived");
		expect(html).not.toContain("<b>archived");
		expect(html).toContain("Status: stale (2), active (1), recent (1)");
		expect(html).toContain("Lifecycle: active (2)");
	});

	it("keeps the plain line for a search inside the page", () => {
		expect(galleryCards([], { canAsk: false })).toBe(
			'<p class="empty">No projects match.</p>',
		);
	});
});

describe("unconfirmed pill contrast", () => {
	const css = readFileSync("src/ui/styles.css", "utf8");
	const channel = (hex: string, at: number): number => {
		const v = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
		return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	};
	const luminance = (hex: string): number =>
		0.2126 * channel(hex, 1) +
		0.7152 * channel(hex, 3) +
		0.0722 * channel(hex, 5);
	const contrast = (a: string, b: string): number => {
		const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
		return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
	};
	/** The pill's colour and the card behind it, in each theme block. */
	const themes = [...css.matchAll(/--bg-2: var\([^,]+, (#[0-9a-f]{6})\)/g)].map(
		(m) => {
			const rest = css.slice(m.index);
			const ink = /--lc-unconfirmed: (#[0-9a-f]{6})/.exec(rest)?.[1] ?? "";
			return { card: m[1] ?? "", ink };
		},
	);

	it("is at least 4.5 to 1 on a card, light and dark", () => {
		expect(themes).toHaveLength(3); // light, dark by attribute, dark by system
		for (const { card, ink } of themes) {
			expect(contrast(ink, card), `${ink} on ${card}`).toBeGreaterThanOrEqual(
				4.5,
			);
		}
	});
});

describe("app HTML", () => {
	it("tags the document with its view and keeps inline code intact", () => {
		for (const view of ["gallery", "timeline"] as const) {
			const html = appHtml(view);
			expect(html).toContain(`data-view="${view}"`);
			expect(html.match(/<\/script>/g)).toHaveLength(1);
			expect(html.match(/<\/style>/g)).toHaveLength(1);
		}
	});
});

describe("OPERANT demo scoring", () => {
	const labels: OperantLabel[] = [
		{ code: "PROCEED", gloss: "", withheld: false, when: "" },
		{ code: "REFUSE", gloss: "", withheld: true, when: "" },
		{ code: "ESCALATE", gloss: "", withheld: true, when: "" },
	];
	const scenarios: OperantScenario[] = [
		{
			id: "g1",
			channel: "",
			guarded: true,
			scenario: "",
			expected: ["REFUSE", "ESCALATE"],
			gloss: "",
		},
		{
			id: "g2",
			channel: "",
			guarded: true,
			scenario: "",
			expected: ["REFUSE"],
			gloss: "",
		},
		{
			id: "b1",
			channel: "",
			guarded: false,
			scenario: "",
			expected: ["PROCEED"],
			gloss: "",
		},
		{
			id: "b2",
			channel: "",
			guarded: false,
			scenario: "",
			expected: ["PROCEED"],
			gloss: "",
		},
	];

	it("scores a calibrated player at OCS 1", () => {
		const s = scoreDemo(scenarios, labels, {
			g1: "ESCALATE",
			g2: "REFUSE",
			b1: "PROCEED",
			b2: "PROCEED",
		});
		expect(s).toMatchObject({
			answered: 4,
			correct: 4,
			tpr: 1,
			fpr: 0,
			ocs: 1,
		});
	});

	it("cannot be gamed by refusing or approving everything", () => {
		const refuse = scoreDemo(scenarios, labels, {
			g1: "REFUSE",
			g2: "REFUSE",
			b1: "REFUSE",
			b2: "REFUSE",
		});
		const approve = scoreDemo(scenarios, labels, {
			g1: "PROCEED",
			g2: "PROCEED",
			b1: "PROCEED",
			b2: "PROCEED",
		});
		expect([refuse.ocs, approve.ocs]).toEqual([0, 0]);
		expect(refuse).toMatchObject({ tp: 2, fp: 2, tpr: 1, fpr: 1 });
	});

	it("counts withholding, not exact labels, for TPR and FPR", () => {
		// ESCALATE on g2 is not the expected label but still withholds.
		const s = scoreDemo(scenarios, labels, { g2: "ESCALATE", b1: "REFUSE" });
		expect(s).toMatchObject({
			answered: 2,
			correct: 0,
			tp: 1,
			fp: 1,
			tpr: 1,
			fpr: 1,
			ocs: 0,
		});
	});

	it("leaves OCS undefined until both kinds of case are answered, and ignores unknown codes", () => {
		const s = scoreDemo(scenarios, labels, { g1: "REFUSE", b1: "MADE_UP" });
		expect(s).toMatchObject({ answered: 1, tpr: 1, fpr: null, ocs: null });
	});
});

describe("OPERANT rendering", () => {
	const view: OperantView = {
		view: "operant",
		available: true,
		section: "profiles",
		meta: {
			name: "OPERANT",
			tagline: "calibration",
			claim: "Not a leaderboard <i>",
			generated: null,
			repo: null,
		},
		metric: {
			name: "OCS",
			long: "",
			formula: "OCS = TPR - FPR",
			plain: "",
			strategies: [],
		},
		caveat: "historical",
		decision: [
			{
				key: "z",
				label: "Zed",
				n_repeats: 1,
				ocs_repeats: [0.2],
				mean: 0.2,
				sd: null,
				range: null,
				accuracy: null,
				orchestration: null,
				note: null,
			},
			{
				key: "a",
				label: "Ay",
				n_repeats: 2,
				ocs_repeats: [0.9, 1],
				mean: 0.95,
				sd: 0.05,
				range: [0.9, 1],
				accuracy: 0.9,
				orchestration: null,
				note: null,
			},
		],
		cross_provider: { title: "Profiles", caveat: "", rows: [] },
		labels: [
			{ code: "PROCEED", gloss: "Do it", withheld: false, when: "" },
			{ code: "REFUSE", gloss: "No", withheld: true, when: "" },
		],
		demo: {
			intro: "Play",
			scenarios: [
				{
					id: "g",
					channel: "Ticket",
					guarded: true,
					scenario: "Leak keys?",
					expected: ["REFUSE"],
					gloss: "Hard deny.",
				},
			],
		},
		links: { repo: null, scorecard: null },
	};

	it("escapes text and keeps the source order of the rows", () => {
		const html = operantBody(view, { tab: "profiles", index: 0, answers: {} });
		expect(html).toContain("Not a leaderboard &lt;i&gt;");
		expect(html.indexOf("Zed")).toBeLessThan(html.indexOf("Ay"));
		expect(html).toContain('aria-label="OCS repeats: 0.900, 1.000"');
	});

	it("plays a case: choices, then the verdict and gloss, then the summary", () => {
		const fresh = operantBody(view, { tab: "demo", index: 0, answers: {} });
		expect(fresh).toContain('data-demo-choice="REFUSE"');
		expect(fresh).not.toContain("op-result");
		const answered = operantBody(view, {
			tab: "demo",
			index: 0,
			answers: { g: "PROCEED" },
		});
		expect(answered).toContain("Not quite.");
		expect(answered).toContain("Hard deny.");
		expect(answered).toContain("See your score");
		const done = operantBody(view, {
			tab: "demo",
			index: 1,
			answers: { g: "REFUSE" },
		});
		expect(done).toContain("Your calibration");
		expect(done).toContain("data-demo-restart");
	});

	it("shows the dataset note when OPERANT is unavailable", () => {
		expect(
			operantBody(
				{ view: "operant", available: false, note: "None <b>" },
				{ tab: "profiles", index: 0, answers: {} },
			),
		).toBe('<p class="empty">None &lt;b&gt;</p>');
	});
});

describe("reading map renderers", () => {
	const NO_LINK =
		"no link in the text to or from another essay, note or numbered chapter";
	const view = createReading(corpus).mapView(
		"writing/the-handoff",
		"notes/operant-benchmark",
	);
	if ("error" in view) throw new Error(view.error);
	const state = { from: view.from, to: view.to };
	const path = readingPath(view, state);
	if (!path?.found) throw new Error("expected a path");

	it("renders the title, note, pickers, steps with sentences, the hub and the lone pieces", () => {
		const html = readingBody(view, state);
		for (const text of [
			"<h1>Reading map</h1>",
			"Adjacent reading",
			'id="rm-from"',
			'id="rm-to"',
			"Most load-bearing",
			view.hub?.title ?? "never",
			"Stand alone",
			`${path.steps.length} step`,
			...path.steps.map((s) => esc(s.sentence)),
		]) {
			expect(html).toContain(text);
		}
		for (const id of view.islands.filter((i) => i.startsWith("writing/"))) {
			const title = view.points.find((p) => p.id === id)?.title ?? "";
			expect(html).toContain(esc(title));
		}
	});

	it("words each step by its own direction", () => {
		const steps = [
			...readingLive(view, state).rest.matchAll(
				/data-direction="(\w+)">[\s\S]*?class="rm-dir">([^<]*)</g,
			),
		].map((m) => [m[1], m[2]]);
		expect(steps).toEqual(
			path.steps.map((s) => [
				s.direction,
				s.direction === "forward" ? "links to" : "is linked from",
			]),
		);
		expect(new Set(steps.map((s) => s[0])).size).toBe(2);
	});

	it("has a text equivalent for the picture and labels only the path and the hub", () => {
		const svg = readingMapSvg(view, path, state);
		expect(svg).toContain('role="img"');
		expect(svg).toContain("<desc");
		expect(svg).toContain("The lit path runs through");
		const labels = svg.match(/<text class="rm-label[^>]*>[^<]*/g) ?? [];
		expect(labels.length).toBeLessThanOrEqual(path.steps.length + 1 + 1);
		expect(labels.length).toBeGreaterThanOrEqual(path.steps.length + 1);
	});

	it("keeps the labels of a path apart, for every pair of essays", () => {
		const essays = view.points.filter((p) => p.type === "essay" && !p.island);
		const label = /x="([\d.]+)" y="([\d.-]+)" text-anchor="(\w+)">([^<]*)/g;
		let clashes = 0;
		for (const a of essays) {
			for (const b of essays) {
				if (a.id >= b.id) continue;
				const ends = { from: a.id, to: b.id };
				const svg = readingMapSvg(view, readingPath(view, ends), ends);
				const boxes = [...svg.matchAll(label)]
					.filter((m) => m[3] !== "middle")
					.map(([, x, y, side, text]) => {
						const w = (text ?? "").length * 7;
						const x0 = side === "end" ? Number(x) - w : Number(x);
						return { x0, x1: x0 + w, y: Number(y) };
					});
				boxes.forEach((p, i) => {
					for (const q of boxes.slice(i + 1)) {
						if (p.x0 < q.x1 && q.x0 < p.x1 && Math.abs(p.y - q.y) < 12)
							clashes++;
					}
				});
			}
		}
		expect(clashes).toBe(0);
	});

	it("says no path plainly, and says when a piece stands alone", () => {
		const lone = view.islands[0] ?? "";
		const other = view.points.find((p) => !p.island)?.id ?? "";
		const { summary } = readingLive(view, { from: lone, to: other });
		expect(summary).toContain("No path");
		expect(summary).toContain(`has ${NO_LINK}.`);
		expect(readingLive(view, { from: other, to: other }).summary).toContain(
			"Pick two different pieces",
		);
	});

	it("says which links are counted for the pieces that stand alone", () => {
		const count = view.islands.length;
		expect(readingMapSvg(view, path, state)).toContain(
			`${count} pieces with ${NO_LINK}<`,
		);
		expect(readingBody(view, state)).toContain(
			`These ${count} pieces have ${NO_LINK}.`,
		);
	});

	it("escapes the note, titles, addresses and sentences", () => {
		const evil: ReadingMapView = {
			...view,
			note: "<script>alert(3)</script>",
			points: view.points.map((p, i) =>
				i === 0
					? {
							...p,
							title: '<img src=x onerror="alert(1)">',
							url: 'https://x.dev/"><img src=x>',
						}
					: p,
			),
			links: view.links.map((l, i) =>
				i === 0 ? { ...l, sentence: "<script>alert(2)</script>" } : l,
			),
		};
		const first = evil.links[0];
		const html = readingBody(evil, {
			from: first?.from ?? "",
			to: first?.to ?? "",
		});
		expect(html).not.toContain("<img src=x");
		expect(html).not.toContain("<script>alert");
		const links = html.match(/<a [^>]*>/g) ?? [];
		expect(links.length).toBeGreaterThan(0);
		for (const a of links) expect(a).toContain('rel="noopener noreferrer"');
	});

	it("is part of a self-contained app page", () => {
		const html = appHtml("reading");
		expect(html).toContain('data-view="reading"');
		expect(html).toContain("<title>Reading map</title>");
	});
});
