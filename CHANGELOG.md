# Changelog

## 0.2.0

What changed for people who run the package, since 0.1.0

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

- The corpus builder reports invalid project visibility, document titles, type
  counts, artifact references, and incomplete optional datasets before writing
  a bake.
- The re-bake report rejects missing required sections and reports changes to
  the relative order of curated projects.

- The release probe preserves equals signs in inline option values. For
  example, `--query=a=b` searches for `a=b`, and `--limit=1=x` raises a
  limit error.
