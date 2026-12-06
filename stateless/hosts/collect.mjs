import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
	options: {
		host: { type: "string" },
		stdout: { type: "string" },
		log: { type: "string" },
		error: { type: "string" },
		"results-dir": {
			type: "string",
			default: fileURLToPath(new URL("../results/", import.meta.url)),
		},
	},
});
const { host, stdout, log, error, "results-dir": resultsDir } = values;
if (
	!["claude-code", "codex", "cursor", "antigravity"].includes(host) ||
	!stdout ||
	!log
) {
	throw new Error(
		"Usage: node stateless/hosts/collect.mjs --host <host> --stdout <file> --log <file> [--error <reason>] [--results-dir <dir>]",
	);
}

function readReturn(output) {
	const startMarker = "<<<RESULT";
	const endMarker = "RESULT>>>";
	const start = output.indexOf(startMarker);
	const end = output.indexOf(endMarker);
	if (
		start === -1 ||
		end < start + startMarker.length ||
		start !== output.lastIndexOf(startMarker) ||
		end !== output.lastIndexOf(endMarker)
	) {
		throw new Error(
			"Host stdout must contain exactly one complete result block",
		);
	}
	const result = JSON.parse(output.slice(start + startMarker.length, end));
	if (result === null || typeof result !== "object" || Array.isArray(result)) {
		throw new Error("The marked host result must be a JSON object");
	}
	return result;
}

const serverLog = readFileSync(log, "utf8")
	.split("\n")
	.filter((line) => line.trim())
	.map((line) => JSON.parse(line));
const connected = serverLog.some(
	(entry) =>
		entry.rpcMethod === "tools/call" &&
		entry.status === 200 &&
		entry.result?.isError === false,
);
const output = readFileSync(stdout, "utf8");
let returned = null;
let outputError = null;
try {
	returned = readReturn(output);
} catch (error) {
	outputError =
		error instanceof SyntaxError
			? "The marked host result is invalid JSON"
			: error.message;
}
const last = serverLog.at(-1);
const connectionError = last
	? `No successful fixture_ping response. Last request was ${last.rpcMethod ?? last.method} (HTTP ${last.status}${last.errorCode ? `, JSON-RPC ${last.errorCode}` : ""}).`
	: "No HTTP requests reached the fixture";
const report = {
	host,
	connected,
	returned,
	server_log: serverLog,
	error: error ?? (connected ? outputError : connectionError),
};
mkdirSync(resultsDir, { recursive: true });
writeFileSync(
	join(resultsDir, `${host}.json`),
	`${JSON.stringify(report, null, 2)}\n`,
);
