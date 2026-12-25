// End-to-end test of the actual Worker fetch handler driving the MCP protocol
// (stateless streamable HTTP, JSON responses). Verifies the transport wiring, the
// tools, the MCP App resources, and the resources against the baked corpus.

import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { corpus } from "../src/corpus";
import handler from "../src/index";
import { createReading } from "../src/reading";
import { standsAlone } from "./helpers";

const ENDPOINT = "http://localhost/mcp";
const HEADERS = {
	"Content-Type": "application/json",
	Accept: "application/json, text/event-stream",
};

type RpcResponse = {
	result?: {
		serverInfo?: { name?: string };
		tools?: Array<{
			name: string;
			description?: string;
			inputSchema: { properties?: Record<string, unknown> };
			annotations?: { readOnlyHint?: boolean };
			_meta?: Record<string, unknown>;
		}>;
		content?: Array<{ text: string }>;
		structuredContent?: Record<string, unknown>;
		contents?: Array<{
			uri: string;
			mimeType?: string;
			text?: string;
			_meta?: Record<string, unknown>;
		}>;
		resources?: Array<{ uri: string; mimeType?: string }>;
		prompts?: Array<{ name: string }>;
		messages?: Array<{ content: { text: string } }>;
	};
	error?: { code: number; message: string };
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function resultOf(response: RpcResponse): NonNullable<RpcResponse["result"]> {
	if (!response.result) throw new Error("Expected a JSON-RPC result");
	return response.result;
}

function textPayload(response: RpcResponse): Record<string, unknown> {
	const text = resultOf(response).content?.[0]?.text;
	if (!text) throw new Error("Expected a text result");
	const parsed: unknown = JSON.parse(text);
	if (!isRecord(parsed)) throw new Error("Expected an object text result");
	return parsed;
}

async function rpc(
	body: unknown,
): Promise<{ status: number; json: RpcResponse }> {
	const res = await handler.fetch(
		new Request(ENDPOINT, {
			method: "POST",
			headers: HEADERS,
			body: JSON.stringify(body),
		}),
	);
	const text = await res.text();
	const parsed: unknown = text ? JSON.parse(text) : null;
	if (!isRecord(parsed)) throw new Error("Expected a JSON-RPC response object");
	return { status: res.status, json: parsed as RpcResponse };
}

const init = () =>
	rpc({
		jsonrpc: "2.0",
		id: 1,
		method: "initialize",
		params: {
			protocolVersion: "2025-06-18",
			capabilities: {},
			clientInfo: { name: "test", version: "1" },
		},
	});

describe("MCP server over the Worker fetch handler", () => {
	it("documents every registered input in the README tool table", async () => {
		const { json } = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
		const rows = readFileSync("README.md", "utf8").split("\n");
		const missing: string[] = [];
		for (const tool of resultOf(json).tools ?? []) {
			const row = rows.find((line) => line.startsWith(`| \`${tool.name}\` |`));
			expect(row, tool.name).toBeDefined();
			for (const key of Object.keys(tool.inputSchema.properties ?? {})) {
				if (!row?.includes(`\`${key}\``)) missing.push(`${tool.name}.${key}`);
			}
		}
		expect(missing).toEqual([]);
	});
	it("advertises the OPERANT unavailable response key", async () => {
		const { json } = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
		const tool = resultOf(json).tools?.find(
			(t) => t.name === "get_operant_results",
		);
		expect(tool?.description).toContain("available=false");
	});
	it("rejects non-/mcp paths with 404", async () => {
		const res = await handler.fetch(
			new Request("http://localhost/", { method: "GET" }),
		);
		expect(res.status).toBe(404);
	});

	it("answers CORS preflight", async () => {
		const res = await handler.fetch(
			new Request(ENDPOINT, { method: "OPTIONS" }),
		);
		expect(res.status).toBe(204);
		expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
	});

	it("rejects unsupported MCP methods without opening a stream", async () => {
		const res = await handler.fetch(
			new Request(ENDPOINT, {
				method: "GET",
				headers: { Accept: "text/event-stream" },
			}),
		);
		const json = (await res.json()) as { error?: string };

		expect(res.status).toBe(405);
		expect(res.headers.get("Allow")).toBe("POST, OPTIONS");
		expect(json.error).toBe("Method not allowed");
	});

	it("initializes and reports server info", async () => {
		const { status, json } = await init();
		expect(status).toBe(200);
		expect(resultOf(json).serverInfo?.name).toBe("saagarpatel-portfolio");
	});

	it("lists the 14 read-only tools", async () => {
		const { json } = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
		const tools = json.result?.tools ?? [];
		const names = tools.map((t) => t.name).sort();
		expect(names).toEqual([
			"find_reading_path",
			"get_document",
			"get_operant_results",
			"get_profile",
			"get_repo_profile",
			"list_corpus",
			"list_projects",
			"list_repo_profiles",
			"play_demo",
			"search",
			"show_operant_results",
			"show_project_gallery",
			"show_project_timeline",
			"show_reading_map",
		]);
		expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
	});

	it("links the show_* tools to their ui:// app resources", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 40,
			method: "tools/list",
		});
		const byName = new Map((json.result?.tools ?? []).map((t) => [t.name, t]));
		for (const [name, uri] of [
			["show_project_gallery", "ui://portfolio/project-gallery.html"],
			["show_project_timeline", "ui://portfolio/project-timeline.html"],
			["show_operant_results", "ui://portfolio/operant-results.html"],
			["play_demo", "ui://portfolio/demos.html"],
			["show_reading_map", "ui://portfolio/reading-map.html"],
		] as const) {
			const meta = byName.get(name)?._meta;
			expect(meta?.ui).toEqual({ resourceUri: uri });
			expect(meta?.["ui/resourceUri"]).toBe(uri);
		}
		// The data tools stay plain: no app metadata on them.
		expect(byName.get("list_projects")?._meta).toBeUndefined();
	});

	it("serves each app as self-contained MCP App HTML", async () => {
		const listed = await rpc({
			jsonrpc: "2.0",
			id: 41,
			method: "resources/list",
		});
		const apps = (resultOf(listed.json).resources ?? []).filter((r) =>
			r.uri.startsWith("ui://"),
		);
		expect(apps.map((r) => r.uri).sort()).toEqual([
			"ui://portfolio/demos.html",
			"ui://portfolio/operant-results.html",
			"ui://portfolio/project-gallery.html",
			"ui://portfolio/project-timeline.html",
			"ui://portfolio/reading-map.html",
		]);
		expect(apps.every((r) => r.mimeType === "text/html;profile=mcp-app")).toBe(
			true,
		);

		for (const app of apps) {
			const { json } = await rpc({
				jsonrpc: "2.0",
				id: 42,
				method: "resources/read",
				params: { uri: app.uri },
			});
			const content = resultOf(json).contents?.[0];
			expect(content?.mimeType).toBe("text/html;profile=mcp-app");
			expect(content?._meta).toEqual({ ui: { prefersBorder: true } });
			const html = content?.text ?? "";
			expect(html).toMatch(/^<!doctype html>/);
			expect(html).toContain("ui/initialize");
			// Self-contained: nothing loaded from another origin.
			expect(html).not.toMatch(/<(script|link|img)[^>]+(src|href)=/i);
			expect(html).not.toMatch(/https?:\/\/(?!github\.com)/);
		}
	});

	it("opens the OPERANT view on the requested tab with the demo scenarios", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 44,
			method: "tools/call",
			params: { name: "show_operant_results", arguments: { section: "demo" } },
		});
		const view = resultOf(json).structuredContent;
		expect(view).toMatchObject({
			view: "operant",
			available: true,
			section: "demo",
		});
		const demo = view?.demo as { scenarios?: unknown[] } | undefined;
		expect(demo?.scenarios?.length).toBeGreaterThan(0);
	});

	it("plays both demos from the corpus", async () => {
		for (const [demo, key] of [
			["interleaving", "intro"],
			["failure-museum", "exhibits"],
		] as const) {
			const { json } = await rpc({
				jsonrpc: "2.0",
				id: 45,
				method: "tools/call",
				params: { name: "play_demo", arguments: { demo } },
			});
			const view = resultOf(json).structuredContent;
			expect(view).toMatchObject({ view: "demo", demo, available: true });
			expect(Array.isArray(view?.[key])).toBe(true);
		}
	});

	it("returns the gallery and timeline as structuredContent and JSON text", async () => {
		for (const [name, view] of [
			["show_project_gallery", "gallery"],
			["show_project_timeline", "timeline"],
			["show_operant_results", "operant"],
			["play_demo", "demo"],
			["show_reading_map", "reading-map"],
		] as const) {
			const { json } = await rpc({
				jsonrpc: "2.0",
				id: 43,
				method: "tools/call",
				params: { name, arguments: {} },
			});
			const structured = resultOf(json).structuredContent;
			expect(structured?.view).toBe(view);
			// The plain-data fallback is the same object.
			expect(textPayload(json)).toEqual(structured);
		}
	});

	it("finds a reading path with direction, sentence and address on every step", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 46,
			method: "tools/call",
			params: {
				name: "find_reading_path",
				arguments: {
					from: "notes/calibration-receipt",
					to: "notes/operant-benchmark",
				},
			},
		});
		expect(json.result).not.toHaveProperty("isError", true);
		const out = textPayload(json) as {
			found: boolean;
			length: number;
			note: string;
			steps: Array<Record<string, unknown>>;
		};
		expect(out.found).toBe(true);
		expect(out.steps).toHaveLength(out.length);
		expect(out.note).toContain("Adjacent reading");
		for (const step of out.steps) {
			expect(["forward", "backward"]).toContain(step.direction);
			expect(step.sentence).toEqual(expect.any(String));
			expect(step.from).toMatchObject({
				url: expect.stringMatching(/^https:\/\//),
			});
		}
	});

	it("answers a plain no path, and helps on unknown ids", async () => {
		const call = (args: Record<string, string>) =>
			rpc({
				jsonrpc: "2.0",
				id: 47,
				method: "tools/call",
				params: { name: "find_reading_path", arguments: args },
			});
		const lone = standsAlone(createReading(corpus));
		const none = await call({ from: lone, to: "writing/the-handoff" });
		expect(none.json.result).not.toHaveProperty("isError", true);
		expect(textPayload(none.json)).toMatchObject({ found: false });
		expect(String(textPayload(none.json).message)).toMatch(/^No path/);

		const unknown = await call({ from: "writing/the-handof", to: "notes/x" });
		expect(unknown.json.result).toHaveProperty("isError", true);
		expect(String(textPayload(unknown.json).error)).toContain("list_corpus");
		const excluded = await call({
			from: "book/colophon",
			to: "writing/the-handoff",
		});
		expect(excluded.json.result).toHaveProperty("isError", true);
		expect(String(textPayload(excluded.json).error)).toContain(
			"not part of the reading map",
		);
		const same = await call({
			from: "writing/the-handoff",
			to: "writing/the-handoff",
		});
		expect(same.json.result).toHaveProperty("isError", true);
	});

	it("opens the reading map on a given pair, and errors on an unknown id", async () => {
		const call = (args: Record<string, string>) =>
			rpc({
				jsonrpc: "2.0",
				id: 48,
				method: "tools/call",
				params: { name: "show_reading_map", arguments: args },
			});
		const ok = await call({
			from: "writing/the-handoff",
			to: "notes/operator-os",
		});
		expect(resultOf(ok.json).structuredContent).toMatchObject({
			view: "reading-map",
			from: "writing/the-handoff",
			to: "notes/operator-os",
		});
		const bad = await call({ from: "writing/nope" });
		expect(bad.json.result).toHaveProperty("isError", true);
	});

	it("calls list_corpus and returns documents", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 3,
			method: "tools/call",
			params: { name: "list_corpus", arguments: {} },
		});
		const payload = textPayload(json);
		expect(payload.count).toBeGreaterThan(0);
		expect(Array.isArray(payload.documents)).toBe(true);
		if (!Array.isArray(payload.documents))
			throw new Error("Expected documents");
		expect(payload.documents[0]).toHaveProperty("id");
	});

	it("marks missing documents and repo profiles as tool errors", async () => {
		for (const [name, args] of [
			["get_document", { id: "__proto__" }],
			["get_repo_profile", { repoId: "__proto__" }],
		] as const) {
			const { json } = await rpc({
				jsonrpc: "2.0",
				id: 31,
				method: "tools/call",
				params: { name, arguments: args },
			});
			expect(json.result).toHaveProperty("isError", true);
		}
	});

	it("returns a protocol error for a missing resource", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 32,
			method: "resources/read",
			params: { uri: "portfolio://essays/__proto__" },
		});
		expect(json.error?.code).toBe(-32603);
	});

	it("logs unexpected Worker failures and returns a CORS JSON-RPC error", async () => {
		const error = new Error("request URL unavailable");
		const request = new Proxy(new Request(ENDPOINT), {
			get(target, property, receiver) {
				if (property === "url") throw error;
				return Reflect.get(target, property, receiver);
			},
		});
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const response = await handler.fetch(request);
			const body = (await response.json()) as RpcResponse;
			expect(response.status).toBe(500);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
			expect(body.error?.code).toBe(-32603);
			expect(log).toHaveBeenCalledWith("MCP Worker request failed:", error);
		} finally {
			log.mockRestore();
		}
	});

	it("calls search and returns ranked hits with snippets", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 4,
			method: "tools/call",
			params: { name: "search", arguments: { query: "verification" } },
		});
		const payload = textPayload(json);
		expect(Array.isArray(payload.results)).toBe(true);
		if (!Array.isArray(payload.results))
			throw new Error("Expected search results");
		expect(payload.results.length).toBeGreaterThan(0);
		expect(payload.results[0]).toHaveProperty("snippet");
	});

	it("lists resources", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 5,
			method: "resources/list",
		});
		expect(Array.isArray(resultOf(json).resources)).toBe(true);
	});

	it("calls get_operant_results and reports availability", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 6,
			method: "tools/call",
			params: { name: "get_operant_results", arguments: {} },
		});
		const payload = textPayload(json);
		expect(payload).toHaveProperty("available");
	});

	it("calls list_repo_profiles and get_repo_profile", async () => {
		const listed = await rpc({
			jsonrpc: "2.0",
			id: 10,
			method: "tools/call",
			params: { name: "list_repo_profiles", arguments: {} },
		});
		const listPayload = textPayload(listed.json);
		expect(listPayload).toHaveProperty("available");

		const profiles = listPayload.profiles;
		const firstProfile = Array.isArray(profiles) ? profiles[0] : undefined;
		const repoId =
			isRecord(firstProfile) && typeof firstProfile.repo_id === "string"
				? firstProfile.repo_id
				: "githubrepoauditor";
		const fetched = await rpc({
			jsonrpc: "2.0",
			id: 11,
			method: "tools/call",
			params: { name: "get_repo_profile", arguments: { repoId } },
		});
		const profilePayload = textPayload(fetched.json);
		expect(profilePayload.repo_id ?? profilePayload.error).toBeTruthy();
	});

	it("lists the two prompts", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 7,
			method: "prompts/list",
		});
		const names = (resultOf(json).prompts ?? []).map((p) => p.name).sort();
		expect(names).toEqual(["introduce_saagar", "summarize_writing_on"]);
	});

	it("gets the introduce_saagar prompt", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 8,
			method: "prompts/get",
			params: { name: "introduce_saagar", arguments: {} },
		});
		expect(resultOf(json).messages?.[0]?.content.text).toContain(
			"Saagar Patel",
		);
	});

	it("gets the summarize_writing_on prompt with a topic argument", async () => {
		const { json } = await rpc({
			jsonrpc: "2.0",
			id: 9,
			method: "prompts/get",
			params: {
				name: "summarize_writing_on",
				arguments: { topic: "verification" },
			},
		});
		expect(resultOf(json).messages?.[0]?.content.text.toLowerCase()).toContain(
			"verification",
		);
	});
});
