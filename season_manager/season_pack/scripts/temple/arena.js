import { world, system, ItemStack, EnchantmentTypes, BlockPermutation, EquipmentSlot } from "@minecraft/server";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBox, frameBlock, frameStand, inWorldBox } from "./zone.js";
import { overworld, send } from "./rooms.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: THE PROVING GROUND (Endurance, the red gate)
//  Room five, the melee room. Built step by step with the user; the game's
//  rules are in the fabricator's concept.md and script-todo.md (an armory of
//  diamond gear with random enchantments, 8 random waves, points per kill
//  and -5 per death, a death respawns you at the arena's centre with your
//  gear, 3 / 2 / 1 slivers).
//
//  So far (2026-12-23): the gates only, so the room can be walked into and
//  looked at. Stepping into the hall's red gate sends a player to the lock;
//  the lock's return gate sends them back. The start button says the game
//  isn't ready yet.
//
//  The display over the hall's red gate (user: "a short ledge with a few
//  armor stands on it, fully armored and swords"): three armour stands on
//  the gate's ledge (hooks: hall.gates.arena.display_stands), in full
//  diamond armour with diamond swords (two with shields), facing into the
//  hall. Structures don't carry entities, so the pack places them, and a
//  check every 30 s (and on load) puts back any that's missing, removes
//  extras and re-dresses them. The ledge is ~9 blocks up, out of reach, and
//  the temple takes everyone's gear (bows included) at the door.
//
//  The armory (the lock): 10 chests on its side walls, one per kind
//  (hooks: rooms.arena.armory.chests), each with a label sign above. The
//  pack fills them with diamond gear: every piece rolled plain (half),
//  lightly enchanted (one enchantment, level 1-2) or strongly enchanted
//  (two, near their top level); protections, damage enchantments and the
//  like never clash. Shields, bows, arrows and golden apples too. Amounts
//  grow with the players. Everything carries the arena's loaner lore
//  (ARENA_LOANER, not the Gallery's, whose sweep strips its own lore from
//  anyone outside the Gallery), and anyone outside the arena room loses
//  every arena loaner they carry. Until the game is written the armory is
//  stocked on load (for PREVIEW_PLAYERS) so it can be tried on.
//
//  Operator commands:
//    /scriptevent season:arena fill [players]   re-rolls the armory (default 4 players)
// ─────────────────────────────────────────────

const A = HOOKS.rooms.arena;
const HALL_GATE = HOOKS.hall.gates.arena;
const TICKS = 5;

const hallGate = frameBox(HALL_GATE.trigger);
const hallArrival = frameStand(HALL_GATE.arrival);
const returnGate = frameBox(A.return_gate.trigger);
const lockArrival = frameStand(A.return_gate.arrival);
const startButton = frameBlock(A.start_button);

// ── The armory ──────────────────────────────

export const ARENA_LOANER = "§7Loaned by the Overseer: Proving Ground";
const PREVIEW_PLAYERS = 4;
const SIGN_FACING = { "+x": 3, "-x": 2 }; // build +x → world south (3), -x → world north (2)
const LABELS = {
  helmets: "Helmets", chestplates: "Chestplates", leggings: "Leggings", boots: "Boots", shields: "Shields",
  swords: "Swords", axes: "Axes", bows: "Bows", arrows: "Arrows", "golden apples": "Golden\nApples",
};
const armory = A.armory.chests.map((c) => ({
  kind: c.kind,
  chest: frameBlock(c.chest),
  sign: frameBlock(c.sign),
  facing: SIGN_FACING[c.facing],
}));

// Enchantment groups: one id is picked from a group, and a piece takes at
// most one from each group, so clashing ones (the protections, the damage
// enchantments) never meet.
const PROTECTION = ["protection", "fire_protection", "blast_protection", "projectile_protection"];
const DAMAGE = ["sharpness", "smite", "bane_of_arthropods"];
const ARMOUR = [PROTECTION, ["unbreaking"], ["thorns"]];
const STOCK = {
  helmets: { item: "diamond_helmet", count: (n) => n + 2, enchants: ARMOUR },
  chestplates: { item: "diamond_chestplate", count: (n) => n + 2, enchants: ARMOUR },
  leggings: { item: "diamond_leggings", count: (n) => n + 2, enchants: ARMOUR },
  boots: { item: "diamond_boots", count: (n) => n + 2, enchants: [...ARMOUR, ["feather_falling"]] },
  shields: { item: "shield", count: (n) => n + 1, enchants: [["unbreaking"]] },
  swords: { item: "diamond_sword", count: (n) => n + 2, enchants: [DAMAGE, ["knockback"], ["fire_aspect"], ["unbreaking"]] },
  axes: { item: "diamond_axe", count: (n) => n + 1, enchants: [DAMAGE, ["unbreaking"]] },
  bows: { item: "bow", count: (n) => Math.ceil(n / 2) + 1, enchants: [["power"], ["punch"], ["flame"], ["unbreaking"]] },
  arrows: { item: "arrow", stacks: (n) => Math.max(2, n), stack: 64 },
  "golden apples": { item: "golden_apple", stacks: () => 1, stack: (n) => Math.min(64, n * 3) },
};

