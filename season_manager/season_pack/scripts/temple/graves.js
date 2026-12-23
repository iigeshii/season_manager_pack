import { world, system, EquipmentSlot } from "@minecraft/server";
import { runTicking } from "../ticking.js";
import { isOperator } from "../dungeon/nether_rules.js";
import { isOnTempleGrounds } from "./zone.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: GRAVES
//  A player who dies on the temple grounds can't break their Gravestone
//  add-on grave there (adventure mode), so the pack empties it for them:
//  the grave's items go back to the player once they have respawned, and
//  the grave is removed. The Gravestone add-on's finder map for that
//  grave is taken back too.
//
//  The Gravestone add-on is an encrypted Marketplace pack, so how it
//  stores items isn't known from its files. A Bedrock add-on block can't
//  hold items, so the grave is taken to be an entity; this works if that
//  entity has an ordinary inventory (minecraft:inventory). Spotting it:
//  any entity from another add-on (not minecraft: or season:) that
//  appears within GRAVE_RADIUS blocks of the death spot within
//  WATCH_TICKS of the death. Nothing else is touched.
//
//  A grave is only removed once every item has been moved out of it. If
//  it has no inventory the script can read, it is left as it is and
//  operators are told (chat and content log), with its type, so it can be
//  dealt with by hand.
//
//  Every temple death reports what appeared next to it, to operators and
//  the content log: the first test death shows whether this works.
//
//  The grave's entity id is saved on the player, so a grave found before
//  a server restart is still emptied after it.
//
//  A game room that gives a dead player their gear back itself (the
//  Proving Ground) registers discardGravesFor(predicate): a grave from a
//  death the predicate accepts is emptied and removed with nothing handed
//  back (and its finder map taken), so nothing is doubled.
// ─────────────────────────────────────────────

const GRAVE = "season:temple_grave"; // grave entity id, saved on its owner
const WATCH_TICKS = 100; // 5 s after a death
const GRAVE_RADIUS = 6;
const CHECK_TICKS = 10;
const FINDER_TYPE = "darkosto_gravestone:finder";
const FINDER_RADIUS = 3;
const GRAVE_BLOCK_PREFIX = "darkosto_gravestone:";

// Deaths still being watched for a grave: player id → { name, dimension, location, until, discard }.
const recentDeaths = new Map();

// Rooms whose deaths' graves are thrown away (see the header).
const discardRules = [];
export function discardGravesFor(predicate) {
  discardRules.push(predicate);
}
function discards(player) {
  return discardRules.some((rule) => {
    try {
      return rule(player);
    } catch {
      return false;
    }
  });
}

function tellOperators(text) {
  console.warn(`[Temple] ${text}`);
  for (const player of world.getAllPlayers()) {
    if (isOperator(player)) player.sendMessage(`§8[Temple] ${text}`);
  }
}

const isOtherAddOn = (typeId) => !typeId.startsWith("minecraft:") && !typeId.startsWith("season:");
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const at = ({ x, y, z }) => `${Math.floor(x)} ${Math.floor(y)} ${Math.floor(z)}`;

function describe(entity) {
  const container = entity.getComponent("minecraft:inventory")?.container;
  if (!container) return `${entity.typeId} (no inventory)`;
  let stacks = 0;
  for (let i = 0; i < container.size; i++) if (container.getItem(i)) stacks++;
  return `${entity.typeId} (inventory, ${stacks} stacks)`;
}

// ── Watching for the grave ──────────────────

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
  if (deadEntity.typeId !== "minecraft:player" || !isOnTempleGrounds(deadEntity)) return;
  recentDeaths.set(deadEntity.id, {
    name: deadEntity.name,
    dimension: deadEntity.dimension,
    location: { ...deadEntity.location },
    until: system.currentTick + WATCH_TICKS,
    seen: [],
    discard: discards(deadEntity),
  });
});

world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (recentDeaths.size === 0 || !entity.isValid()) return;
  if (entity.typeId === "minecraft:player" || entity.typeId === "minecraft:item" || entity.typeId === "minecraft:xp_orb") return;
  for (const [playerId, death] of recentDeaths) {
    if (entity.dimension.id !== death.dimension.id) continue;
    if (distance(entity.location, death.location) > GRAVE_RADIUS) continue;
    death.seen.push(describe(entity));
    if (!isOtherAddOn(entity.typeId)) continue;
    const owner = world.getAllPlayers().find((p) => p.id === playerId);
    if (death.discard) {
      // The add-on fills the grave after it appears: throw it away a moment later.
      const graveId = entity.id;
      system.runTimeout(() => discardGrave(graveId, owner), 10);
      death.grave = `${entity.typeId} (thrown away)`;
      continue;
    }
    owner?.setDynamicProperty(GRAVE, entity.id);
    death.grave = entity.typeId;
  }
});

// After the watch window: report what appeared by each death.
function reportDeaths() {
  for (const [playerId, death] of recentDeaths) {
    if (system.currentTick < death.until) continue;
    recentDeaths.delete(playerId);
    const seen = death.seen.length ? death.seen.join(", ") : "nothing";
    tellOperators(`${death.name} died at ${at(death.location)}. Appeared next to it: ${seen}.${death.grave ? "" : " No grave found."}`);
  }
}

