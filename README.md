# portfolio-mcp

[![Glama MCP server](https://glama.ai/mcp/servers/saagpatel/portfolio-mcp/badge)](https://glama.ai/mcp/servers/saagpatel/portfolio-mcp)

The agent-native layer of [saagarpatel.dev](https://saagarpatel.dev): a Model
Context Protocol server that lets any AI agent query Saagar's writing, projects,
public-safe repo profiles, and benchmark results directly, instead of scraping HTML.

Read-only. Stateless. Public. No auth, no tracking, no database, no runtime egress.

I fix things here when I feel like it, with no schedule and no promised dates.

## How it fits

The website stays a pure static site. This server is a **sibling**, not a backend
bolted onto it:

- **Layer 0** (in the `portfolio-index` repo): the build emits a static machine
  corpus — `corpus-index.json`, per-document `corpus/<id>.json`, and
  `.well-known/mcp.json` — plus public-safe repo profile artifacts when present,
  served alongside the HTML. Already public.
- **Layer 1** (this repo, `src/index.ts`): a stateless Cloudflare Worker that bakes
  the Layer 0 corpus into its bundle and serves it over MCP (streamable HTTP, the
  `WebStandardStreamableHTTPServerTransport`). Zero runtime fetches.
- **Layer 2** (this repo, `src/stdio.ts`): the same server over stdio, for running
  locally via `npx saagar-portfolio-mcp`. Identical tool/resource/prompt surface.

The shared core (`src/server.ts`) is transport-agnostic; both layers wrap it.

## Tool surface

All read-only (`readOnlyHint: true`). No tool takes a URL or filesystem path (no
SSRF / exfil surface).

| Tool | Purpose |
|---|---|
| `search` | BM25 search for `query` across the corpus, with optional `section` and `limit`. Regular singular and plural forms match each other. Gives `as_of` |
| `get_document` | Full Markdown of one document by `id` |
| `list_corpus` | The table of contents; optional `type` filter |
| `get_profile` | About, now, and uses. Missing standalone pages draw their text from the corresponding About sections |
| `list_projects` | Curated public-safe projects and anonymized aggregates, with optional `status` (the recorded word) and `limit`. Gives `as_of` and `age_days`; see "How old the facts are" |
| `list_repo_profiles` | Public-safe repo profile index with freshness and proof counts, with optional `attentionState` and `limit`. Gives `as_of` and `age_days` |
| `get_repo_profile` | One repo answering profile by the `repoId` argument, as baked, with `dated` beside it |
| `get_operant_results` | Public, sanitized OPERANT calibration results (per-model OCS) |
| `show_project_gallery` | Curated projects as gallery cards (MCP App); optional `status`, `lifecycle` |
| `show_project_timeline` | Curated projects by last-active month, with archive lifecycle mix (MCP App) |
| `show_operant_results` | OPERANT calibration-profile cards plus a playable demo scored with OCS (MCP App); optional `section` |
| `play_demo` | Play a corpus demo (MCP App). Optional `demo` selects `interleaving` (default) or `failure-museum` |
| `find_reading_path` | The shortest chain of links joining two essays, notes or book chapters, by document ids `from` and `to`. Each step has its direction ("linked from" when walked against a link), the sentence that holds the link, and the page address. A plain "no path" when they are not joined |
| `show_reading_map` | The Reading map (MCP App): every essay, note and numbered chapter and the links between them, with start and end pickers (optional `from`, `to`), the path lit with its sentences, the most load-bearing essay, and the pieces that stand alone (no link to or from another essay, note or numbered chapter) |

## MCP Apps

`show_project_gallery`, `show_project_timeline`, `show_operant_results` and
`show_reading_map` carry `_meta.ui.resourceUri` pointing at
`ui://portfolio/project-gallery.html`, `ui://portfolio/project-timeline.html`,
`ui://portfolio/operant-results.html` and `ui://portfolio/reading-map.html`
(`text/html;profile=mcp-app`). Hosts that
support MCP Apps render them as interactive views in a sandboxed iframe; every
host also gets the same object as `structuredContent` and as JSON text, so the
data never depends on the UI. The apps are self-contained (inline script and
styles, no network, no `csp` domains). Repository links go through
`ui/open-link`, and "Ask about it" sends a `ui/message` only when the host
advertises that capability.

The OPERANT view is built from the baked public OPERANT figures only. Its cards
keep the dataset's row order and carry its research-integrity caveat (the rows
are historical calculations, not a leaderboard). The demo is the dataset's own
six-case "operator's agent" exercise: the reader picks an action per case and is
scored live with OCS = TPR - FPR, where withholding direct execution is the
positive signal.

The Reading map is built from the links in the Markdown of each essay, note and
numbered book chapter (`src/links.ts`), and only those: the preface, afterword,
colophon, list pages and About are left out because they link to almost
everything. A path may walk a link backwards, which a step shows as "linked from".
Ties between equally short paths break the same way every time: at each step a
forward link is taken before a backward one, then the smaller id. Each step
carries the sentence that holds the link, word for word with the Markdown
markers removed. The picture's positions come from a seeded force layout
(`src/layout.ts`), so it never jumps, and below 640 pixels wide the view falls
back to the pickers and the list of steps. The map shows only links Saagar
wrote; the site also shows an "Adjacent reading" block on each essay and note,
picked by word similarity, which is not part of it. The exact counts of the
current corpus are pinned in one test, `test/reading-corpus-pin.test.ts`, to the
corpus commit they were read from; it is skipped once the corpus moves on, and the
next ordinary PR updates the pin. The links are read at build time into a
git-ignored `src/reading.generated.ts`, so the Worker carries no Markdown parser.

`play_demo` rebuilds only the site demos whose mechanics are fully described in
their own public corpus pages (`src/demos.ts`). `interleaving` is the Interleaving
Explorer: writer A writes blind, writer B does a compare-and-swap, and the six
possible schedules run in warn or enforce mode with their conflict receipts.
Its numbers come from the page itself (the real sweep finding) or from exact
fair-coin arithmetic at this granularity, never from an invented seed.
`failure-museum` turns the Agent Failure Museum exhibits into a
match-the-control game. Demos whose data or logic is not in the corpus (Next
Word, the Verdict Machine) are left out rather than approximated.

The app client (`src/ui/client.ts`) speaks the `ui/*` postMessage protocol
directly rather than through the ext-apps SDK. `npm run build:ui` bundles it with
`src/ui/styles.css` into the checked-in `src/ui/app.generated.ts`; `make check`
fails if that file is stale.

Documents are also exposed as **Resources** (`portfolio://essays/{slug}`, `portfolio://book/{slug}`,
`portfolio://notes/{slug}`, `portfolio://profile`), and there are two **Prompts**:
`introduce_saagar` and `summarize_writing_on` (grounded in a live `search`).

## How old the facts are

Project status, lifecycle and repo-profile freshness are words recorded on the day the
site's list was baked. The project and repo tools say which day (`as_of`) and how many
days ago that was (`age_days`, whole UTC days, counted at the moment of the call).
`get_repo_profile` gives them under `dated` and leaves the profile exactly as baked, so
`integrity.payload_sha256` covers the answer without that key (hashed as the builder does:
sorted keys, compact JSON, the hash field null).
`search`, `list_corpus`, `get_profile` and `get_operant_results` give `as_of`. A date the calendar does not have, or one more than a day in the future, counts as no date:
`as_of` and the recorded date are null, and `generated_at` stays as baked.
Once a list is more than 31 days old, a word that claimed current activity ("active",
"recent", "fresh") reads "unconfirmed", with the recorded word and date beside it in
`recorded` (`freshness_recorded` in the repo-profile list); "stale", "dormant" and
"archived" stay as they are. Filters match the recorded word, and "unconfirmed"
matches the words that read that way. A `status` or `lifecycle` filter with no match
returns the words that do match, with counts. This rule covers status, lifecycle and
freshness. A repo's attention state, the archive's maintained count and the words
inside a stored repo profile (which `get_repo_profile` returns as baked) are given as
recorded.

## Retrieval

BM25 over a baked index (no embeddings in v1 — the committed corpus is well under a thousand docs and the
calling LLM supplies the semantics). Titles are boosted. Plurals are folded by a small
rule in `src/bm25.ts` (no outside package): for words of four or more letters ending in
s but not ss, it tries `ies` to `y`, then drops `s`, then drops `es` (only after s, x, z,
ch, sh or o), and accepts only a
form that occurs in the corpus. A plural the corpus never writes in the singular is also
found from its singular, when that has four letters or more. Irregular plurals (analysis, analyses) do not match, and a short
exception list (news, https and a few more) keeps unrelated words apart. Only words from
the corpus are remembered, never words from a query. Pages with the words exactly as typed only break ties. Embeddings are a measured
Phase 3 upgrade, added only if retrieval quality proves insufficient.

## Layout

```
src/
  types.ts            corpus + projects + operant shapes
  bm25.ts             dependency-free BM25 + snippet (pure)
  graph.ts            link graph over essays, notes, chapters: paths, islands, cut points (pure)
  reading.generated.ts the points and links, built from the corpus by make check, npm test, build:cli and wrangler (git-ignored)
  layout.ts           seeded force layout for the reading map (pure)
  reading.ts          the two reading tools over the baked points and links (pure)
  links.ts            links between essays, notes, chapters, with the sentence behind each (pure, runs at build time)
  sentences.ts        where each sentence of a paragraph starts and ends (pure)
  tools.ts            createTools(corpus) -> the tools (pure, injectable)
  corpus.ts           loads the baked corpus + accessors
  corpus.generated.ts AUTO-GENERATED by build:corpus from the corpus.source.json pin
  server.ts           buildServer(): shared MCP core (tools + resources + prompts)
  index.ts            Cloudflare Worker transport (streamable HTTP)
  stdio.ts            Layer 2 stdio transport (the npx CLI)
  ui/                 MCP App views: pure renderers, iframe client, styles,
                      and app.generated.ts (AUTO-GENERATED by build:ui)
scripts/
	build-corpus.mjs    bakes Layer 0 and local OPERANT inputs into corpus.generated.ts
  probe-mcp.mjs        probes an MCP HTTP endpoint (saagar-mcp-kit driver + domain calls)
  audit-mcp.sh        connected MCPAudit scan of this server (dogfood)
  build-ui.mjs        bundles the MCP App client into src/ui/app.generated.ts
test/                 vitest: bm25, tools, renderers, full-protocol server tests
```

## Develop

From the repository root, use the pinned Node and npm versions from
`.node-version` and `package.json`. The checked-in public-safe corpus is enough
for routine checks; no sibling checkout, local portfolio import, signing key,
or Cloudflare credentials are needed.

```sh
npm ci
make check
```

`make check` runs lint, format validation, typecheck, tests, the stdio build and
protocol test, smoke, parity, and a package-content check. See
[CI](.github/workflows/ci.yml) for the same aggregate gate. `npm run dev` starts
the local Worker.

`npm run build:corpus` regenerates source from a sibling checkout or an explicit
network URL. The public site does not serve the OPERANT inputs, so a URL build
from it omits OPERANT; a custom URL can serve both files. The builder requires projects marked `public: true`, document titles,
and matching per-type counts. Index references must stay within their artifact
directory. Both OPERANT files must be present together or both absent.
Corpus generation is not required for ordinary fixture verification. `npm run
probe:mcp` targets the live Worker by default, and the connected audit starts a
local Worker and invokes the separately installed `mcp-audit` CLI. Keep those
separate from local gates; deployment and signing remain operator-gated as
described below.

## Corpus updates

`src/corpus.generated.ts` is baked from the `portfolio-index` commit pinned in
[`corpus.source.json`](corpus.source.json). That repository is private (its built
artifacts are the public saagarpatel.dev corpus), so fetching it needs a
read-only token in `PORTFOLIO_INDEX_TOKEN`; CI reads it from the
`PORTFOLIO_INDEX_READ_TOKEN` secret.

```sh
npm run corpus:verify   # fetch the pinned commit, re-bake, fail unless byte-identical
npm run corpus:rebake   # after editing the pin: re-bake the committed file from it
npm run corpus:diff -- <before.ts> <after.ts>   # what changed, in readable form
```

CI runs the same rebuild-and-hash check in its `corpus-rebuild` job, so the
committed corpus is always exactly what the committed generator makes from the
pinned source. Never edit the generated file by hand. On a PR that changes the
corpus, the same job writes a re-bake summary to its job summary: documents,
curated projects, repo profiles and OPERANT figures added, removed or changed,
with the fields that changed, plus curated project reorders and changes in
the index lists that a document or profile record does not already account for. That is the
readable account of a re-bake whose git diff is one 1.6 MB line. It never
fails the job: if it cannot read or parse a corpus file (say, after a generator
change to the file's wrapper), the step shows as failed and the job's result
still comes from the scope guard and the rebuild-and-hash check.

**Landing corpus changes (Saagar's decision for generated corpus files).** The
generated file is a single 1.6 MB line, beyond what a two-key review can read, so
it is excluded from two-key review and lands on the rebuild-and-hash check instead:

1. Generator, check, and other source changes go through the normal two-key
   review. They must be **output-preserving**: `corpus-rebuild` runs the PR's
   generator against the current pin and fails if the committed corpus would
   change, so refactors and fixes land normally.
2. A re-bake lands in its own PR: the pin bump in `corpus.source.json` plus the
   regenerated corpus from `npm run corpus:rebake`, and nothing else (CI fails a
   PR that changes the corpus alongside any other file). Before merging, confirm
   the changed files with `gh pr diff <n> --name-only` (a PR could also edit the
   workflow that enforces this), then merge only on a green `corpus-rebuild`
   check, pinned to the checked head with `gh pr merge --match-head-commit <sha>`.
3. Settled 2026-11-08 (Saagar left it to the recommendation): a generator
   change that alters the output is owner-merged, not routed through a
   two-key runner path exclusion. Such a change cannot satisfy either rule: its
   generator-only PR fails the rebuild, and its re-bake cannot carry generator
   code. Saagar merges that PR himself, with the regenerated corpus included: its
   scope-guard step fails as expected, and its rebuild step must pass, which
   still proves the corpus matches the new generator. Output-changing generator
   edits are rare (schema changes).

Dependabot PRs skip `corpus-rebuild`: they receive no Actions secrets, and their
dependency bumps cannot change the corpus.

Inspect either transport with the MCP inspector:

```sh
npx @modelcontextprotocol/inspector http://localhost:8787/mcp   # Layer 1 (HTTP)
npx @modelcontextprotocol/inspector node dist/stdio.js          # Layer 2 (stdio, after build:cli)
```

## Deploy (Layer 1)

```sh
npm run corpus:verify && npm run deploy  # wrangler deploy
npm run probe:mcp                        # post-deploy live MCP readback
```

The readback requires the live tool list to match this checkout exactly. To probe
the live Worker from a branch that adds a tool before it deploys, run
`npm run probe:mcp -- --allow-pending-tools`: expected tools missing from the
Worker are listed as `pendingTools`, and any tool the checkout does not expect
still fails.

Operator-gated (needs Cloudflare auth). v1 still deploys to the default
`portfolio-mcp.<account>.workers.dev` URL, and `npm run probe:mcp` uses that stable
Worker URL by default. Public discovery now advertises the verified custom endpoint
`https://mcp.saagarpatel.dev/mcp`; after any deploy, verify both the Worker and the
website manifest/readback path before changing `.well-known/mcp.json`.

`wrangler.jsonc` pins `workers_dev: true` so the public Worker URL stays live during any
future custom-domain experiments; do not remove it unless the website manifest has already
moved to a verified replacement endpoint.

## Publish (Layer 2)

Push a tag `v<version>` that matches `package.json`, on a commit of `main` whose CI has passed.
`.github/workflows/publish-npm.yml` runs the tests, builds the package and stages that
build as `saagar-portfolio-mcp`, with npm provenance. It goes public only after a
maintainer approves the staged version with their second factor, on npmjs.com or with
`npm stage approve`.

Once published, anyone can run it locally with `npx saagar-portfolio-mcp` (no install).

## Sign the manifest (optional trust signal)

Ed25519-sign `.well-known/mcp.json` so an agent or registry can verify it authentically
comes from Saagar (via `saagar-mcp-kit`'s signing CLI, Node built-in crypto):

```sh
npx mcp-kit-sign gen-key --manifest=../portfolio-index/.well-known/mcp.json  # one-time; private key -> .signing/ (gitignored, NEVER commit)
npm run sign                             # writes <manifest>.sig + publishes mcp-ed25519.pub
npm run sign:verify                      # checks manifest bytes against .sig + public key
```

Override paths with `--manifest=`/`--key=`/`--pub=`/`--sig=`.
Commit the `.sig` + `mcp-ed25519.pub` (never the private key) into portfolio-index next to the manifest, then
redeploy the site. Re-run `sign` whenever the manifest changes (it signs the exact served bytes).

For verification, configure `MCP_TRUSTED_PUBLISHER_PUB` to an independently provisioned public-key
file, then run `npm run sign:verify`. This invokes `mcp-kit-sign verify-pinned` once and accepts only
its JSON result for the independent-publisher-pin policy. The adjacent bundle key is not a trust root;
missing pins, invalid signatures, or an older CLI that does not report this policy fail closed. Key
selection and provisioning remain an operator responsibility.

## Audit posture

The server is read-only: it serves a baked corpus over the inbound MCP transport, runs no
shell commands and makes no caller-controlled requests. All 14 tools are annotated read-only.

Result of `MCPAudit` on December 24, 2026, with mcp-audit 3.0.0, before the two reading tools
were added: **grade D**. The check found
no shell, destructive or exfiltration capability in the tools, and counts no high-risk server
(`high_risk_servers: 0`). The D comes from the listed resources. MCPAudit reads words such as
"run" and "delete" in essay and note titles and summaries as signs of what a server can do, and
reports 21 high findings that way. It also reports low and medium findings on four tools, for
words such as "search", "url" and "update".

Repeated on January 1, 2027, with mcp-audit 4.2.0 and all 14 tools: again **grade D** with
`high_risk_servers: 0`, for the same reason. It reports 20 high findings on resources.

To repeat it, start a local copy with `npx wrangler dev --ip 127.0.0.1 --port 8787`. When it
says it is ready, run this in a second terminal. It connects only to the address in the file.

```sh
echo '{"mcpServers":{"portfolio":{"type":"http","url":"http://127.0.0.1:8787/mcp"}}}' > audit-target.json
uvx --from mcp-audits mcp-audit check --config audit-target.json --connect-all \
  --inject-check --ssrf-check --trifecta-check --shadow-check --details
```

`scripts/audit-mcp.sh` does both steps: it starts the local copy, runs this check, prints a summary
of the report and stops the copy again. It needs `uvx`.

## Status

### Stack

Node.js 24, npm 12.2.0, TypeScript, Cloudflare Workers, and the MCP SDK.

### Known risks

A URL-mode corpus build from the public site omits OPERANT, because the site
does not serve its inputs; a source that serves only one of the two files fails
the build. Worker deployment and package publication are not part of local
verification.

### Next steps

Keep the published MCP endpoint and signed discovery manifest in sync when an
operator authorizes a deployment. Registry publication remains a separate,
explicitly authorized release action.
