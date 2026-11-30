import { api, soft } from "../../lib/api";
import { projectDetails } from "../../lib/game";
import { art, card, OG_SIZE } from "../../lib/og";
import { stageOf } from "../../components/world/valley-scene";

export const alt = "Restoration in the Farmhands valley: the project the whole valley is rebuilding, and how far it has come";
export const size = OG_SIZE;
export const contentType = "image/png";

const STAGES: Record<string, string[]> = {
  grand_barn: ["stage0_site", "stage1_foundation", "stage2_walls", "stage3_roof", "stage4_complete"],
  old_mill: ["stage0_ruin", "stage1_millrace", "stage2_waterwheel", "stage3_millstones", "stage4_complete"],
};

export default async function Image() {
  const projects = await soft(api.projects(), null);
  const active = projects?.activeProject ?? 0;
  const p = projectDetails.projects[active] ?? projectDetails.projects[0]!;
  const stage = projects ? stageOf(projects, active) : 0;
  const frames = STAGES[p.key];
  return card({
    kicker: "Restoration",
    title: p.name,
    lines: ["The whole valley rebuilds it, one bundle at a time.", "Every farmhand who gives shares the reward."],
    picture: frames ? await art(`game/buildings/${p.key}/${frames[stage]}.png`) : null,
    stats: [{ label: "Bundles", value: `${stage} of 4` }],
  });
}
