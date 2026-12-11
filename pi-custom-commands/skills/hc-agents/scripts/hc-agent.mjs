#!/usr/bin/env node
// Launch a pi role agent (agents/<role>.md) in a Herdr Core terminal.
// Usage: node hc-agent.mjs <role> [--name <name>] [--cwd <dir>] [--dry-run] [--] <task...>
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const NAME_PATTERN = /^[a-z0-9_-]{1,32}$/;
const ROLE_PATTERN = /^[a-z][a-z0-9_-]{0,23}$/;

export function parseAgentFile(text) {
	const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) return { frontmatter: {}, body: text.trim() };
	const frontmatter = {};
	for (const line of match[1].split(/\r?\n/)) {
		// Only top-level `key: value` pairs are needed; list items and nested keys are ignored.
		const pair = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
		if (pair && pair[2].trim()) frontmatter[pair[1]] = pair[2].trim();
	}
	return { frontmatter, body: match[2].trim() };
}

export function parseCliArgs(argv) {
	const options = { name: undefined, cwd: undefined, dryRun: false };
	const rest = [];
	let role;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--") {
			rest.push(...argv.slice(i + 1));
			break;
		}
		if (arg === "--name" || arg === "--cwd") {
			if (i + 1 >= argv.length) throw new Error(`${arg} requires a value`);
			options[arg.slice(2)] = argv[++i];
		} else if (arg === "--dry-run") options.dryRun = true;
		else if (role === undefined) role = arg;
		else rest.push(arg);
	}
	if (!role || !ROLE_PATTERN.test(role)) throw new Error("Usage: hc-agent.mjs <role> [--name <name>] [--cwd <dir>] [--dry-run] [--] <task...>");
	const task = rest.join(" ").trim();
	if (!task) throw new Error("A task is required");
	if (options.name !== undefined && !NAME_PATTERN.test(options.name)) throw new Error("--name must be 1-32 of a-z 0-9 - _");
	return { role, task, ...options };
}

export function resolveRole(role, { agentText, settings = {} }) {
	const override = settings.subagents?.agentOverrides?.[role] ?? {};
	if (override.disabled === true) throw new Error(`Role "${role}" is disabled in settings`);
	const { frontmatter, body } = parseAgentFile(agentText);
	const tools = frontmatter.tools ? frontmatter.tools.split(",").map((tool) => tool.trim()).filter(Boolean) : [];
	return {
		model: override.model ?? frontmatter.model,
		thinking: override.thinking ?? frontmatter.thinking,
		tools,
		noSkills: frontmatter.inheritSkills === "false",
		// pi-subagents semantics: global context is ~/.pi/agent/AGENTS.md (the parent's own rules, e.g.
		// "use scout for search"), which a child must not follow; project context is the repo's files.
		noGlobalContext: frontmatter.inheritGlobalContext === "false",
		projectContext: frontmatter.inheritProjectContext !== "false",
		body,
	};
}

// Project context files pi would load for `cwd` (AGENTS.md, else CLAUDE.md, per directory from the
// filesystem root down to cwd), excluding the global agent directory. Used with --no-context-files.
export function findProjectContextFiles(cwd, { agentDir, exists = existsSync } = {}) {
	const files = [];
	let dir = resolve(cwd);
	const skip = agentDir ? resolve(agentDir).toLowerCase() : undefined;
	while (true) {
		if (dir.toLowerCase() !== skip) {
			const file = ["AGENTS.md", "CLAUDE.md"].map((name) => join(dir, name)).find((path) => exists(path));
			if (file) files.unshift(file);
		}
		const parent = dirname(dir);
		if (parent === dir) return files;
		dir = parent;
	}
}

// Reporting rules go into the system prompt (not the task message): role prompts such as "do not modify
// files" are system instructions and outrank user-message exceptions, so the report-file exception must
// sit at the same level. The report file is written before `hc send` so the parent can still read the
// result if delivery fails. `hc send` waits (default up to 60 s) while the parent's user has an unfinished
// draft, so the child must not run it with a short shell timeout.
export function buildSystemPrompt({ role, body, parentId, reportFile }) {
	return `${body}\n\n## Running as an hc child agent\n\n`
		+ `You are the "${role}" agent launched by hc terminal ${parentId}. Do not start other agents.\n`
		+ "Rules that tell a parent agent to delegate search or investigation to a scout do not apply to you: search and read files directly.\n\n"
		+ "### Report (required)\n\n"
		+ `Exception to every no-file-modification rule above: you must write your report to ${reportFile}. `
		+ "That file is outside the project and is not a project change. Use a shell command if you have no write tool.\n"
		+ `When done or stuck: first write your full result (or blocker) as Markdown to ${reportFile}, `
		+ `then report once with: hc send ${parentId} "<one-line summary> (details: ${reportFile})". `
		+ "Run that hc send with a shell timeout of at least 180 seconds; it may wait for the user to finish typing. "
		+ "Do not retry a send that timed out; the parent can read the report file.\n";
}

