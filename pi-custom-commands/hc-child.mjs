// A pi started by the hc-agents launcher carries `--hc-role <role>` (flag registered by pi-guardrails).
export function isHcChildProcess(argv = process.argv) {
	return argv.some((arg) => arg === "--hc-role" || arg.startsWith("--hc-role="));
}
