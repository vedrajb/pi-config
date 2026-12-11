import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { isHcChildProcess } from "../../pi-custom-commands/hc-child.mjs";
import { buildHcArgs, buildSystemPrompt, buildTaskMessage, findProjectContextFiles, main, parseAgentFile, parseCliArgs, resolveRole } from "../../pi-custom-commands/skills/hc-agents/scripts/hc-agent.mjs";

const SCOUT = `---
name: scout
description: Explore.
thinking: low
model: anthropic/claude-haiku-5-5

tools: read, grep, find, ls, bash, powershell
inheritSkills: false
inheritProjectContext: true
inheritGlobalContext: false
allowedAgents:
  - none
---

You are a scout.
`;

const WORKER = `---
name: worker
thinking: medium
inheritSkills: true
---
You are a worker.`;

describe("isHcChildProcess (pi-custom-commands)", () => {
	test("matches the --hc-role flag only", () => {
		assert.equal(isHcChildProcess(["node", "pi"]), false);
		assert.equal(isHcChildProcess(["node", "pi", "--hc-role", "scout"]), true);
		assert.equal(isHcChildProcess(["node", "pi", "--hc-role=scout"]), true);
	});
});

describe("parseAgentFile", () => {
	test("reads top-level frontmatter and body", () => {
		const { frontmatter, body } = parseAgentFile(SCOUT);
		assert.equal(frontmatter.model, "anthropic/claude-haiku-5-5");
		assert.equal(frontmatter.thinking, "low");
		assert.equal(frontmatter.tools, "read, grep, find, ls, bash, powershell");
		assert.equal(frontmatter.allowedAgents, undefined);
		assert.equal(body, "You are a scout.");
	});
	test("handles CRLF and missing frontmatter", () => {
		assert.equal(parseAgentFile(SCOUT.replace(/\n/g, "\r\n")).frontmatter.thinking, "low");
		assert.deepEqual(parseAgentFile("Just a body\n"), { frontmatter: {}, body: "Just a body" });
	});
});

describe("parseCliArgs", () => {
	test("parses role, options, and task", () => {
		assert.deepEqual(parseCliArgs(["scout", "--name", "s1", "--cwd", "repo", "--", "find", "--x"]),
			{ role: "scout", task: "find --x", name: "s1", cwd: "repo", dryRun: false });
		assert.equal(parseCliArgs(["--dry-run", "scout", "task"]).dryRun, true);
	});
	test("rejects invalid input", () => {
		assert.throws(() => parseCliArgs([]), /Usage/);
		assert.throws(() => parseCliArgs(["scout"]), /task is required/);
		assert.throws(() => parseCliArgs(["../x", "task"]), /Usage/);
		assert.throws(() => parseCliArgs(["scout", "--name", "Bad Name", "task"]), /--name/);
		assert.throws(() => parseCliArgs(["scout", "--name"]), /requires a value/);
	});
});

describe("resolveRole", () => {
	test("settings overrides win over frontmatter", () => {
		const resolved = resolveRole("scout", { agentText: SCOUT, settings: { subagents: { agentOverrides: { scout: { model: "openai/gpt-6-luna" } } } } });
		assert.equal(resolved.model, "openai/gpt-6-luna");
		assert.equal(resolved.thinking, "low");
		assert.deepEqual(resolved.tools, ["read", "grep", "find", "ls", "bash", "powershell"]);
		assert.equal(resolved.noSkills, true);
		assert.equal(resolved.noGlobalContext, true);
		assert.equal(resolved.projectContext, true);
	});
	test("defaults when frontmatter omits fields", () => {
		const resolved = resolveRole("worker", { agentText: WORKER });
		assert.equal(resolved.model, undefined);
		assert.deepEqual(resolved.tools, []);
		assert.equal(resolved.noSkills, false);
		assert.equal(resolved.noGlobalContext, false);
	});
	test("disabled roles are rejected", () => {
		assert.throws(() => resolveRole("architect", { agentText: WORKER, settings: { subagents: { agentOverrides: { architect: { disabled: true } } } } }), /disabled/);
	});
});

