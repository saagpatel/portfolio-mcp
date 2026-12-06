import { hash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { fixtureConnection } from "./fixture-call.mjs";

const hosts = ["claude-code", "codex", "cursor", "antigravity"];
const fixture = JSON.parse(
	readFileSync(new URL("fixture.json", import.meta.url), "utf8"),
);
const { values } = parseArgs({
	options: { "run-dir": { type: "string" } },
});
const runDir = values["run-dir"];
if (!runDir) throw new Error("Usage: node stateless/diff.mjs --run-dir <dir>");
let run;
try {
	const metadata = JSON.parse(readFileSync(join(runDir, "run.json"), "utf8"));
	if (typeof metadata?.runId === "string" && metadata.runId) run = metadata;
} catch (error) {
	if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
}

function readReport(host) {
	let contents;
	let report;
	try {
		contents = readFileSync(join(runDir, `${host}.json`));
		report = JSON.parse(contents.toString("utf8"));
	} catch (error) {
		return {
			error:
				error.code === "ENOENT"
					? "No result file"
					: "Unreadable or invalid result file",
		};
	}
	if (
		report?.host !== host ||
		typeof report.connected !== "boolean" ||
		(report.returned !== null &&
			(typeof report.returned !== "object" ||
				Array.isArray(report.returned))) ||
		!Array.isArray(report.server_log) ||
		(report.error !== null && typeof report.error !== "string")
	) {
		return { error: "Result file does not match the host report schema" };
	}
	if (!run) return { error: "Missing or invalid run.json" };
	// The archived reports predate run IDs. Their manifests pin the original bytes.
	const belongsToRun =
		run.reportSha256 === undefined
			? report.runId === run.runId &&
				report.server_log.every((entry) => entry?.runId === run.runId)
			: hash("sha256", contents) === run.reportSha256?.[host];
	if (!belongsToRun) return { error: "Result file belongs to a different run" };
	return report;
}

function compact(value) {
	const text = value === undefined ? "(missing)" : JSON.stringify(value);
	return text.length > 100 ? `${text.slice(0, 97)}...` : text;
}

function firstDifference(expected, actual, path = "$") {
	if (
		expected &&
		actual &&
		typeof expected === "object" &&
		typeof actual === "object" &&
		Array.isArray(expected) === Array.isArray(actual)
	) {
		const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
		for (const key of keys) {
			const left = Object.hasOwn(expected, key) ? expected[key] : undefined;
			const right = Object.hasOwn(actual, key) ? actual[key] : undefined;
			if (!isDeepStrictEqual(left, right)) {
				return firstDifference(
					left,
					right,
					`${path}[${Array.isArray(expected) ? key : JSON.stringify(key)}]`,
				);
			}
		}
	}
	return `${path} expected ${compact(expected)}, got ${compact(actual)}`;
}

let allMatch = true;
const notes = ["# Stateless fixture host notes", ""];
for (const host of hosts) {
	const report = readReport(host);
	const initialized = report.server_log?.some(
		(entry) => entry?.rpcMethod === "initialize",
	);
	const sessionHeader = report.server_log?.some(
		(entry) => entry?.headers?.["Mcp-Session-Id"] === true,
	);
	const evidence = report.server_log
		? `initialize: ${initialized ? "yes" : "no"}; session header: ${sessionHeader ? "yes" : "no"}`
		: "initialize: unknown; session header: unknown";
	const connection =
		report.connected === true
			? fixtureConnection(report.server_log, host)
			: null;
	const connected = connection !== null && connection.clientInfoName !== null;
	const reason =
		connection && !connected
			? (connection.error ??
				"No successful fixture_ping response in server_log")
			: report.error?.replace(/\s+/g, " ").trim();
	const matched = connected && isDeepStrictEqual(fixture, report.returned);
	let outcome;
	if (matched) {
		outcome = "match";
	} else if (connected) {
		outcome = `mismatch: ${firstDifference(fixture, report.returned)}${reason ? ` (${reason})` : ""}`;
	} else {
		outcome = `could-not-connect: ${reason || "No connection reason recorded"}`;
	}
	const line = `${host}: ${outcome} (${evidence})`;
	console.log(line);
	if (!matched || initialized) notes.push(`- ${line}`);
	allMatch &&= matched;
}
if (notes.length === 2) {
	notes.push(
		"Every host connected. The collected logs contain no initialize calls.",
	);
}
writeFileSync(join(runDir, "NOTE.md"), `${notes.join("\n")}\n`);
process.exitCode = allMatch ? 0 : 1;
