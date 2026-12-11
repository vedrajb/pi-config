import assert from "node:assert/strict";
import test from "node:test";
import registerAgentShortcuts from "../../pi-custom-commands/agent-shortcuts.ts";

function createTestPi(active?: unknown, hasUI = true) {
	const handlers = new Map<string, Function>();
	const commands = new Map<string, any>();
	const shortcuts = new Map<string, any>();
	const tools = new Map<string, any>();
	const widgets = new Map<string, any>();
	const settings: any = { modelProfiles: { active } };
	const ctx: any = {
		hasUI,
		ui: { setWidget: (key: string, content: string[] | undefined, options: any) => widgets.set(key, { content, ...options }) },
		sessionManager: { getBranch: () => [] },
	};
	const pi: any = {
		on: (name: string, handler: Function) => handlers.set(name, handler),
		getSettings: () => settings,
		registerCommand: (name: string, command: any) => commands.set(name, command),
		registerShortcut: (key: string, shortcut: any) => shortcuts.set(key, shortcut),
		registerTool: (tool: any) => tools.set(tool.name, tool),
		sendMessage: () => {},
	};
	registerAgentShortcuts(pi);
	return { handlers, commands, shortcuts, tools, widgets, settings, ctx };
}

test("parent workflows are removed; only /review is registered", () => {
	const pi = createTestPi();
	assert.deepEqual([...pi.commands.keys()], ["review"]);
	assert.equal(pi.shortcuts.size, 0);
	assert.equal(pi.tools.size, 0);
	assert.equal(pi.handlers.has("tool_call"), false);
});

test("system prompt describes automatic scout/test and user-requested reviewer delegation", () => {
	const pi = createTestPi();
	const result = pi.handlers.get("before_agent_start")!({ systemPrompt: "Base" });
	assert.match(result.systemPrompt, /^Base\n\n## Delegation\n/);
	assert.match(result.systemPrompt, /hc-agents/);
	assert.match(result.systemPrompt, /scout automatically/);
	assert.match(result.systemPrompt, /test automatically after code changes/);
	assert.match(result.systemPrompt, /Never launch reviewer on your own/);
	assert.doesNotMatch(result.systemPrompt, /plan|architect|worker|oracle|start_implementation/i);
});

test("profile label shows the selected profile above the editor and refreshes", async () => {
	const pi = createTestPi("codex");
	await pi.handlers.get("session_start")!({}, pi.ctx);
	assert.deepEqual(pi.widgets.get("pi-profile-label"), { content: ["Profile: codex"], placement: "aboveEditor" });
	pi.settings.modelProfiles.active = "claude";
	await pi.handlers.get("session_tree")!({}, pi.ctx);
	assert.deepEqual(pi.widgets.get("pi-profile-label").content, ["Profile: claude"]);
	assert.equal(pi.widgets.size, 1);
});

test("unselected or malformed profiles clear the label; non-UI sessions render nothing", async () => {
	for (const active of [undefined, null, "", "   ", 42]) {
		const pi = createTestPi(active);
		await pi.handlers.get("session_start")!({}, pi.ctx);
		assert.equal(pi.widgets.get("pi-profile-label").content, undefined);
	}
	const pi = createTestPi("codex", false);
	await pi.handlers.get("session_start")!({}, pi.ctx);
	assert.equal(pi.widgets.size, 0);
});

test("child processes register nothing", () => {
	for (const mark of ["env", "argv"] as const) {
		const savedEnv = process.env.PI_SUBAGENT_CHILD;
		const savedArgv = [...process.argv];
		if (mark === "env") process.env.PI_SUBAGENT_CHILD = "1";
		else process.argv.push("--hc-role", "scout");
		try {
			const pi = createTestPi("codex");
			assert.equal(pi.commands.size, 0);
			assert.equal(pi.handlers.size, 0);
		} finally {
			if (savedEnv === undefined) delete process.env.PI_SUBAGENT_CHILD;
			else process.env.PI_SUBAGENT_CHILD = savedEnv;
			process.argv.splice(0, process.argv.length, ...savedArgv);
		}
	}
});
