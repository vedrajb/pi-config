import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export function isSubagentProcess(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.PI_SUBAGENT_CHILD === "1";
}

// Herdr Core children cannot receive env vars from `hc run`, so the launcher marks them
// with the `--hc-role <role>` CLI flag (registered below) instead of PI_SUBAGENT_CHILD.
export function isHcChildProcess(argv: string[] = process.argv): boolean {
	return argv.some((arg) => arg === "--hc-role" || arg.startsWith("--hc-role="));
}

function isChildProcess(): boolean {
	return isSubagentProcess(process.env) || isHcChildProcess(process.argv);
}

// Best-effort shell split into command segments (does not respect quotes).
// includePipe=true also splits pipelines so every piped command is inspected.
function splitSegments(command: string, includePipe: boolean): string[] {
	const re = includePipe ? /\r?\n|;|&&|\|\||\|/ : /\r?\n|;|&&|\|\|/;
	return command.split(re).map((s) => s.trim()).filter(Boolean);
}

// Whitespace tokens with leading env assignments (FOO=1 cmd) dropped.
function tokens(segment: string): string[] {
	const t = segment.split(/\s+/).filter(Boolean);
	while (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) t.shift();
	return t;
}

function unquote(s: string): string {
	return s.replace(/^["']|["']$/g, "");
}

// Returns the git subcommand after optional global options, or undefined.
function gitSubcommand(t: string[]): string | undefined {
	if (!t.length || !/^git(\.exe)?$/i.test(unquote(t[0]))) return undefined;
	let i = 1;
	// Skip global options; -C/-c/--git-dir/--work-tree consume a value argument.
	while (i < t.length) {
		const a = t[i];
		if (a === "-C" || a === "-c" || a === "--git-dir" || a === "--work-tree") i += 2;
		else if (a.startsWith("-")) i += 1;
		else return a.toLowerCase();
	}
	return undefined;
}

export function isGitCommit(command: string): boolean {
	return splitSegments(command, true).some((seg) => gitSubcommand(tokens(seg)) === "commit");
}

// Normalise Windows separators so either path style matches.
export function isSkillRead(path: string): boolean {
	return path.split("\\").join("/").toLowerCase().endsWith("caveman-commit/skill.md");
}

const SEARCH_COMMANDS = new Set(["rg", "grep", "egrep", "fgrep", "find", "fd", "findstr", "ag", "ack", "tree", "select-string"]);
const LIST_COMMANDS = new Set(["ls", "dir", "get-childitem", "gci"]);

export function findSearchCommand(command: string): string | undefined {
	for (const seg of splitSegments(command, false)) {
		// Only the head of a pipeline counts; `cmd | grep x` is output filtering, not code search.
		const first = seg.split("|")[0];
		const t = tokens(first);
		if (!t.length) continue;
		const name = unquote(t[0]).replace(/\.exe$/i, "").toLowerCase();
		if (name === "git") {
			const sub = gitSubcommand(t);
			if (sub === "grep" || sub === "ls-files") return `git ${sub}`;
			continue;
		}
		if (SEARCH_COMMANDS.has(name)) return name;
		// Listing commands are only treated as search when recursive.
		if (LIST_COMMANDS.has(name)) {
			const args = t.slice(1);
			const recursive = args.some((a) => {
				if (/^-recurse$/i.test(a) || a.toLowerCase() === "/s") return true;
				if (name === "ls") return a === "-R" || a === "-r" || (/^-[A-Za-z]+$/.test(a) && /[Rr]/.test(a));
				return false;
			});
			if (recursive) return name;
		}
	}
	return undefined;
}

const SHELL_TOOLS = new Set(["bash", "powershell"]);
// Built via RegExp string: Node's TS type-stripper rejects some backslash regex literals.
const SKILL_IN_COMMAND = new RegExp("caveman-commit[\\\\/]skill\\.md", "i");
const SEARCH_TOOLS = new Set(["grep", "find", "ls"]);

// Parent workflows were removed. The parent may launch only these roles:
// scout and test automatically, reviewer only when the latest user message asks for a review.
export const AUTO_ROLES: ReadonlySet<string> = new Set(["scout", "test"]);
export const REVIEW_ROLE = "reviewer";

export function allowedRoles(reviewApproved: boolean): ReadonlySet<string> {
	return reviewApproved ? new Set([...AUTO_ROLES, REVIEW_ROLE]) : AUTO_ROLES;
}

// True when a typed user message asks for a review. hc child reports (`<hc from=...>`) are typed
// into the same input, so they never count as user approval.
export function isReviewRequest(text: string): boolean {
	const trimmed = text.trim();
	return !trimmed.startsWith("<hc") && /\breview/i.test(trimmed);
}

const NORMAL_SUBAGENT_ACTIONS = new Set(["list", "get", "models", "guide", "status", "doctor", "children.list", "stop", "interrupt", "dismiss", "inspector.open", "inspector.status", "inspector.close"]);

export function isScoutDelegation(input: any): boolean {
	return isAllowedDelegation(input, new Set(["scout"]));
}

// pi-subagents launch check: every launched agent (single, tasks, chain, or the built-in parallel
// workflow) must be one of `roles`; management actions stay available, workflow scripts do not.
export function isAllowedDelegation(input: any, roles: ReadonlySet<string>): boolean {
	if (!input || typeof input !== "object") return false;
	if (input.workflow === "parallel") {
		const tasks = input.args?.tasks;
		return input.agent === undefined && input.action === undefined && input.tasks === undefined && input.chain === undefined
			&& Array.isArray(tasks) && tasks.length > 0 && tasks.every((entry: any) => roles.has(entry?.agent)
				&& entry.workflow === undefined && entry.tasks === undefined && entry.chain === undefined);
	}
	if (input.workflow !== undefined) return false;
	if (input.action !== undefined) return NORMAL_SUBAGENT_ACTIONS.has(input.action);
	const launches = [];
	if (input.agent !== undefined) launches.push(input);
	for (const key of ["tasks", "chain"]) {
		if (input[key] !== undefined) {
			if (!Array.isArray(input[key]) || !input[key].length) return false;
			launches.push(...input[key]);
		}
	}
	return launches.length > 0 && launches.every((entry) => roles.has(entry?.agent)
		&& entry.workflow === undefined && entry.tasks === undefined && entry.chain === undefined);
}

// Coding agents that hc can host; launching any of these from the parent is delegation.
const HC_AGENT_PROGRAMS = new Set(["pi", "claude", "codex", "opencode", "grok", "agy", "cursor-agent", "gemini"]);
// Known role/template names (hc treats an unknown program name as a template).
const HC_ROLE_NAMES = new Set(["scout", "test", "plan", "worker", "reviewer", "oracle", "architect", "simplifier"]);
// `hc run` options that consume the following argument.
const HC_RUN_VALUE_OPTIONS = new Set(["--name", "--cwd", "--on", "--label", "--parent", "--timeout"]);

function programName(token: string): string {
	return unquote(token).split(/[\\/]/).pop()!.replace(/\.(exe|cmd|bat|ps1)$/i, "").toLowerCase();
}

// Value of `--hc-role` in pi arguments, or undefined when absent.
function hcRoleArg(args: string[]): string | undefined {
	for (let i = 0; i < args.length; i++) {
		const a = unquote(args[i]);
		if (a === "--") return undefined;
		if (a === "--hc-role") return unquote(args[i + 1] ?? "");
		if (a.startsWith("--hc-role=")) return a.slice("--hc-role=".length);
	}
	return undefined;
}

// Returns a description of the first agent launch in a shell command whose role is not in `roles`,
// or undefined. Covers `hc run [options] <program|template> ...` and the hc-agents launcher
// (`hc-agent.mjs <role>`). Non-agent programs (builds, tests, servers) started through `hc run` are
// not delegation. Templates are never allowed: the launcher is the only supported role entry point.
export function findHcAgentLaunch(command: string, roles: ReadonlySet<string> = new Set(["scout"])): string | undefined {
	for (const seg of splitSegments(command, true)) {
		const t = tokens(seg);
		// Only `node .../hc-agent.mjs <role>` is a launch; reading or editing the script is not.
		const launcher = t.length && programName(t[0]) === "node" ? t.findIndex((a) => /hc-agent\.mjs["']?$/i.test(a)) : -1;
		if (launcher >= 0) {
			const role = t.slice(launcher + 1).map(unquote).find((a, i, all) => !a.startsWith("-") && !["--name", "--cwd"].includes(all[i - 1]));
			if (role === undefined || !roles.has(role)) return `hc-agent.mjs ${role ?? "<missing role>"}`;
			continue;
		}
		const hcIndex = t.findIndex((a) => programName(a) === "hc");
		if (hcIndex < 0 || unquote(t[hcIndex + 1] ?? "") !== "run") continue;
		let i = hcIndex + 2;
		while (i < t.length && unquote(t[i]).startsWith("-") && unquote(t[i]) !== "--") i += HC_RUN_VALUE_OPTIONS.has(unquote(t[i])) ? 2 : 1;
		if (unquote(t[i] ?? "") === "--") i += 1;
		if (i >= t.length) continue;
		const program = programName(t[i]);
		if (program === "pi") {
			const role = hcRoleArg(t.slice(i + 1));
			if (role === undefined || !roles.has(role)) return `pi --hc-role ${role || "<missing>"}`;
		} else if (HC_AGENT_PROGRAMS.has(program) || HC_ROLE_NAMES.has(program)) return program;
	}
	return undefined;
}

export default function (pi: ExtensionAPI): void {
	const env = process.env;
	// Registered so pi accepts the child marker passed by the hc-agents launcher.
	pi.registerFlag?.("hc-role", { description: "Role of a pi started by the hc-agents launcher (marks a child process)", type: "string" });
	let skillRead = false;
	let searchGateEnabled = env.PI_GUARDRAILS_SEARCH !== "off";
	const skillPath = env.PI_CAVEMAN_COMMIT_SKILL ?? join(homedir(), ".agents", "skills", "caveman-commit", "SKILL.md");

	// Reviewer approval comes only from the user's latest typed message; each new message resets it.
	let reviewApproved = false;

	// Skill-read state is per session; new/resumed/forked sessions must read it again.
	pi.on("session_start", () => {
		skillRead = false;
		reviewApproved = false;
	});
	pi.on("input", (event: any) => {
		if (event?.source === "extension") return undefined;
		reviewApproved = typeof event?.text === "string" && isReviewRequest(event.text);
		return undefined;
	});

	pi.on("tool_call", (event: any) => {
		const tool = String(event.toolName ?? "").toLowerCase();
		const input = event.input ?? {};
		const command: string = typeof input.command === "string" ? input.command : "";
		const roles = allowedRoles(reviewApproved);
		const roleRule = "The parent may launch scout and test automatically; reviewer only after the user asks for a review (or runs /review). "
			+ "If a review seems warranted, recommend it and ask the user.";
		if (!isChildProcess() && SHELL_TOOLS.has(tool)) {
			const launch = findHcAgentLaunch(command, roles);
			if (launch) {
				return {
					block: true,
					reason: `Agent launch blocked by guardrails (${launch}). ${roleRule} Launch roles with the hc-agents skill (hc-agent.mjs <role> ...).`,
				};
			}
		}
		if (!isChildProcess() && tool === "subagent" && !isAllowedDelegation(input, roles)) {
			return {
				block: true,
				reason: `Subagent launch blocked by guardrails. ${roleRule} Workflow scripts and resume/steer actions are not available.`,
			};
		}

		// Track caveman-commit SKILL.md reads (read tool or e.g. `cat` in a shell).
		if (tool === "read") {
			const p = input.path ?? input.file_path;
			if (typeof p === "string" && isSkillRead(p)) skillRead = true;
		} else if (SHELL_TOOLS.has(tool) && SKILL_IN_COMMAND.test(command)) {
			skillRead = true;
		}

		// Commit gate: applies to every process that loads this extension.
		if (SHELL_TOOLS.has(tool) && isGitCommit(command) && !skillRead) {
			return {
				block: true,
				reason: `Commit blocked by guardrails: read the caveman-commit skill first (read ${skillPath}) and write the message per its rules, then retry.`,
			};
		}

		// Search gate: main agent only, so scouts/workers can still search.
		if (!isChildProcess() && searchGateEnabled) {
			if ((SHELL_TOOLS.has(tool) && findSearchCommand(command)) || SEARCH_TOOLS.has(tool)) {
				return {
					block: true,
					reason:
						'Search blocked by guardrails: delegate codebase search/investigation to a scout (hc-agents skill: hc-agent.mjs scout -- "<task>"). Use read only for files whose path you already know. User can disable with /guardrails search off.',
				};
			}
		}
		return undefined;
	});

	pi.registerCommand("guardrails", {
		description: "Guardrails status or toggle: /guardrails [status|search on|search off]",
		handler: async (args: string, ctx: any) => {
			const a = (args ?? "").trim().toLowerCase().replace(/\s+/g, " ");
			let msg: string;
			if (a === "search off") {
				searchGateEnabled = false;
				msg = "Guardrails: search gate off";
			} else if (a === "search on") {
				searchGateEnabled = true;
				msg = "Guardrails: search gate on";
			} else if (a === "" || a === "status") {
				msg = `Guardrails: search gate ${searchGateEnabled ? "on" : "off"}, skillRead=${skillRead}, subagent=${isSubagentProcess(process.env)}, hcChild=${isHcChildProcess(process.argv)}`;
			} else {
				msg = "Usage: /guardrails [status|search on|search off]";
			}
			if (ctx?.hasUI) ctx.ui.notify(msg, "info");
		},
	});
}
