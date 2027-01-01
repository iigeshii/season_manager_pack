import { world, system, ItemStack, EnchantmentTypes, BlockPermutation, EquipmentSlot } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBox, frameBlock, frameStand, inWorldBox } from "./zone.js";
import { FRAGMENT, overworld, now, playerById, send, ORDINAL, fragmentText, giveFragments, paidText, placeFragments, showReturnCountdown, RESULTS_SECONDS } from "./rooms.js";
import { announceEntries } from "./entries.js";
import { spawnTempleMob, adoptTempleMobs } from "./mobs.js";
import { onTempleRespawn } from "./respawn.js";
import { holdGearWhile, noFeedingWhile, isStored } from "./gear.js";
import { isOperator } from "../dungeon/nether_rules.js";
import { discardGravesFor } from "./graves.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: THE PROVING GROUND (Endurance, the red gate)
//  Room five, the melee room. Rules decided with the user (the fabricator's
//  concept.md and script-todo.md, 2026-12-23); every place is a hook
//  (hooks.js, build 45).
//
//  Gates. Stepping into the hall's red gate sends a player to the lock (the
//  armory); the lock's return gate sends them back. While a round is on,
//  the hall gate sends nobody.
//
//  The display over the hall's red gate (user: "a short ledge with a few
//  armor stands on it, fully armored and swords"): three armour stands on
//  the gate's ledge (hooks: hall.gates.arena.display_stands), in full
//  diamond armour with diamond swords (two with shields), facing into the
//  hall. Structures don't carry entities, so the pack places them, and a
//  check every 30 s (and on load) puts back any that's missing, removes
//  extras and re-dresses them.
//
//  The armory (the lock): 10 chests on its side walls, one per kind
//  (hooks: rooms.arena.armory.chests), each with a label sign above. The
//  pack fills them with diamond gear; armour comes from loot tables with a
//  random trim each (loot_tables/temple/arena_<piece>.json). Every piece is
//  rolled plain (half), lightly enchanted (one enchantment, level 1-2) or
//  strongly enchanted (two, near their top level); clashing enchantments
//  never meet. Shields, bows, arrows and golden apples too. It is stocked
//  for PREVIEW_PLAYERS at every reset, and topped up when more players than
//  that stand in the lock. Everything carries the arena's loaner lore
//  (ARENA_LOANER), and anyone outside the arena room loses every arena
//  loaner they carry.
//
//  Start. The button in the lock first checks everyone in it is geared up
//  (all four armour pieces worn and a sword or axe; user: no shield
//  needed). Then, like the other rooms: 2 or more players start a contest
//  at once; exactly 1 gets the solo form (in test mode also Contest
//  (test)). The bars open and the players walk into the arena; once all
//  are in (or after 30 s, when anyone not there is out) the bars shut and a
//  3-2-1 count runs. From then on the bars stay shut (put back every second
//  if broken: an operator keeps their tools), and a player found in the
//  armory during the fight is sent back to the arena's centre.
//
//  Waves. 8. Each wave has a budget (wave and player count) spent on 2-3
//  kinds drawn from the easy / medium / hard sets: only easy in waves 1-2,
//  at least one medium kind from wave 3 and one hard from wave 5. A mob
//  costs what it scores. Mobs come out of the 8 mob doors (their bars are
//  open for the whole round) a few a second, never more than MAX_ALIVE at
//  once. A wave ends only when every mob is dead (user: "always wait till
//  the end"; no time limit), then a BREAK_SECONDS break before the next. A
//  mob that gets out of the arena is put back at a door, so none can hold
//  a wave up out of reach. Evokers' vexes are kept (mobs.js adoptTempleMobs).
//
//  Points. A kill scores by its set: easy 1, medium 3, hard 6 (vexes 1);
//  it goes to the player whose hit killed it, arrows included, or who last
//  hit it in the 10 s before (fire, falls). A death costs 5 (scores can go
//  below zero; a death from another player's hit costs nothing). The
//  action bar shows the round's players the wave, the time and their
//  points, and in a contest everyone's standings on a second line. (Not
//  the sidebar: Bedrock has one for the whole world, so players nowhere
//  near the temple saw it.)
//
//  Death. Each player's gear is copied every second. A player who dies
//  respawns at the arena's centre (respawn.js onTempleRespawn) with that
//  copy put back, and 5 s of Resistance. Items dropped in the arena are
//  removed the moment they appear (deaths' drops and mob loot alike, so
//  nothing from here leaves; anything picked up anyway is taken back at the
//  end: see Loot), and a Gravestone grave is thrown away
//  (graves.js discardGravesFor). While a dead player is between the world
//  spawn and the arena, gear.js leaves their stored gear alone.
//
//  Healing off (user): no Saturation from gear.js for the round's players,
//  and a player's health may only go up while they have Regeneration (the
//  golden apples): any other rise (natural regeneration) is taken back.
//  Players can't cancel each other's hits (the Script API can't), so the
//  damage of a player's hit on a player is healed back.
//
//  End. When wave 8 is cleared.
//  Contest: places by points (ties share), 1st 3 fragments, 2nd 2, everyone
//  else 1 (placeFragments). Solo: SOLO_MARKS points for 1 / 2 / 3 fragments.
//  Results for 15 s (rooms.js RESULTS_SECONDS), then everyone in the room goes to the hall (their
//  loaner gear is taken there) and the room resets: mobs, items and the
//  armory re-rolled, every bar shut. Logging out
//  mid-round: out, nothing (loaners are taken on the next login).
//
//  Room state isn't saved: after a reload the room resets once it's
//  loaded, and anyone found past the bars goes to the hall.
//
//  Operator commands:
//    /scriptevent season:arena                  status
//    /scriptevent season:arena test on|off      test mode: alone, the solo form also offers a test contest
//    /scriptevent season:arena reset            ends any round at once (no fragments) and resets the room
//    /scriptevent season:arena next             ends the current wave or break now (to test the later waves)
//    /scriptevent season:arena fill [players]   re-rolls the armory (default 4 players; not during a round)
// ─────────────────────────────────────────────

const A = HOOKS.rooms.arena;
const HALL_GATE = HOOKS.hall.gates.arena;
const TICKS = 2;

