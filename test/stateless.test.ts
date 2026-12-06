import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
	copyFile,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, URL } from "node:url";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
} from "vitest";
import fixture from "../stateless/fixture.json";

const scripts = fileURLToPath(new URL("../stateless/", import.meta.url));
const version = "2026-07-28";
const runId = "current-run";
const clientInfoKey = "io.modelcontextprotocol/clientInfo";
const encodedFixtureName = `=?base64?${Buffer.from("fixture_ping").toString("base64")}?=`;
const serverInfo = {
	"io.modelcontextprotocol/serverInfo": {
		name: "portfolio-mcp-stateless-fixture",
		version: "0.1.0",
	},
};
const meta = {
	"io.modelcontextprotocol/protocolVersion": version,
	"io.modelcontextprotocol/clientCapabilities": {},
};

function rpc(method: string, params: Record<string, unknown> = {}) {
	return { jsonrpc: "2.0", id: 1, method, params: { _meta: meta, ...params } };
}

function post(
	url: string,
	body: {
		jsonrpc: string;
		id?: unknown;
		method: string;
		params: Record<string, unknown>;
	},
	overrides: Record<string, string | undefined> = {},
) {
	const headers = new Headers({
		Accept: "application/json, text/event-stream",
		"Content-Type": "application/json",
		"MCP-Protocol-Version": version,
		"Mcp-Method": body.method,
	});
	if (body.method === "tools/call" && typeof body.params.name === "string") {
		headers.set("Mcp-Name", body.params.name);
	}
	for (const [name, value] of Object.entries(overrides)) {
		if (value === undefined) headers.delete(name);
		else headers.set(name, value);
	}
	return fetch(url, {
		method: "POST",
		headers,
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(2_000),
	});
}

function run(script: string, ...args: string[]) {
	const result = spawnSync(process.execPath, [join(scripts, script), ...args], {
		encoding: "utf8",
		timeout: 2_500,
	});
	if (result.error) throw result.error;
	return result;
}

async function start(log: string, ...args: string[]) {
	const child = spawn(
		process.execPath,
		[
			join(scripts, "server.mjs"),
			"--port",
			"0",
			"--log",
			log,
			"--run-id",
			runId,
			...args,
		],
		{ stdio: ["ignore", "pipe", "pipe"] },
	);
	const closed = once(child, "close");
	let errors = "";
	child.stderr.setEncoding("utf8").on("data", (data: string) => {
		errors += data;
	});
	const lines = createInterface({ input: child.stdout });
	const stop = async () => {
		child.kill();
		await closed;
	};
	try {
		const line = await Promise.race([
			once(lines, "line", { signal: AbortSignal.timeout(2_000) }).then(
				([line]) => (typeof line === "string" ? line : undefined),
			),
			closed.then(() => {
				throw new Error(`Fixture server exited before listening\n${errors}`);
			}),
		]);
		const port = /^listening (\d+)$/.exec(line ?? "")?.[1];
		if (!port) throw new Error(`Unexpected fixture server startup: ${line}`);
		return { url: `http://127.0.0.1:${port}/mcp`, stop };
	} catch (error) {
		await stop();
		throw error;
	} finally {
		lines.close();
	}
}

async function errorCode(response: Response, status: number, code: number) {
	expect(response.status).toBe(status);
	expect(response.headers.get("Content-Type")).toBe("application/json");
	const body = await response.json();
	expect(body).toMatchObject({ jsonrpc: "2.0", error: { code } });
	return body;
}

async function logEntries(log: string) {
	return (await readFile(log, "utf8"))
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line));
}

