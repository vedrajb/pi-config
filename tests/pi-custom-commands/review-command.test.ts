import assert from "node:assert/strict";
import test from "node:test";
import { registerReviewCommand } from "../../pi-custom-commands/review-command.ts";

// The launcher is always injected: a real launch would start a reviewer in the user's Herdr Core.
function createTestPi({ result = { stdout: '{"address":"t9","name":"reviewer-ab12"}\n', stderr: "report file: C:\\tmp\\r.report.md\n" } as any, env = { HC_TERMINAL_ID: "t1" } as any } = {}) {
	const commands = new Map<string, any>();
	const launches: string[][] = [];
	const messages: any[] = [];
	let idle = false;
	registerReviewCommand({
		registerCommand: (name: string, command: any) => commands.set(name, command),
		sendMessage: (message: any) => messages.push(message),
	} as any, {
		env,
		launch: async (args) => {
			assert.equal(idle, true);
			launches.push(args);
			if (result instanceof Error) throw result;
			return result;
		},
	});
	return { launches, messages, run: (args: string) => commands.get("review").handler(args, { waitForIdle: async () => { idle = true; } }) };
}

test("review launches exactly one hc reviewer, preserving literal instructions", async () => {
	const pi = createTestPi();
	const instructions = 'Review src/auth.ts\nFocus on "session" expiry; $(literal) & | %PATH%';
	await pi.run(instructions);
	assert.equal(pi.launches.length, 1);
	const [role, separator, task] = pi.launches[0];
	assert.equal(role, "reviewer");
	assert.equal(separator, "--");
	assert.equal(pi.launches[0].length, 3);
	assert.match(task, /read-only/);
	assert.ok(task.endsWith(instructions));
	assert.equal(pi.messages.length, 1);
	assert.deepEqual(pi.messages[0].details, { address: "t9", name: "reviewer-ab12" });
	assert.match(pi.messages[0].content, /Report file: C:\\tmp\\r\.report\.md/);
});

test("empty review instructions default to current uncommitted changes", async () => {
	const pi = createTestPi();
	await pi.run("  ");
	assert.match(pi.launches[0][2], /Review the current uncommitted changes/);
});

test("review requires Herdr Core and never launches outside it", async () => {
	const pi = createTestPi({ env: {} });
	await assert.rejects(pi.run("Review diff"), /Herdr Core/);
	assert.deepEqual(pi.launches, []);
	assert.deepEqual(pi.messages, []);
});

test("launch errors never announce success", async () => {
	const pi = createTestPi({ result: new Error("Review launch failed: spawn_failed") });
	await assert.rejects(pi.run("Review diff"), /spawn_failed/);
	assert.equal(pi.launches.length, 1);
	assert.deepEqual(pi.messages, []);
});

test("non-JSON launcher output is kept as text", async () => {
	const pi = createTestPi({ result: { stdout: "started\n", stderr: "" } });
	await pi.run("Review diff");
	assert.deepEqual(pi.messages[0].details, { output: "started" });
	assert.doesNotMatch(pi.messages[0].content, /Report file/);
});
