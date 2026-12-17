import { world, system, BlockPermutation, ItemStack } from "@minecraft/server";
import { P, NETHER_ID, origin } from "./run_state.js";
import { isMember, sendHome } from "./mending_rescue.js";
import { choosePrize, addItems, freeSlots } from "../prizes.js";

// ─────────────────────────────────────────────
//  ROOM 8: THE LIBRARIAN'S THANKS (rewards)
//  After the librarian is gone, chests appear along the hall's east wall.
//  Opening any of them shows a menu instead of the chest's inventory. The
//  first time, each party member is given an Overseer's Favor (the Mystic
//  Library's token); then they pick PICKS rewards (the same one twice is
//  fine). Rewards
//  never run out, so there's nothing to refill. A pick only goes through
//  if the player has room for all of it (FREE_SLOTS). After their last
//  pick a player leaves the party and is sent home. room8.js decides when
//  the chests open and when the event ends (everyone done, or a timeout).
// ─────────────────────────────────────────────

const PICKS = 2;
const FAVOR_ID = "newhaven:wyatt_token"; // the Overseer's Favor, given before the picks
const SEND_HOME_DELAY = 40; // ticks after the last pick

// Structure-relative spots, on the floor against the east wall of the
// hall's south half, facing into the room.
const CHESTS = [
  [16, 1, 25],
  [16, 1, 27],
  [16, 1, 29],
];
const CHEST_FACING = "west";
// A sign on the wall above the middle chest.
const SIGN = [16, 2, 27];
const SIGN_BLOCK = "minecraft:crimson_wall_sign";
const SIGN_FACING = 4; // facing_direction: west, hanging on the east wall
const SIGN_TEXT = "§lPick your\nprizes!§r\n\nOpen a chest";

// The rewards themselves and their menus are in ../prizes.js, shared
// with the village siege's prize chest.

// ── State ───────────────────────────────────

let open = false;
const picks = new Map(); // player id → picks taken this time the chests are open
const favored = new Set(); // player ids given their Overseer's Favor this time the chests are open
const inMenu = new Set(); // player ids with a menu up

const pickCount = (player) => picks.get(player.id) ?? 0;

function at(rel) {
  const o = origin();
  return { x: o.x + rel[0], y: o.y + rel[1], z: o.z + rel[2] };
}

function blockAt(rel) {
  try {
    return world.getDimension(NETHER_ID).getBlock(at(rel));
  } catch {
    return undefined; // chunk not loaded
  }
}

function isOurChest(block) {
  if (!origin() || block.typeId !== "minecraft:chest" || block.dimension.id !== NETHER_ID) return false;
  const o = origin();
  return CHESTS.some(([x, y, z]) => block.x === o.x + x && block.y === o.y + y && block.z === o.z + z);
}

function chestPermutation() {
  try {
    return BlockPermutation.resolve("minecraft:chest", { "minecraft:cardinal_direction": CHEST_FACING });
  } catch {
    return BlockPermutation.resolve("minecraft:chest"); // older state name: facing is cosmetic
  }
}

function placeSign() {
  const block = blockAt(SIGN);
  if (block?.typeId !== "minecraft:air") return; // something's there: no sign
  try {
    block.setPermutation(BlockPermutation.resolve(SIGN_BLOCK, { facing_direction: SIGN_FACING }));
    const sign = block.getComponent("minecraft:sign");
    sign?.setText(SIGN_TEXT);
    sign?.setWaxed(true); // can't be edited
  } catch (error) {
    console.warn(`[Mending Rescue] Couldn't place the prize sign: ${error}`);
  }
}

// ── Opening and closing (called by room8.js) ─

// Puts the chests out. Returns false if the hall isn't loaded yet.
export function openRewards() {
  if (CHESTS.some((p) => !blockAt(p))) return false;
  const chest = chestPermutation();
  for (const p of CHESTS) {
    const block = blockAt(p);
    if (block.typeId === "minecraft:air") block.setPermutation(chest);
  }
  placeSign();
  open = true;
  picks.clear();
  favored.clear();
  return true;
}

// Takes the chests away again. Safe to call any time.
export function closeRewards() {
  open = false;
  picks.clear();
  favored.clear();
  const sign = blockAt(SIGN);
  if (sign?.typeId === SIGN_BLOCK) sign.setPermutation(BlockPermutation.resolve("minecraft:air"));
  for (const p of CHESTS) {
    const block = blockAt(p);
    if (block?.typeId === "minecraft:chest") block.setPermutation(BlockPermutation.resolve("minecraft:air"));
  }
}

export const rewardsOpen = () => open;

