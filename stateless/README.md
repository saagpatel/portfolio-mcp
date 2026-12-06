# Stateless MCP fixture

This loopback server implements the MCP 2026-07-28 stateless dialect for one
synthetic tool, `fixture_ping`. It serves the object in [fixture.json](fixture.json)
as both JSON text and structured content. The live server in `src/` still
speaks the older dialect. A passing fixture run gives no evidence about its
compatibility with 2026-07-28.

Start the server from the repository root.

```sh
mkdir -p stateless/results
node stateless/server.mjs --port 0 --log stateless/results/scripted.jsonl
```

It binds to `127.0.0.1` and prints `listening <port>`. In another terminal, use
that port in the URL.

```sh
node stateless/client.mjs --url http://127.0.0.1:<port>/mcp
```

The client discovers the server, lists tools, calls `fixture_ping`, and prints
its structured content. It sends `Accept: application/json, text/event-stream`.
Use `npx vitest run test/stateless.test.ts` to exercise the fixture and the
report tools.

The server records one JSON line per request. It appends to the `--log` file,
or writes to stderr when the flag is omitted. Use a fresh log for each host run.
The log records `Accept` and the presence of a session header. It omits the
session header value and the Authorization and Cookie headers. The accepted
Origin, when supplied, is the listening address and port, `http://127.0.0.1:<port>`.

`Mcp-Method` must match the JSON-RPC method for requests and notifications.
For `tools/call`, `Mcp-Name` must match `params.name`. Both headers are
compared literally unless the value uses the `=?base64?<b64>?=` form, which
the fixture decodes as UTF-8 before comparing.
A missing or mismatched header returns HTTP 400 with JSON-RPC `-32020`.
A request ID must be a string or an integer. Omitting `id` sends a notification.
Bodies larger than 64 KiB receive HTTP 413 with a JSON-RPC error.

The experiment rejects `initialize`. It also defaults to
`--reject-session-header` and sends HTTP 400 for a request carrying
`Mcp-Session-Id`. This deliberately departs from the protocol recommendation
to ignore that header. Pass `--allow-session-header` to ignore it instead.

Follow the [host run instructions](hosts/README.md) to collect the four real
host reports. Then run the diff.

```sh
node stateless/diff.mjs --run-dir "$run_dir"
```

The diff reads `<host>.json` and writes `NOTE.md` in the supplied run directory.
It exits zero only when all four reports belong to the run, claim a connection,
contain a successful `fixture_ping` response in their server logs, and return
a value equal to the fixture. The note records failures and each connected
host's first differing value when its return value differs from the fixture.

To replay either observed run below, pass its directory as `--run-dir`. The
archived `run.json` manifests use SHA-256 checksums to identify the original
reports, which predate run IDs.

## Observed on 2026-12-06

`observed-2026-12-06/` holds the reports, `NOTE.md`, and diff output from a run of all four hosts before `Mcp-Method` and `Mcp-Name` validation was added:

- **Claude Code:** connected statelessly with no `initialize` and no session header, and returned the fixture exactly.
- **Cursor:** connected statelessly with no `initialize` and no session header, and returned the fixture exactly.
- **Codex:** still sends the legacy `initialize` handshake. The stateless-only fixture rejects it (`-32022`), so Codex never listed the tool.
- **Antigravity:** could not be pointed at a per-run server. Its CLI has no per-invocation or project-level MCP setting, and `agy mcp add` changes global settings, which this check leaves alone.

The diff exited 1 in that run, with two of four hosts matching the fixture. A passing fixture says nothing about the live server in `src/`, which still speaks the older dialect.

## Observed again on 2026-12-06, stricter server

`observed-2026-12-06-strict/` is a second run, made after the fixture began enforcing `Mcp-Method`, `Mcp-Name` and request-id rules:

- **Claude Code:** still matched.
- **Codex:** still opened with legacy `initialize`, which is now rejected on its headers (`-32020`).
- **Cursor:** did not load the project-level server in two runs, so zero requests arrived. The first run that day did load it and matched, so Cursor's project MCP loading is inconsistent.
- **Antigravity:** unchanged; it has no per-run configuration.
