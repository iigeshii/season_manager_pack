import { world, system, EquipmentSlot } from "@minecraft/server";
import { runTicking } from "../ticking.js";
import { isOperator, enforceGameMode } from "../dungeon/nether_rules.js";
import { isOnTempleGrounds, isInsideTemple, TEMPLE_DIMENSION, TEMPLE_MIN, TEMPLE_MAX } from "./zone.js";
import { entriesText } from "./entries.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: GEAR CHECK
//  Two zones (zone.js). On the temple grounds a player is in adventure
//  mode and keeps their gear. Inside the temple building (the Hall of
//  Gates, its gate alcoves and the game rooms underneath) everything they
//  carry is taken into safekeeping: all 36 inventory slots, the four
//  armor slots and the offhand. When they are out of the building again
//  (walked out the door, died and respawned elsewhere, logged in outside)
//  it all goes back into the same slots. Off the grounds they are in
//  survival again. Operators (season:operator) are left alone, as in the
//  Nether.
//
//  The game mode itself is the Nether rules' job (enforceGameMode treats
//  the grounds like the Nether); this sweep calls it so the switch
//  happens at once rather than on the next 1-second game-mode sweep.
//
//  Safekeeping: one season:gear_vault entity per player (entities/
//  gear_vault.json), 41 slots, parked in the rock under the temple. Items
//  are moved slot to slot by the engine, so everything on them is kept
//  (enchantments, names, durability, shulker and bundle contents). The
//  vault takes no damage; if it were ever killed its contents drop where
//  it is rather than vanish. A one-chunk ticking area keeps it loaded, so
//  gear comes back even when its owner respawns far away. It uses one of
//  the world's 10 ticking-area slots (Wakestones share them).
//
//  Anything picked up inside the temple stays with the player on the way
//  out: it moves to a free slot if a returning item needs its place, and
//  drops at their feet if the inventory is full.
//
//  XP (user, 2026-12-23) works like the gear: on entering the building a
//  player's XP total is saved (a dynamic property on the player, so it
//  survives a logout or a crash) and their XP set to 0; on leaving it is set
//  back to exactly the saved total. XP earned inside (arena kills) is not
//  kept, and dying inside costs none.
//
//  Food: inside the building hunger and saturation are kept full, with a
//  short hidden Saturation effect renewed by this sweep. It runs out about
//  a second after stepping out.
//
//  The village seals (newhaven:seal_*) are never taken: players carry them
//  in to set them on the seal portal's pedestals (seals.js).
//
//  Rooms can change this for their players: holdGearWhile(rule) leaves a
//  player's stored gear and XP where they are while the rule holds (the
//  Proving Ground, for the moment a dead player is at the world spawn
//  before being put back in the arena), and noFeedingWhile(rule) skips the
//  Saturation (the Proving Ground's healing-off rule).
// ─────────────────────────────────────────────

const SWEEP_TICKS = 5;
const FED_TICKS = 20; // Saturation length; renewed every sweep while inside
const STORED = "season:temple_stored";
const STORED_XP = "season:temple_xp"; // the saved XP total while inside
const VAULT_TYPE = "season:gear_vault";
const VAULT_OWNER = "season:vault_owner";
const VAULT_LOCATION = { x: 545.5, y: -50, z: 521.5 };
// The temple's one ticking area: the whole temple (TEMPLE_MIN to TEMPLE_MAX,
// 9 x 9 = 81 chunks; a ticking area may cover up to 100). It keeps the gear
// vault loaded, and the game rooms running when nobody is near their far
// end: the server only runs chunks within its simulation distance of a
// player (about 64 blocks on a realm), and blocks in chunks it isn't running
// can't change (the Watching Eye's eye is ~110 blocks from its start line).
const TEMPLE_AREA = "season_temple";
const OLD_AREAS = ["season_temple_vault", "season_temple_eye"]; // before 2026-12-23: one each

const INVENTORY_SLOTS = 36;
// Vault slots 36-40, in this order.
const EQUIPMENT = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand];

const overworld = () => world.getDimension(TEMPLE_DIMENSION);
const vaultTag = (player) => `season:vault_${player.id}`;
const isStored = (player) => player.getDynamicProperty(STORED) === true;

// ── Ticking area ────────────────────────────

