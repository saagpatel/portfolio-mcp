import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { hasSuccessfulFixturePing } from "./fixture-call.mjs";

const hosts = ["claude-code", "codex", "cursor", "antigravity"];
const fixture = JSON.parse(
	readFileSync(new URL("fixture.json", import.meta.url), "utf8"),
);
const { values } = parseArgs({
	options: {
		"results-dir": {
			type: "string",
			default: fileURLToPath(new URL("results/", import.meta.url)),
		},
	},
});
const resultsDir = values["results-dir"];

function readReport(host) {
	let report;
	try {
		report = JSON.parse(readFileSync(join(resultsDir, `${host}.json`), "utf8"));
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
	const connected =
		report.connected === true && hasSuccessfulFixturePing(report.server_log);
	const reason =
		report.connected === true && !connected
			? "No successful fixture_ping response in server_log"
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
mkdirSync(resultsDir, { recursive: true });
writeFileSync(join(resultsDir, "NOTE.md"), `${notes.join("\n")}\n`);
process.exitCode = allMatch ? 0 : 1;
