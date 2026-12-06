import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
	options: { port: { type: "string" }, out: { type: "string" } },
});
const port = Number(values.port);
if (!values.out || !/^\d+$/.test(values.port) || port < 1 || port > 65535) {
	throw new Error(
		"Usage: node stateless/hosts/make-configs.mjs --port <1-65535> --out <dir>",
	);
}
const url = `http://127.0.0.1:${port}/mcp`;
const configs = {
	"claude-code/mcp.json": { mcpServers: { fixture: { type: "http", url } } },
	"cursor/.cursor/mcp.json": { mcpServers: { fixture: { url } } },
	"antigravity/mcp_config.json": {
		mcpServers: { fixture: { serverUrl: url } },
	},
};
function write(path, contents) {
	const target = join(values.out, path);
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, contents);
}
for (const [path, config] of Object.entries(configs)) {
	write(path, `${JSON.stringify(config, null, 2)}\n`);
}
write("codex/fixture.toml", `mcp_servers.fixture.url="${url}"\n`);
