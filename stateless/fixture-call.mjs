export function decodeMcpHeader(value) {
	if (typeof value !== "string") return null;
	// The 2026-07-28 name and method headers use the =?base64?<b64>?= sentinel.
	const encoded = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(value)?.[1];
	if (encoded === undefined) return value;
	const bytes = Buffer.from(encoded, "base64");
	if (bytes.toString("base64") !== encoded) return null;
	try {
		return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
			bytes,
		);
	} catch {
		return null;
	}
}

function isSuccessfulFixturePing(entry) {
	return (
		entry?.rpcMethod === "tools/call" &&
		decodeMcpHeader(entry.headers?.["Mcp-Name"]) === "fixture_ping" &&
		entry.status === 200 &&
		entry.errorCode === undefined &&
		entry.result?.isError === false
	);
}

function acceptsBothMediaTypes(value) {
	if (typeof value !== "string") return false;
	const types = new Set();
	for (const range of value.toLowerCase().split(",")) {
		const [type, ...params] = range.split(";");
		if (!params.some((param) => /^q\s*=\s*0(?:\.0*)?$/.test(param.trim()))) {
			types.add(type.trim());
		}
	}
	return types.has("application/json") && types.has("text/event-stream");
}

function identifiesHost(entry, host) {
	const name = entry.clientInfo?.name;
	if (typeof name !== "string" || name.toLowerCase() !== host) return false;
	const agent = entry.headers?.["User-Agent"];
	if (agent == null) return true;
	if (typeof agent !== "string") return false;
	const product = /^[a-z][\w.-]*/.exec(agent.trim().toLowerCase())?.[0];
	return (
		product === host ||
		product === `${host}-cli` ||
		(host === "claude-code" && product === "claude-cli")
	);
}

export function fixtureConnection(serverLog, host) {
	let sawHostDiscovery = false;
	let acceptedDiscovery = false;
	let error = null;
	const requiredMediaTypes = "Expected application/json and text/event-stream.";
	for (const entry of serverLog) {
		if (
			(entry?.rpcMethod === "server/discover" ||
				entry?.rpcMethod === "tools/list") &&
			entry.status === 200 &&
			entry.errorCode === undefined &&
			identifiesHost(entry, host)
		) {
			sawHostDiscovery = true;
			acceptedDiscovery ||= acceptsBothMediaTypes(entry.headers?.Accept);
		}
		if (!isSuccessfulFixturePing(entry)) continue;
		if (!acceptsBothMediaTypes(entry.headers?.Accept)) {
			error = `Non-compliant Accept on tools/call. ${requiredMediaTypes}`;
		} else if (!sawHostDiscovery || !identifiesHost(entry, host)) {
			error =
				"Missing native MCP evidence. Expected the host's clientInfo and user agent (if sent) on discovery or listing and the subsequent fixture_ping call.";
		} else if (!acceptedDiscovery) {
			error = `Non-compliant Accept on discovery or listing. ${requiredMediaTypes}`;
		} else {
			return { clientInfoName: entry.clientInfo.name, error: null };
		}
	}
	return { clientInfoName: null, error };
}