const WALK_IN_SECONDS = 30;
const COUNTDOWN_SECONDS = 3;
const WAVES = 8;
const BREAK_SECONDS = 15; // between waves (user: "give some time between")
const MAX_ALIVE = 30;
const SPAWN_GAP_TICKS = 6; // one mob every 6 ticks while a wave is coming in
const DEATH_COST = 5;
const KILL_CREDIT_TICKS = 200; // a kill counts for whoever hit the mob in the last 10 s
const RESPAWN_RESISTANCE_TICKS = 100;
const SOLO_MARKS = [20, 40, 60]; // points for 1, 2, 3 fragments (first guess, set from play)
const GATE_MESSAGE_TICKS = 60;
const TEST_MODE = "season:arena_test";
const BOARD = "season_arena";
const BARS = "minecraft:iron_bars";
const AIR = "minecraft:air";
const MOB_TAG = "season:arena_mob";
const TIER_TAG = (tier) => `season:arena_${tier}`;
const POINTS = { easy: 1, medium: 3, hard: 6 };
const STRIP_TICKS = 20; // loaner check for players outside the room, once a second

// ── Places (world) ──────────────────────────

const hallGate = frameBox(HALL_GATE.trigger);
const hallArrival = frameStand(HALL_GATE.arrival);
const returnGate = frameBox(A.return_gate.trigger);
const lockArrival = frameStand(A.return_gate.arrival);
const startButton = frameBlock(A.start_button);
const lock = frameBox(A.gather_zone);
const arena = frameBox(A.arena_box);
const centre = frameStand(A.arena_centre);
const gameBars = A.game_gate_bars.map(frameBlock);

function boxAround(boxes) {
  const pick = (axis, f, side) => f(...boxes.map((b) => b[side][axis]));
  return {
    min: { x: pick("x", Math.min, "min"), y: pick("y", Math.min, "min"), z: pick("z", Math.min, "min") },
    max: { x: pick("x", Math.max, "max"), y: pick("y", Math.max, "max"), z: pick("z", Math.max, "max") },
  };
}
const blockBox = (b) => ({ min: b, max: b });
const room = boxAround([lock, arena]); // the lock, the passage, the arena
// The mob doors: their bars, the niches behind them (spawn spots) and a
// spot just inside each door (for mobs too big for a niche).
const mobGates = A.mob_gates.map((g) => {
  const bars = g.bars.map(frameBlock);
  const low = bars.filter((b) => b.y === Math.min(...bars.map((c) => c.y)));
  const mid = { x: low.reduce((s, b) => s + b.x + 0.5, 0) / low.length, z: low.reduce((s, b) => s + b.z + 0.5, 0) / low.length };
  const dx = centre.x - mid.x;
  const dz = centre.z - mid.z;
  const d = Math.hypot(dx, dz) || 1;
  return {
    angle: g.angle,
    bars,
    spawns: g.spawn.map(frameStand),
    mouth: { x: mid.x + (dx / d) * 2, y: low[0].y, z: mid.z + (dz / d) * 2 },
  };
});
// Everything a round touches: the room and the niches.
const area = boxAround([room, ...mobGates.flatMap((g) => g.spawns.map((s) => blockBox({ x: Math.floor(s.x), y: s.y, z: Math.floor(s.z) })))]);
// In the room: the lock, the passage, the arena and the mob doors' cells
// (the cells stick out past the arena's square box).
const inRoom = (player) => inWorldBox(player.location, area);
const inGameArea = (player) => inWorldBox(player.location, area) && !inWorldBox(player.location, lock);
const inTemple = (entity) => entity.isValid() && entity.dimension.id === TEMPLE_DIMENSION;