const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
const shuffled = (list) => [...list].sort(() => Math.random() - 0.5);
const isLoaner = (item) => (item ? item.getLore().includes(ARENA_LOANER) : false);
const warned = new Set();

function loaner(item, count = 1) {
  const stack = new ItemStack(`minecraft:${item}`, count);
  stack.setLore([ARENA_LOANER]);
  return stack;
}

// Half plain, a third lightly enchanted, the rest strongly.
function rollEnchanted(item, groups) {
  const piece = loaner(item);
  const roll = Math.random();
  if (roll < 0.5) return piece;
  const strong = roll >= 0.85;
  const picks = shuffled(groups).slice(0, strong ? 2 : 1).map(pickOne);
  const enchantable = piece.getComponent("minecraft:enchantable");
  for (const id of picks) {
    try {
      const type = EnchantmentTypes.get(id) ?? EnchantmentTypes.get(`minecraft:${id}`);
      if (!type || !enchantable) continue;
      const max = type.maxLevel;
      const level = strong ? Math.max(1, max - Math.floor(Math.random() * 2)) : Math.min(max, 1 + Math.floor(Math.random() * 2));
      enchantable.addEnchantment({ type, level });
    } catch (e) {
      if (!warned.has(id)) console.warn(`[Proving Ground] couldn't put ${id} on ${item}: ${e}`);
      warned.add(id);
    }
  }
  return piece;
}

function stockFor(kind, n) {
  const s = STOCK[kind];
  if (s.stacks) {
    const size = typeof s.stack === "function" ? s.stack(n) : s.stack;
    return Array.from({ length: s.stacks(n) }, () => loaner(s.item, size));
  }
  return Array.from({ length: s.count(n) }, () => rollEnchanted(s.item, s.enchants));
}

function placeArmorySigns() {
  for (const c of armory) {
    try {
      const block = overworld().getBlock(c.sign);
      if (!block) continue;
      if (!block.typeId.includes("sign")) {
        block.setPermutation(BlockPermutation.resolve("minecraft:birch_wall_sign", { facing_direction: c.facing }));
      }
      const sign = block.getComponent("minecraft:sign");
      sign?.setText(LABELS[c.kind] ?? c.kind);
      sign?.setWaxed(true);
    } catch (e) {
      console.warn(`[Proving Ground] armory sign for ${c.kind} not placed: ${e}`);
    }
  }
}

// Empties every chest and fills it again for n players. Returns how many
// chests it filled.
function fillArmory(n) {
  let filled = 0;
  for (const c of armory) {
    try {
      const container = overworld().getBlock(c.chest)?.getComponent("minecraft:inventory")?.container;
      if (!container) continue;
      for (let i = 0; i < container.size; i++) container.setItem(i, undefined);
      for (const item of stockFor(c.kind, n)) container.addItem(item);
      filled++;
    } catch (e) {
      console.warn(`[Proving Ground] armory chest for ${c.kind} not filled: ${e}`);
    }
  }
  return filled;
}

// Nothing loaned here leaves the room.
const EQUIPMENT = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand];
function stripLoaners(player) {
  const container = player.getComponent("minecraft:inventory")?.container;
  if (container) {
    for (let i = 0; i < container.size; i++) if (isLoaner(container.getItem(i))) container.setItem(i, undefined);
  }
  const equipment = player.getComponent("minecraft:equippable");
  if (equipment) {
    for (const slot of EQUIPMENT) if (isLoaner(equipment.getEquipment(slot))) equipment.setEquipment(slot, undefined);
  }
}

function boxAround(boxes) {
  const pick = (axis, f, side) => f(...boxes.map((b) => b[side][axis]));
  return {
    min: { x: pick("x", Math.min, "min"), y: pick("y", Math.min, "min"), z: pick("z", Math.min, "min") },
    max: { x: pick("x", Math.max, "max"), y: pick("y", Math.max, "max"), z: pick("z", Math.max, "max") },
  };
}
const room = boxAround([frameBox(A.gather_zone), frameBox(A.arena_box)]); // the lock, the passage, the arena

runTicking(() => {
  for (const player of world.getAllPlayers()) {
    try {
      if (player.isValid() && !(player.dimension.id === TEMPLE_DIMENSION && inWorldBox(player.location, room))) stripLoaners(player);
    } catch (e) {
      console.warn(`[Proving Ground] loaner check failed for ${player.name}: ${e}`);
    }
  }
}, 20);

system.runTimeout(() => {
  placeArmorySigns();
  fillArmory(PREVIEW_PLAYERS);
}, 120);

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:arena") return;
  const source = event.sourceEntity;
  const reply = (text) => (source?.typeId === "minecraft:player" ? source.sendMessage(text) : console.warn(text));
  const [word, arg] = event.message.trim().toLowerCase().split(/\s+/);
  if (word === "fill") {
    const n = Math.max(1, Math.min(9, Number(arg) || PREVIEW_PLAYERS));
    placeArmorySigns();
    reply(`§6Armory re-rolled for ${n} players: ${fillArmory(n)} of ${armory.length} chests filled.`);
    return;
  }
  reply("§cUse: /scriptevent season:arena fill [players]");
});