// Removed and added again on every load, so there is always exactly one,
// even if an admin deleted it; the older per-use areas are removed too.
system.run(() => {
  for (const name of [TEMPLE_AREA, ...OLD_AREAS]) {
    try {
      overworld().runCommand(`tickingarea remove ${name}`);
    } catch {
      // not there
    }
  }
  const from = `${TEMPLE_MIN.x} ${TEMPLE_MIN.y} ${TEMPLE_MIN.z}`;
  const to = `${TEMPLE_MAX.x} ${TEMPLE_MAX.y} ${TEMPLE_MAX.z}`;
  try {
    overworld().runCommand(`tickingarea add ${from} ${to} ${TEMPLE_AREA}`);
  } catch (e) {
    console.warn(`[Temple] couldn't add the temple's ticking area (all 10 slots in use?): ${e}`);
  }
});

const vaultLoaded = () => overworld().getBlock(VAULT_LOCATION) !== undefined;

// ── Vault ───────────────────────────────────

function findVault(player) {
  return overworld().getEntities({ type: VAULT_TYPE, tags: [vaultTag(player)] })[0];
}

function openVault(player) {
  let vault = findVault(player);
  if (!vault) {
    vault = overworld().spawnEntity(VAULT_TYPE, VAULT_LOCATION);
    vault.addTag(vaultTag(player));
    vault.setDynamicProperty(VAULT_OWNER, player.name);
  }
  return vault;
}

const containerOf = (entity) => entity.getComponent("minecraft:inventory").container;
const equipmentOf = (player) => player.getComponent("minecraft:equippable");

function itemCount(container) {
  let n = 0;
  for (let i = 0; i < container.size; i++) if (container.getItem(i)) n++;
  return n;
}

// ── Store / return ──────────────────────────

let warnedUnloaded = false;

const holdRules = [];
const noFeedRules = [];
export const holdGearWhile = (rule) => holdRules.push(rule);
export const noFeedingWhile = (rule) => noFeedRules.push(rule);
function anyRule(rules, player) {
  return rules.some((rule) => {
    try {
      return rule(player);
    } catch {
      return false;
    }
  });
}

// Kept by the player inside: the village seals, for the seal portal (seals.js).
const keptInside = (item) => item.typeId.startsWith("newhaven:seal_");

function store(player) {
  if (!vaultLoaded()) {
    if (!warnedUnloaded) console.warn("[Temple] gear vault chunk not loaded; can't store gear yet.");
    warnedUnloaded = true;
    return;
  }
  const vault = containerOf(openVault(player));
  const inventory = containerOf(player);
  const equipment = equipmentOf(player);

  // A vault slot that is somehow still full keeps its item; the player's
  // item in that slot stays with them rather than being overwritten.
  for (let i = 0; i < INVENTORY_SLOTS; i++) {
    const item = inventory.getItem(i);
    if (item && !keptInside(item) && !vault.getItem(i)) inventory.moveItem(i, i, vault);
  }
  EQUIPMENT.forEach((slot, k) => {
    const item = equipment.getEquipment(slot);
    if (!item || keptInside(item) || vault.getItem(INVENTORY_SLOTS + k)) return;
    vault.setItem(INVENTORY_SLOTS + k, item);
    equipment.setEquipment(slot, undefined);
  });

  player.setDynamicProperty(STORED, true);
  return true;
}

function giveBack(player) {
  if (!vaultLoaded()) return; // try again next sweep
  const vaultEntity = findVault(player);
  if (!vaultEntity) {
    player.setDynamicProperty(STORED, undefined);
    console.warn(`[Temple] no gear vault found for ${player.name}.`);
    player.sendMessage("§cThe Overseer couldn't find your stored gear. Tell an admin.");
    return "missing";
  }
  const vault = containerOf(vaultEntity);
  const inventory = containerOf(player);
  const equipment = equipmentOf(player);

  // Things picked up in the temple move out of the way of returning gear.
  const pickedUp = [];
  for (let i = 0; i < INVENTORY_SLOTS; i++) {
    const item = inventory.getItem(i);
    if (item && vault.getItem(i)) {
      pickedUp.push(item);
      inventory.setItem(i, undefined);
    }
  }
  EQUIPMENT.forEach((slot, k) => {
    const item = equipment.getEquipment(slot);
    if (item && vault.getItem(INVENTORY_SLOTS + k)) {
      pickedUp.push(item);
      equipment.setEquipment(slot, undefined);
    }
  });

  for (let i = 0; i < INVENTORY_SLOTS; i++) {
    if (vault.getItem(i)) vault.moveItem(i, i, inventory);
  }
  EQUIPMENT.forEach((slot, k) => {
    const item = vault.getItem(INVENTORY_SLOTS + k);
    if (!item) return;
    equipment.setEquipment(slot, item);
    vault.setItem(INVENTORY_SLOTS + k, undefined);
  });

  for (const item of pickedUp) {
    const left = inventory.addItem(item);
    if (left) player.dimension.spawnItem(left, player.location);
  }

  if (itemCount(vault) === 0) vaultEntity.remove();
  else console.warn(`[Temple] ${player.name}'s gear vault still holds items after returning them.`);
  player.setDynamicProperty(STORED, undefined);
  return true;
}

