import { world, system, ItemStack } from "@minecraft/server";
import { commandPlayer } from "./command_source.js";

// ─────────────────────────────────────────────
//  VILLAGE DISHES
//  Five foods, each taught by one of the marked villages (see sieges.js).
//  The recipes are always in the pack (recipes/newhaven_*.json), since a
//  script can't switch a recipe on or off. Instead, until a village's
//  siege is won, its dishes are taken back from anyone holding one, with
//  the ingredients returned and a note saying which village teaches it.
//  A siege that ends saved or lost (not abandoned or cancelled) unlocks
//  its village's dishes for good: unlockVillageDishes(), called by
//  sieges.js. The unlocked villages are saved with the world.
//
//  Eating one gives its buff (world.afterEvents.itemCompleteUse).
//
//  Commands (/scriptevent needs operator permission):
//    /scriptevent season:dishes status             which dishes are unlocked
//    /scriptevent season:dishes unlock <village>   unlock a village's dishes now
//    /scriptevent season:dishes lock <village>     lock them again (testing)
// ─────────────────────────────────────────────

const UNLOCKED_PROPERTY = "season:dishes_unlocked"; // JSON array of village keys
const CHECK_TICKS = 20;

// makes: how many one craft gives, so a refund returns one set of
// ingredients per `makes` items, rounded down (rounding up would let a
// player split a pair of Chili Powder and get two sets back for one).
const DISHES = {
  "newhaven:burger": {
    name: "Burger",
    village: "savanna",
    ingredients: ["minecraft:wheat", "minecraft:wheat", "minecraft:cooked_beef"],
    makes: 1,
    effects: [["absorption", 60, 0]],
  },
  "newhaven:stew": {
    name: "Stew",
    village: "snowy",
    ingredients: ["minecraft:potato", "minecraft:carrot", "minecraft:beetroot", "minecraft:bowl"],
    makes: 1,
    effects: [["regeneration", 8, 0]],
  },
  "newhaven:sushi_roll": {
    name: "Sushi Roll",
    village: "taiga",
    ingredients: ["minecraft:dried_kelp", "minecraft:dried_kelp", "minecraft:cod"],
    makes: 1,
    effects: [["water_breathing", 60, 0]],
  },
  "newhaven:chili_powder": {
    name: "Chili Powder",
    village: "desert",
    ingredients: ["minecraft:spider_eye", "minecraft:beetroot"],
    makes: 2,
    effects: [["fire_resistance", 10, 0]],
  },
  "newhaven:taco": {
    name: "Taco",
    village: "desert",
    ingredients: ["minecraft:wheat", "minecraft:cooked_beef", "newhaven:chili_powder"],
    makes: 1,
    effects: [
      ["fire_resistance", 45, 0],
      ["speed", 60, 0],
    ],
  },
};

const VILLAGE_NAMES = { savanna: "Savanna", snowy: "Snowy", taiga: "Taiga", desert: "Desert" };
// What chat says when a village's dishes unlock.
const TAUGHT = {
  savanna: "Burgers",
  snowy: "Stew",
  taiga: "Sushi Rolls",
  desert: "Chili Powder and Tacos",
};

function unlocked() {
  try {
    return new Set(JSON.parse(world.getDynamicProperty(UNLOCKED_PROPERTY) ?? "[]"));
  } catch {
    return new Set();
  }
}

function save(set) {
  world.setDynamicProperty(UNLOCKED_PROPERTY, set.size ? JSON.stringify([...set]) : undefined);
}

// Called by sieges.js when a siege ends saved or lost.
export function unlockVillageDishes(village) {
  if (!TAUGHT[village]) return;
  const set = unlocked();
  if (set.has(village)) return;
  set.add(village);
  save(set);
  for (const player of world.getAllPlayers()) {
    player.sendMessage(`§6The ${VILLAGE_NAMES[village]} village taught you to make ${TAUGHT[village]}! §7The recipe is in your crafting table.`);
  }
  console.warn(`[Dishes] ${village} dishes unlocked`);
}

