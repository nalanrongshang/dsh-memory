# Security policy

DSH Memory stores project memories locally in SQLite. It does not operate DSH,
browser profiles, credentials or external accounts.

## Report a vulnerability

Please use GitHub's private security advisory form for the repository. Do not
put API keys, private conversations, memory databases or other personal data in
a public issue.

## Data boundaries

- **Normal mode** is local-only. It does not send requests to a model provider.
- **Smart mode with a remote decision model** sends only the current user text
  (bounded and rejected if credential-like), plus the task name, conditions and
  action of eligible experience candidates. It does not send the SQLite file,
  full conversation history, source bodies or the API key outside the
  Authorization header.
- **Smart mode with local semantic files** uses the local `%LOCALAPPDATA%\\DSH-Memory\\semantic-v1`
  model directory and makes no network request.
- API keys are read from environment variables and are never written to the
  database, logs, UI state or repository.

If you believe the decision-provider payload contains data that should not leave
the machine, leave smart mode off and remove the decision-provider environment
variables.