// ── XP ──────────────────────────────────────

function clearXp(player) {
  player.resetLevel();
  const left = player.getTotalXp(); // progress into the level, if resetLevel kept it
  if (left > 0) player.addExperience(-left);
}

function storeXp(player) {
  const total = player.getTotalXp();
  player.setDynamicProperty(STORED_XP, total);
  if (total > 0) clearXp(player);
  return true;
}

function giveBackXp(player) {
  const total = player.getDynamicProperty(STORED_XP) ?? 0;
  clearXp(player);
  if (total > 0) player.addExperience(total);
  player.setDynamicProperty(STORED_XP, undefined);
  return true;
}

// ── Sweep ───────────────────────────────────

runTicking(() => {
  for (const player of world.getAllPlayers()) {
    if (!player.isValid()) continue;
    try {
      if (anyRule(holdRules, player)) continue;
      const inside = isInsideTemple(player);
      // One message each way (user, 2026-12-23), whichever of gear and XP moved this sweep.
      let held = false;
      let gearBack;
      let xpBack = false;
      if (inside && !isStored(player) && !isOperator(player)) held = store(player) === true;
      else if (!inside && isStored(player)) gearBack = giveBack(player);
      const xpStored = player.getDynamicProperty(STORED_XP) !== undefined;
      if (inside && !xpStored && !isOperator(player)) held = storeXp(player) || held;
      else if (!inside && xpStored) xpBack = giveBackXp(player);
      if (held) player.sendMessage("§5Your gear and XP are held by the Overseer until you leave the Temple.");
      if (gearBack === true || xpBack) {
        player.sendMessage(gearBack === "missing" ? "§5The Overseer returns your XP." : "§5The Overseer returns your gear and XP.");
      }
      if (inside && !anyRule(noFeedRules, player)) player.addEffect("saturation", FED_TICKS, { amplifier: 0, showParticles: false });
      enforceGameMode(player);
    } catch (e) {
      console.warn(`[Temple] gear check failed for ${player.name}: ${e}`);
    }
  }
}, SWEEP_TICKS);

// ── Status ──────────────────────────────────
//   /scriptevent season:temple
// Says whether you are on the grounds or inside, and what the Overseer is
// holding for you. Handy for checking the zone's edges in game.

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:temple") return;
  const player = event.sourceEntity;
  if (player?.typeId !== "minecraft:player") return;
  const { x, y, z } = player.location;
  const lines = [
    `§6Temple grounds: X ${TEMPLE_MIN.x}-${TEMPLE_MAX.x}, Y ${TEMPLE_MIN.y}-${TEMPLE_MAX.y}, Z ${TEMPLE_MIN.z}-${TEMPLE_MAX.z} (Overworld).`,
    `§7You are at ${Math.floor(x)} ${Math.floor(y)} ${Math.floor(z)}: ${isOnTempleGrounds(player) ? "§aon the grounds" : "§coff the grounds"}§7, ${isInsideTemple(player) ? "§ainside the temple" : "§cnot inside the temple"}§7.`,
  ];
  if (isOperator(player)) lines.push("§7You're an operator: the temple leaves your gear and game mode alone.");
  if (!vaultLoaded()) {
    lines.push("§cThe gear vault's chunk isn't loaded (ticking area missing?).");
  } else {
    const vault = findVault(player);
    lines.push(`§7Stored for you: ${vault ? itemCount(containerOf(vault)) : 0} stacks.`);
  }
  const xp = player.getDynamicProperty(STORED_XP);
  lines.push(xp === undefined ? "§7No experience stored." : `§7Experience stored for you: ${xp} XP.`);
  lines.push(`§7You have ${entriesText(player)}.`);
  player.sendMessage(lines.join("\n"));
});