const sendToHall = (player) => send(player, hallArrival, HALL_GATE.facing_into_room);
const sendToLock = (player) => send(player, lockArrival, A.return_gate.facing_into_room);
const sendToCentre = (player) => send(player, centre, A.return_gate.facing_into_room);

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
// most one from each group, so clashing ones (the damage enchantments)
// never meet.
const DAMAGE = ["sharpness", "smite", "bane_of_arthropods"];
const STOCK = {
  // Armour comes from loot tables (loot_tables/temple/arena_<piece>.json):
  // a random trim (user, "just for fun": pattern and material, the colour),
  // the loaner lore, and the same plain / light / strong enchanting.
  helmets: { loot: "temple/arena_helmet", count: (n) => n + 2 },
  chestplates: { loot: "temple/arena_chestplate", count: (n) => n + 2 },
  leggings: { loot: "temple/arena_leggings", count: (n) => n + 2 },
  boots: { loot: "temple/arena_boots", count: (n) => n + 2 },
  shields: { item: "shield", count: (n) => n + 1, enchants: [["unbreaking"]] },
  swords: { item: "diamond_sword", count: (n) => n + 2, enchants: [DAMAGE, ["knockback"], ["fire_aspect"], ["unbreaking"]] },
  axes: { item: "diamond_axe", count: (n) => n + 1, enchants: [DAMAGE, ["unbreaking"]] },
  bows: { item: "bow", count: (n) => Math.ceil(n / 2) + 1, enchants: [["power"], ["punch"], ["flame"], ["unbreaking"]] },
  // Plain stacks: total items for n players.
  arrows: { item: "arrow", total: (n) => 64 * Math.max(2, n) },
  "golden apples": { item: "golden_apple", total: (n) => Math.min(64, n * 3) },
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

// What n players get beyond what `from` players already got.
function stockFor(kind, n, from) {
  const s = STOCK[kind];
  if (s.total) {
    const stacks = [];
    for (let left = s.total(n) - (from > 0 ? s.total(from) : 0); left > 0; left -= 64) stacks.push(loaner(s.item, Math.min(64, left)));
    return stacks;
  }
  const count = s.count(n) - (from > 0 ? s.count(from) : 0);
  return Array.from({ length: Math.max(0, count) }, () => rollEnchanted(s.item, s.enchants));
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

// A loot table can't be checked from here, so after filling, any armour
// piece without the loaner lore (set_lore not applied?) gets it from the
// script instead, so it's still taken back outside the room.
let warnedLore = false;
function ensureLore(container) {
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (!item || isLoaner(item)) continue;
    if (!warnedLore) console.warn("[Proving Ground] armory loot came without the loaner lore; setting it from the script.");
    warnedLore = true;
    item.setLore([ARENA_LOANER]);
    container.setItem(i, item);
  }
}

// Stocks the armory for n players: from 0, every chest is emptied first;
// otherwise only what n players get beyond `from` is added. Returns how
// many chests it filled.
let stockedFor = 0;
let lockWasEmpty = false; // the reset has just stocked it
function fillArmory(n, from = 0) {
  let filled = 0;
  for (const c of armory) {
    try {
      const container = overworld().getBlock(c.chest)?.getComponent("minecraft:inventory")?.container;
      if (!container) continue;
      if (from === 0) for (let i = 0; i < container.size; i++) container.setItem(i, undefined);
      const stock = STOCK[c.kind];
      if (stock.loot) {
        const { x, y, z } = c.chest;
        const count = stock.count(n) - (from > 0 ? stock.count(from) : 0);
        for (let k = 0; k < count; k++) overworld().runCommand(`loot insert ${x} ${y} ${z} loot "${stock.loot}"`);
        ensureLore(container);
      } else {
        for (const item of stockFor(c.kind, n, from)) container.addItem(item);
      }
      filled++;
    } catch (e) {
      console.warn(`[Proving Ground] armory chest for ${c.kind} not filled: ${e}`);
    }
  }
  if (filled > 0) stockedFor = n;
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

// ── The display stands ──────────────────────

const STAND = "minecraft:armor_stand";
const STAND_TAG = "season:arena_display";
const DISPLAY_TICKS = 600; // 30 s
const DISPLAY = HALL_GATE.display_stands.map(frameStand);
const STAND_ARMOUR = { head: "diamond_helmet", chest: "diamond_chestplate", legs: "diamond_leggings", feet: "diamond_boots" };
const SHIELDS = [true, false, true]; // north to south: a shield on the outer two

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
// players have armor", then "a shield should not be required"): all four
// armour pieces worn and a sword or axe.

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
  const inventory = player.getComponent("minecraft:inventory")?.container;
  let weapon = false;
  for (let i = 0; inventory && i < inventory.size && !weapon; i++) {
    const id = inventory.getItem(i)?.typeId ?? "";
    weapon = id.endsWith("_sword") || id.endsWith("_axe");
  }
  if (!weapon) missing.push("a sword or axe");
  return missing;
}

const inLock = () => world.getAllPlayers().filter((p) => inTemple(p) && inWorldBox(p.location, lock));

// ── The mobs ────────────────────────────────

// The pack's elite guards (entities/zombie.json, skeleton.json; set up as
// main.js's spawnEliteGuard does): 40 health, Strength and Speed.
function elite(kind) {
  return (mob) => {
    mob.addEffect("strength", 20000, { amplifier: 0, showParticles: false });
    mob.addEffect("speed", 20000, { amplifier: 0, showParticles: false });
    mob.runCommand("replaceitem entity @s slot.armor.head 0 minecraft:iron_helmet");
    mob.triggerEvent(`season:become_elite_guard_${kind}`);
  };
}

const MOBS = {
  easy: [
    { id: "minecraft:zombie", name: "Zombies" },
    { id: "minecraft:husk", name: "Husks" },
    { id: "minecraft:zombie_villager_v2", name: "Zombie Villagers" },
    { id: "minecraft:skeleton", name: "Skeletons" },
    { id: "minecraft:stray", name: "Strays" },
    { id: "minecraft:bogged", name: "Bogged" },
    { id: "minecraft:spider", name: "Spiders" },
    { id: "minecraft:cave_spider", name: "Cave Spiders" },
  ],
  medium: [
    { id: "minecraft:vindicator", name: "Vindicators" },
    { id: "minecraft:pillager", name: "Pillagers" },
    { id: "minecraft:witch", name: "Witches" },
    { id: "minecraft:wither_skeleton", name: "Wither Skeletons" },
    { id: "minecraft:blaze", name: "Blazes" },
    { id: "minecraft:breeze", name: "Breezes" },
  ],
  hard: [
    { id: "minecraft:ravager", name: "Ravagers", big: true },
    { id: "minecraft:evocation_illager", name: "Evokers" },
    // season:become_siege_mob (entities/piglin_brute.json): no turning into
    // a zombified piglin in the Overworld, and it goes for players.
    { id: "minecraft:piglin_brute", name: "Piglin Brutes", setup: (mob) => mob.triggerEvent("season:become_siege_mob") },
    { id: "minecraft:zombie", name: "Elite Zombies", setup: elite("zombie") },
    { id: "minecraft:skeleton", name: "Elite Skeletons", setup: elite("skeleton") },
  ],
};

// Wave budget: grows with the wave and the player count. (Was 3 + 3 * wave:
// "just a little bit too hard", so about 15% fewer mobs, 2026-12-29.)
const budget = (wave, n) => Math.round((3 + 2.5 * wave) * (1 + 0.6 * (n - 1)));

// The sets a wave draws from: only easy in waves 1-2; from wave 3 at least
// one medium kind, from wave 5 at least one hard; the rest weighted.
function tierWeights(wave) {
  return { easy: Math.max(1, 6 - wave), medium: wave >= 3 ? wave - 1 : 0, hard: wave >= 5 ? wave - 3 : 0 };
}

function pickTier(wave) {
  const w = tierWeights(wave);
  let roll = Math.random() * (w.easy + w.medium + w.hard);
  for (const tier of ["easy", "medium", "hard"]) {
    if (roll < w[tier]) return tier;
    roll -= w[tier];
  }
  return "easy";
}

function planWave(wave, n) {
  const kinds = 2 + (Math.random() < 0.5 ? 1 : 0);
  const tiers = [];
  if (wave >= 5) tiers.push("hard");
  if (wave >= 3) tiers.push("medium");
  while (tiers.length < kinds) tiers.push(pickTier(wave));
  const picked = [];
  for (const tier of tiers) {
    const choices = MOBS[tier].filter((m) => !picked.some((p) => p.mob === m));
    if (choices.length) picked.push({ tier, mob: pickOne(choices) });
  }
  const share = budget(wave, n) / picked.length;
  const queue = [];
  for (const { tier, mob } of picked) {
    const count = Math.max(1, Math.round(share / POINTS[tier]));
    for (let k = 0; k < count; k++) queue.push({ tier, mob });
  }
  return { names: picked.map(({ mob }) => mob.name), queue: shuffled(queue) };
}

const arenaMobs = () => {
  try {
    return overworld().getEntities({ tags: [MOB_TAG] });
  } catch {
    return [];
  }
};

// A door with nobody standing right at it.
function pickGate() {
  const near = (spot) => participants().some(({ player }) => Math.hypot(player.location.x - spot.x, player.location.z - spot.z) < 4);
  const free = mobGates.filter((g) => !near(g.mouth));
  return pickOne(free.length ? free : mobGates);
}

function spawnOne({ tier, mob }) {
  const gate = pickGate();
  const spot = mob.big ? gate.mouth : pickOne(gate.spawns);
  const entity = spawnTempleMob(mob.id, spot);
  entity.addTag(MOB_TAG);
  entity.addTag(TIER_TAG(tier));
  mobTier.set(entity.id, tier);
  mob.setup?.(entity);
}

// Evokers' vexes (and their fangs) are kept: mobs.js would remove them.
adoptTempleMobs((entity) => {
  if (!isPlaying() || !inWorldBox(entity.location, area)) return false;
  if (entity.typeId === "minecraft:vex") {
    entity.addTag(MOB_TAG);
    entity.addTag(TIER_TAG("easy"));
    mobTier.set(entity.id, "easy");
    return true;
  }
  return entity.typeId === "minecraft:evocation_fang";
});

function removeMobs() {
  mobTier.clear();
  for (const mob of arenaMobs()) {
    try {
      mob.remove();
    } catch {
      // gone already
    }
  }
}

function removeItems() {
  try {
    const { min, max } = area;
    const volume = { x: max.x - min.x + 1, y: max.y - min.y + 1, z: max.z - min.z + 1 };
    for (const item of overworld().getEntities({ type: "minecraft:item", location: min, volume })) item.remove();
  } catch {
    // not loaded
  }
}

// ── The old sidebar ─────────────────────────
// Earlier versions showed the scores in the world's sidebar (seen by
// everyone on the server). Any such objective left in a world is removed
// at a reset and at the start of a round.

function removeBoard() {
  try {
    const board = world.scoreboard.getObjective(BOARD);
    if (board) world.scoreboard.removeObjective(board);
  } catch (e) {
    console.warn(`[Proving Ground] old scoreboard not removed: ${e}`);
  }
}

// ── State ───────────────────────────────────

let phase = "idle"; // idle | walk_in | countdown | wave | break | results
let phaseEnds = 0; // tick
let solo = false;
let testContest = false;
let lastSecondShown = -1;
let roundPlayers = 1; // the player count the waves are planned for
let wave; // { n, start, names, queue, nextSpawn, spawned }
const players = new Map(); // id → { name, points, kills, deaths, gear, diedAt, health, place }
const lastHit = new Map(); // mob id → { playerId, tick }
const mobTier = new Map(); // mob id → its set (a dead entity's tags may not be readable)
let asking;
let needsReset = true;
const gateMessageAt = new Map();

const testMode = () => world.getDynamicProperty(TEST_MODE) === true;
const isPlaying = () => phase === "wave" || phase === "break";
const roomLoaded = () => {
  try {
    return overworld().getBlock(startButton) !== undefined && overworld().getBlock(frameBlock(A.arena_centre)) !== undefined;
  } catch {
    return false;
  }
};

function participants() {
  const list = [];
  for (const [id, entry] of players) {
    const player = playerById(id);
    if (player?.isValid()) list.push({ player, entry });
  }
  return list;
}

function tell(text) {
  for (const { player } of participants()) player.sendMessage(text);
}

function setBars(blocks, open) {
  for (const b of blocks) {
    try {
      const block = overworld().getBlock(b);
      if (!block) continue;
      if (open && block.typeId === BARS) block.setType(AIR);
      else if (!open && block.typeId === AIR) block.setType(BARS);
    } catch {
      // chunk not loaded
    }
  }
}
const setGameBars = (open) => setBars(gameBars, open);
const setMobBars = (open) => setBars(mobGates.flatMap((g) => g.bars), open);

const healthOf = (player) => player.getComponent("minecraft:health");
const isAlive = (player) => (healthOf(player)?.currentValue ?? 0) > 0;
// From death until onTempleRespawn has put them back in the arena, however
// long they sit on the death screen. (It was capped at 10 s: a player who
// waited longer came back at the world spawn with nothing holding their
// stored gear, gear.js handed it back there, and restoreGear then wrote the
// arena copy over it, so the gear was lost. User, 2027-01-01.)
const respawning = (entry) => entry?.diedAt !== undefined;

// ── Loot ────────────────────────────────────
// Anything picked up in the fight is taken back at the end (user): at the
// start each player's own (non-loaner) items are counted and saved on the
// player (a dynamic property, so it survives a logout); when they're done
// (leaving the round, or their next login after logging out mid-round)
// every non-loaner item beyond that count is removed. The loaners go
// anyway, outside the room.
//
// At the round's end the fragments paid are added to that count, and the
// check waits until the results are over and the player is out of the
// arena (closeRoom, or perPlayer once they're outside the room). Checking
// at the end of the last wave let loot through (user, 2026-12-29: a totem
// and emeralds): the last mob's drops could land once the results had
// begun, and a player dead at the end got their gear copy back, loot and
// all, on respawning. A dead player is checked once they're alive.

const BEFORE = "season:arena_before";

function eachItem(player, visit) {
  const inventory = player.getComponent("minecraft:inventory")?.container;
  if (inventory) for (let i = 0; i < inventory.size; i++) {
    const item = inventory.getItem(i);
    if (item) visit(item, (next) => inventory.setItem(i, next));
  }
  const equipment = player.getComponent("minecraft:equippable");
  if (equipment) for (const slot of EQUIPMENT) {
    const item = equipment.getEquipment(slot);
    if (item) visit(item, (next) => equipment.setEquipment(slot, next));
  }
}

function markBefore(player) {
  const counts = {};
  eachItem(player, (item) => {
    if (!isLoaner(item)) counts[item.typeId] = (counts[item.typeId] ?? 0) + item.amount;
  });
  player.setDynamicProperty(BEFORE, JSON.stringify(counts));
}

function takeLoot(player) {
  const saved = player.getDynamicProperty(BEFORE);
  if (saved === undefined || !isAlive(player)) return;
  player.setDynamicProperty(BEFORE, undefined);
  // Only while their own gear is in the vault (gear.js), so nothing taken
  // here can be theirs (user, 2027-01-01). Operators keep theirs on them.
  if (!isStored(player)) {
    if (!isOperator(player)) console.warn(`[Proving Ground] ${player.name}'s gear wasn't in the vault; loot not taken, to be safe.`);
    return;
  }
  let left;
  try {
    left = JSON.parse(saved);
  } catch {
    return;
  }
  let taken = 0;
  eachItem(player, (item, put) => {
    if (isLoaner(item)) return;
    const keep = Math.min(item.amount, left[item.typeId] ?? 0);
    left[item.typeId] = (left[item.typeId] ?? 0) - keep;
    if (keep === item.amount) return;
    taken += item.amount - keep;
    if (keep === 0) put(undefined);
    else {
      item.amount = keep;
      put(item);
    }
  });
  if (taken > 0) player.sendMessage("§7The Overseer takes back what you picked up in the arena.");
}

// Lets a player leave with count more of typeId (the fragments paid).
function allowItems(player, typeId, count) {
  if (count <= 0) return;
  const saved = player.getDynamicProperty(BEFORE);
  if (saved === undefined) return;
  try {
    const counts = JSON.parse(saved);
    counts[typeId] = (counts[typeId] ?? 0) + count;
    player.setDynamicProperty(BEFORE, JSON.stringify(counts));
  } catch {
    // a bad record: takeLoot gives up on it too
  }
}

// ── Starting ────────────────────────────────

// One line at the start (user, 2026-12-23: "way too much verbiage on the start. limit it to one line").
const SOLO_LINE = `${WAVES} waves: ${SOLO_MARKS.join(" / ")} points for 1 / 2 / 3 fragments; a death costs ${DEATH_COST}. Golden apples heal.`;
const CONTEST_LINE = `${WAVES} waves: kills score, a death costs ${DEATH_COST}, most points wins. Golden apples heal.`;

async function askSolo(player) {
  asking = player.id;
  const form = new ActionFormData()
    .title("The Proving Ground: solo")
    .body(SOLO_LINE)
    .button("Start solo");
  const offerContest = testMode();
  if (offerContest) form.button("Contest (test)");
  form.button("Not now");
  let response;
  try {
    response = await form.show(player);
  } catch {
    response = undefined;
  } finally {
    asking = undefined;
  }
  if (!response || response.canceled) return;
  const choice = response.selection === 0 ? "solo" : offerContest && response.selection === 1 ? "contest" : undefined;
  if (!choice || phase !== "idle" || needsReset || !player.isValid()) return;
  const here = inLock();
  if (here.length >= 2) pressStart(player);
  else if (here.length === 1 && here[0].id === player.id) {
    if (missingGear(player).length) return pressStart(player);
    if (choice === "contest") player.sendMessage("§7(Test contest: the contest rules, played by yourself.)");
    begin(here, choice === "solo", choice === "contest");
  } else player.sendMessage("§eYou need to be standing in the armory to start.");
}

function pressStart(starter) {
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
  if (here.length >= 2) {
    begin(here, false);
    return;
  }
  const player = here[0];
  if (starter && starter.id !== player.id) {
    starter.sendMessage("§eStand in the armory to start a Proving Ground round.");
    return;
  }
  askSolo(player);
}

function begin(list, isSolo, isTestContest = false) {
  announceEntries(list);
  solo = isSolo;
  testContest = isTestContest;
  players.clear();
  lastHit.clear();
  for (const player of list) {
    players.set(player.id, { name: player.name, points: 0, kills: 0, deaths: 0, gear: undefined, diedAt: undefined, health: undefined, place: 1 });
    markBefore(player);
  }
  wave = undefined;
  setGameBars(true);
  tell(`§c${solo ? SOLO_LINE : CONTEST_LINE}`);
  phase = "walk_in";
  phaseEnds = now() + WALK_IN_SECONDS * 20;
  lastSecondShown = -1;
}

function tendWalkIn() {
  const list = participants();
  const inArena = (p) => inWorldBox(p.location, arena);
  if (!list.every(({ player }) => inArena(player)) && now() < phaseEnds) return;
  for (const { player } of list) {
    if (inArena(player)) continue;
    players.delete(player.id);
    takeLoot(player);
    player.sendMessage("§eYou didn't get into the arena in time, so you're out of this round.");
    if (inGameArea(player)) sendToLock(player);
  }
  for (const player of world.getAllPlayers()) {
    if (inTemple(player) && !players.has(player.id) && inGameArea(player)) sendToLock(player);
  }
  setGameBars(false);
  if (players.size === 0) {
    resetRoom();
    return;
  }
  if (!solo && !testContest && players.size === 1) {
    solo = true;
    tell(`§cSolo now: ${SOLO_LINE}`);
  }
  roundPlayers = players.size;
  removeBoard();
  phase = "countdown";
  phaseEnds = now() + COUNTDOWN_SECONDS * 20;
  lastSecondShown = -1;
}

function startWave(n) {
  const plan = planWave(n, roundPlayers);
  wave = { n, start: now(), names: plan.names, queue: plan.queue, nextSpawn: now(), spawned: 0 };
  phase = "wave";
  lastSecondShown = -1;
  if (n === 1) setMobBars(true);
  for (const { player } of participants()) {
    player.onScreenDisplay.setTitle(`§cWave ${n}`, { subtitle: `§7${plan.names.join(", ")}`, fadeInDuration: 0, stayDuration: 40, fadeOutDuration: 10 });
    player.playSound(n === 1 ? "note.harp" : "raid.horn", { volume: 0.6 });
  }
  tell(`§cWave ${n} of ${WAVES}: ${plan.names.join(", ")}.`);
}

// ── The round ───────────────────────────────

function stepWave() {
  const tick = now();
  const alive = arenaMobs().length;
  if (wave.queue.length && tick >= wave.nextSpawn && alive < MAX_ALIVE) {
    const next = wave.queue.shift();
    try {
      spawnOne(next);
      wave.spawned++;
    } catch (e) {
      console.warn(`[Proving Ground] couldn't spawn ${next.mob.id}: ${e}`);
    }
    wave.nextSpawn = tick + SPAWN_GAP_TICKS;
    return; // counted again next step
  }
  if (tick % 20 < TICKS) herdMobs();
  if (wave.queue.length === 0 && alive === 0 && wave.spawned > 0) endWave();
}

// A mob outside the arena (through a wall, knocked out of a door's cell)
// goes back to a door: the wave waits for every mob.
function herdMobs() {
  for (const mob of arenaMobs()) {
    try {
      if (!inWorldBox(mob.location, area)) mob.teleport(pickGate().mouth, { dimension: overworld() });
    } catch {
      // gone
    }
  }
}

function endWave(byOperator = false) {
  tell(byOperator ? `§eWave ${wave.n} was ended by an operator.` : `§aWave ${wave.n} cleared.`);
  if (wave.n >= WAVES) return endRound();
  phase = "break";
  phaseEnds = now() + BREAK_SECONDS * 20;
  lastSecondShown = -1;
}

function standings() {
  const list = participants();
  for (const s of list) s.entry.place = 1 + list.filter((o) => o.entry.points > s.entry.points).length;
  list.sort((a, b) => a.entry.place - b.entry.place || a.entry.name.localeCompare(b.entry.name));
  return list;
}

// The contest's standings for the action bar: "1st Ann 12  2nd Bo 7".
// Only the round's players see the action bar. Solo: nothing (the head
// line already has the points).
function scoreLine() {
  if (solo) return "";
  const list = participants().map(({ entry }) => entry);
  if (list.length < 2 && !testContest) return "";
  list.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  return list.map((e) => `§e${ORDINAL(1 + list.filter((o) => o.points > e.points).length)}§f ${e.name} §6${e.points}`).join("§7  ·  ");
}

const tallyText = (entry) => `${entry.points} point${entry.points === 1 ? "" : "s"} (${entry.kills} kill${entry.kills === 1 ? "" : "s"}, ${entry.deaths} death${entry.deaths === 1 ? "" : "s"})`;

function endRound() {
  removeMobs();
  // No loot check here: it runs once the results are over (see Loot).
  if (solo) {
    const s = participants()[0];
    if (s) {
      const { player, entry } = s;
      const earned = SOLO_MARKS.filter((m) => entry.points >= m).length;
      const fragments = giveFragments(player, earned);
      allowItems(player, FRAGMENT, fragments);
      player.onScreenDisplay.setTitle(earned ? "§aYou held the ground!" : "§cThe Proving Ground wins", {
        subtitle: paidText(earned, fragments, `Score ${SOLO_MARKS[0]} for a fragment`),
        fadeInDuration: 5,
        stayDuration: 100,
        fadeOutDuration: 20,
      });
      player.sendMessage(`§6The Proving Ground: ${tallyText(entry)}${fragments ? `, ${fragmentText(fragments)}` : ""}.`);
    }
  } else {
    const results = standings();
    for (const { player, entry } of results) {
      const earned = placeFragments(entry.place);
      const fragments = giveFragments(player, earned);
      allowItems(player, FRAGMENT, fragments);
      player.onScreenDisplay.setTitle(entry.place === 1 ? "§aYou win!" : `§c${ORDINAL(entry.place)} place`, {
        subtitle: `${entry.points} points · ${paidText(earned, fragments)}`,
        fadeInDuration: 5,
        stayDuration: 100,
        fadeOutDuration: 20,
      });
    }
    const lines = results.map(({ entry }) => `§e${ORDINAL(entry.place)}§f ${entry.name}: ${tallyText(entry)}, ${fragmentText(placeFragments(entry.place))}`);
    tell(`§6The Proving Ground: all ${WAVES} waves done. Final standings:\n${lines.join("\n")}`);
  }
  wave = undefined;
  phase = "results";
  phaseEnds = now() + RESULTS_SECONDS * 20;
  lastSecondShown = -1;
}

// Who goes back to the hall when the results end.
const returning = () => world.getAllPlayers().filter((player) => inTemple(player) && inGameArea(player));

function closeRoom() {
  for (const player of returning()) {
    sendToHall(player);
    takeLoot(player);
  }
  resetRoom();
}

function resetRoom() {
  players.clear();
  lastHit.clear();
  wave = undefined;
  solo = false;
  testContest = false;
  for (const player of world.getAllPlayers()) {
    if (inTemple(player) && inGameArea(player)) sendToLock(player);
  }
  removeMobs();
  removeItems();
  removeBoard();
  setGameBars(false);
  setMobBars(false);
  placeArmorySigns();
  fillArmory(PREVIEW_PLAYERS);
  phase = "idle";
  needsReset = false;
}

// ── Kills, deaths, healing ──────────────────

const isPlayer = (entity) => entity?.typeId === "minecraft:player";

world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage, damageSource }) => {
  if (phase === "idle" || !hurtEntity?.isValid()) return;
  const by = damageSource.damagingEntity;
  if (mobTier.has(hurtEntity.id)) {
    if (isPlayer(by) && players.has(by.id)) lastHit.set(hurtEntity.id, { playerId: by.id, tick: now() });
    return;
  }
  // A player's hit on a player is healed back.
  if (!isPlayer(hurtEntity) || !isPlayer(by) || !players.has(hurtEntity.id)) return;
  const health = healthOf(hurtEntity);
  if (!health || health.currentValue <= 0) return;
  const value = Math.min(health.effectiveMax, health.currentValue + damage);
  health.setCurrentValue(value);
  const entry = players.get(hurtEntity.id);
  entry.health = value;
});

