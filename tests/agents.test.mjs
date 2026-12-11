import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

function agent(name) {
	return readFileSync(new URL(`../.pi.user/agents/${name}.md`, import.meta.url), "utf8");
}

function tools(content) {
	return content.match(/^tools: (.+)$/m)?.[1].split(/,\s*/) ?? [];
}

test("only scout, test, and reviewer roles are supplied", () => {
	for (const name of ["scout", "test", "reviewer"]) assert.ok(existsSync(new URL(`../.pi.user/agents/${name}.md`, import.meta.url)), name);
	for (const name of ["plan", "worker", "oracle", "architect"]) assert.equal(existsSync(new URL(`../.pi.user/agents/${name}.md`, import.meta.url)), false, name);
});

test("roles use the intended thinking levels and context settings", () => {
	for (const [name, thinking] of [["scout", "low"], ["test", "medium"], ["reviewer", "high"]]) {
		const content = agent(name);
		assert.match(content, new RegExp(`^thinking: ${thinking}$`, "m"));
		assert.match(content, /^inheritProjectContext: true$/m);
		assert.match(content, /^inheritGlobalContext: false$/m);
		assert.match(content, /^inheritSkills: false$/m);
		assert.match(content, /^maxSubagentDepth: 0$/m);
		assert.doesNotMatch(content, /^(allowNestedSubagents|allowedAgents|mode|maxDepth|permission):/m);
		assert.equal(tools(content).includes("subagent"), false);
	}
});

test("scout and reviewer are read-only; test may edit test files only", () => {
	for (const name of ["scout", "reviewer"]) {
		const list = tools(agent(name));
		assert.ok(list.includes("read"));
		for (const tool of ["write", "edit"]) assert.equal(list.includes(tool), false, `${name} ${tool}`);
	}
	const content = agent("test");
	for (const tool of ["read", "bash", "edit", "write"]) assert.ok(tools(content).includes(tool), tool);
	assert.match(content, /Edit only test files/);
	assert.match(content, /Never modify a test file that is already committed/);
	assert.match(content, /Every failure/);
});
