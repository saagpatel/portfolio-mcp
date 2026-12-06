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

export function hasSuccessfulFixturePing(serverLog) {
	return serverLog.some(
		(entry) =>
			entry?.rpcMethod === "tools/call" &&
			decodeMcpHeader(entry.headers?.["Mcp-Name"]) === "fixture_ping" &&
			entry.status === 200 &&
			entry.errorCode === undefined &&
			entry.result?.isError === false,
	);
}
