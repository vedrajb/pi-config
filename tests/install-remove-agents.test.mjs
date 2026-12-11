import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadConfig, migrateUserConfig, removeObsoleteAgents } from "../install.mjs";

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "pi-remove-agents-"));
	const sourceDir = join(root, "source");
	const targetDir = join(root, "target");
	mkdirSync(join(sourceDir, "agents"), { recursive: true });
	mkdirSync(join(targetDir, "agents"), { recursive: true });
	writeFileSync(join(sourceDir, "agents", "scout.md"), "scout");
	writeFileSync(join(sourceDir, "AGENTS.md"), "# Rules\n");
	for (const name of ["scout", "plan", "worker", "custom"]) writeFileSync(join(targetDir, "agents", `${name}.md`), name);
	return { root, sourceDir, targetDir };
}

test("repository config removes the retired roles", () => {
	const config = loadConfig(new URL("../install.config.json", import.meta.url));
	assert.deepEqual(config.removeAgents, ["plan", "worker", "oracle", "architect"]);
	for (const name of config.removeAgents) assert.equal(existsSync(new URL(`../.pi.user/agents/${name}.md`, import.meta.url)), false, name);
});

test("loadConfig rejects invalid agent names", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-remove-agents-config-"));
	for (const removeAgents of ["plan", [""], ["../x"], ["a/b"], [1]]) {
		const path = join(dir, "install.config.json");
		writeFileSync(path, JSON.stringify({ packages: ["npm:x"], removeAgents }));
		assert.throws(() => loadConfig(path), /removeAgents/, JSON.stringify(removeAgents));
	}
});

test("obsolete agents move to a timestamped quarantine; others are kept", () => {
	const { sourceDir, targetDir } = fixture();
	const logs = [];
	const moved = removeObsoleteAgents(["plan", "worker", "oracle"], { sourceDir, targetDir, stamp: "s1", log: (line) => logs.push(line) });
	const quarantine = join(targetDir, ".trash", "agents", "s1");
	assert.deepEqual(moved, [join(quarantine, "plan.md"), join(quarantine, "worker.md")]);
	assert.equal(readFileSync(join(quarantine, "plan.md"), "utf8"), "plan");
	for (const name of ["plan", "worker"]) assert.equal(existsSync(join(targetDir, "agents", `${name}.md`)), false);
	for (const name of ["scout", "custom"]) assert.ok(existsSync(join(targetDir, "agents", `${name}.md`)));
	assert.equal(logs.length, 2);
});

test("dry run only logs", () => {
	const { sourceDir, targetDir } = fixture();
	const logs = [];
	removeObsoleteAgents(["plan"], { sourceDir, targetDir, dryRun: true, log: (line) => logs.push(line) });
	assert.match(logs[0], /^\[dry-run\] quarantine /);
	assert.ok(existsSync(join(targetDir, "agents", "plan.md")));
	assert.equal(existsSync(join(targetDir, ".trash")), false);
});

test("agents still supplied by the source are never removed", () => {
	const { sourceDir, targetDir } = fixture();
	assert.throws(() => removeObsoleteAgents(["scout"], { sourceDir, targetDir }), /still supplied/);
	assert.throws(() => removeObsoleteAgents(["../settings"], { sourceDir, targetDir }), /Invalid agent name/);
	assert.ok(existsSync(join(targetDir, "agents", "scout.md")));
});

test("migration validates removals before installing and quarantines after deploying", () => {
	const { root, sourceDir, targetDir } = fixture();
	const installs = [];
	const options = { baseDir: root, sourceDir, targetDir, homeDir: root, run: (s) => installs.push(s), update: () => {}, remove: () => {}, log: () => {} };
	assert.throws(() => migrateUserConfig({ packages: ["npm:x"], removeAgents: ["scout"] }, options), /still supplied/);
	assert.deepEqual(installs, []);
	migrateUserConfig({ packages: ["npm:x"], removeAgents: ["plan"] }, options);
	assert.deepEqual(installs, ["npm:x"]);
	assert.equal(existsSync(join(targetDir, "agents", "plan.md")), false);
	assert.ok(existsSync(join(targetDir, "agents", "scout.md")));
	const [stamp] = readdirSync(join(targetDir, ".trash", "agents"));
	assert.equal(readFileSync(join(targetDir, ".trash", "agents", stamp, "plan.md"), "utf8"), "plan");
});