// ── The display stands ──────────────────────

const STAND = "minecraft:armor_stand";
const STAND_TAG = "season:arena_display";
const DISPLAY_TICKS = 600; // 30 s
const DISPLAY = HALL_GATE.display_stands.map(frameStand);
const STAND_ARMOUR = { head: "diamond_helmet", chest: "diamond_chestplate", legs: "diamond_leggings", feet: "diamond_boots" };
const SHIELDS = [true, false, true]; // north to south: a shield on the outer two

const sendToHall = (player) => send(player, hallArrival, HALL_GATE.facing_into_room);
const sendToLock = (player) => send(player, lockArrival, A.return_gate.facing_into_room);

runTicking(() => {
  for (const player of world.getAllPlayers()) {
    if (!player.isValid() || player.dimension.id !== TEMPLE_DIMENSION) continue;
    try {
      if (inWorldBox(player.location, hallGate)) sendToLock(player);
      else if (inWorldBox(player.location, returnGate)) sendToHall(player);
    } catch (e) {
      console.warn(`[Proving Ground] gate check failed for ${player.name}: ${e}`);
    }
  }
}, TICKS);

// ── The display stands ──────────────────────

function dress(stand, shield) {
  const slots = Object.entries(STAND_ARMOUR).map(([slot, item]) => `slot.armor.${slot} 0 ${item}`);
  slots.push("slot.weapon.mainhand 0 diamond_sword");
  slots.push(shield ? "slot.weapon.offhand 0 shield" : "slot.weapon.offhand 0 air");
  for (const slot of slots) stand.runCommand(`replaceitem entity @s ${slot}`);
}

function tendDisplay() {
  DISPLAY.forEach((spot, i) => {
    try {
      const found = overworld().getEntities({ type: STAND, tags: [STAND_TAG], location: spot, maxDistance: 1 });
      for (const extra of found.slice(1)) extra.remove();
      let stand = found[0];
      if (!stand) {
        stand = overworld().spawnEntity(STAND, spot);
        stand.addTag(STAND_TAG);
      }
      send(stand, spot, HALL_GATE.display_facing); // in place, facing into the hall
      dress(stand, SHIELDS[i]);
    } catch (e) {
      console.warn(`[Proving Ground] display stand ${i + 1} not placed (chunk not loaded?): ${e}`);
    }
  });
}

system.runTimeout(tendDisplay, 100);
runTicking(tendDisplay, DISPLAY_TICKS);

// ── Geared up? ──────────────────────────────
// Nobody goes into the arena without (user: "some sort of check that the
// players have armor and shield"): all four armour pieces worn, a shield in
// the offhand, and a sword or axe. Checked when the start button is
// pressed, for everyone in the lock; the round waits until all are ready.

const lock = frameBox(A.gather_zone);
const WORN = [
  [EquipmentSlot.Head, "a helmet"],
  [EquipmentSlot.Chest, "a chestplate"],
  [EquipmentSlot.Legs, "leggings"],
  [EquipmentSlot.Feet, "boots"],
];

function missingGear(player) {
  const missing = [];
  const equipment = player.getComponent("minecraft:equippable");
  for (const [slot, name] of WORN) if (!equipment?.getEquipment(slot)) missing.push(name);
  if (equipment?.getEquipment(EquipmentSlot.Offhand)?.typeId !== "minecraft:shield") missing.push("a shield in your offhand");
  const inventory = player.getComponent("minecraft:inventory")?.container;
  let weapon = false;
  for (let i = 0; inventory && i < inventory.size && !weapon; i++) {
    const id = inventory.getItem(i)?.typeId ?? "";
    weapon = id.endsWith("_sword") || id.endsWith("_axe");
  }
  if (!weapon) missing.push("a sword or axe");
  return missing;
}

const inLock = () =>
  world.getAllPlayers().filter((p) => p.isValid() && p.dimension.id === TEMPLE_DIMENSION && inWorldBox(p.location, lock));

world.afterEvents.buttonPush.subscribe(({ block, source }) => {
  if (block.dimension.id !== TEMPLE_DIMENSION) return;
  const { x, y, z } = block.location;
  if (x !== startButton.x || y !== startButton.y || z !== startButton.z) return;
  const starter = source?.typeId === "minecraft:player" ? source : undefined;
  const here = inLock();
  if (here.length === 0) {
    starter?.sendMessage("§eStand in the armory to start a Proving Ground round.");
    return;
  }
  const notReady = here.map((p) => [p, missingGear(p)]).filter(([, missing]) => missing.length);
  for (const [p, missing] of notReady) p.sendMessage(`§eGear up from the armory first. You still need: ${missing.join(", ")}.`);
  if (notReady.length) {
    if (starter && !notReady.some(([p]) => p.id === starter.id)) {
      starter.sendMessage(`§eNot everyone is geared up: ${notReady.map(([p]) => p.name).join(", ")}.`);
    }
    return;
  }
  for (const p of here) p.sendMessage("§aEveryone is geared up. (The Proving Ground's game is still being built: no round yet.)");
});
