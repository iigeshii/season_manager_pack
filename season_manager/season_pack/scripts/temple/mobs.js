import { world } from "@minecraft/server";
import { runTicking } from "../ticking.js";
import { isOnTempleGrounds, TEMPLE_DIMENSION, TEMPLE_MIN, TEMPLE_MAX } from "./zone.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: NO MOBS
//  The only mobs on the temple grounds (zone.js) are ones the pack puts
//  there through spawnTempleMob(), which tags them TEMPLE_MOB_TAG. Any
//  other mob, from
//  any pack, is removed outright (no death, no drops) when it spawns, when
//  it loads with a chunk, and by a sweep every 3 seconds (which also
//  catches mobs that wander in). Same approach as the Nether rule.
//
//  Left alone: players, non-mob entities (items, arrows, XP, boats,
//  minecarts), armor stands, and tamed animals (pets that follow their
//  owner in), so nobody's dog or horse is deleted.
//
//  A room whose own mobs bring others (the Proving Ground's evokers summon
//  vexes) registers adoptTempleMobs(rule): an untagged mob the rule
//  accepts is tagged TEMPLE_MOB_TAG and kept (the rule may tag it further).
// ─────────────────────────────────────────────

export const TEMPLE_MOB_TAG = "season:temple_mob";

const SWEEP_TICKS = 60; // 3 seconds

// The only way the pack should put a mob in the temple.
export function spawnTempleMob(typeId, location) {
  const mob = world.getDimension(TEMPLE_DIMENSION).spawnEntity(typeId, location);
  mob.addTag(TEMPLE_MOB_TAG);
  return mob;
}

const adoptRules = [];
export function adoptTempleMobs(rule) {
  adoptRules.push(rule);
}

function adopted(entity) {
  for (const rule of adoptRules) {
    try {
      if (!rule(entity)) continue;
      entity.addTag(TEMPLE_MOB_TAG);
      return true;
    } catch {
      // try the next rule
    }
  }
  return false;
}

function isUnwantedMob(entity) {
  if (entity.typeId === "minecraft:player") return false;
  if (entity.hasTag(TEMPLE_MOB_TAG)) return false;
  if (adopted(entity)) return false;
  const families = entity.getComponent("minecraft:type_family");
  if (!families) return false;
  if (families.hasTypeFamily("inanimate")) return false;
  if (!families.hasTypeFamily("mob") && !families.hasTypeFamily("monster")) return false;
  if (entity.getComponent("minecraft:is_tamed")) return false;
  return true;
}

function removeIfUnwanted(entity) {
  if (!entity.isValid() || !isOnTempleGrounds(entity)) return;
  if (isUnwantedMob(entity)) entity.remove();
}

world.afterEvents.entitySpawn.subscribe(({ entity }) => removeIfUnwanted(entity));
world.afterEvents.entityLoad.subscribe(({ entity }) => removeIfUnwanted(entity));

const SIZE = {
  x: TEMPLE_MAX.x - TEMPLE_MIN.x + 1,
  y: TEMPLE_MAX.y - TEMPLE_MIN.y + 1,
  z: TEMPLE_MAX.z - TEMPLE_MIN.z + 1,
};

runTicking(() => {
  const entities = world.getDimension(TEMPLE_DIMENSION).getEntities({
    location: TEMPLE_MIN,
    volume: SIZE,
    excludeTypes: ["minecraft:player"],
    excludeTags: [TEMPLE_MOB_TAG],
  });
  for (const entity of entities) removeIfUnwanted(entity);
}, SWEEP_TICKS);