world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (phase === "idle") return;
  if (isPlayer(deadEntity)) {
    const entry = players.get(deadEntity.id);
    if (!entry) return;
    entry.diedAt = now(); // in the results too: they're put back here all the same
    entry.health = undefined;
    if (phase === "results") return;
    entry.deaths++;
    if (isPlayer(damageSource.damagingEntity)) {
      tell(`§7${entry.name} fell to another player's hit: no points lost.`);
      return;
    }
    entry.points -= DEATH_COST;
    tell(`§7${entry.name} fell: -${DEATH_COST}.`);
    return;
  }
  const tier = mobTier.get(deadEntity.id);
  if (!tier) return;
  mobTier.delete(deadEntity.id);
  const hit = lastHit.get(deadEntity.id);
  lastHit.delete(deadEntity.id);
  let killerId;
  const by = damageSource.damagingEntity;
  if (isPlayer(by) && players.has(by.id)) killerId = by.id;
  else if (hit && now() - hit.tick <= KILL_CREDIT_TICKS && players.has(hit.playerId)) killerId = hit.playerId;
  if (!killerId || phase === "results") return;
  const entry = players.get(killerId);
  entry.points += POINTS[tier];
  entry.kills++;
  const killer = playerById(killerId);
  if (killer) {
    killer.playSound("random.orb", { pitch: tier === "hard" ? 0.8 : tier === "medium" ? 1.1 : 1.5, volume: 0.6 });
  }
});

