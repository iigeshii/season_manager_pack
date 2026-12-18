import { world, system, ItemStack } from "@minecraft/server";

// ─────────────────────────────────────────────
//  STARTER CHEST
//  A chest of beginner kits that refills itself. An admin fills the chest
//  the way it should look and saves it; from then on, every REFILL_TICKS
//  each saved slot is topped back up: an empty slot gets its item back, a
//  short stack of the same item is filled to the saved amount. A slot
//  holding something else is left alone, and slots that were empty when
//  saved are never touched, so players can leave things in them.
//
//  What's saved per slot is the item type and amount (not enchantments,
//  names or dye colours). Saved with the world (KIT_PROPERTY).
//
//  Commands (/scriptevent needs operator permission):
//    /scriptevent season:starterchest set [x y z]   save the chest you're standing on (or at x y z) as the kit
//    /scriptevent season:starterchest refill        refill it now
//    /scriptevent season:starterchest status        where it is and what's in the kit
//    /scriptevent season:starterchest clear         stop refilling (the chest itself is left alone)
// ─────────────────────────────────────────────

const KIT_PROPERTY = "season:starter_chest"; // JSON { dim, pos: {x,y,z}, slots: { "<slot>": [typeId, amount] } }
const REFILL_TICKS = 1200; // every 60 s

function readKit() {
  try {
    return JSON.parse(world.getDynamicProperty(KIT_PROPERTY) ?? "null");
  } catch {
    return null;
  }
}

function chestContainer(kit) {
  try {
    const block = world.getDimension(kit.dim).getBlock(kit.pos);
    return block?.getComponent("minecraft:inventory")?.container;
  } catch {
    return undefined; // not loaded
  }
}

// Returns how many slots were topped up, or -1 if the chest isn't there.
function refill(kit) {
  const container = chestContainer(kit);
  if (!container) return -1;
  let filled = 0;
  for (const [slot, [typeId, amount]] of Object.entries(kit.slots)) {
    const index = Number(slot);
    if (index >= container.size) continue;
    const current = container.getItem(index);
    try {
      if (!current) {
        container.setItem(index, new ItemStack(typeId, amount));
        filled++;
      } else if (current.typeId === typeId && current.amount < amount && current.maxAmount > 1) {
        current.amount = Math.min(amount, current.maxAmount);
        container.setItem(index, current);
        filled++;
      }
    } catch {
      // an item type the game no longer knows: skip it
    }
  }
  return filled;
}

system.runInterval(() => {
  const kit = readKit();
  if (kit) refill(kit);
}, REFILL_TICKS);

// The chest at the player's feet, or the block under them.
function chestUnder(player) {
  const p = { x: Math.floor(player.location.x), y: Math.floor(player.location.y), z: Math.floor(player.location.z) };
  for (const dy of [0, -1]) {
    const block = player.dimension.getBlock({ x: p.x, y: p.y + dy, z: p.z });
    if (block?.getComponent("minecraft:inventory")) return block;
  }
  return undefined;
}

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:starterchest") return;
  const [command, ...args] = event.message.trim().split(/\s+/);
  const player = event.sourceEntity?.typeId === "minecraft:player" ? event.sourceEntity : undefined;
  const reply = (text) => (player ? player.sendMessage(text) : console.warn(text.replace(/§./g, "")));

  if (command === "set") {
    let block;
    if (args.length >= 3) {
      const [x, y, z] = args.map(Number);
      block = (player?.dimension ?? world.getDimension("minecraft:overworld")).getBlock({ x, y, z });
    } else if (player) {
      block = chestUnder(player);
    }
    const container = block?.getComponent("minecraft:inventory")?.container;
    if (!container) return reply("§cNo chest there. Stand on it, or give its x y z.");
    const slots = {};
    const kinds = new Set();
    for (let i = 0; i < container.size; i++) {
      const item = container.getItem(i);
      if (!item) continue;
      slots[i] = [item.typeId, item.amount];
      kinds.add(item.typeId.replace("minecraft:", ""));
    }
    const kit = { dim: block.dimension.id, pos: block.location, slots };
    world.setDynamicProperty(KIT_PROPERTY, JSON.stringify(kit));
    const { x, y, z } = block.location;
    return reply(
      `§aSaved the starter chest at ${x} ${y} ${z}: ${Object.keys(slots).length} slots of ${container.size}. §7It refills every ${REFILL_TICKS / 20} s. Items: ${[...kinds].join(", ")}.`,
    );
  }
  const kit = readKit();
  if (command === "refill") {
    if (!kit) return reply("§7No starter chest saved.");
    const filled = refill(kit);
    return reply(filled < 0 ? "§cThe starter chest isn't loaded or isn't there any more." : `§aRefilled ${filled} slots.`);
  }
  if (command === "status") {
    if (!kit) return reply("§7No starter chest saved.");
    const counts = {};
    for (const [typeId, amount] of Object.values(kit.slots)) {
      const name = typeId.replace("minecraft:", "");
      counts[name] = (counts[name] ?? 0) + amount;
    }
    const list = Object.entries(counts).map(([name, n]) => `${n} ${name}`).join(", ");
    return reply(`§6Starter chest at ${kit.pos.x} ${kit.pos.y} ${kit.pos.z}, refilled every ${REFILL_TICKS / 20} s. §7Full kit: ${list}.`);
  }
  if (command === "clear") {
    world.setDynamicProperty(KIT_PROPERTY, undefined);
    return reply("§aThe starter chest won't refill any more. The chest and its contents are left as they are.");
  }
  reply("§7Usage: /scriptevent season:starterchest set [x y z] | refill | status | clear");
});
