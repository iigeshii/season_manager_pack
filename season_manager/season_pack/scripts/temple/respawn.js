import { world, system } from "@minecraft/server";
import { isOnTempleGrounds, TEMPLE_DIMENSION } from "./zone.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: RESPAWN
//  Anyone who dies on the temple grounds (zone.js, inside the building
//  included) respawns on the plaza in front of the temple, facing the
//  door, instead of at their bed or world spawn. Their own spawn point
//  isn't changed: the pack marks the death and moves them on respawn.
//
//  The plaza is on the grounds but outside the building, so they arrive
//  in adventure with their gear (gear.js returns anything it was
//  holding).
//
//  Plaza centre from complete15-hooks.json (main.plaza_centre, design
//  63, 57, 8: world X 600, Z 521, feet at Y 28). One block higher, so a
//  bottom of -28 instead of -29 (placement.md, not confirmed) doesn't put
//  them inside the paving; otherwise they drop one block.
//
//  A game room that respawns its own players (the Proving Ground: in the
//  arena, during a round) registers onTempleRespawn(handler): a handler
//  that returns true has placed the player itself, and the plaza is
//  skipped.
// ─────────────────────────────────────────────

const RESPAWN_HERE = "season:temple_respawn";
const PLAZA = { x: 600.5, y: 29, z: 521.5 };
const FACING = { x: 572.5, y: 30, z: 521.5 }; // the hall's front door

const handlers = [];
export function onTempleRespawn(handler) {
  handlers.push(handler);
}

function placedByRoom(player) {
  for (const handler of handlers) {
    try {
      if (handler(player)) return true;
    } catch (e) {
      console.warn(`[Temple] respawn handler failed for ${player.name}: ${e}`);
    }
  }
  return false;
}

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
  if (deadEntity.typeId !== "minecraft:player") return;
  if (isOnTempleGrounds(deadEntity)) deadEntity.setDynamicProperty(RESPAWN_HERE, true);
});

// Also on initialSpawn: someone who died here and left from the death
// screen respawns when they log back in.
world.afterEvents.playerSpawn.subscribe(({ player }) => {
  if (player.getDynamicProperty(RESPAWN_HERE) !== true) return;
  player.setDynamicProperty(RESPAWN_HERE, undefined);
  system.run(() => {
    if (!player.isValid() || placedByRoom(player)) return;
    player.teleport(PLAZA, { dimension: world.getDimension(TEMPLE_DIMENSION), facingLocation: FACING });
  });
});
