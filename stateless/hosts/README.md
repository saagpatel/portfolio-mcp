# Run the four host checks

Create one fresh run directory for the four host checks. Keep its path and
use it in each terminal for this run.

```sh
root="$PWD"
mkdir -p "$root/stateless/results"
run_dir="$(mktemp -d "$root/stateless/results/run.XXXXXXXX")"
node -p 'JSON.stringify({runId: require("node:crypto").randomUUID()})' >"$run_dir/run.json"
printf '%s\n' "$run_dir"
```

Use one fixture process and a fresh log per host. From the repository root,
repeat this setup with `host` set to `claude-code`, `codex`, `cursor`, or
`antigravity`.

```sh
host=claude-code
run="$run_dir/$host"
mkdir "$run"
run_id="$(node -p 'require(process.argv[1]).runId' "$run_dir/run.json")"
node stateless/server.mjs --port 0 --run-id "$run_id" --log "$run/server.jsonl" --reject-session-header
```

In the host terminal, set `root`, `run_dir`, and `host` to the same values
and `port` to the number after `listening`. Generate the per-invocation
configs and read the shared prompt.

```sh
run="$run_dir/$host"
node "$root/stateless/hosts/make-configs.mjs" --port "$port" --out "$run/configs"
prompt="$(cat "$root/stateless/hosts/prompt.txt")"
```

## Claude Code

```sh
claude -p --mcp-config "$run/configs/claude-code/mcp.json" \
  --strict-mcp-config "$prompt" >"$run/stdout.txt" 2>"$run/stderr.txt"
```

## Codex

```sh
(cd "$root" && codex exec -c "$(cat "$run/configs/codex/fixture.toml")" "$prompt") \
  >"$run/stdout.txt" 2>"$run/stderr.txt"
```

## Cursor

The generated Cursor directory is a temporary project with
`.cursor/mcp.json`. Launch the CLI from that directory.

```sh
(cd "$run/configs/cursor" && agent -p "$prompt") \
  >"$run/stdout.txt" 2>"$run/stderr.txt"
```

## Antigravity

`configs/antigravity/mcp_config.json` is the HTTP server entry for a
temporary project. If the installed CLI supports project-level MCP settings,
place that entry at its documented project settings location within
`configs/antigravity`. Run the CLI from that project directory.

```sh
(cd "$run/configs/antigravity" && agy -p "$prompt") \
  >"$run/stdout.txt" 2>"$run/stderr.txt"
```

If the installed CLI only reads global MCP settings, record
`Antigravity CLI has no supported project-level MCP configuration` as the
collection error. Leave global MCP settings untouched for all four runs.

## Collect the report

Wait for the host command to exit, then stop its fixture process in the server
terminal. Use the corresponding `host` value in the host terminal.

```sh
node "$root/stateless/hosts/collect.mjs" --run-dir "$run_dir" --host "$host" \
  --stdout "$run/stdout.txt" --log "$run/server.jsonl"
```

Use `--error "reason"` to attach a specific failure such as an unsupported
configuration or host CLI error. If the host could not be launched, create an
empty `stdout.txt` and supply the reason. If the fixture could not start,
create an empty `server.jsonl` too. The collector checks for the
[required native MCP request sequence](../README.md) in the server log. It
reads the JSON object between the single pair of `<<<RESULT` and `RESULT>>>`
markers in host stdout. Every log line and the marked object must carry the
run ID from `run.json`. Keep the raw stdout, stderr, and server log for diagnosis.

The collector writes `<host>.json` in `$run_dir`. A host that could not be
run can have an empty log and empty stdout.
After collecting the reports, run the diff from the repository root.

```sh
node stateless/diff.mjs --run-dir "$run_dir"
```

The diff writes `NOTE.md` there and fails if a host report is missing or has
a different run ID.
