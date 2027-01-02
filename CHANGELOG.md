# Changelog

## 0.3.0

What changed for people who run the package, since 0.2.0

- Added: answers say how old their data is. `list_projects`, `show_project_gallery`,
  `show_project_timeline`, `list_repo_profiles` and `get_repo_profile` (under `dated`) give `as_of` (the
  date the list was baked) and `age_days` (whole days from then to the moment of the
  call). `search`, `list_corpus`, `get_profile` and `get_operant_results` give `as_of`.
- Changed: once a project list or repo-profile index is more than 31 days old, a status,
  lifecycle or freshness word that claimed current activity ("active", "recent",
  "fresh") reads "unconfirmed". The word as recorded, and its date, stay beside it (in
  `recorded` on a project, a card or a timeline event, and in `freshness_recorded` on a
  repo profile in the index). Words that claim nothing current ("stale", "dormant",
  "archived") are unchanged. The lifecycle counts for the whole archive follow the same
  rule, with `unconfirmed_words` naming the recorded words they hide. `status` and
  `lifecycle` filters still match the recorded word, and also match "unconfirmed".
  Attention states and the maintained count are given as recorded. The gallery and timeline views show
  the date, the age and the recorded word, and a card says "Last active" with its
  date instead of "Active".
- `get_repo_profile` returns the stored profile exactly as baked, every recorded word
  included. What the server adds sits under one new key, `dated`, which the profile's
  checksum does not cover.
- Changed: a `status` or `lifecycle` filter with no match, such as "archived", now returns the words
  that do match with their counts (`no_match`), and says how many projects in the wider
  archive have that lifecycle but are counted, not listed.
- Changed: `search` folds plurals. "memories" finds what "memory" finds, and the
  reverse, including words the corpus writes only in the plural (singulars of four letters or more). Irregular plurals and a
  short list of look-alike words do not match. Pages that hold the words exactly as typed come first
  among equal scores. A snippet centers on the word that matched.
- The package reads the clock on each call, so a long-running server keeps counting.

## 0.2.0

What changed for people who run the package, since 0.1.0

- Changed: tool results now carry `isError`: `true` for an error such as an unknown
  document id, which 0.1.0 returned like a normal result, and `false` otherwise. The
  `show_*` tools and `play_demo` leave it out when they succeed.
- Changed: reading an essay, chapter or note resource that does not exist returns an
  error (-32603) instead of empty `contents`.
- Changed ids: `book/9-the-knowledge-substrate` is now `book/10-...`,
  `book/10-context-is-the-budget` is `book/11-...`, `book/11-the-operators-artifact` is
  `book/14-...`, and `notes/guard-that-doesnt-trust-itself` is `writing/...`. Their
  resource addresses changed too.
- Removed pages: `map/index`, `now/index`, `uses/index`, `verification-capital/index`
  and `verification-chain/index`.
- Changed: no project has the status "archived" any more, so `list_projects` with that
  status returns none; "recent" is new.
- Changed: refusals of invalid arguments have a different text. The limits are the same.
- Changed: tool input schemas no longer say `additionalProperties: false`. Unknown
  arguments are ignored, as before.
- `list_corpus`, `list_projects`, `get_profile` and `get_operant_results` can be called
  without `arguments`; 0.1.0 refused that.
- `get_document` answers "No document" for ids such as `constructor`, which gave a
  protocol error.
- `search` with a `section` looks through all matches, not only the first 50.
- `list_corpus` and `get_document` give a `status` for essays, notes and some pages.
- The resource list includes the five MCP Apps views (`ui://portfolio/...`).
- Eight new tools:
  - `list_repo_profiles` and `get_repo_profile` for public repository profiles.
  - `show_project_gallery`, `show_project_timeline`, `show_operant_results` and
    `play_demo`, which draw cards and playable demos in clients with MCP Apps.
  - `find_reading_path` returns the shortest chain of links between two essays, notes
    or numbered book chapters, with the sentence that holds each link.
  - `show_reading_map` draws those pieces and the links between them as a map in
    clients with MCP Apps, and lights the path between two you pick.
- `get_profile` takes "now" and "uses" from the About page when they have no page of
  their own.
- The corpus is a newer bake of the site.
- The package now asks for Node 24 (24.21.0 or later) and npm 12.2.0. Other versions
  get a warning from npm.
- Releases are built and published from GitHub, with npm provenance.

In the repository

- The HTTP server answers 405 to anything but POST and OPTIONS on `/mcp`, and an
  internal failure comes back as a JSON-RPC error with status 500.
- The corpus builder reports invalid project visibility, document titles, type
  counts, artifact references, and incomplete optional datasets before writing
  a bake.
- The re-bake report rejects missing required sections and reports changes to
  the relative order of curated projects.

- The release probe preserves equals signs in inline option values. For
  example, `--query=a=b` searches for `a=b`, and `--limit=1=x` raises a
  limit error.
