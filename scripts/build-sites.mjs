// Runs the official build for both sites. SKILL_DIR is skills/agentify-website in a copy of the official repo.
import { spawnSync } from "node:child_process";
const skill = process.env.SKILL_DIR;
if (!skill) throw new Error("Set SKILL_DIR to skills/agentify-website in a copy of github.com/cognizant-ai-labs/agentic-web");
for (const [site, network] of [["dialtone", "dialtone"], ["homefix", "homefix_planner"]]) {
  const { status } = spawnSync(process.execPath, [`${skill}/scripts/build_network.mjs`, `apps/${site}/${network}.hocon`, "--manifest", `apps/${site}/agent-manifest.json`, ...process.argv.slice(2)], { stdio: "inherit" });
  if (status) process.exit(status);
}