// Mob loot and deaths' drops vanish the moment they appear: nothing from
// the arena leaves, and dead players get their gear back from the copy.
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (phase === "idle" || entity.typeId !== "minecraft:item") return;
  try {
    if (!inTemple(entity) || !inWorldBox(entity.location, area)) return;
    // In the results, fragments stay: a full inventory's drop at the player's feet.
    if (phase === "results" && entity.getComponent("minecraft:item")?.itemStack?.typeId === FRAGMENT) return;
    entity.remove();
  } catch {
    // gone already
  }
});

const inRound = (player) => phase !== "idle" && players.has(player.id);
// A grave is only thrown away when the gear in it is the arena's copy: the
// player's own gear is in the vault (or they're an operator, whose copy is
// their own gear).
discardGravesFor((player) => inRound(player) && (isStored(player) || isOperator(player)) && inWorldBox(player.location, area));
holdGearWhile((player) => inRound(player) && (respawning(players.get(player.id)) || !isAlive(player)));
// Nor until the loot check is done (takeLoot), so it only ever sees what
// they carried here: a player dead when the round closed respawns on the
// plaza, and their own gear came back before the check counted it as loot.
holdGearWhile((player) => player.getDynamicProperty(BEFORE) !== undefined);
noFeedingWhile((player) => inRound(player) && inRoom(player));

