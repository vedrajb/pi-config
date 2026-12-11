# Pi agents

The main Pi session implements directly. It delegates to three roles, launched as
Herdr Core (`hc`) terminals through the `hc-agents` skill
([details](pi-custom-commands/README.md#herdr-core-agents-hc-agents-skill)).
[pi-subagents](https://github.com/nicobailon/pi-subagents) stays installed: its
`subagent` tool follows the same role policy, and the profile commands use its status RPC.

## Install and migrate

```powershell
node install.mjs --dry-run
node install.mjs
```

The installer validates inputs and backs up existing `settings.json`, `AGENTS.md`,
and `agents/` under `~/.pi/agent/backup-open-agents/<unique-directory>/`. It installs
pi-subagents and local extensions, deploys definitions, merges the `## Delegation`
instructions (and removes the obsolete `Complex / Architect Workflow` and `Plan mode`
sections), merges settings, and finally runs `pi uninstall npm:pi-open-agents`.

Unrelated settings, packages, instructions, and extra agent files are preserved.
Failures stop subsequent steps; backups remain available for manual recovery.

Restart Pi after migration. Agent definitions deploy from `.pi.user/agents/` into
`~/.pi/agent/agents/`. Other extra agent files there are kept, except the retired roles
listed in `install.config.json` `removeAgents` (`plan`, `worker`, `oracle`, `architect`):
the installer moves those into `~/.pi/agent/.trash/agents/<timestamp>/` (never deletes them).
A name that is still supplied by `.pi.user/agents/` stops the install before any step runs.

## Roles and models

| Agent | Model (claude profile) | Thinking | Launch | Purpose |
| --- | --- | --- | --- | --- |
| [scout](.pi.user/agents/scout.md) | `anthropic/claude-haiku-5-5` | Low | Automatic | Read-only repository investigation. |
| [test](.pi.user/agents/test.md) | `anthropic/claude-sonnet-5-5` | Medium | Automatic after code changes | Write tests for new/changed code, run relevant suites, report failures. Edits only uncommitted test files. |
| [reviewer](.pi.user/agents/reviewer.md) | `openai/gpt-6.1-sol` | High | Manual (`/review` or user request) | Independent review; reports defects without editing. |

Models follow the active `/profile` (`subagents.agentOverrides`), falling back to the
agent frontmatter. All roles are leaves (`maxSubagentDepth: 0`), inherit project
instructions, exclude the global parent instructions, and load no skills.

## Delegation policy

- The parent launches `scout` for any search or investigation and `test` after code
  changes without asking. Independent scout/test tasks may run in parallel.
- The test agent reports every failure and any committed tests that need updating; the
  parent relays them so the user can decide.
- The parent never launches `reviewer` on its own. It recommends a review and asks; it
  may launch one when the latest user message asks for a review, or the user runs `/review`.
- [pi-guardrails](pi-guardrails/README.md) enforces this for `hc run`, the launcher, and
  the `subagent` tool, and blocks repository search in the parent.

## Validate after installation

In a fresh Pi session inside Herdr Core, check in a disposable project:

1. A search request launches a scout (`hc ls` shows it); the parent's own `rg` is blocked.
2. After a code change, a test agent is launched and its failures are relayed.
3. Asking the agent to launch a reviewer without asking for a review is blocked;
   "please review this" or `/review` launches one.
4. Launching any other role (`hc-agent.mjs worker`, `hc run claude`) is blocked.
5. Children report back with `<hc from=...>` messages and write their report files.
