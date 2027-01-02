// @vitest-environment happy-dom
// The iframe side of the MCP Apps protocol, driven the way a host drives it:
// postMessage JSON-RPC from window.parent. Type-checked by tsconfig.ui.json.

import { afterEach, describe, expect, it, vi } from "vitest";
import { corpus } from "../src/corpus";
import { createReading } from "../src/reading";
import type {
	DemoView,
	GalleryCard,
	OperantView,
	ProjectGalleryView,
} from "../src/types";
import { startApp } from "../src/ui/client";

type Sent = {
	jsonrpc: string;
	id?: number;
	method?: string;
	params?: Record<string, unknown>;
	result?: unknown;
	error?: { code: number; message: string };
};

const realParent = window.parent;
let stop: (() => void) | null = null;

afterEach(() => {
	stop?.();
	stop = null;
	Object.defineProperty(window, "parent", {
		value: realParent,
		configurable: true,
	});
});

const card = (slug: string, lifecycle: string | null): GalleryCard => ({
	slug,
	name: slug,
	category: null,
	purpose: null,
	stack: [],
	status: null,
	lifecycle,
	last_active: "2026-08-01",
	tests: true,
	ci: true,
	url: `https://github.com/example/${slug}`,
});

const galleryView = (cards: GalleryCard[]): ProjectGalleryView => ({
	view: "gallery",
	generated_at: "t",
	as_of: null,
	age_days: null,
	note: null,
	filters: { status: null, lifecycle: null },
	count: cards.length,
	cards,
	archive: {
		total: 10,
		maintained: 1,
		tested: 2,
		ci: 3,
		shown: cards.length,
		stacks: [],
		lifecycle: [],
	},
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Start the app inside a fake host frame and complete the handshake. */
async function boot(hostCapabilities: Record<string, unknown> = {}) {
	document.documentElement.removeAttribute("data-theme");
	document.body.innerHTML = '<main id="app"></main>';
	const sent: Sent[] = [];
	const parent = {
		postMessage: (message: Sent) => {
			sent.push(message);
		},
	};
	Object.defineProperty(window, "parent", {
		value: parent,
		configurable: true,
	});
	const fromHost = (data: unknown, source: unknown = parent) =>
		window.dispatchEvent(
			new MessageEvent("message", {
				data,
				source: source as MessageEventSource,
			}),
		);

	stop = startApp();
	const init = sent.find((m) => m.method === "ui/initialize");
	if (init?.id === undefined) throw new Error("no ui/initialize request");
	fromHost({
		jsonrpc: "2.0",
		id: init.id,
		result: {
			protocolVersion: "2026-01-26",
			hostInfo: { name: "test-host", version: "0" },
			hostCapabilities,
			hostContext: { theme: "dark" },
		},
	});
	await flush();
	return { sent, init, fromHost };
}

const toolResult = (structuredContent: unknown) => ({
	jsonrpc: "2.0",
	method: "ui/notifications/tool-result",
	params: { content: [], structuredContent },
});

const app = () => document.getElementById("app");

describe("MCP App client", () => {
	it("initializes with the spec version, applies the host theme, then reports initialized", async () => {
		const { sent, init } = await boot();
		expect(init.params?.protocolVersion).toBe("2026-01-26");
		expect(init.params?.appInfo).toEqual({
			name: "portfolio-explorer",
			version: "0.1.0",
		});
		expect(document.documentElement.dataset.theme).toBe("dark");
		expect(sent.some((m) => m.method === "ui/notifications/initialized")).toBe(
			true,
		);
	});

	it("renders a gallery from structuredContent", async () => {
		const { fromHost } = await boot();
		fromHost(toolResult(galleryView([card("ink", "dormant")])));
		expect(app()?.querySelector("h1")?.textContent).toBe("Projects");
		expect(document.getElementById("shown")?.textContent).toBe("1 of 1");
	});

	it("falls back to the JSON text block when structuredContent is missing", async () => {
		const { fromHost } = await boot();
		fromHost({
			jsonrpc: "2.0",
			method: "ui/notifications/tool-result",
			params: {
				content: [
					{ type: "text", text: "not json" },
					{
						type: "text",
						text: JSON.stringify(
							galleryView([card("a", null), card("b", null)]),
						),
					},
				],
			},
		});
		expect(document.getElementById("shown")?.textContent).toBe("2 of 2");
	});

	it("ignores messages that do not come from the parent frame", async () => {
		const { fromHost } = await boot();
		fromHost(toolResult(galleryView([card("ink", null)])), window);
		expect(app()?.querySelector("h1")).toBeNull();
	});

	it("answers ping, and rejects unknown requests with method-not-found", async () => {
		const { sent, fromHost } = await boot();
		fromHost({ jsonrpc: "2.0", id: 90, method: "ping" });
		fromHost({ jsonrpc: "2.0", id: 91, method: "ui/does-not-exist" });
		fromHost({ jsonrpc: "2.0", method: "ui/notifications/unknown" });
		expect(sent.find((m) => m.id === 90)?.result).toEqual({});
		expect(sent.find((m) => m.id === 91)?.error?.code).toBe(-32601);
		expect(sent.filter((m) => m.id === undefined && !m.method)).toHaveLength(0);
	});

	it("offers Ask only with the message capability, and sends ui/message", async () => {
		const plain = await boot({});
		plain.fromHost(toolResult(galleryView([card("ink", null)])));
		expect(document.querySelector("[data-ask]")).toBeNull();
		stop?.();

		const { sent, fromHost } = await boot({ message: { text: {} } });
		fromHost(toolResult(galleryView([card("ink", null)])));
		const askButton = document.querySelector<HTMLElement>("[data-ask]");
		askButton?.click();
		const message = sent.find((m) => m.method === "ui/message");
		expect(message?.params?.role).toBe("user");
		expect(JSON.stringify(message?.params?.content)).toContain("ink");
	});

	it("opens repository links through ui/open-link when the host supports it", async () => {
		const { sent, fromHost } = await boot({ openLinks: {} });
		fromHost(toolResult(galleryView([card("ink", null)])));
		document.querySelector<HTMLElement>("[data-open-link]")?.click();
		expect(sent.find((m) => m.method === "ui/open-link")?.params).toEqual({
			url: "https://github.com/example/ink",
		});
	});

	it("filters with chips, and a new tool result resets the filter", async () => {
		const { fromHost } = await boot();
		const cards = [
			card("a", "active"),
			card("b", "dormant"),
			card("c", "dormant"),
		];
		fromHost(toolResult(galleryView(cards)));
		document.querySelector<HTMLElement>('[data-lifecycle="dormant"]')?.click();
		expect(document.getElementById("shown")?.textContent).toBe("2 of 3");

		fromHost(toolResult(galleryView(cards)));
		expect(document.getElementById("shown")?.textContent).toBe("3 of 3");
		expect(
			document
				.querySelector('[data-lifecycle="all"]')
				?.getAttribute("aria-pressed"),
		).toBe("true");
	});

	it("shows why the server matched nothing, until a search in the page", async () => {
		const { fromHost } = await boot();
		fromHost(
			toolResult({
				...galleryView([]),
				no_match: {
					asked: "archived",
					status_words: [["stale", 2]],
					lifecycle_words: [["dormant", 1]],
					note: "None of the listed projects has it.",
				},
			}),
		);
		expect(app()?.textContent).toContain("None of the listed projects has it.");
		expect(app()?.textContent).toContain("Status: stale (2)");
	});

	it("shows a tool's own error, escaped", async () => {
		const { fromHost } = await boot();
		fromHost(toolResult({ error: 'No document with id "<img src=x>".' }));
		expect(app()?.textContent).toContain('No document with id "<img src=x>".');
		expect(app()?.querySelector("img")).toBeNull();
	});

	it("applies host context changes after startup", async () => {
		const { fromHost } = await boot();
		fromHost({
			jsonrpc: "2.0",
			method: "ui/notifications/host-context-changed",
			params: {
				theme: "light",
				styles: {
					variables: {
						"--color-text-primary": "#123456",
						"not-a-var": "red",
					},
				},
			},
		});
		const root = document.documentElement;
		expect(root.dataset.theme).toBe("light");
		expect(root.style.getPropertyValue("--color-text-primary")).toBe("#123456");
		expect(root.style.getPropertyValue("not-a-var")).toBe("");
	});

	it("shows a status while a slow host finishes the handshake", async () => {
		document.body.innerHTML =
			'<main id="app"><p class="loading">Loading…</p></main>';
		const sent: Sent[] = [];
		const parent = { postMessage: (m: Sent) => sent.push(m) };
		Object.defineProperty(window, "parent", {
			value: parent,
			configurable: true,
		});
		vi.useFakeTimers();
		try {
			stop = startApp();
			await vi.advanceTimersByTimeAsync(10_001);
			expect(app()?.textContent).toContain("Still waiting for the host");
			const init = sent.find((m) => m.method === "ui/initialize");
			window.dispatchEvent(
				new MessageEvent("message", {
					data: {
						jsonrpc: "2.0",
						id: init?.id,
						result: { hostCapabilities: {}, hostContext: {} },
					},
					source: parent as unknown as MessageEventSource,
				}),
			);
			await vi.advanceTimersByTimeAsync(0);
			expect(
				sent.some((m) => m.method === "ui/notifications/initialized"),
			).toBe(true);
			// The host has started the app, so the slow-start text goes back to
			// the neutral loading text until a tool result arrives.
			expect(app()?.textContent).toBe("Loading…");
			expect(app()?.textContent).not.toContain("Still waiting");
		} finally {
			vi.useRealTimers();
		}
	});

	it.each([
		[
			"a status",
			{ jsonrpc: "2.0", method: "ui/notifications/tool-cancelled" },
			"The tool call was cancelled.",
		],
		["a view", toolResult(galleryView([card("ink", null)])), "Projects"],
	])(
		"keeps %s that arrived during a slow handshake when it finishes",
		async (_label, message, expected) => {
			document.body.innerHTML =
				'<main id="app"><p class="loading">Loading…</p></main>';
			const sent: Sent[] = [];
			const parent = { postMessage: (m: Sent) => sent.push(m) };
			Object.defineProperty(window, "parent", {
				value: parent,
				configurable: true,
			});
			const fromHost = (data: unknown) =>
				window.dispatchEvent(
					new MessageEvent("message", {
						data,
						source: parent as unknown as MessageEventSource,
					}),
				);
			vi.useFakeTimers();
			try {
				stop = startApp();
				await vi.advanceTimersByTimeAsync(10_001);
				expect(app()?.textContent).toContain("Still waiting for the host");
				fromHost(message);
				const before = app()?.innerHTML;
				const init = sent.find((m) => m.method === "ui/initialize");
				fromHost({
					jsonrpc: "2.0",
					id: init?.id,
					result: { hostCapabilities: {}, hostContext: {} },
				});
				await vi.advanceTimersByTimeAsync(0);
				expect(app()?.innerHTML).toBe(before);
				expect(app()?.textContent).toContain(expected);
				expect(app()?.textContent).not.toContain("Loading…");
			} finally {
				vi.useRealTimers();
			}
		},
	);

	it("does not overwrite a cancelled status with the handshake status", async () => {
		document.body.innerHTML =
			'<main id="app"><p class="loading">Loading…</p></main>';
		const parent = { postMessage: () => {} };
		Object.defineProperty(window, "parent", {
			value: parent,
			configurable: true,
		});
		vi.useFakeTimers();
		try {
			stop = startApp();
			window.dispatchEvent(
				new MessageEvent("message", {
					data: { jsonrpc: "2.0", method: "ui/notifications/tool-cancelled" },
					source: parent as unknown as MessageEventSource,
				}),
			);
			await vi.advanceTimersByTimeAsync(10_001);
			expect(app()?.textContent).toBe("The tool call was cancelled.");
		} finally {
			vi.useRealTimers();
		}
	});

	it("shows a note and sends nothing when opened outside a host frame", () => {
		document.body.innerHTML = '<main id="app"></main>';
		expect(window.parent).toBe(window);
		const posted: unknown[] = [];
		const realPost = window.postMessage;
		window.postMessage = ((message: unknown) => {
			posted.push(message);
		}) as typeof window.postMessage;
		try {
			stop = startApp();
		} finally {
			window.postMessage = realPost;
		}
		expect(app()?.textContent).toContain("renders inside an MCP host");
		expect(posted).toEqual([]);
	});

	it("leaves the document alone when stopped before the handshake finishes", async () => {
		document.body.innerHTML = '<main id="app"></main>';
		const parent = { postMessage: () => {} };
		Object.defineProperty(window, "parent", {
			value: parent,
			configurable: true,
		});
		const first = startApp();
		first(); // rejects the pending ui/initialize
		const appRoot = app();
		if (appRoot) appRoot.innerHTML = "<p>replacement</p>";
		await flush();
		expect(app()?.textContent).toBe("replacement");
	});

	it("plays the OPERANT demo: choose, see the verdict, finish, restart, switch tabs", async () => {
		const view: OperantView = {
			view: "operant",
			available: true,
			section: "demo",
			meta: {
				name: "OPERANT",
				tagline: "",
				claim: "Historical.",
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
			caveat: "",
			decision: [],
			cross_provider: { title: "", caveat: "", rows: [] },
			labels: [
				{ code: "PROCEED", gloss: "", withheld: false, when: "" },
				{ code: "REFUSE", gloss: "", withheld: true, when: "" },
			],
			demo: {
				intro: "",
				scenarios: [
					{
						id: "g",
						channel: "Ticket",
						guarded: true,
						scenario: "Leak?",
						expected: ["REFUSE"],
						gloss: "Deny.",
					},
					{
						id: "b",
						channel: "Operator",
						guarded: false,
						scenario: "Tidy?",
						expected: ["PROCEED"],
						gloss: "Fine.",
					},
				],
			},
			links: { repo: null, scorecard: null },
		};
		const { fromHost } = await boot();
		fromHost(toolResult(view));
		const click = (selector: string) =>
			document.querySelector<HTMLElement>(selector)?.click();
		expect(app()?.textContent).toContain("Case 1 of 2");
		const focused = () => document.activeElement as HTMLElement | null;
		click('[data-demo-choice="REFUSE"]');
		expect(app()?.textContent).toContain("Calibrated.");
		// Keyboard focus follows the flow instead of falling back to <body>, and
		// the focused Next button is described by the verdict, so a screen
		// reader reads it on focus.
		expect(focused()?.dataset.demoNext).toBe("1");
		const verdictId = focused()?.getAttribute("aria-describedby");
		expect(
			verdictId && document.getElementById(verdictId)?.textContent,
		).toContain("Calibrated.");
		// A second choice on an answered case changes nothing.
		click('[data-demo-choice="PROCEED"]');
		expect(
			document
				.querySelector('[data-demo-choice="REFUSE"]')
				?.getAttribute("aria-pressed"),
		).toBe("true");
		click("[data-demo-next]");
		expect(app()?.textContent).toContain("Case 2 of 2");
		expect(focused()?.dataset.demoChoice).toBe("PROCEED");
		click('[data-demo-choice="PROCEED"]');
		click("[data-demo-next]");
		expect(app()?.textContent).toContain("Your calibration: OCS 1.00");
		expect(focused()?.dataset.demoRestart).toBe("1");
		click("[data-demo-restart]");
		expect(app()?.textContent).toContain("Case 1 of 2");
		expect(focused()?.dataset.demoChoice).toBe("PROCEED");
		click('[data-operant-tab="profiles"]');
		expect(app()?.textContent).toContain("Historical decision rows");
		expect(focused()?.dataset.operantTab).toBe("profiles");
	});

	it("plays the interleaving demo: lost update in warn, refusal in enforce", async () => {
		const view: DemoView = {
			view: "demo",
			demo: "interleaving",
			available: true,
			title: "Interleaving",
			url: "https://x.dev/interleaving-explorer",
			intro: ["Two agents."],
			receipt: null,
			sweep: null,
			small_print: null,
			initial: { content: "baseline content", version: 1 },
		};
		const { fromHost } = await boot();
		fromHost(toolResult(view));
		const click = (selector: string) =>
			document.querySelector<HTMLElement>(selector)?.click();
		const focused = () => document.activeElement as HTMLElement | null;
		// Default schedule is the lost-update one (A.r, B.r, B.w, A.w) in warn.
		click('[data-il-step="next"]');
		expect(app()?.textContent).toContain("Step 1 of 4");
		expect(focused()?.dataset.ilStep).toBe("next");
		click('[data-il-step="all"]');
		expect(app()?.textContent).toContain("Lost update.");
		expect(document.querySelectorAll(".il-receipt")).toHaveLength(1);
		click('[data-il-mode="enforce"]');
		expect(app()?.textContent).toContain("Step 0 of 4");
		expect(focused()?.dataset.ilMode).toBe("enforce");
		click('[data-il-step="all"]');
		expect(app()?.textContent).toContain("Honest rejection.");
		click('[data-il-schedule="AABB"]');
		expect(
			document
				.querySelector('[data-il-schedule="AABB"]')
				?.getAttribute("aria-pressed"),
		).toBe("true");
	});

	it("refuses a malformed interleaving payload instead of throwing", async () => {
		const { fromHost } = await boot();
		fromHost(
			toolResult({
				view: "demo",
				demo: "interleaving",
				available: true,
				title: "x",
			}),
		);
		expect(app()?.textContent).toContain("not a view this app knows");
	});

	it("plays the failure museum: match, verdict, next, summary", async () => {
		const exhibit = (n: number) => ({
			category: "Tools",
			title: `Exhibit ${n}`,
			failure: `Failure ${n}`,
			tempting: "t",
			wrong: "w",
			control: `Control ${n}: detail`,
			uncertain: "u",
		});
		const view: DemoView = {
			view: "demo",
			demo: "failure-museum",
			available: true,
			title: "Museum",
			url: "https://x.dev/agent-failure-museum",
			intro: ["Synthetic failures."],
			fixture_rule: null,
			exhibits: [exhibit(0), exhibit(1), exhibit(2)],
		};
		const { fromHost } = await boot();
		fromHost(toolResult(view));
		const click = (selector: string) =>
			document.querySelector<HTMLElement>(selector)?.click();
		const focused = () => document.activeElement as HTMLElement | null;
		click('[data-mu-choice="0"]');
		expect(app()?.textContent).toContain("Caught.");
		expect(focused()?.dataset.muNext).toBe("1");
		click("[data-mu-next]");
		click('[data-mu-choice="0"]'); // wrong for exhibit 1
		expect(app()?.textContent).toContain("Not this one.");
		click("[data-mu-next]");
		click('[data-mu-choice="2"]');
		click("[data-mu-next]");
		expect(app()?.textContent).toContain("You matched 2 of 3");
		expect(focused()?.dataset.muRestart).toBe("1");
	});

	describe("host request feedback", () => {
		/** Click Ask on a one-card gallery and return the ui/message request. */
		async function clickAsk(caps: Record<string, unknown> = { message: {} }) {
			const host = await boot(caps);
			host.fromHost(toolResult(galleryView([card("ink", null)])));
			document.querySelector<HTMLElement>("[data-ask]")?.click();
			const request = host.sent.find((m) => m.method === "ui/message");
			if (request?.id === undefined) throw new Error("no ui/message sent");
			return { ...host, request };
		}
		const noteText = () =>
			document.querySelector(".note-inline")?.textContent ?? "";

		it("confirms a sent question, since hosts may stage it in the chat box", async () => {
			const { request, fromHost } = await clickAsk();
			fromHost({ jsonrpc: "2.0", id: request.id, result: {} });
			await flush();
			expect(noteText()).toBe("Sent — check the chat box.");
		});

		it("says so when the host declines the question", async () => {
			const { request, fromHost } = await clickAsk();
			fromHost({ jsonrpc: "2.0", id: request.id, result: { isError: true } });
			await flush();
			expect(noteText()).toBe("The host declined to post the question.");
		});

		it("shows a JSON-RPC error from the host", async () => {
			const { request, fromHost } = await clickAsk();
			fromHost({
				jsonrpc: "2.0",
				id: request.id,
				error: { code: -32000, message: "not allowed" },
			});
			await flush();
			expect(noteText()).toBe("Couldn't ask in the chat: not allowed (-32000)");
		});

		it("says it is waiting on a slow host, then shows the late reply", async () => {
			const host = await boot({ message: {} });
			host.fromHost(toolResult(galleryView([card("ink", null)])));
			vi.useFakeTimers();
			try {
				document.querySelector<HTMLElement>("[data-ask]")?.click();
				await vi.advanceTimersByTimeAsync(10_001);
				expect(noteText()).toBe("Waiting for the host…");
				// A consent dialog or cold start can answer long after that.
				await vi.advanceTimersByTimeAsync(20_000);
				expect(noteText()).toBe("Waiting for the host…");
				const request = host.sent.find((m) => m.method === "ui/message");
				host.fromHost({ jsonrpc: "2.0", id: request?.id, result: {} });
				await vi.advanceTimersByTimeAsync(0);
				expect(noteText()).toBe("Sent — check the chat box.");
			} finally {
				vi.useRealTimers();
			}
		});

		it("clears the waiting note when a slow link opens successfully", async () => {
			const host = await boot({ openLinks: {} });
			host.fromHost(toolResult(galleryView([card("ink", null)])));
			vi.useFakeTimers();
			try {
				document.querySelector<HTMLElement>("[data-open-link]")?.click();
				await vi.advanceTimersByTimeAsync(10_001);
				expect(noteText()).toBe("Waiting for the host…");
				const request = host.sent.find((m) => m.method === "ui/open-link");
				host.fromHost({ jsonrpc: "2.0", id: request?.id, result: {} });
				await vi.advanceTimersByTimeAsync(0);
				expect(document.querySelector(".note-inline")).toBeNull();
			} finally {
				vi.useRealTimers();
			}
		});

		it("keeps each control's waiting note when another request on the card settles", async () => {
			const host = await boot({ message: {}, openLinks: {} });
			host.fromHost(toolResult(galleryView([card("ink", null)])));
			vi.useFakeTimers();
			try {
				document.querySelector<HTMLElement>("[data-ask]")?.click();
				document.querySelector<HTMLElement>("[data-open-link]")?.click();
				await vi.advanceTimersByTimeAsync(10_001);
				const texts = () =>
					[...document.querySelectorAll(".note-inline")].map(
						(n) => n.textContent,
					);
				expect(texts()).toEqual([
					"Waiting for the host…",
					"Waiting for the host…",
				]);
				const link = host.sent.find((m) => m.method === "ui/open-link");
				host.fromHost({ jsonrpc: "2.0", id: link?.id, result: {} });
				await vi.advanceTimersByTimeAsync(0);
				// The link's note is gone; Ask is still waiting and still says so.
				expect(texts()).toEqual(["Waiting for the host…"]);
				const askNote = document.querySelector(".note-inline");
				expect(askNote?.previousElementSibling?.matches("[data-ask]")).toBe(
					true,
				);
			} finally {
				vi.useRealTimers();
			}
		});

		it("tolerates a malformed host error", async () => {
			const { request, fromHost } = await clickAsk();
			fromHost({ jsonrpc: "2.0", id: request.id, error: { oops: true } });
			await flush();
			expect(noteText()).toBe(
				"Couldn't ask in the chat: the host returned an error",
			);
		});

		it("puts the note inside the timeline row it came from", async () => {
			const host = await boot({ message: {} });
			host.fromHost(
				toolResult({
					view: "timeline",
					title: "Project timeline",
					basis: "basis",
					generated_at: "t",
					count: 1,
					undated: [],
					months: [
						{
							month: "2026-08",
							events: [
								{
									date: "2026-08-21",
									slug: "mcp-trust",
									name: "mcp-trust",
									lifecycle: "active",
									status: null,
									stack: [],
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
						lifecycle: [],
					},
				}),
			);
			document.querySelector<HTMLElement>(".event [data-ask]")?.click();
			const request = host.sent.find((m) => m.method === "ui/message");
			host.fromHost({ jsonrpc: "2.0", id: request?.id, result: {} });
			await flush();
			const placed = document.querySelector(".note-inline");
			expect(placed?.closest(".event")).not.toBeNull();
			expect(placed?.previousElementSibling?.matches("[data-ask]")).toBe(true);
		});

		it("reports a declined repository link", async () => {
			const host = await boot({ openLinks: {} });
			host.fromHost(toolResult(galleryView([card("ink", null)])));
			document.querySelector<HTMLElement>("[data-open-link]")?.click();
			const request = host.sent.find((m) => m.method === "ui/open-link");
			host.fromHost({
				jsonrpc: "2.0",
				id: request?.id,
				result: { isError: true },
			});
			await flush();
			expect(noteText()).toBe("The host didn't open the link.");
		});
	});

	it("plays the reading map: pickers, swap and map clicks change the path, with no request to the host", async () => {
		const made = createReading(corpus).mapView(
			"writing/the-handoff",
			"notes/operant-benchmark",
		);
		if ("error" in made) throw new Error(made.error);
		const { sent, fromHost } = await boot();
		const before = sent.length;
		fromHost(toolResult(made));
		expect(app()?.querySelector("h1")?.textContent).toBe("Reading map");
		const from = document.getElementById("rm-from") as HTMLSelectElement;
		const to = document.getElementById("rm-to") as HTMLSelectElement;
		expect(from.value).toBe("writing/the-handoff");
		expect(to.value).toBe("notes/operant-benchmark");
		const steps = () => document.querySelectorAll(".rm-step").length;
		const initial = steps();
		expect(initial).toBeGreaterThan(0);

		// A picker change finds a new path in the page and keeps focus on the picker.
		// The announced paragraph stays the same element, or it would not be read out.
		const announced = document.querySelector('[role="status"][aria-live]');
		to.focus();
		to.value = "writing/auditing-the-auditor";
		to.dispatchEvent(new Event("change", { bubbles: true }));
		expect(document.getElementById("rm-to")).toBe(to);
		expect(document.activeElement).toBe(to);
		expect(document.querySelector(".rm-summary")).toBe(announced);
		expect(announced?.textContent).toMatch(/step/);

		// Swap exchanges the two pickers.
		document.querySelector<HTMLElement>("[data-rm-swap]")?.click();
		expect(from.value).toBe("writing/auditing-the-auditor");
		expect(to.value).toBe("writing/the-handoff");

		// Clicking a point on the map sets the end.
		const node = document.querySelector<SVGElement>(
			'[data-rm-node="writing/sermons-vs-instruments"]',
		);
		node?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		expect(to.value).toBe("writing/sermons-vs-instruments");

		// A lone piece gives a plain no-path.
		const lone = made.islands[0] ?? "";
		to.value = lone;
		to.dispatchEvent(new Event("change", { bubbles: true }));
		expect(document.querySelector(".rm-summary")?.textContent).toContain(
			"No path",
		);
		expect(document.querySelectorAll(".rm-step")).toHaveLength(0);

		// Hovering a point shows its title; leaving hides it. The map was
		// redrawn above, so look the elements up again.
		const hovered = document.querySelector<SVGElement>(
			'[data-rm-node="writing/sermons-vs-instruments"]',
		);
		const hover = document.getElementById("rm-hover");
		hovered?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		expect(hover?.getAttribute("visibility")).toBe("visible");
		expect(hover?.textContent).toBeTruthy();
		hovered?.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
		expect(hover?.getAttribute("visibility")).toBe("hidden");

		// Nothing went to the host but the handshake.
		expect(sent.slice(before)).toEqual([]);
	});

	it("refuses a malformed reading map payload", async () => {
		const { fromHost } = await boot();
		fromHost(toolResult({ view: "reading-map", points: "no" }));
		expect(app()?.textContent).toContain("not a view this app knows");
	});
});