describe("stateless fixture HTTP", () => {
	let directory: string;
	let log: string;
	let server: Awaited<ReturnType<typeof start>> | undefined;
	const url = () => {
		if (!server) throw new Error("Fixture server is unavailable");
		return server.url;
	};

	beforeAll(async () => {
		directory = await mkdtemp(join(tmpdir(), "stateless-http-"));
		log = join(directory, "server.jsonl");
		server = await start(log);
	});
	afterAll(async () => {
		await server?.stop();
		if (directory) await rm(directory, { recursive: true, force: true });
	});

	it("echoes the run ID in response headers, tool output, and every log line", async () => {
		const runLog = join(directory, "run.jsonl");
		const fixtureServer = await start(runLog, "--run-id", runId);
		try {
			const call = await post(
				fixtureServer.url,
				rpc("tools/call", {
					name: "fixture_ping",
					_meta: { ...meta, [clientInfoKey]: { name: "cursor" } },
				}),
				{ "User-Agent": "Cursor/1.0" },
			);
			expect(call.headers.get("X-Fixture-Run-Id")).toBe(runId);
			expect(await call.json()).toMatchObject({
				result: { structuredContent: { ...fixture, runId } },
			});
			const rejected = await post(fixtureServer.url, rpc("initialize"));
			expect(rejected.headers.get("X-Fixture-Run-Id")).toBe(runId);
			expect(await logEntries(runLog)).toMatchObject([
				{
					runId,
					clientInfo: { name: "cursor" },
					headers: { "User-Agent": "Cursor/1.0" },
				},
				{ runId, status: 400 },
			]);
		} finally {
			await fixtureServer.stop();
		}
	});

	it("discovers, lists, and calls the fixture through the scripted client", async () => {
		const client = run("client.mjs", "--url", url());
		expect(client.status, client.stderr).toBe(0);
		const payload = { ...fixture, runId };
		expect(JSON.parse(client.stdout)).toEqual(payload);
		const entries = await logEntries(log);
		expect(entries.map((entry) => entry.rpcMethod)).toEqual([
			"server/discover",
			"tools/list",
			"tools/call",
		]);
		for (const entry of entries) {
			expect(entry.headers.Accept).toBe("application/json, text/event-stream");
		}
		expect(entries[2]).toMatchObject({
			method: "POST",
			metaPresent: true,
			metaComplete: true,
			protocolVersion: version,
			clientInfo: { name: "portfolio-mcp-stateless-client", version: "0.1.0" },
			headers: {
				"MCP-Protocol-Version": version,
				"Mcp-Method": "tools/call",
				"Mcp-Name": "fixture_ping",
				"Mcp-Session-Id": false,
			},
			status: 200,
		});
		expect(entries[2].result).toEqual({
			resultType: "complete",
			structuredContent: payload,
			content: [{ type: "text", text: JSON.stringify(payload) }],
			isError: false,
			_meta: serverInfo,
		});
	});

	it("returns the discovery contract and an argument-free tool schema", async () => {
		const discovery = await post(url(), rpc("server/discover"));
		expect(discovery.status).toBe(200);
		expect(discovery.headers.get("Content-Type")).toBe("application/json");
		expect(await discovery.json()).toEqual({
			jsonrpc: "2.0",
			id: 1,
			result: {
				resultType: "complete",
				supportedVersions: [version],
				capabilities: { tools: {} },
				_meta: serverInfo,
				ttlMs: 3_600_000,
				cacheScope: "public",
			},
		});
		const listing = await post(url(), rpc("tools/list"));
		expect(listing.status).toBe(200);
		expect(await listing.json()).toMatchObject({
			result: {
				resultType: "complete",
				tools: [
					{
						name: "fixture_ping",
						description: expect.any(String),
						inputSchema: { type: "object", additionalProperties: false },
					},
				],
				ttlMs: 3_600_000,
				cacheScope: "public",
				_meta: serverInfo,
			},
		});
		await errorCode(
			await post(
				url(),
				rpc("tools/call", { name: "fixture_ping", arguments: { extra: 1 } }),
			),
			400,
			-32602,
		);
	});

	it("validates metadata, the protocol header, and version support", async () => {
		await errorCode(
			await post(url(), rpc("tools/list", { _meta: undefined })),
			400,
			-32602,
		);
		await errorCode(
			await post(
				url(),
				rpc("tools/list", {
					_meta: { ...meta, "io.modelcontextprotocol/clientCapabilities": [] },
				}),
			),
			400,
			-32602,
		);
		const requested = "2025-06-18";
		await errorCode(
			await post(url(), rpc("tools/list"), {
				"MCP-Protocol-Version": requested,
			}),
			400,
			-32020,
		);
		await errorCode(
			await post(url(), rpc("tools/list"), {
				"MCP-Protocol-Version": undefined,
			}),
			400,
			-32020,
		);
		const unsupported = await errorCode(
			await post(
				url(),
				rpc("tools/list", {
					_meta: {
						...meta,
						"io.modelcontextprotocol/protocolVersion": requested,
					},
				}),
				{ "MCP-Protocol-Version": requested },
			),
			400,
			-32022,
		);
		expect(unsupported).toMatchObject({
			error: { data: { supported: [version], requested } },
		});
	});

	it.each([
		["missing", undefined],
		["mismatched", "tools/call"],
	])(
		"rejects a %s Mcp-Method on requests and notifications",
		async (_, value) => {
			const headers = { "Mcp-Method": value };
			await errorCode(
				await post(url(), rpc("tools/list"), headers),
				400,
				-32020,
			);
			await errorCode(
				await post(
					url(),
					{ ...rpc("notifications/test"), id: undefined },
					headers,
				),
				400,
				-32020,
			);
		},
	);

	it.each([
		["missing", undefined],
		["mismatched", "other_tool"],
		["malformed", "fixture%ZZping"],
		["percent-encoded", "fixture%5Fping"],
		["incorrectly padded Base64", encodedFixtureName.replace("?=", "=?=")],
	])("rejects a %s Mcp-Name for tools/call", async (_, value) => {
		await errorCode(
			await post(url(), rpc("tools/call", { name: "fixture_ping" }), {
				"Mcp-Name": value,
			}),
			400,
			-32020,
		);
	});

	it.each(["fixture_ping", encodedFixtureName])(
		"accepts the matching Mcp-Name %s",
		async (name) => {
			const response = await post(
				url(),
				rpc("tools/call", { name: "fixture_ping" }),
				{
					"Mcp-Name": name,
				},
			);
			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({
				result: { structuredContent: { ...fixture, runId } },
			});
		},
	);

	it("returns a JSON-RPC error as soon as a streaming body exceeds 64 KiB", async () => {
		const request = httpRequest(url(), {
			method: "POST",
			headers: { "Transfer-Encoding": "chunked" },
			signal: AbortSignal.timeout(2_000),
		});
		try {
			const reply = once(request, "response");
			request.write(Buffer.alloc(64 * 1024, 0x20));
			request.write(" ");
			const [response] = await reply;
			const chunks = [];
			for await (const chunk of response) chunks.push(chunk);
			expect(response.statusCode).toBe(413);
			expect(response.headers["content-type"]).toBe("application/json");
			expect(response.headers.connection).toBe("close");
			expect(JSON.parse(Buffer.concat(chunks).toString("utf8"))).toMatchObject({
				jsonrpc: "2.0",
				id: null,
				error: { code: -32600 },
			});
		} finally {
			request.destroy();
		}
	});

	it.each([null, 1.5])("rejects the invalid request id %s", async (id) => {
		const reply = await errorCode(
			await post(url(), { ...rpc("tools/list"), id }),
			400,
			-32600,
		);
		expect(reply).toMatchObject({ id: null });
	});

	it("rejects and records a legacy initialize without logging credential headers", async () => {
		const reply = await errorCode(
			await post(
				url(),
				rpc("initialize", { _meta: undefined, protocolVersion: "2025-06-18" }),
				{
					Authorization: "Bearer private-token",
					Cookie: "private-cookie",
				},
			),
			400,
			-32022,
		);
		expect(reply).toMatchObject({ error: { data: { supported: [version] } } });
		const last = (await logEntries(log)).at(-1);
		expect(last).toMatchObject({
			rpcMethod: "initialize",
			metaPresent: false,
			metaComplete: false,
			status: 400,
			errorCode: -32022,
		});
		expect(JSON.stringify(last)).not.toMatch(/private-token|private-cookie/);
	});

	it("rejects a session header by default and ignores it when allowed", async () => {
		const header = { "Mcp-Session-Id": "private-session-id" };
		await errorCode(await post(url(), rpc("tools/list"), header), 400, -32602);
		const last = (await logEntries(log)).at(-1);
		expect(last).toMatchObject({ headers: { "Mcp-Session-Id": true } });
		expect(JSON.stringify(last)).not.toContain(header["Mcp-Session-Id"]);
		const allowed = await start(
			join(directory, "allowed.jsonl"),
			"--allow-session-header",
		);
		try {
			const reply = await post(allowed.url, rpc("tools/list"), header);
			expect(reply.status).toBe(200);
			expect(reply.headers.has("Mcp-Session-Id")).toBe(false);
		} finally {
			await allowed.stop();
		}
	});

	it("rejects other HTTP methods, unknown RPC methods, and invalid Origins", async () => {
		for (const method of ["GET", "DELETE"]) {
			expect(
				(await fetch(url(), { method, signal: AbortSignal.timeout(2_000) }))
					.status,
			).toBe(405);
		}
		await errorCode(await post(url(), rpc("unknown")), 404, -32601);
		const request = rpc("tools/list");
		expect((await post(url(), request, { Origin: "null" })).status).toBe(403);
		expect(
			(await post(url(), request, { Origin: new URL(url()).origin })).status,
		).toBe(200);
	});

	it("acknowledges valid notifications without a response body", async () => {
		const response = await post(url(), {
			...rpc("notifications/test"),
			id: undefined,
		});
		expect(response.status).toBe(202);
		expect(await response.text()).toBe("");
	});
});

