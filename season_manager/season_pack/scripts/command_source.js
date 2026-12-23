import { world } from "@minecraft/server";

// Admin commands are /scriptevent messages. Typed in chat, the event knows
// which player sent it. Run from a function file (functions/season/*.mcfunction,
// which can be tab-completed, unlike scriptevent messages), it may not, so
// those files tag the player first:
//   tag @s add season:command_source
//   scriptevent season:siege status
// commandPlayer() returns the sender (or the tagged player) and clears the tag.
export const COMMAND_TAG = "season:command_source";

export function commandPlayer(event) {
  const tagged = world.getPlayers({ tags: [COMMAND_TAG] });
  for (const player of tagged) player.removeTag(COMMAND_TAG);
  if (event.sourceEntity?.typeId === "minecraft:player") return event.sourceEntity;
  return tagged[0];
}