// Back in the middle of the arena, with the gear they had a second ago.
// Into empty slots only: nothing the player holds is ever written over
// (user, 2027-01-01). A slot already holding the same kind of item is left
// as it is (keepInventory: it's the same item); one holding something else
// keeps it, and the copy goes in any free slot.
function restoreGear(player, gear) {
  if (!gear) return;
  const inventory = player.getComponent("minecraft:inventory")?.container;
  const equipment = player.getComponent("minecraft:equippable");
  const elsewhere = [];
  if (inventory) for (let i = 0; i < inventory.size; i++) {
    const want = gear.items[i];
    if (!want) continue;
    const have = inventory.getItem(i);
    if (!have) inventory.setItem(i, want);
    else if (have.typeId !== want.typeId) elsewhere.push(want);
  }
  if (equipment) EQUIPMENT.forEach((slot, k) => {
    const want = gear.worn[k];
    if (!want) return;
    const have = equipment.getEquipment(slot);
    if (!have) equipment.setEquipment(slot, want);
    else if (have.typeId !== want.typeId) elsewhere.push(want);
  });
  for (const item of elsewhere) inventory?.addItem(item);
}

function copyGear(player, entry) {
  const inventory = player.getComponent("minecraft:inventory")?.container;
  const equipment = player.getComponent("minecraft:equippable");
  if (!inventory || !equipment) return;
  const items = [];
  for (let i = 0; i < inventory.size; i++) items.push(inventory.getItem(i));
  entry.gear = { items, worn: EQUIPMENT.map((slot) => equipment.getEquipment(slot)) };
}

