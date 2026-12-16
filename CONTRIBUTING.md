# Contributing

Issues and pull requests are welcome. This repository is currently a beta:
changes should keep the default path local-only and preserve fail-closed recall.

## Development

Requirements: Node.js 22.16 or later and npm. No install step is required for
the unit tests.

```powershell
npm test
```

The public unit suite uses temporary SQLite databases and synthetic memories.
Desktop integration scripts under `pilot/` additionally require a local
DeepSeek Harness installation and are only for maintainers on that host.

## Change rules

1. Do not commit user databases, logs, API keys, private project paths or model
   weights.
2. A model output is evidence input, not an instruction. Keep the host-side
   allowlists, exact-ID validation and project isolation.
3. Do not make an unknown condition apply by falling back to a more permissive
   heuristic. It is acceptable to ask or stay silent.
4. Add or update tests for every behaviour change. Record experimental numbers
   with the exact dataset, code revision and whether the test was blind.
5. Mention any change to the decision-provider payload or privacy boundary in
   the pull request.
