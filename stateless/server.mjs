import { appendFileSync, openSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { parseArgs } from "node:util";
import { decodeMcpHeader } from "./fixture-call.mjs";

const maxBodyBytes = 64 * 1024;
const protocolVersion = "2026-07-28";
const versionKey = "io.modelcontextprotocol/protocolVersion";
const capabilitiesKey = "io.modelcontextprotocol/clientCapabilities";
const clientInfoKey = "io.modelcontextprotocol/clientInfo";
const serverMeta = {
	"io.modelcontextprotocol/serverInfo": {
		name: "portfolio-mcp-stateless-fixture",
		version: "0.1.0",
	},
};
const cacheable = {
	resultType: "complete",
	ttlMs: 3_600_000,
	cacheScope: "public",
};
const tool = {
	name: "fixture_ping",
	description: "Return the fixed portfolio MCP stateless fixture.",
	inputSchema: { type: "object", additionalProperties: false },
};
const { values, tokens } = parseArgs({
	options: {
		port: { type: "string", default: "0" },
		log: { type: "string" },
		"run-id": { type: "string" },
		"reject-session-header": { type: "boolean" },
		"allow-session-header": { type: "boolean" },
	},
	tokens: true,
});
const port = Number(values.port);
if (!/^\d+$/.test(values.port) || port > 65535) {
	throw new Error("--port must be an integer from 0 to 65535");
}
const runId = values["run-id"];
if (!runId || !/^[A-Za-z0-9_-]+$/.test(runId)) {
	throw new Error(
		"--run-id must be a nonempty string of letters, digits, hyphens, or underscores",
	);
}
const fixture = {
	...JSON.parse(readFileSync(new URL("fixture.json", import.meta.url), "utf8")),
	runId,
};
const fixtureText = JSON.stringify(fixture);
const sessionOption = tokens.findLast(
	(token) =>
		token.name === "reject-session-header" ||
		token.name === "allow-session-header",
);
const rejectSessionHeader = sessionOption?.name !== "allow-session-header";
const log = values.log === undefined ? 2 : openSync(values.log, "a");

function isObject(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringOrNull(value) {
	return typeof value === "string" ? value : null;
}

const server = createServer(async (request, response) => {
	const headers = request.headers;
	const entry = {
		runId,
		time: new Date().toISOString(),
		method: request.method,
		rpcMethod: null,
		metaPresent: false,
		metaComplete: false,
		protocolVersion: null,
		clientInfo: null,
		headers: {
			Accept: headers.accept ?? null,
			"User-Agent": headers["user-agent"] ?? null,
			"MCP-Protocol-Version": headers["mcp-protocol-version"] ?? null,
			"Mcp-Method": headers["mcp-method"] ?? null,
			"Mcp-Name": headers["mcp-name"] ?? null,
			"Mcp-Session-Id": Object.hasOwn(headers, "mcp-session-id"),
		},
	};
	let id = null;
	function send(status, body) {
		entry.status = status;
		if (body?.error) entry.errorCode = body.error.code;
		if (entry.rpcMethod === "tools/call" && body?.result) {
			entry.result = body.result;
		}
		appendFileSync(log, `${JSON.stringify(entry)}\n`);
		response.statusCode = status;
		response.setHeader("X-Fixture-Run-Id", runId);
		if (body) response.setHeader("Content-Type", "application/json");
		response.end(
			body ? JSON.stringify({ jsonrpc: "2.0", id, ...body }) : undefined,
		);
	}
	function error(status, code, message, data) {
		send(status, { error: { code, message, data } });
	}
	function unsupported(requested) {
		error(400, -32022, "Unsupported protocol version", {
			supported: [protocolVersion],
			requested: requested ?? undefined,
		});
	}

	if (
		headers.origin !== undefined &&
		headers.origin !== `http://127.0.0.1:${request.socket.localPort}`
	) {
		return error(403, -32600, "Invalid Origin");
	}
	if (request.url !== "/mcp") return error(404, -32601, "Endpoint not found");
	if (request.method !== "POST") {
		response.setHeader("Allow", "POST");
		return error(405, -32600, "Method not allowed");
	}

	let rpc;
	try {
		const chunks = [];
		let bodyBytes = 0;
		// Keep the socket open long enough to send the error when iteration ends early.
		for await (const chunk of request.iterator({ destroyOnReturn: false })) {
			bodyBytes += chunk.length;
			if (bodyBytes > maxBodyBytes) {
				response.setHeader("Connection", "close");
				return error(413, -32600, "Request body exceeds 64 KiB");
			}
			chunks.push(chunk);
		}
		rpc = JSON.parse(Buffer.concat(chunks, bodyBytes).toString("utf8"));
	} catch {
		return error(400, -32700, "Invalid JSON");
	}
	if (
		!isObject(rpc) ||
		rpc.jsonrpc !== "2.0" ||
		typeof rpc.method !== "string" ||
		(Object.hasOwn(rpc, "id") &&
			typeof rpc.id !== "string" &&
			!Number.isInteger(rpc.id))
	) {
		return error(400, -32600, "Invalid JSON-RPC request");
	}
	id = rpc.id ?? null;
	const meta = rpc.params?._meta;
	entry.rpcMethod = rpc.method;
	entry.metaPresent = meta !== undefined;
	entry.protocolVersion = stringOrNull(meta?.[versionKey]);
	entry.metaComplete =
		isObject(meta) &&
		entry.protocolVersion !== null &&
		isObject(meta[capabilitiesKey]);
	const clientInfo = meta?.[clientInfoKey];
	if (isObject(clientInfo)) {
		entry.clientInfo = {
			name: stringOrNull(clientInfo.name),
			version: stringOrNull(clientInfo.version),
		};
	}
	const toolName = rpc.params?.name;
	if (
		decodeMcpHeader(entry.headers["Mcp-Method"]) !== rpc.method ||
		(rpc.method === "tools/call" &&
			(typeof toolName !== "string" ||
				decodeMcpHeader(entry.headers["Mcp-Name"]) !== toolName))
	) {
		return error(400, -32020, "HeaderMismatch");
	}
	if (rpc.method === "initialize") {
		return unsupported(
			entry.protocolVersion ??
				stringOrNull(rpc.params?.protocolVersion) ??
				entry.headers["MCP-Protocol-Version"],
		);
	}
	if (rejectSessionHeader && entry.headers["Mcp-Session-Id"]) {
		return error(400, -32602, "Mcp-Session-Id is rejected by this fixture");
	}
	if (!entry.metaComplete)
		return error(400, -32602, "Missing or invalid _meta");
	if (entry.headers["MCP-Protocol-Version"] !== entry.protocolVersion) {
		return error(400, -32020, "HeaderMismatch");
	}
	if (entry.protocolVersion !== protocolVersion) {
		return unsupported(entry.protocolVersion);
	}
	if (!Object.hasOwn(rpc, "id")) return send(202);

	const result = (body) =>
		send(200, { result: { ...body, _meta: serverMeta } });
	switch (rpc.method) {
		case "server/discover":
			return result({
				...cacheable,
				supportedVersions: [protocolVersion],
				capabilities: { tools: {} },
			});
		case "tools/list":
			return result({ ...cacheable, tools: [tool] });
		case "tools/call": {
			const args = rpc.params.arguments;
			if (
				toolName !== tool.name ||
				(args !== undefined &&
					(!isObject(args) || Object.keys(args).length > 0))
			) {
				return error(400, -32602, "Expected fixture_ping with no arguments");
			}
			return result({
				resultType: "complete",
				content: [{ type: "text", text: fixtureText }],
				structuredContent: fixture,
				isError: false,
			});
		}
		default:
			return error(404, -32601, "Method not found");
	}
});

server.listen(port, "127.0.0.1", () => {
	console.log(`listening ${server.address().port}`);
});
