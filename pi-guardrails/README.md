# pi-guardrails

Pi extension enforcing three guardrails on tool calls.

## Rules

1. **Commit gate** (all processes, including subagents): `git commit` via `bash`/`powershell` is blocked until the `caveman-commit` SKILL.md has been read (via `read` or a shell command referencing it) in the session. Resets on `session_start`.
2. **Search gate** (main process only): search/investigation commands (`rg`, `grep`, `find`, `fd`, `findstr`, `ag`, `ack`, `tree`, `git grep`, `git ls-files`, `Select-String`, recursive `ls`/`dir`/`Get-ChildItem`) and built-in `grep`/`find`/`ls` tools are blocked; delegate to a `scout` (hc-agents skill). Filters after a pipe (`git status | grep x`) are allowed.
3. **Delegation gate** (main process only): the parent may launch `scout` and `test` (automatic roles) and `reviewer` only when the latest typed user message asks for a review (`/\breview/i`; hc child reports and extension messages never count; each new message resets it). This applies to `node .../hc-agent.mjs <role>`, to `hc run` of a coding agent (`pi --hc-role <role>`; `claude`, `codex`, ... and role/template names are always blocked), and to the `subagent` tool (single, `tasks`, `chain`, and `workflow: "parallel"`). Workflow scripts and resume/steer actions are blocked; listing, status, guide, and stop controls remain available. Non-agent `hc run` commands (builds, tests, servers) are allowed. `/review` launches directly and is not gated. Parent workflows were removed; legacy workflow entries in old sessions are ignored. Turning search protection off does not disable this rule. Child processes retain their own role allowlists.

## Environment variables

- `PI_SUBAGENT_CHILD` - `1` marks a pi-subagents background child process (search gate disabled).

## CLI flag

- `--hc-role <role>` - marks a pi started by the `hc-agents` launcher as a child (same effect as `PI_SUBAGENT_CHILD=1`). `hc run` cannot set environment variables, so the marker is a flag; it is visible in `process.argv` to every extension.
- `PI_GUARDRAILS_SEARCH` - `off` disables the search gate at startup.
- `PI_CAVEMAN_COMMIT_SKILL` - skill path shown in the block message (default `~/.agents/skills/caveman-commit/SKILL.md`).

## Command

- `/guardrails` or `/guardrails status` - show state.
- `/guardrails search off|on` - toggle the search gate.

## Install

Listed in `install.config.json` as `./pi-guardrails`; run the repo installer, then restart pi.

## Test

`npm test`

Background children load ambient extensions, including these guardrails. Foreground
pi-subagents sessions run in the parent process and do not load ambient extensions;
the process marker does not identify them. Use background delegation when the commit
gate must be enforced in a child. Never set a process-wide marker for foreground work.
