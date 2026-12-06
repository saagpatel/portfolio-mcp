export function decodeMcpName(value) {
	if (typeof value !== "string") return null;
	try {
		return decodeURIComponent(value);
	} catch {
		return null;
	}
}

export function hasSuccessfulFixturePing(serverLog) {
	return serverLog.some(
		(entry) =>
			entry?.rpcMethod === "tools/call" &&
			decodeMcpName(entry.headers?.["Mcp-Name"]) === "fixture_ping" &&
			entry.status === 200 &&
			entry.errorCode === undefined &&
			entry.result?.isError === false,
	);
}
