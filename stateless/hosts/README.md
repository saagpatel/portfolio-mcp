# Run the four host checks

Use one fixture process and a fresh log for each host so a request can be
attributed even if it has no client metadata. Use a shell at the repository
root and a second terminal for the host invocation. The commands below show
the setup for Claude Code. Repeat it with `host` set to `codex`, `cursor`, or
`antigravity` for the other runs.

```sh
root="$PWD"
host=claude-code
mkdir -p "$root/stateless/results"
run="$(mktemp -d "$root/stateless/results/$host.XXXXXXXX")"
printf '%s\n' "$run"
node stateless/server.mjs --port 0 --log "$run/server.jsonl" --reject-session-header
```

In the host terminal, set `root` to the repository root, `run` to the
directory printed above, and `port` to the number after `listening`. Generate
the per-invocation configs and read the shared prompt.

```sh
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
node "$root/stateless/hosts/collect.mjs" --host "$host" \
  --stdout "$run/stdout.txt" --log "$run/server.jsonl"
```

Use `--error "reason"` to attach a specific failure such as an unsupported
configuration or host CLI error. If the host could not be launched, create an
empty `stdout.txt` and supply the reason. The collector treats a successful
tool response in that run's server log as a connection. It takes the return
value from the JSON object between the single pair of `<<<RESULT` and
`RESULT>>>` markers in host stdout. Keep the raw stdout, stderr, and server
log for diagnosis.

Once the four reports are collected, run `node stateless/diff.mjs` from the
repository root.
