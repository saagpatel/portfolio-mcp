# Stateless fixture host notes

- codex: could-not-connect: No successful fixture_ping response. Last request was initialize (HTTP 400, JSON-RPC -32020). (initialize: yes; session header: no)
- cursor: could-not-connect: Cursor agent did not load the project-level .cursor/mcp.json server in this run (zero requests reached the fixture); in the first run on the same day it loaded it and matched (initialize: no; session header: no)
- antigravity: could-not-connect: Antigravity CLI has no per-invocation or project-level MCP configuration (agy --settings rejects mcpServers; agy mcp add writes global settings, which this check must not change) (initialize: no; session header: no)