// Called by sieges.js when a siege's result is cleared (testing).
export function lockVillageDishes(village) {
  const set = unlocked();
  if (!set.delete(village)) return false;
  save(set);
  return true;
}

// ── Taking back dishes not yet taught ──────

function giveOrDrop(player, item) {
  const container = player.getComponent("minecraft:inventory")?.container;
  const leftover = container?.addItem(item);
  if (leftover) player.dimension.spawnItem(leftover, player.location);
}

function refund(player, dish, count) {
  const sets = Math.floor(count / dish.makes);
  const totals = new Map();
  for (const id of dish.ingredients) totals.set(id, (totals.get(id) ?? 0) + sets);
  for (const [id, amount] of totals) {
    let left = amount;
    while (left > 0) {
      const stack = new ItemStack(id, 1);
      const size = Math.min(left, stack.maxAmount);
      stack.amount = size;
      giveOrDrop(player, stack);
      left -= size;
    }
  }
}

function checkPlayer(player, open) {
  const container = player.getComponent("minecraft:inventory")?.container;
  if (!container) return;
  const taken = new Map(); // dish id → count
  for (let slot = 0; slot < container.size; slot++) {
    const item = container.getItem(slot);
    if (!item) continue;
    const dish = DISHES[item.typeId];
    if (!dish || open.has(dish.village)) continue;
    container.setItem(slot, undefined);
    taken.set(item.typeId, (taken.get(item.typeId) ?? 0) + item.amount);
  }
  for (const [id, count] of taken) {
    const dish = DISHES[id];
    refund(player, dish, count);
    player.sendMessage(
      `§cThe ${VILLAGE_NAMES[dish.village]} village hasn't taught you the ${dish.name} yet. §7Defend it to learn it. Your ingredients are back.`,
    );
  }
}

system.runInterval(() => {
  const open = unlocked();
  if (open.size === Object.keys(TAUGHT).length) return;
  for (const player of world.getPlayers()) {
    try {
      checkPlayer(player, open);
    } catch {
      // player left mid-check
    }
  }
}, CHECK_TICKS);

// ── Buffs ───────────────────────────────────

world.afterEvents.itemCompleteUse.subscribe(({ itemStack, source }) => {
  const dish = DISHES[itemStack?.typeId];
  if (!dish || source?.typeId !== "minecraft:player") return;
  for (const [effect, seconds, amplifier] of dish.effects) {
    try {
      source.addEffect(effect, seconds * 20, { amplifier });
    } catch {
      // no such effect
    }
  }
});

// ── Commands ────────────────────────────────

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:dishes") return;
  const [command, village] = event.message.trim().toLowerCase().split(/\s+/);
  const source = commandPlayer(event); // chat, or a function file (command_source.js)
  const reply = (text) => (source ? source.sendMessage(text) : console.warn(text.replace(/§./g, "")));
  if (command === "status") {
    const open = unlocked();
    const lines = Object.keys(TAUGHT).map((v) => `${open.has(v) ? "§a✔" : "§7✘"} ${VILLAGE_NAMES[v]}: ${TAUGHT[v]}`);
    return reply(`§6Village dishes:\n${lines.join("\n")}`);
  }
  if ((command === "unlock" || command === "lock") && !TAUGHT[village]) {
    return reply(`§cNo dishes for "${village ?? ""}". Villages: ${Object.keys(TAUGHT).join(", ")}.`);
  }
  if (command === "unlock") {
    if (unlocked().has(village)) return reply(`§7The ${VILLAGE_NAMES[village]} dishes are already unlocked.`);
    unlockVillageDishes(village);
    return reply(`§aUnlocked the ${VILLAGE_NAMES[village]} dishes.`);
  }
  if (command === "lock") {
    return reply(lockVillageDishes(village) ? `§aLocked the ${VILLAGE_NAMES[village]} dishes again.` : `§7They weren't unlocked.`);
  }
  reply("§7Usage: /scriptevent season:dishes status | unlock <village> | lock <village>");
});