// Party members who still have picks left.
export const stillChoosing = (player) => open && isMember(player) && pickCount(player) < PICKS;

export const REWARD_PICKS = PICKS;

// ── Menus ───────────────────────────────────

function header(player) {
  return `Pick ${pickCount(player) + 1} of ${PICKS}. §7Free inventory slots: ${freeSlots(player)}`;
}

// Returns the chosen reward, or undefined.
function chooseReward(player) {
  return choosePrize(player, {
    title: "Pick Your Prizes",
    intro: "The librarian's thanks for freeing him: take whatever you like.",
    status: header,
    note: (p) => `This is pick ${pickCount(p) + 1} of ${PICKS}.` + (pickCount(p) + 1 === PICKS ? " After this you'll be sent home." : ""),
  });
}

// ── Giving ──────────────────────────────────

function give(player, reward) {
  // Checked again here: the inventory or the run can change while a menu
  // is up.
  if (!stillChoosing(player) || player.dimension.id !== NETHER_ID) return;
  const free = freeSlots(player);
  if (free < reward.slots) {
    player.sendMessage(
      `§cYou need ${reward.slots} free inventory slot${reward.slots > 1 ? "s" : ""} for ${reward.name} (you have ${free}). Make room and open a chest again.`
    );
    player.playSound("note.bass");
    return;
  }
  try {
    reward.grant(player);
  } catch (error) {
    console.warn(`[Mending Rescue] Couldn't give reward ${reward.name} to ${player.name}: ${error}`);
    player.sendMessage("§cSomething went wrong giving that prize, so it didn't count as a pick. Tell an operator.");
    return;
  }

  const taken = pickCount(player) + 1;
  picks.set(player.id, taken);
  player.playSound("random.levelup");
  console.warn(`[Mending Rescue] Reward: ${player.name} took ${reward.name} (pick ${taken} of ${PICKS})`);

  if (taken < PICKS) {
    player.sendMessage(`§aYou took ${reward.name}. §fOpen a chest again for your last pick.`);
    return;
  }
  player.sendMessage(`§aYou took ${reward.name}. §fThat's all your picks. Thank you for freeing the librarian!`);
  system.runTimeout(() => {
    if (!player.isValid()) return;
    // Off the party first, so a later death or login doesn't bring them
    // back to the dungeon.
    player.setDynamicProperty(P + "member", undefined);
    if (player.dimension.id === NETHER_ID) sendHome(player, "§7You've been sent home.");
  }, SEND_HOME_DELAY);
}

// The Overseer's Favor comes first, once per player, with the same room
// check as a prize. Returns whether the player can go on to their picks.
function giveFavor(player) {
  if (favored.has(player.id)) return true;
  const free = freeSlots(player);
  if (free < 1) {
    player.sendMessage("§cYou need 1 free inventory slot for your Overseer's Favor (you have 0). Make room and open a chest again.");
    player.playSound("note.bass");
    return false;
  }
  try {
    addItems(player, [new ItemStack(FAVOR_ID, 1)]);
  } catch (error) {
    console.warn(`[Mending Rescue] Couldn't give ${player.name} their Overseer's Favor: ${error}`);
    player.sendMessage("§cSomething went wrong giving your Overseer's Favor. Tell an operator.");
    return false;
  }
  favored.add(player.id);
  player.playSound("random.levelup");
  player.sendMessage("§aThe Overseer rewards your resilience: you receive an §eOverseer's Favor§a. §fNow pick your prizes.");
  console.warn(`[Mending Rescue] Reward: ${player.name} got their Overseer's Favor`);
  return true;
}

async function runMenu(player) {
  inMenu.add(player.id);
  try {
    const reward = await chooseReward(player);
    if (reward && player.isValid()) give(player, reward);
  } catch (error) {
    console.warn(`[Mending Rescue] Reward menu failed for ${player.name}: ${error}`);
  } finally {
    inMenu.delete(player.id);
  }
}

// ── The chests ──────────────────────────────

// Our chests never open as chests: they show the menu instead, so nothing
// can be put in or taken out of them directly.
world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  if (!isOurChest(event.block)) return;
  event.cancel = true;
  const player = event.player;
  if (inMenu.has(player.id)) return; // the event repeats while held
  system.run(() => {
    if (!player.isValid() || inMenu.has(player.id)) return;
    if (!open) return;
    if (!isMember(player)) {
      player.sendMessage("§7These rewards are for the rescue party.");
      return;
    }
    if (pickCount(player) >= PICKS) {
      player.sendMessage("§7You've already taken your rewards.");
      return;
    }
    if (!giveFavor(player)) return;
    runMenu(player);
  });
});
