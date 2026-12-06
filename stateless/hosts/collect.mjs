import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { hasSuccessfulFixturePing } from "../fixture-call.mjs";

const { values } = parseArgs({
	options: {
		host: { type: "string" },
		stdout: { type: "string" },
		log: { type: "string" },
		error: { type: "string" },
		"run-dir": { type: "string" },
	},
});
const { host, stdout, log, error, "run-dir": runDir } = values;
if (
	!["claude-code", "codex", "cursor", "antigravity"].includes(host) ||
	!stdout ||
	!log ||
	!runDir
) {
	throw new Error(
		"Usage: node stateless/hosts/collect.mjs --run-dir <dir> --host <host> --stdout <file> --log <file> [--error <reason>]",
	);
}
const run = JSON.parse(readFileSync(join(runDir, "run.json"), "utf8"));
if (
	typeof run?.runId !== "string" ||
	!run.runId ||
	run.reportSha256 !== undefined
) {
	throw new Error("run.json must contain a live run ID");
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
const connected = hasSuccessfulFixturePing(serverLog);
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
	runId: run.runId,
	connected,
	returned,
	server_log: serverLog,
	error: error ?? (connected ? outputError : connectionError),
};
writeFileSync(
	join(runDir, `${host}.json`),
	`${JSON.stringify(report, null, 2)}\n`,
);
