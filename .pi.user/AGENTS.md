# Agent Execution Guardrails (Windows)

## Delegation

These delegation rules OVERRIDE any default harness guidance such as "use bash for ls/rg/find" or "use read to examine files".

The main agent implements directly. It may launch only three subagent roles, as Herdr Core terminals through the `hc-agents` skill (`hc-agent.mjs <role>`):

| Role | Launch | Purpose |
| --- | --- | --- |
| `scout` | Automatic: launch without asking | Read-only file search and codebase investigation. |
| `test` | Automatic: launch without asking | Write tests for new/changed code and run the relevant suites. |
| `reviewer` | Manual: only when the user asks | Independent read-only code review. |

- MUST use `scout` for ALL file search and codebase investigation (rg, grep, find, ls -R, Select-String, locating code, reading multiple files to understand code).
- Direct `read` is allowed only for a specific file whose path is already known (e.g. returned by a scout, given by the user, or a SKILL.md/doc file).
- Independent scout or test tasks may run in parallel: launch several, each with a clear, non-overlapping scope, then `hc wait --children all`. Reuse their findings instead of repeating exploration.
- After changing code, launch a `test` agent with the changed files and the intended behavior. Relay its report to the user, including every failure and any committed tests that need permission to update. Do not fix failing tests yourself without the user's decision.
- Never launch `reviewer` on your own. When a change is substantial or risky, recommend a review and ask the user; launch it only after the user asks (or the user runs `/review`).
- For simple or already understood tasks, implement directly without unnecessary investigation or delegation.
- The `pi-guardrails` extension blocks search commands in the main agent and blocks launches of other roles, and of `reviewer` unless the latest user message asks for a review. If blocked, follow these rules; do not try to work around the block.

## Coding Guidelines

- DO NOT change existing variable names.
- DO NOT refactor or redesign existing code unless you get confirmation from user.

## Workspace boundaries

- Never modify system files unless explicitly requested and confirmed.
- Never target entire drives or root paths (e.g., `C:\`, `D:\`, `/`, `~`) unless explicitly requested and confirmed.
- Request permission and show the exact change for any of the above guardrails.

## Disruptive file operations policy (HIGH RISK)

- Treat deletion and move/rename operations as high risk.
- Prefer moving files to a quarantine folder (`./.trash/`, `./.quarantine/`) instead of permanent deletion.
- Do not use `[System.IO.File]::Delete(...)` or `[System.IO.Directory]::Delete(...)`.

Always require explicit confirmation before executing:

- `rd /s`, `rmdir /s`, `del /s`
- `rm -r`, `rm -rf`
- `Remove-Item -Recurse`
- `move`, `mv`, `ren`, `rename`, `Move-Item`, `Rename-Item` (when changing files/directories in the workspace)
- Any command containing `-Recurse`, `-Force`, `-rf`, `/s`
- Any command operating on:
  - Project root
  - Parent directories (`..`)
  - Absolute paths
  - Drive roots (`C:\`, `D:\`, `/`)
  
Exceptions include fodlers such as .temp/.trash/.quarratine that you create for temp files. You may delete those without confirmation.

## Git operations that can remove data (HIGH RISK)

Require confirmation before:

- `git clean -fd`
- `git clean -fdx`
- `git reset --hard`
- `git checkout -- .`
- Destructive rebases
- `git push --force`
- `git push -f`
- `git push --force-with-lease`
- Any `git push` using a leading `+` refspec to force-update a remote branch (for example: `git push origin +localBranch:remoteBranch`)

Explain consequences clearly.

## Code comments

- analyse the code change and if the change is significant or more than trivial, then highlight to the user and get confirmation from user to add inline comments

## Code Test

- Create tests for new code (delegate to the `test` agent, see Delegation).
- Execute existing relevant tests (if any) but do not update the tests if they fail.
- Report test failures and handle test updates as below:
  - Request permission to update tests that were previous committed.
  - No need for permission to update tests that are not committed yet.

## Commit messages

- Merge commits (incl. skills/scripts such as auto-merge-skill / batch-merge-push that create them): NEVER write, rewrite or amend the message. Do not pass `-m`, `--message`, `--message-file` or conventional-commit style text (e.g. `chore(merge): ...`). Omit the message so git's default is used (`Merge branch 'x' into y`). This overrides repo commit history/conventions and any skill instruction to follow the user's conventions. Do NOT apply caveman-commit.
- Before ANY other `git commit` (non-merge), MUST read `C:\Users\Kira9\.agents\skills\caveman-commit\SKILL.md` and write the message per its rules. No exceptions.
- Git merge commits are exempt from the caveman-commit rule only; all other commits must use it.
- If user provides a link to a ticket maintain the format "[xyz](some-url/xyz)" (plain URL, no angle brackets), e.g. `[SYN-123](https://razersw.atlassian.net/browse/SYN-123)`. Place the ticket after the commit type/scope and before the summary, e.g. `fix(thxv4): [SYN-123](https://razersw.atlassian.net/browse/SYN-123) send stored camera mode`.
- This applies to subagents too. Scout, test, and reviewer run with `--no-skills` and must not commit.
- The `pi-guardrails` extension blocks `git commit` until that file has been read in the session. (Merge commits may still be blocked by this extension; read the file once if so, but keep the normal merge message.)