export function buildTaskMessage({ task }) {
	return `${task}\n\nWhen done or stuck, write the report file and notify the parent as described in your system prompt.`;
}

// On Windows `pi` is a .cmd shim, so cmd.exe re-parses its arguments: line breaks are rejected and
// characters like & | % ^ could run other commands. The task therefore travels as a file (`@task.md`,
// which pi attaches to the first message) and every remaining pi argument is checked for these characters.
const UNSAFE_CMD_ARG = /[\r\n"%^&|<>!]/;

export function buildHcArgs({ role, resolved, name, cwd, promptFile, taskFile, contextFiles = [] }) {
	const piArgs = ["--hc-role", role];
	if (resolved.model) piArgs.push("--model", resolved.model);
	if (resolved.thinking) piArgs.push("--thinking", resolved.thinking);
	if (resolved.tools.length) piArgs.push("--tools", resolved.tools.join(","));
	if (resolved.noSkills) piArgs.push("--no-skills");
	if (resolved.noGlobalContext) {
		piArgs.push("--no-context-files");
		for (const file of contextFiles) piArgs.push("--append-system-prompt", file);
	}
	piArgs.push("--append-system-prompt", promptFile, `@${taskFile}`);
	const unsafe = piArgs.find((arg) => UNSAFE_CMD_ARG.test(arg));
	if (unsafe !== undefined) throw new Error(`Unsafe characters in pi argument: ${unsafe}`);
	// `pi` is launched by hc directly (not via a wrapper) so hc keeps its pi status/resume integration.
	return ["run", "--bg", "--name", name, "--cwd", cwd, "--label", `pi-role=${role}`, "pi", ...piArgs];
}

function agentDir(env = process.env) {
	return env.PI_CODING_AGENT_DIR ? resolve(env.PI_CODING_AGENT_DIR) : join(homedir(), ".pi", "agent");
}

export function main(argv = process.argv.slice(2), env = process.env) {
	const cli = parseCliArgs(argv);
	const parentId = env.HC_TERMINAL_ID;
	if (!parentId && !cli.dryRun) throw new Error("Not running inside Herdr Core (HC_TERMINAL_ID is unset)");
	const dir = agentDir(env);
	const agentPath = join(dir, "agents", `${cli.role}.md`);
	if (!existsSync(agentPath)) throw new Error(`Unknown role "${cli.role}": ${agentPath} not found`);
	const settingsPath = join(dir, "settings.json");
	const settings = existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, "utf8")) : {};
	const resolved = resolveRole(cli.role, { agentText: readFileSync(agentPath, "utf8"), settings });
	const workDir = join(tmpdir(), "pi-hc-agents");
	// Prompt, task, and report files are per launch: the system prompt names this launch's report file.
	const name = cli.name ?? `${cli.role}-${randomBytes(2).toString("hex")}`.slice(0, 32);
	const stamp = Date.now();
	const promptFile = join(workDir, `${name}-${stamp}.prompt.md`);
	const taskFile = join(workDir, `${name}-${stamp}.task.md`);
	const reportFile = join(workDir, `${name}-${stamp}.report.md`);
	const systemPrompt = buildSystemPrompt({ role: cli.role, body: resolved.body, parentId: parentId ?? "<parent>", reportFile });
	const message = buildTaskMessage({ task: cli.task });
	const cwd = resolve(cli.cwd ?? process.cwd());
	const contextFiles = resolved.noGlobalContext && resolved.projectContext ? findProjectContextFiles(cwd, { agentDir: dir }) : [];
	const args = buildHcArgs({ role: cli.role, resolved, name, cwd, promptFile, taskFile, contextFiles });
	if (cli.dryRun) {
		console.log(JSON.stringify({ command: "hc", args, message, systemPrompt, reportFile }, null, 2));
		return 0;
	}
	console.error(`report file: ${reportFile}`);
	mkdirSync(workDir, { recursive: true });
	writeFileSync(promptFile, systemPrompt);
	writeFileSync(taskFile, `${message}\n`);
	const result = spawnSync("hc", args, { stdio: "inherit" });
	if (result.error) throw result.error;
	return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	try {
		process.exitCode = main();
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