onTempleRespawn((player) => {
  const entry = players.get(player.id);
  if (!entry || phase === "idle") return false;
  sendToCentre(player);
  restoreGear(player, entry.gear);
  player.addEffect("resistance", RESPAWN_RESISTANCE_TICKS, { amplifier: 4, showParticles: false });
  entry.diedAt = undefined;
  entry.health = undefined;
  player.onScreenDisplay.setTitle("§cBack in the fight", { subtitle: "§7Your gear is back", fadeInDuration: 0, stayDuration: 30, fadeOutDuration: 10 });
  return true;
});

// Health may only go up under Regeneration (golden apples).
function holdHealth(player, entry) {
  const health = healthOf(player);
  if (!health) return;
  const value = health.currentValue;
  if (value <= 0) {
    entry.health = undefined;
    return;
  }
  if (entry.health !== undefined && value > entry.health + 0.01 && !player.getEffect("regeneration")) {
    health.setCurrentValue(entry.health);
    return;
  }
  entry.health = value;
}

// ── Start button ────────────────────────────

world.afterEvents.buttonPush.subscribe(({ block, source }) => {
  if (block.dimension.id !== TEMPLE_DIMENSION) return;
  const { x, y, z } = block.location;
  if (x !== startButton.x || y !== startButton.y || z !== startButton.z) return;
  const starter = isPlayer(source) ? source : undefined;
  if (phase !== "idle") {
    starter?.sendMessage("§eA Proving Ground round is already on.");
    return;
  }
  if (asking) {
    if (starter && starter.id !== asking) starter.sendMessage("§eSomeone is choosing whether to play solo; wait a moment and press again.");
    return;
  }
  if (needsReset) {
    starter?.sendMessage("§eThe Proving Ground isn't ready yet (the arena isn't loaded). Check that §f/tickingarea list§e shows season_temple.");
    return;
  }
  pressStart(starter);
});

// ── Leaving a round ─────────────────────────

world.afterEvents.playerLeave.subscribe(({ playerId, playerName }) => {
  const entry = players.get(playerId);
  if (!entry) return;
  players.delete(playerId);
  if (phase !== "results") tell(`§7${playerName} left, so they're out of the round.`);
});

// ── Main loop ───────────────────────────────

function gates(player) {
  if (inWorldBox(player.location, hallGate)) {
    if (phase === "idle") sendToLock(player);
    else if (now() - (gateMessageAt.get(player.id) ?? -GATE_MESSAGE_TICKS) >= GATE_MESSAGE_TICKS) {
      gateMessageAt.set(player.id, now());
      player.sendMessage("§eA Proving Ground round is on. Try again when it's over.");
    }
  } else if (inWorldBox(player.location, returnGate)) {
    sendToHall(player);
  }
}

function perPlayer(player) {
  const entry = players.get(player.id);
  if (!entry || phase === "idle") {
    // Nobody is past the bars without a round (e.g. logged in here after one).
    if (inGameArea(player) && isAlive(player)) phase === "idle" ? sendToHall(player) : sendToLock(player);
    else if (!inRoom(player) && now() % STRIP_TICKS < TICKS) {
      stripLoaners(player);
      takeLoot(player); // logged out mid-round, or left before the end
    }
    return;
  }
  if (!isAlive(player) || respawning(entry)) return;
  // No way back to the armory once the fight is on (the bars are shut, but
  // an operator can break them): anyone there goes back to the centre.
  if ((isPlaying() || phase === "countdown") && inWorldBox(player.location, lock)) {
    sendToCentre(player);
    player.sendMessage("§eNo leaving the arena during a round.");
    return;
  }
  if (!inRoom(player) && phase !== "results") {
    players.delete(player.id);
    stripLoaners(player);
    takeLoot(player);
    player.sendMessage("§eYou left the arena, so you're out of the round.");
    return;
  }
  if (phase !== "results") {
    holdHealth(player, entry);
    if (player.getEffect("bad_omen")) player.removeEffect("bad_omen"); // no raids from the arena's illagers
  }
  if (now() % 20 < TICKS) copyGear(player, entry);
}

