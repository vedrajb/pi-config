import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import guardrails, { findHcAgentLaunch, isHcChildProcess } from "../../pi-guardrails/guardrails.ts";

let savedEnv: NodeJS.ProcessEnv;
let savedArgv: string[];
beforeEach(() => {
	savedEnv = { ...process.env };
	savedArgv = [...process.argv];
	delete process.env.PI_SUBAGENT_CHILD;
	delete process.env.PI_GUARDRAILS_SEARCH;
});
afterEach(() => {
	for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
	Object.assign(process.env, savedEnv);
	process.argv.splice(0, process.argv.length, ...savedArgv);
});

function createTestPi(entries: any[] = []) {
	const handlers = new Map<string, Function>();
	const flags = new Map<string, any>();
	const pi = {
		on(name: string, h: Function) { handlers.set(name, h); },
		registerCommand() {},
		registerFlag(name: string, options: any) { flags.set(name, options); },
	} as any;
	guardrails(pi);
	const call = (toolName: string, input: any) => handlers.get("tool_call")!({ toolName, input }, { sessionManager: { getBranch: () => entries } });
	return { flags, call, handlers };
}

const planEntry = [{ type: "custom", customType: "pi-parent-workflow", data: { mode: "plan" } }];
const LAUNCHER = "node C:/x/skills/hc-agents/scripts/hc-agent.mjs";

describe("isHcChildProcess", () => {
	test("detects --hc-role in both forms", () => {
		assert.equal(isHcChildProcess(["node", "pi"]), false);
		assert.equal(isHcChildProcess(["node", "pi", "--hc-role", "scout"]), true);
		assert.equal(isHcChildProcess(["node", "pi", "--hc-role=worker"]), true);
		assert.equal(isHcChildProcess(["node", "pi", "--hc-roles"]), false);
	});
});

describe("findHcAgentLaunch", () => {
	test("allows scout launches", () => {
		assert.equal(findHcAgentLaunch(`${LAUNCHER} scout --name s1 -- "find x"`), undefined);
		assert.equal(findHcAgentLaunch(`${LAUNCHER} --name s1 scout "find x"`), undefined);
		assert.equal(findHcAgentLaunch('hc run --bg --name s1 --cwd . pi --hc-role scout --model m "task"'), undefined);
		assert.equal(findHcAgentLaunch("hc run --bg pi --hc-role=scout task"), undefined);
	});
	test("allows non-agent hc commands", () => {
		for (const command of ["hc run --bg --rm --name build cargo build", "hc run npm test", "hc wait --children all", "hc send s1 hi", "hc ls", "hc run --bg --name web -- bun dev"]) {
			assert.equal(findHcAgentLaunch(command), undefined, command);
		}
	});
	test("ignores non-launch references to the launcher", () => {
		assert.equal(findHcAgentLaunch("cat C:/x/skills/hc-agents/scripts/hc-agent.mjs"), undefined);
		assert.equal(findHcAgentLaunch("node --test tests/pi-custom-commands/hc-agent.test.mjs"), undefined);
	});
	test("allowed roles are configurable", () => {
		const roles = new Set(["scout", "test"]);
		assert.equal(findHcAgentLaunch(`${LAUNCHER} test -- "test x"`, roles), undefined);
		assert.equal(findHcAgentLaunch("hc run --bg pi --hc-role test task", roles), undefined);
		assert.equal(findHcAgentLaunch(`${LAUNCHER} reviewer "review"`, roles), "hc-agent.mjs reviewer");
		assert.equal(findHcAgentLaunch(`${LAUNCHER} reviewer "review"`, new Set(["scout", "test", "reviewer"])), undefined);
		assert.equal(findHcAgentLaunch('hc run --bg scout "templates are never allowed"', roles), "scout");
	});
	test("detects non-scout launches", () => {
		assert.equal(findHcAgentLaunch(`${LAUNCHER} worker "do x"`), "hc-agent.mjs worker");
		assert.equal(findHcAgentLaunch(`${LAUNCHER} --name w worker "do x"`), "hc-agent.mjs worker");
		assert.equal(findHcAgentLaunch(LAUNCHER), "hc-agent.mjs <missing role>");
		assert.equal(findHcAgentLaunch("hc run --bg pi --model m task"), "pi --hc-role <missing>");
		assert.equal(findHcAgentLaunch("hc run --bg pi --hc-role worker task"), "pi --hc-role worker");
		assert.equal(findHcAgentLaunch("hc run --bg pi -- --hc-role scout"), "pi --hc-role <missing>");
		assert.equal(findHcAgentLaunch("hc run --bg --name r claude review"), "claude");
		assert.equal(findHcAgentLaunch("/c/Programs/herdr-core/hc.exe run --bg codex.exe --no-daemon"), "codex");
		assert.equal(findHcAgentLaunch('hc run --bg reviewer "review x"'), "reviewer");
		assert.equal(findHcAgentLaunch("cd repo && hc run --bg --label a=b opencode"), "opencode");
	});
});

describe("guardrails hc gate", () => {
	test("registers the --hc-role flag", () => {
		const { flags } = createTestPi();
		assert.equal(flags.get("hc-role")?.type, "string");
	});
	test("blocks non-scout hc launches from the parent in normal workflow", () => {
		const { call } = createTestPi();
		const result = call("bash", { command: `${LAUNCHER} worker "do x"` });
		assert.equal(result?.block, true);
		assert.match(result.reason, /hc-agent\.mjs worker/);
		assert.equal(call("powershell", { command: "hc run --bg claude" })?.block, true);
	});
	test("allows scout hc launches from the parent", () => {
		const { call } = createTestPi();
		assert.equal(call("bash", { command: `${LAUNCHER} scout "find x"` }), undefined);
	});
	test("test launches are automatic; reviewer needs a user review request", () => {
		const { call, handlers } = createTestPi(planEntry);
		assert.equal(call("bash", { command: `${LAUNCHER} test -- "test x"` }), undefined);
		assert.equal(call("bash", { command: `${LAUNCHER} oracle "challenge x"` })?.block, true);
		assert.equal(call("bash", { command: `${LAUNCHER} reviewer "review x"` })?.block, true);
		handlers.get("input")!({ text: "please run a review", source: "interactive" });
		assert.equal(call("bash", { command: `${LAUNCHER} reviewer "review x"` }), undefined);
		handlers.get("input")!({ text: "thanks", source: "interactive" });
		assert.equal(call("bash", { command: `${LAUNCHER} reviewer "review x"` })?.block, true);
	});
	test("hc children skip the parent-only gates", () => {
		process.argv.push("--hc-role", "scout");
		const { call } = createTestPi();
		assert.equal(call("bash", { command: "rg foo" }), undefined);
		assert.equal(call("bash", { command: "hc run --bg claude" }), undefined);
		assert.equal(call("subagent", { agent: "worker", task: "x" }), undefined);
	});
	test("hc children still get the commit gate", () => {
		process.argv.push("--hc-role", "worker");
		const { call } = createTestPi();
		assert.equal(call("bash", { command: "git commit -m x" })?.block, true);
	});
});