// ── Emptying it ─────────────────────────────

const ARMOR = [
  [EquipmentSlot.Head, /(_helmet|^minecraft:carved_pumpkin|_skull|_head)$/],
  [EquipmentSlot.Chest, /(_chestplate|^minecraft:elytra)$/],
  [EquipmentSlot.Legs, /_leggings$/],
  [EquipmentSlot.Feet, /_boots$/],
  [EquipmentSlot.Offhand, /^minecraft:(shield|totem_of_undying)$/],
];

// Armor goes back on if that slot is free; everything else into the
// inventory, and what doesn't fit drops at the player's feet.
function give(player, item) {
  const equipment = player.getComponent("minecraft:equippable");
  for (const [slot, pattern] of ARMOR) {
    if (pattern.test(item.typeId) && !equipment.getEquipment(slot)) {
      equipment.setEquipment(slot, item);
      return;
    }
  }
  const left = player.getComponent("minecraft:inventory").container.addItem(item);
  if (left) player.dimension.spawnItem(left, player.location);
}

// Finder maps whose lore points at the grave ("x, y, z | Overworld").
function removeFinders(player, graveLocation) {
  const container = player.getComponent("minecraft:inventory").container;
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (item?.typeId !== FINDER_TYPE) continue;
    const numbers = item.getLore().join(" ").match(/-?\d+/g)?.map(Number);
    if (!numbers || numbers.length < 3) continue;
    const [x, y, z] = numbers;
    if (distance({ x, y, z }, graveLocation) <= FINDER_RADIUS) container.setItem(i, undefined);
  }
}

// The add-on may also place a block where the grave stands. After the
// grave is emptied, any block of the Gravestone add-on's own within a
// block of that spot is cleared. Reports what it found either way.
function clearGraveBlocks(dimension, where) {
  const cleared = [];
  const base = { x: Math.floor(where.x), y: Math.floor(where.y), z: Math.floor(where.z) };
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        const block = dimension.getBlock({ x: base.x + dx, y: base.y + dy, z: base.z + dz });
        if (!block?.typeId.startsWith(GRAVE_BLOCK_PREFIX)) continue;
        cleared.push(`${block.typeId} at ${at(block.location)}`);
        block.setType("minecraft:air");
      }
    }
  }
  return cleared;
}

// A grave whose items the room has already given back: emptied, removed,
// and its finder map taken.
function discardGrave(graveId, owner) {
  const grave = world.getEntity(graveId);
  if (!grave?.isValid()) return;
  const container = grave.getComponent("minecraft:inventory")?.container;
  if (container) for (let i = 0; i < container.size; i++) container.setItem(i, undefined);
  const where = { ...grave.location };
  const dimension = grave.dimension;
  grave.remove();
  clearGraveBlocks(dimension, where);
  if (owner?.isValid()) {
    removeFinders(owner, where);
    system.runTimeout(() => owner.isValid() && removeFinders(owner, where), 100);
  }
}

function isAlive(player) {
  return (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0;
}

function emptyGrave(player) {
  const id = player.getDynamicProperty(GRAVE);
  if (id === undefined || !isAlive(player)) return;
  const grave = world.getEntity(id);
  if (!grave?.isValid()) return; // not loaded yet, or already gone
  player.setDynamicProperty(GRAVE, undefined);

  const container = grave.getComponent("minecraft:inventory")?.container;
  if (!container) {
    tellOperators(`${player.name}'s grave (${grave.typeId}) at ${at(grave.location)} has no inventory the pack can read. Left as it is.`);
    return;
  }
  // The finder map goes first, so its slot is free for the grave's items.
  removeFinders(player, grave.location);
  let moved = 0;
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (!item) continue;
    give(player, item);
    container.setItem(i, undefined);
    moved++;
  }
  const where = { ...grave.location };
  let left = 0;
  for (let i = 0; i < container.size; i++) if (container.getItem(i)) left++;
  if (moved > 0 && left === 0) {
    const dimension = grave.dimension;
    grave.remove();
    const cleared = clearGraveBlocks(dimension, where);
    tellOperators(`${player.name}'s grave at ${at(where)} emptied (${moved} stacks) and removed. Blocks cleared: ${cleared.length ? cleared.join(", ") : "none"}.`);
    removeFinders(player, where);
    // The add-on may hand out the finder map a little after respawn.
    system.runTimeout(() => player.isValid() && removeFinders(player, where), 100);
    player.sendMessage("§5The Overseer returns what you dropped.");
  } else {
    tellOperators(`${player.name}'s grave (${grave.typeId}) at ${at(where)}: moved ${moved} stacks, ${left} still in it. Left as it is.`);
  }
}

runTicking(() => {
  reportDeaths();
  for (const player of world.getAllPlayers()) {
    try {
      emptyGrave(player);
    } catch (e) {
      console.warn(`[Temple] emptying ${player.name}'s grave failed: ${e}`);
    }
  }
}, CHECK_TICKS);
