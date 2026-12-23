import { world, system, ItemStack } from "@minecraft/server";
import { commandPlayer } from "./command_source.js";

// ─────────────────────────────────────────────
//  STARTER CHEST
//  A chest of beginner kits, refilled on demand. Every row holds one
//  kit, one item per column (COLUMNS): leather helmet, chestplate,
//  leggings and boots, a stone sword, a stone pickaxe, 16 torches, 16
//  bread and a white bed. A large chest has 6 rows, so 6 kits.
//
//  An admin marks the chest once; it's filled straight away. After that,
//  a keeper (KEEPERS by name, or anyone tagged KEEPER_TAG) refills it by
//  crouching and right-clicking it, so no operator is needed. (Chat can't
//  trigger it: chatSend isn't in the stable script API this pack uses.)
//  A refill tops every slot back up: an empty slot gets its item back,
//  and a short stack of the same item is filled again. A slot holding
//  something else is left alone. Its position is saved with the world
//  (CHEST_PROPERTY).
//
//  Commands (/scriptevent needs operator permission):
//    /scriptevent season:starterchest set [x y z]   make the chest you're standing on (or at x y z) the starter chest
//    /scriptevent season:starterchest refill        refill it now (or a keeper crouch-right-clicks it)
//    /scriptevent season:starterchest status        where it is
//    /scriptevent season:starterchest clear         forget it (the chest itself is left alone)
// ─────────────────────────────────────────────

const CHEST_PROPERTY = "season:starter_chest"; // JSON { dim, pos: {x,y,z} }
const KEEPERS = ["GeshGiezel"]; // may refill it by crouch-right-clicking
const KEEPER_TAG = "season:starter_keeper"; // or anyone with this tag
const ROW = 9;

// One kit per row: column → [item, amount]. Bed with no colour is white.
const COLUMNS = [
  ["minecraft:leather_helmet", 1],
  ["minecraft:leather_chestplate", 1],
  ["minecraft:leather_leggings", 1],
  ["minecraft:leather_boots", 1],
  ["minecraft:stone_sword", 1],
  ["minecraft:stone_pickaxe", 1],
  ["minecraft:torch", 16],
  ["minecraft:bread", 16],
  ["minecraft:bed", 1],
];

function readChest() {
  try {
    return JSON.parse(world.getDynamicProperty(CHEST_PROPERTY) ?? "null");
  } catch {
    return null;
  }
}

function chestContainer(chest) {
  try {
    const block = world.getDimension(chest.dim).getBlock(chest.pos);
    return block?.getComponent("minecraft:inventory")?.container;
  } catch {
    return undefined; // not loaded
  }
}

// Returns how many slots were topped up, or -1 if the chest isn't there.
function refill(chest) {
  const container = chestContainer(chest);
  if (!container) return -1;
  let filled = 0;
  for (let index = 0; index < container.size; index++) {
    const [typeId, amount] = COLUMNS[index % ROW];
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
      // an item type the game doesn't know: skip it
    }
  }
  return filled;
}

const isKeeper = (player) => KEEPERS.includes(player.name) || player.hasTag(KEEPER_TAG);
const sameBlock = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;
const lastRefill = new Map(); // player id → tick, since the event repeats while held

// A keeper crouching and right-clicking either half of the chest refills it.
world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  const player = event.player;
  if (!player.isSneaking || !isKeeper(player)) return;
  const chest = readChest();
  if (!chest || chest.dim !== event.block.dimension.id) return;
  const at = event.block.location;
  const near = [chest.pos, ...[[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => ({ x: chest.pos.x + dx, y: chest.pos.y, z: chest.pos.z + dz }))];
  if (!near.some((p) => sameBlock(p, at)) || !event.block.typeId.includes("chest")) return;
  event.cancel = true;
  const tick = system.currentTick;
  if (tick - (lastRefill.get(player.id) ?? -100) < 20) return;
  lastRefill.set(player.id, tick);
  system.run(() => {
    const filled = refill(chest);
    if (player.isValid()) player.sendMessage(filled < 0 ? "§cThe starter chest isn't loaded." : `§aStarter chest refilled (${filled} slots).`);
  });
});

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
  const player = commandPlayer(event); // chat, or a function file (command_source.js)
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
    const chest = { dim: block.dimension.id, pos: block.location };
    world.setDynamicProperty(CHEST_PROPERTY, JSON.stringify(chest));
    const filled = refill(chest);
    const { x, y, z } = block.location;
    return reply(
      `§aThe starter chest is at ${x} ${y} ${z}: ${container.size / ROW} kits (${container.size} slots), ${filled} slots filled now. §7Refill it by crouching and right-clicking it (${KEEPERS.join(", ")} or tag ${KEEPER_TAG}).`,
    );
  }
  const chest = readChest();
  if (command === "refill") {
    if (!chest) return reply("§7No starter chest set.");
    const filled = refill(chest);
    return reply(filled < 0 ? "§cThe starter chest isn't loaded or isn't there any more." : `§aRefilled ${filled} slots.`);
  }
  if (command === "status") {
    if (!chest) return reply("§7No starter chest set.");
    const size = chestContainer(chest)?.size;
    return reply(
      `§6Starter chest at ${chest.pos.x} ${chest.pos.y} ${chest.pos.z}, refilled by a crouch-right-click from ${KEEPERS.join(", ")} or anyone tagged ${KEEPER_TAG}. ` +
        (size ? `§7${size / ROW} kits.` : "§7Not loaded right now."),
    );
  }
  if (command === "clear") {
    world.setDynamicProperty(CHEST_PROPERTY, undefined);
    return reply("§aForgot the starter chest. The chest and its contents are left as they are.");
  }
  reply("§7Usage: /scriptevent season:starterchest set [x y z] | refill | status | clear");
});