function everySecond() {
  if (phase === "results") {
    const left = Math.max(0, Math.ceil((phaseEnds - now()) / 20));
    if (left === lastSecondShown) return;
    lastSecondShown = left;
    showReturnCountdown(returning(), left);
    return;
  }
  const left = Math.max(0, Math.ceil((phaseEnds - now()) / 20));
  if (phase === "walk_in") {
    if (left === lastSecondShown) return;
    lastSecondShown = left;
    for (const { player } of participants()) {
      const there = inWorldBox(player.location, arena);
      player.onScreenDisplay.setActionBar(there ? "§cWaiting for everyone to get into the arena..." : `§cWalk into the arena §f${left}s`);
    }
  } else if (phase === "countdown") {
    if (left === lastSecondShown || left <= 0) return;
    lastSecondShown = left;
    for (const { player } of participants()) {
      player.onScreenDisplay.setTitle(`§c${left}`, { fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 0 });
      player.playSound("note.pling");
    }
  } else if (phase === "wave" || phase === "break") {
    const seconds = phase === "wave" ? Math.floor((now() - wave.start) / 20) : left; // a wave: time so far
    if (seconds === lastSecondShown) return;
    lastSecondShown = seconds;
    const mobs = arenaMobs().length + (phase === "wave" ? wave.queue.length : 0);
    const table = scoreLine();
    for (const { player, entry } of participants()) {
      const head = phase === "wave" ? `§cWave ${wave.n}/${WAVES}   §f${mobs} mob${mobs === 1 ? "" : "s"} left   §7${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : `§eWave ${wave.n + 1}/${WAVES} in ${seconds}s${mobs ? `   §f${mobs} left` : ""}`;
      player.onScreenDisplay.setActionBar(`${head}   §6${entry.points} pts${table ? `\n${table}` : ""}`);
    }
  }
}

runTicking(() => {
  if (needsReset) {
    if (roomLoaded()) resetRoom();
  }
  for (const player of world.getAllPlayers()) {
    if (!player.isValid()) continue;
    try {
      if (player.dimension.id !== TEMPLE_DIMENSION) {
        if (!players.has(player.id) && now() % STRIP_TICKS < TICKS) {
          stripLoaners(player);
          takeLoot(player); // so the loot check never waits on them (gear.js holds their gear till it's done)
        }
        continue;
      }
      gates(player);
      perPlayer(player);
    } catch (e) {
      console.warn(`[Proving Ground] check failed for ${player.name}: ${e}`);
    }
  }
  try {
    if (phase === "idle") {
      // Checked once a second. Someone walks into an empty armory: it's
      // re-rolled (whatever was taken before was taken back on the way
      // out). More players than it was stocked for: it's topped up.
      if (!needsReset && now() % 20 < TICKS) {
        const here = inLock().length;
        if (here > 0 && lockWasEmpty) fillArmory(Math.max(PREVIEW_PLAYERS, here));
        else if (here > stockedFor) fillArmory(here, stockedFor);
        lockWasEmpty = here === 0;
      }
      return;
    }
    if (participants().length === 0) {
      resetRoom();
      return;
    }
    if (phase === "walk_in") tendWalkIn();
    else if (phase === "countdown" && now() >= phaseEnds) startWave(1);
    else if (phase === "wave") stepWave();
    else if (phase === "break" && now() >= phaseEnds) startWave(wave.n + 1);
    else if (phase === "results" && now() >= phaseEnds) closeRoom();
    // The armory's bars stay shut through the fight (put back if broken).
    if ((isPlaying() || phase === "countdown") && now() % 20 < TICKS) setGameBars(false);
    if (phase !== "idle") everySecond();
  } catch (e) {
    console.warn(`[Proving Ground] round step failed: ${e}`);
  }
}, TICKS);

// ── Operator commands ───────────────────────

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:arena") return;
  const source = event.sourceEntity;
  const reply = (text) => (isPlayer(source) ? source.sendMessage(text) : console.warn(text));
  const [word, arg] = event.message.trim().toLowerCase().split(/\s+/);

  if (word === "test" && (arg === "on" || arg === "off")) {
    world.setDynamicProperty(TEST_MODE, arg === "on" ? true : undefined);
    reply(`§6Proving Ground test mode: ${testMode() ? "on (alone, the solo form also offers a test contest)" : "off"}.`);
    return;
  }
  if (word === "reset") {
    if (!roomLoaded()) {
      needsReset = true;
      reply("§eThe Proving Ground's chunks aren't loaded; it resets when they are.");
      return;
    }
    tell("§eThe Proving Ground round was stopped by an operator.");
    closeRoom();
    reply("§6The Proving Ground is reset.");
    return;
  }
  if (word === "next") {
    if (phase === "wave") {
      wave.queue = [];
      removeMobs();
      endWave(true);
      reply("§6Wave ended (its mobs removed).");
    } else if (phase === "break") {
      phaseEnds = now();
      reply("§6Break ended.");
    } else reply("§eOnly during a wave or a break.");
    return;
  }
  if (word === "fill") {
    if (phase !== "idle") {
      reply("§eNot during a round.");
      return;
    }
    const n = Math.max(1, Math.min(9, Number(arg) || PREVIEW_PLAYERS));
    placeArmorySigns();
    reply(`§6Armory re-rolled for ${n} players: ${fillArmory(n)} of ${armory.length} chests filled.`);
    return;
  }
  if (word && word !== "") {
    reply("§cUse: /scriptevent season:arena [test on|off | reset | next | fill [players]]");
    return;
  }
  const where = phase === "wave" ? ` (wave ${wave.n}/${WAVES}, ${wave.queue.length} still to come)` : phase === "break" ? ` (before wave ${wave.n + 1})` : "";
  const lines = [
    `§6The Proving Ground: ${phase}${where}${solo && phase !== "idle" ? " (solo)" : ""}${needsReset ? " (waiting to reset)" : ""}. Test mode ${testMode() ? "on" : "off"}. Armory stocked for ${stockedFor}. Mobs in the arena: ${arenaMobs().length}.`,
  ];
  for (const { entry } of participants()) lines.push(`§7 ${entry.name}: ${tallyText(entry)}`);
  reply(lines.join("\n"));
});
