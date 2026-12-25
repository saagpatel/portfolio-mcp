import { spawn } from "node:child_process";
import { once } from "node:events";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// Runs the real scripts/audit-mcp.sh and the real wrangler. Only the mcp-audit
// program is a stand-in: it records what the script handed it, asks the server
// at the address in the config for its identity, and exits with STUB_EXIT.
const SCRIPTS = join(__dirname, "..", "scripts");

const STUB = `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "--version" ]]; then echo "mcp-audit, version 3.0.0"; exit 0; fi
printf '%s\n' "$@" >"$STUB_OUT/arguments"
config=""; policy=""; report=""
while [[ $# -gt 0 ]]; do
	case "$1" in
	--config) config="$2"; shift 2 ;;
	--policy) policy="$2"; shift 2 ;;
	--output-json) report="$2"; shift 2 ;;
	*) shift ;;
	esac
done
url="$(sed -n 's/.*"url": "\\([^"]*\\)".*/\\1/p' "$config")"
printf '%s' "$url" >"$STUB_OUT/url"
cp "$policy" "$STUB_OUT/policy"
printf '%s' "$STUB_REPORT" >"$report"
curl -s -X POST -H 'content-type: application/json' \\
	-H 'accept: application/json, text/event-stream' \\
	--data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"stub","version":"0"}}}' \\
	"$url" >"$STUB_OUT/answer"
exit "\${STUB_EXIT:-0}"
`;

let impostor: Server | undefined;
let temp = "";

afterEach(async () => {
	if (impostor) {
		const server = impostor;
		impostor = undefined;
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
	}
	if (temp) rmSync(temp, { recursive: true, force: true });
	temp = "";
});

async function occupyDefaultPort(): Promise<{ requests: () => number }> {
	let requests = 0;
	const server = createServer((_req, res) => {
		requests += 1;
		res.end("{}");
	});
	// An error means something else already answers on 8787, which serves the
	// same purpose for this test.
	const bound = new Promise<void>((resolve) => {
		server.once("listening", () => resolve());
		server.once("error", () => resolve());
	});
	server.listen(8787, "127.0.0.1");
	await bound;
	if (server.listening) impostor = server;
	return { requests: () => requests };
}

async function runScript(stubExit: number, stubReport = "{}") {
	temp = mkdtempSync(join(tmpdir(), "audit-script-"));
	const bin = join(temp, "bin");
	const out = join(temp, "out");
	mkdirSync(bin);
	mkdirSync(out);
	writeFileSync(join(bin, "mcp-audit"), STUB);
	chmodSync(join(bin, "mcp-audit"), 0o755);
	// Start from scripts/ to cover the folder the script is run from.
	const child = spawn("bash", ["audit-mcp.sh"], {
		cwd: SCRIPTS,
		env: {
			...process.env,
			PATH: `${bin}:${process.env.PATH ?? ""}`,
			STUB_OUT: out,
			STUB_EXIT: String(stubExit),
			STUB_REPORT: stubReport,
			// Not the checkout's own report: that one is somebody's real result.
			AUDIT_REPORT: join(out, "report.json"),
			// Settings that change or hide the log line with Wrangler's address.
			FORCE_COLOR: "1",
			WRANGLER_LOG: "warn",
		},
		stdio: ["ignore", "pipe", "pipe"],
	});
	let output = "";
	child.stdout.on("data", (chunk) => {
		output += chunk;
	});
	child.stderr.on("data", (chunk) => {
		output += chunk;
	});
	const [status] = (await once(child, "close")) as [number | null];
	return {
		status,
		output,
		url: readFileSync(join(out, "url"), "utf8"),
		policy: readFileSync(join(out, "policy"), "utf8"),
		answer: readFileSync(join(out, "answer"), "utf8"),
		arguments: readFileSync(join(out, "arguments"), "utf8").split("\n"),
		report: existsSync(join(out, "report.json")),
	};
}

async function refuses(url: string): Promise<boolean> {
	try {
		await fetch(url, { signal: AbortSignal.timeout(3000) });
		return false;
	} catch {
		return true;
	}
}

describe("scripts/audit-mcp.sh", () => {
	it("audits its own Worker, not the one on port 8787, and stops it", async () => {
		const other = await occupyDefaultPort();
		const result = await runScript(0);
		expect(result.status).toBe(0);
		const port = Number(new URL(result.url).port);
		expect(port).toBeGreaterThan(0);
		expect(port).not.toBe(8787);
		expect(new URL(result.url).hostname).toBe("127.0.0.1");
		expect(result.output).toContain(`listening on http://127.0.0.1:${port}`);
		expect(result.answer).toContain("saagarpatel-portfolio");
		expect(other.requests()).toBe(0);
		expect(result.policy).toBe("fail_on:\n  coverage: true\n");
		expect(result.arguments[0]).toBe("check");
		expect(result.arguments).toEqual(
			expect.arrayContaining([
				"--connect-all",
				"--inject-check",
				"--ssrf-check",
				"--trifecta-check",
				"--shadow-check",
			]),
		);
		expect(result.report).toBe(true);
		expect(await refuses(`http://127.0.0.1:${port}/`)).toBe(true);
	}, 150_000);

	it("passes the check's failure through and still stops the Worker", async () => {
		const result = await runScript(2);
		expect(result.status).toBe(2);
		expect(result.output).toContain("mcp-audit exit status: 2");
		expect(result.report).toBe(true);
		const port = Number(new URL(result.url).port);
		expect(await refuses(`http://127.0.0.1:${port}/`)).toBe(true);
	}, 150_000);

	it("fails when the check passes but its report cannot be read", async () => {
		const result = await runScript(0, '{"audits": [');
		expect(result.status).toBe(1);
		expect(result.output).toContain("wrote no readable report");
		expect(result.report).toBe(false);
	}, 150_000);
});
