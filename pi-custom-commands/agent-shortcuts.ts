import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isHcChildProcess } from "./hc-child.mjs";
import { registerReviewCommand } from "./review-command.ts";

// Parent workflows (/plan, /architect, /normal) were removed: the parent always implements
// directly and may delegate only to scout and test (automatic) and reviewer (user-requested).
const widgetKey = "pi-profile-label";
const delegationPrompt = "Delegation: implement directly in this session. Launch subagents only through the hc-agents skill. "
	+ "Launch scout automatically for any file search or codebase investigation, and test automatically after code changes; "
	+ "independent scout/test tasks may run in parallel. Relay test failures to the user and let the user decide on fixes. "
	+ "Never launch reviewer on your own: when a review seems warranted, recommend it and ask the user; launch it only when the user asks or runs /review.";

export default function (pi: ExtensionAPI): void {
	if (process.env.PI_SUBAGENT_CHILD === "1" || isHcChildProcess()) return;
	registerReviewCommand(pi);

	const showProfile = (_event: unknown, ctx: ExtensionContext) => {
		if (!ctx.hasUI) return;
		const profile = (pi.getSettings() as { modelProfiles?: { active?: unknown } }).modelProfiles?.active;
		const label = typeof profile === "string" && profile.trim() ? [`Profile: ${profile}`] : undefined;
		ctx.ui.setWidget(widgetKey, label, { placement: "aboveEditor" });
	};
	pi.on("session_start", showProfile);
	pi.on("session_tree", showProfile);
	pi.on("before_agent_start", (event) => ({
		systemPrompt: `${event.systemPrompt}\n\n## Delegation\n${delegationPrompt}`,
	}));
}
