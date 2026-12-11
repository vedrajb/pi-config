import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type ReviewLaunch = (args: string[]) => Promise<{ stdout: string; stderr: string }>;

const launcherPath = fileURLToPath(new URL("./skills/hc-agents/scripts/hc-agent.mjs", import.meta.url));

// Runs the hc-agents launcher with the current node binary (no shell, so instructions stay literal).
const defaultLaunch: ReviewLaunch = (args) => new Promise((resolve, reject) => {
	execFile(process.execPath, [launcherPath, ...args], { windowsHide: true, timeout: 60_000 }, (error, stdout, stderr) => {
		if (error) reject(new Error(`Review launch failed: ${String(stderr || error.message).trim()}`));
		else resolve({ stdout, stderr });
	});
});

// `/review` is the manual trigger for the reviewer role: the user runs it, so the guardrails'
// reviewer gate does not apply (extension commands do not go through tool calls).
export function registerReviewCommand(pi: ExtensionAPI, options: { launch?: ReviewLaunch; env?: NodeJS.ProcessEnv } = {}): void {
	const launch = options.launch ?? defaultLaunch;
	pi.registerCommand("review", {
		description: "Launch a one-shot reviewer in Herdr Core: /review <instructions>",
		handler: async (args, ctx) => {
			await ctx.waitForIdle();
			if (!(options.env ?? process.env).HC_TERMINAL_ID) throw new Error("/review requires running inside Herdr Core (HC_TERMINAL_ID is unset).");
			const instructions = (args ?? "").trim() || "Review the current uncommitted changes.";
			const task = `Perform a read-only code review. Report actionable defects with severity and file/line evidence, and state any validation limits. Do not edit files or implement fixes.\n\nUser instructions:\n${instructions}`;
			const { stdout, stderr } = await launch(["reviewer", "--", task]);
			let details: unknown;
			try {
				details = JSON.parse(stdout.trim().split(/\r?\n/).at(-1) ?? "");
			} catch {
				details = { output: stdout.trim() };
			}
			const report = stderr.match(/report file: (.+)/)?.[1]?.trim();
			pi.sendMessage({
				customType: "pi-review",
				content: `Reviewer started in Herdr Core.${report ? ` Report file: ${report}` : ""}\n\n${instructions}`,
				display: true,
				details,
			});
		},
	});
}
