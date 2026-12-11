# Pi custom commands

Parent workflows (`/plan`, `/architect`, `/normal`, `start_implementation`, and the
Ctrl+Shift+Left/Right cycling shortcuts) were removed. The parent always implements directly
and may delegate only to three roles, launched as Herdr Core terminals:

| Role | Launch | Purpose |
| --- | --- | --- |
| `scout` | Automatic (the agent launches it without asking) | Read-only repository investigation. |
| `test` | Automatic after code changes | Writes tests and runs the relevant suites; reports failures to the parent. |
| `reviewer` | Manual: `/review`, or when the user asks | Independent read-only review. |

`agent-shortcuts.ts` adds this delegation policy to the system prompt, registers `/review`,
and shows the selected model profile above the input (`Profile: codex`). The guardrails
extension enforces the role policy.

`/review <instructions>` starts a one-shot, read-only `reviewer` in Herdr Core through the
`hc-agents` launcher. For example, `/review check the current diff for regressions`.
With no instructions, it reviews current uncommitted changes. The reviewer reports back
with `hc send` and writes its full result to the report file shown when it starts. The
command keeps the parent model, thinking level, and tools unchanged, uses the configured
reviewer model, and requires running inside Herdr Core. Run `/reload` after updating this extension.

## Herdr Core agents (`hc-agents` skill)

The package ships the `hc-agents` skill (`skills/hc-agents/`). When pi runs inside
Herdr Core (`HC_TERMINAL_ID` set), `node skills/hc-agents/scripts/hc-agent.mjs <role> [--name n] [--cwd d] [--dry-run] -- <task>`
starts the role from `~/.pi/agent/agents/<role>.md` as a visible, interactive pi in an
`hc` terminal. Model and thinking come from `subagents.agentOverrides`, falling back to the agent frontmatter.
Roles with `inheritGlobalContext: false` start with `--no-context-files` plus the project's own
`AGENTS.md`/`CLAUDE.md`, so they do not follow the parent's delegation rules.
The task is passed as a file (`@task.md`) because `pi` is a `.cmd` shim on Windows.
The child is marked with `--hc-role <role>` and reports back with `hc send`; its full result is written to a report
file under `%TEMP%\pi-hc-agents`. Independent scout/test tasks may run in parallel; wait with `hc wait --children all`.
hc templates are not used: on Windows hc starts them through `sh`, which is not on the core's PATH.
Child processes marked with `--hc-role` (or `PI_SUBAGENT_CHILD=1`) skip the profile and `/review` registrations.

## Model profiles

Profiles select the parent and role models:

```text
/profile                 Show last applied profile, current model and saved mappings
/profile list            List profile names
/profile codex           Apply the codex profile
/profile claude          Apply the claude profile
```

**Ctrl+Shift+Up** cycles profiles forward; **Ctrl+Shift+Down** cycles backward.
The cycle includes built-ins followed by custom profiles in configuration order,
wraps around, and routes through `/profile` with the same validation and reload.
Without a selected profile, Up starts at the first and Down at the last. Use the
shortcuts while idle; during an active turn they show a reminder without switching.
They dispatch the existing profile command rather than starting a model turn.
Run `/reload` after updating the extension to register these keys. On platforms
where these keys overlap fullscreen transcript navigation, keybinding conflicts
may need to be resolved; Windows/WSL normally use Ctrl+Up/Down for that navigation.

| Target | codex | claude |
| --- | --- | --- |
| Parent selected/default | openai / sol | anthropic / sonnet |
| Scout | openai / luna | anthropic / haiku |
| Test | openai / terra | anthropic / sonnet |
| Reviewer | anthropic / opus | openai / sol |

Selectors match exact providers and delimited family tokens in model IDs, not
version numbers. `openai` never silently selects `openai-codex`. Models come from
Pi's current `/scoped-models` list; an empty scope means all available models,
matching Pi's unscoped behavior. A single match is selected automatically. Multiple
matches open a chooser with full IDs; the same selector is chosen once per switch.
Missing matches, missing credentials, or cancellation leave settings unchanged.
Ambiguous selections require an interactive/RPC UI; no highest-version guessing.

Definitions live in global `<agent-dir>/settings.json` (`~/.pi/agent` by default,
or `PI_CODING_AGENT_DIR`). Built-ins also work before installing their definitions.
To add or replace a profile, edit the `modelProfiles.profiles` object:

```json
{
  "modelProfiles": {
    "profiles": {
      "custom": {
        "model": { "provider": "openai", "family": "sol" },
        "agents": {
          "scout": { "provider": "anthropic", "family": "haiku" },
          "test": { "provider": "openai", "family": "terra" },
          "reviewer": { "provider": "anthropic", "family": "opus" }
        }
      }
    }
  }
}
```

Each profile requires `model` and selectors for scout, test, and reviewer;
additional agent roles may be included. Reapplying a profile resolves its selectors
against the current model scope, allowing versions to change without editing the
profile.

### First-install default

When `settings.json` does not exist **at the start of installation**, the installer
queues Claude as `modelProfiles.pendingDefault: "claude"`. Pi applies it on the
first idle interactive/RPC startup after pi-subagents is ready, through the same
`/profile claude` command and scoped-model, credential, and conflict checks. Missing
models/authentication or cancelled ambiguity leave it pending, not falsely active;
authenticate and run `/profile claude`, or reload to retry. Headless sessions do not
auto-switch. `/profile` shows the pending default separately from the active profile.

Existing settings files, even empty ones or ones with no selected profile, never
receive this automatic default. Reinstalling preserves any selected profile and
model defaults. Successful selection of any profile clears the pending request,
so choosing Codex cannot be undone by a later automatic Claude switch.

Applying a profile persists concrete `defaultProvider`, `defaultModel`, agent
`subagents.agentOverrides.<role>.model` values, and `modelProfiles.active`. Other
settings, thinking levels, and override fields are retained. The current parent
model changes too. Pi reloads automatically to refresh subagent configuration;
a one-time session receipt restores the current effort after reload. If the new
model cannot preserve that effort, selection is rejected before settings change.
`/normal` subsequently restores the newly saved profile parent default.

Switching waits for the parent to be idle and requires no active/queued subagents
in the current session. The installed pi-subagents v1 status RPC must respond;
missing/unverifiable status fails closed. Other Pi sessions are not reconfigured
live and should be reloaded separately when idle. Project model/default overrides,
disabled target agents, and provider-scoped model conflicts must be resolved first.
Enforced subagent model scopes are checked before saving. Per-run model overrides
still take precedence; profiles do not change delegation rules or force launches.

Settings writes use a same-directory temporary file and atomic replacement,
retain a unique exact backup in `<agent-dir>/profile-backups/`, and detect edits
made during selection before replacing settings. Avoid simultaneous settings edits
from other Pi instances. Pre-reload failures restore the previous model/effort
and, if already written, settings (unless a concurrent edit prevents safe rollback).
A reload/activation failure is reported explicitly with the backup path; run
`/reload` to retry a pending activation or restore the backup and reload. Do not
restore a backup blindly over settings changed afterward. Runtime profile selection
does not rewrite this repository's `.pi.user/settings.json` template.

The installer adds missing built-in definitions while preserving user profiles,
active selection, defaults, and unrelated settings in existing installations. Agent Markdown files are not
rewritten by the profile command.

To install the package globally from the workspace root:

```powershell
pi install .\pi-custom-commands
```

Pi loads the package from this workspace path without copying it. Keep the
package directory here and run `/reload` or restart Pi after installing or
changing it.

To run its tests:

```powershell
npm test --prefix .\pi-custom-commands
```
