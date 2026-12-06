import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { url: { type: "string" } } });
if (!values.url) {
	throw new Error("Usage: node stateless/client.mjs --url <mcp-url>");
}

const version = "2026-07-28";
const tool = "fixture_ping";
let id = 0;

async function rpc(method, params = {}) {
	const response = await fetch(values.url, {
		method: "POST",
		headers: {
			Accept: "application/json, text/event-stream",
			"Content-Type": "application/json",
			"MCP-Protocol-Version": version,
			"Mcp-Method": method,
			...(method === "tools/call" && {
				"Mcp-Name": encodeURIComponent(params.name),
			}),
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: ++id,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": version,
					"io.modelcontextprotocol/clientCapabilities": {},
					"io.modelcontextprotocol/clientInfo": {
						name: "portfolio-mcp-stateless-client",
						version: "0.1.0",
					},
				},
			},
		}),
		signal: AbortSignal.timeout(5_000),
	});
	const body = await response.json();
	if (
		!response.ok ||
		body.id !== id ||
		body.result?.resultType !== "complete"
	) {
		throw new Error(
			`${method} failed (HTTP ${response.status}): ${JSON.stringify(body)}`,
		);
	}
	return body.result;
}

const discovery = await rpc("server/discover");
if (!discovery.supportedVersions.includes(version)) {
	throw new Error("The server did not discover the expected protocol version");
}
const list = await rpc("tools/list");
if (!list.tools.some(({ name }) => name === tool)) {
	throw new Error("The server did not list fixture_ping");
}
const result = await rpc("tools/call", { name: tool, arguments: {} });
if (result.isError !== false || !result.structuredContent) {
	throw new Error("fixture_ping did not return structured content");
}
console.log(JSON.stringify(result.structuredContent));