describe("stateless host reports", () => {
	let directory: string;
	const hosts = ["claude-code", "codex", "cursor", "antigravity"];
	const accept = "application/json, text/event-stream";
	const serverEntry = {
		runId,
		rpcMethod: "tools/call",
		headers: { Accept: accept, "Mcp-Name": "fixture_ping" },
		status: 200,
		result: { isError: false, structuredContent: fixture },
	};
	const callEntry = (name: string) => ({
		...serverEntry,
		clientInfo: { name },
	});
	const discoveryEntry = (name: string, method = "server/discover") => ({
		runId,
		rpcMethod: method,
		headers: { Accept: accept },
		status: 200,
		clientInfo: { name },
	});
	const writeEvidence = async (entries: object[], stdoutRunId = runId) => {
		const stdout = join(directory, "stdout.txt");
		const log = join(directory, "server.jsonl");
		await writeFile(
			stdout,
			`<<<RESULT\n${JSON.stringify({ ...fixture, runId: stdoutRunId })}\nRESULT>>>\n`,
		);
		await writeFile(
			log,
			entries.map((entry) => JSON.stringify(entry)).join("\n"),
		);
		return [stdout, log] as const;
	};
	const collect = (host: string, stdout: string, log: string) =>
		run(
			"hosts/collect.mjs",
			"--host",
			host,
			"--stdout",
			stdout,
			"--log",
			log,
			"--run-dir",
			directory,
		);
	const writeReport = (
		host: string,
		overrides: object = {},
		runDir = directory,
	) =>
		writeFile(
			join(runDir, `${host}.json`),
			JSON.stringify({
				host,
				runId,
				connected: true,
				returned: fixture,
				server_log: [discoveryEntry(host), callEntry(host)],
				error: null,
				...overrides,
			}),
		);
	const diff = () => run("diff.mjs", "--run-dir", directory);
	const readNote = () => readFile(join(directory, "NOTE.md"), "utf8");

	beforeEach(async () => {
		directory = await mkdtemp(join(tmpdir(), "stateless-reports-"));
		await writeFile(join(directory, "run.json"), JSON.stringify({ runId }));
	});
	afterEach(async () => {
		if (directory) await rm(directory, { recursive: true, force: true });
	});

	it.each([
		[
			"stale pair",
			"previous-run",
			"previous-run",
			"previous-run",
			"server log",
		],
		["mixed log", runId, runId, "previous-run", "server log"],
		["stale stdout", "previous-run", runId, runId, "stdout"],
	])(
		"rejects Cursor evidence from a previous run (%s)",
		async (_, stdoutId, discoveryId, callId, source) => {
			const paths = await writeEvidence(
				[
					{ ...discoveryEntry("cursor"), runId: discoveryId },
					{ ...callEntry("cursor"), runId: callId },
				],
				stdoutId,
			);
			const result = collect("cursor", ...paths);
			expect(result.status).toBe(1);
			expect(result.stderr).toContain(`${source} belongs to a different run`);
			await expect(
				readFile(join(directory, "cursor.json")),
			).rejects.toMatchObject({ code: "ENOENT" });
		},
	);

	it.each([
		["bare call", [callEntry("cursor")]],
		[
			"discovery after the call",
			[callEntry("cursor"), discoveryEntry("cursor")],
		],
		["missing clientInfo", [discoveryEntry("cursor"), serverEntry]],
		["wrong clientInfo", [discoveryEntry("codex"), callEntry("codex")]],
		[
			"curl",
			[
				discoveryEntry("cursor"),
				{
					...callEntry("cursor"),
					headers: { ...serverEntry.headers, "User-Agent": "curl/8.7.1" },
				},
			],
		],
	])(
		"rejects fixture success without native MCP evidence (%s)",
		async (_, entries) => {
			const result = collect("cursor", ...(await writeEvidence(entries)));
			expect(result.status, result.stderr).toBe(0);
			expect(
				JSON.parse(await readFile(join(directory, "cursor.json"), "utf8")),
			).toMatchObject({
				connected: false,
				error: expect.stringContaining("native MCP evidence"),
			});
			await writeReport("cursor", { server_log: entries });
			const comparison = diff();
			expect(comparison.stdout).toContain(
				"cursor: could-not-connect: Missing native MCP evidence",
			);
		},
	);

	it.each([
		["missing", null, "tools/call"],
		["JSON only", "application/json", "tools/call"],
		["JSON only on discovery", "application/json", "server/discover"],
	])("reports non-compliant Accept (%s)", async (_, header, method) => {
		const entries = [discoveryEntry("cursor"), callEntry("cursor")].map(
			(entry) =>
				entry.rpcMethod === method
					? { ...entry, headers: { ...entry.headers, Accept: header } }
					: entry,
		);
		const result = collect("cursor", ...(await writeEvidence(entries)));
		expect(result.status, result.stderr).toBe(0);
		expect(
			JSON.parse(await readFile(join(directory, "cursor.json"), "utf8")),
		).toMatchObject({
			connected: false,
			error: expect.stringContaining("Non-compliant Accept"),
		});
		await writeReport("cursor", { server_log: entries });
		const comparison = diff();
		expect(comparison.stdout).toContain(
			"cursor: could-not-connect: Non-compliant Accept",
		);
	});

	it("generates isolated host configs and collects the marked host object with its log", async () => {
		const port = "12345";
		const url = `http://127.0.0.1:${port}/mcp`;
		const configs = join(directory, "configs");
		const generated = run(
			"hosts/make-configs.mjs",
			"--port",
			port,
			"--out",
			configs,
		);
		expect(generated.status, generated.stderr).toBe(0);
		for (const file of [
			"claude-code/mcp.json",
			"codex/fixture.toml",
			"cursor/.cursor/mcp.json",
			"antigravity/mcp_config.json",
		]) {
			expect(await readFile(join(configs, file), "utf8")).toContain(url);
		}
		const stdout = join(directory, "stdout.txt");
		const log = join(directory, "server.jsonl");
		const returned = { ...fixture, answer: 7 };
		const encodedEntry = {
			...callEntry("codex"),
			headers: {
				Accept: "text/event-stream, Application/JSON",
				"Mcp-Name": encodedFixtureName,
				"User-Agent": "codex-cli/1.0",
			},
		};
		const entries = [discoveryEntry("codex", "tools/list"), encodedEntry];
		await writeFile(
			stdout,
			`<<<RESULT\n${JSON.stringify({ ...returned, runId })}\nRESULT>>>\n`,
		);
		await writeFile(
			log,
			entries.map((entry) => JSON.stringify(entry)).join("\n"),
		);
		const report = collect("codex", stdout, log);
		expect(report.status, report.stderr).toBe(0);
		expect(
			JSON.parse(await readFile(join(directory, "codex.json"), "utf8")),
		).toEqual({
			host: "codex",
			runId,
			connected: true,
			clientInfoName: "codex",
			returned,
			server_log: entries,
			error: null,
		});
	});

	it("names the missing host and rejects a matching report copied from a previous run", async () => {
		for (const host of hosts.slice(0, -1)) await writeReport(host);
		const previous = join(directory, "previous");
		await mkdir(previous);
		const previousId = "previous-run";
		await writeFile(
			join(previous, "run.json"),
			JSON.stringify({ runId: previousId }),
		);
		await writeReport("antigravity", { runId: previousId }, previous);

		const missing = diff();
		expect(missing.status, missing.stderr).toBe(1);
		expect(await readNote()).toContain(
			"- antigravity: could-not-connect: No result file",
		);

		await copyFile(
			join(previous, "antigravity.json"),
			join(directory, "antigravity.json"),
		);
		const stale = diff();
		expect(stale.status, stale.stderr).toBe(1);
		expect(await readNote()).toContain(
			"- antigravity: could-not-connect: Result file belongs to a different run",
		);
	});

	it.each(["observed-2026-12-06", "observed-2026-12-06-strict"])(
		"replays %s and reproduces its committed note and diff output",
		async (archive) => {
			const source = join(scripts, archive);
			for (const file of ["run.json", ...hosts.map((host) => `${host}.json`)]) {
				await copyFile(join(source, file), join(directory, file));
			}
			const replay = diff();
			expect(replay.status, replay.stderr).toBe(1);
			expect(await readFile(join(directory, "NOTE.md"))).toEqual(
				await readFile(join(source, "NOTE.md")),
			);
			expect(`${replay.stdout}diff-exit=${replay.status}\n`).toBe(
				await readFile(join(source, "diff.txt"), "utf8"),
			);
		},
	);

	it("exits zero only when all hosts match and notes refused or legacy hosts", async () => {
		for (const host of hosts) await writeReport(host);
		const match = diff();
		expect(match.status, match.stderr).toBe(0);
		expect(match.stdout.match(/: match /g)).toHaveLength(4);

		await writeReport("cursor", {
			returned: { ...fixture, items: ["alpha", "gamma", "beta"] },
		});
		await writeReport("codex", { returned: { ...fixture, answer: 7 } });
		const mismatch = diff();
		expect(mismatch.status, mismatch.stderr).toBe(1);
		const note = await readNote();
		for (const line of [
			'cursor: mismatch: $["items"][1] expected "beta", got "gamma"',
			'codex: mismatch: $["answer"] expected 42, got 7',
		]) {
			expect(mismatch.stdout).toContain(line);
			expect(note).toContain(`- ${line}`);
		}

		await writeReport("cursor");
		await writeReport("codex");
		await writeReport("antigravity", {
			connected: false,
			returned: null,
			server_log: [
				{ runId, rpcMethod: "initialize", headers: { "Mcp-Session-Id": true } },
			],
			error: "Legacy handshake refused",
		});
		const refused = diff();
		expect(refused.status, refused.stderr).toBe(1);
		expect(refused.stdout).toContain(
			"antigravity: could-not-connect: Legacy handshake refused (initialize: yes; session header: yes)",
		);
		expect(await readNote()).toContain("- antigravity: could-not-connect");
	});

	it("rejects connection claims with missing or contradictory server evidence", async () => {
		await writeReport("claude-code", { server_log: [] });
		await writeReport("codex", {
			server_log: [{ ...serverEntry, headers: { "Mcp-Name": "other_tool" } }],
		});
		await writeReport("cursor", {
			server_log: [
				{ ...serverEntry, status: 400 },
				{ ...serverEntry, errorCode: -32020 },
			],
		});
		await writeReport("antigravity", {
			server_log: [{ ...serverEntry, result: undefined }],
		});
		const unsupported = diff();
		expect(unsupported.status, unsupported.stderr).toBe(1);
		const note = await readNote();
		for (const host of hosts) {
			const line = `${host}: could-not-connect: No successful fixture_ping response in server_log`;
			expect(unsupported.stdout).toContain(line);
			expect(note).toContain(`- ${line}`);
		}
	});
});