describe("buildHcArgs", () => {
	test("launches pi directly with the role marker", () => {
		const resolved = resolveRole("scout", { agentText: SCOUT });
		const args = buildHcArgs({ role: "scout", resolved, name: "s1", cwd: "C:/repo", promptFile: "C:/tmp/scout.prompt.md", taskFile: "C:/tmp/s1.task.md" });
		assert.deepEqual(args, ["run", "--bg", "--name", "s1", "--cwd", "C:/repo", "--label", "pi-role=scout", "pi", "--hc-role", "scout",
			"--model", "anthropic/claude-haiku-5-5", "--thinking", "low", "--tools", "read,grep,find,ls,bash,powershell", "--no-skills",
			"--no-context-files", "--append-system-prompt", "C:/tmp/scout.prompt.md", "@C:/tmp/s1.task.md"]);
	});
	test("replaces global context with the project context files", () => {
		const resolved = resolveRole("scout", { agentText: SCOUT });
		const args = buildHcArgs({ role: "scout", resolved, name: "s1", cwd: "C:/repo", promptFile: "p.md", taskFile: "t.md", contextFiles: ["C:/repo/AGENTS.md"] });
		assert.deepEqual(args.slice(args.indexOf("--no-context-files")), ["--no-context-files", "--append-system-prompt", "C:/repo/AGENTS.md", "--append-system-prompt", "p.md", "@t.md"]);
		const inheriting = buildHcArgs({ role: "worker", resolved: resolveRole("worker", { agentText: WORKER }), name: "w", cwd: ".", promptFile: "p", taskFile: "t", contextFiles: ["x"] });
		assert.equal(inheriting.includes("--no-context-files"), false);
		assert.equal(inheriting.includes("x"), false);
	});
	test("rejects cmd metacharacters in pi arguments", () => {
		const resolved = { ...resolveRole("scout", { agentText: SCOUT }), model: "a&calc" };
		assert.throws(() => buildHcArgs({ role: "scout", resolved, name: "s", cwd: ".", promptFile: "p", taskFile: "t" }), /Unsafe/);
		assert.throws(() => buildHcArgs({ role: "scout", resolved: resolveRole("scout", { agentText: SCOUT }), name: "s", cwd: ".", promptFile: "C:/100%/p", taskFile: "t" }), /Unsafe/);
	});
	test("omits unset options", () => {
		const args = buildHcArgs({ role: "worker", resolved: resolveRole("worker", { agentText: WORKER }), name: "w", cwd: ".", promptFile: "p", taskFile: "t" });
		assert.equal(args.includes("--model"), false);
		assert.equal(args.includes("--tools"), false);
		assert.equal(args.includes("--no-skills"), false);
	});
	test("system prompt carries the role body and the reporting rules", () => {
		const prompt = buildSystemPrompt({ role: "reviewer", body: "Do not modify files.", parentId: "t1y", reportFile: "C:/tmp/r/s1.report.md" });
		assert.match(prompt, /^Do not modify files\.\n\n## Running as an hc child agent/);
		assert.match(prompt, /hc send t1y/);
		assert.match(prompt, /Do not start other agents/);
		assert.match(prompt, /Exception to every no-file-modification rule above: you must write your report to C:\/tmp\/r\/s1\.report\.md/);
		assert.match(prompt, /at least 180 seconds/);
		assert.match(prompt, /delegate search or investigation to a scout do not apply to you/);
	});
	test("task message is the task plus a pointer to the reporting rules", () => {
		const message = buildTaskMessage({ task: "find x" });
		assert.match(message, /^find x\n\n/);
		assert.match(message, /described in your system prompt/);
	});
});

describe("findProjectContextFiles", () => {
	test("collects AGENTS.md (else CLAUDE.md) from root to cwd, skipping the agent dir", () => {
		const root = mkdtempSync(join(tmpdir(), "hc-ctx-"));
		const repo = join(root, "repo");
		const sub = join(repo, "sub");
		const agentDir = join(root, "agent");
		mkdirSync(sub, { recursive: true });
		mkdirSync(agentDir);
		writeFileSync(join(root, "CLAUDE.md"), "root");
		writeFileSync(join(repo, "AGENTS.md"), "repo");
		writeFileSync(join(repo, "CLAUDE.md"), "ignored: AGENTS.md wins");
		writeFileSync(join(agentDir, "AGENTS.md"), "global");
		const files = findProjectContextFiles(sub, { agentDir });
		assert.deepEqual(files.slice(-2), [join(root, "CLAUDE.md"), join(repo, "AGENTS.md")]);
		assert.deepEqual(findProjectContextFiles(agentDir, { agentDir }).includes(join(agentDir, "AGENTS.md")), false);
	});
});

describe("main", () => {
	const setup = () => {
		const dir = mkdtempSync(join(tmpdir(), "hc-agent-test-"));
		mkdirSync(join(dir, "agents"));
		writeFileSync(join(dir, "agents", "scout.md"), SCOUT);
		writeFileSync(join(dir, "settings.json"), JSON.stringify({ subagents: { agentOverrides: { scout: { model: "openai/gpt-6-luna" } } } }));
		return dir;
	};
	test("dry run prints hc arguments without launching", (t) => {
		const dir = setup();
		const logs = [];
		t.mock.method(console, "log", (line) => logs.push(line));
		assert.equal(main(["scout", "--dry-run", "--name", "s1", "find x"], { PI_CODING_AGENT_DIR: dir, HC_TERMINAL_ID: "t9" }), 0);
		const { command, args, message, systemPrompt, reportFile } = JSON.parse(logs[0]);
		assert.match(reportFile, /s1-\d+\.report\.md$/);
		assert.ok(systemPrompt.includes(reportFile));
		assert.match(systemPrompt, /^You are a scout\./);
		assert.match(args[args.lastIndexOf("--append-system-prompt") + 1], /s1-\d+\.prompt\.md$/);
		assert.match(message, /^find x/);
		assert.equal(command, "hc");
		assert.equal(args[args.indexOf("--model") + 1], "openai/gpt-6-luna");
		assert.match(args.at(-1), /^@.*s1-\d+\.task\.md$/);
		assert.match(systemPrompt, /hc send t9/);
	});
	test("requires Herdr Core unless dry run", () => {
		assert.throws(() => main(["scout", "find x"], { PI_CODING_AGENT_DIR: setup() }), /HC_TERMINAL_ID/);
	});
	test("rejects unknown roles", () => {
		assert.throws(() => main(["nobody", "--dry-run", "x"], { PI_CODING_AGENT_DIR: setup() }), /Unknown role/);
	});
});
