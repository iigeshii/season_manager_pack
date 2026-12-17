import { system, ItemStack, ItemTypes, EnchantmentTypes } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { BOOKS } from "./library/books.js";

// ─────────────────────────────────────────────
//  PRIZE MENU
//  The reward menu shared by the Mending Rescue's prize chests
//  (dungeon/room8_rewards.js) and the village siege's prize chest
//  (sieges.js): a diamond tool, a diamond armour piece, totems, a
//  max-level enchanted book or enchanted golden apples. choosePrize() runs
//  the menus and returns the chosen reward; the caller checks room and
//  gives it (reward.slots, reward.grant(player)), since who may pick and
//  how many times differs between the two.
// ─────────────────────────────────────────────

const BUSY_RETRIES = 5; // form couldn't show (e.g. chat open): try again
const BUSY_RETRY_TICKS = 10;

const DIAMOND_TOOLS = [
  ["diamond_pickaxe", "Diamond Pickaxe"],
  ["diamond_axe", "Diamond Axe"],
  ["diamond_shovel", "Diamond Shovel"],
  ["diamond_sword", "Diamond Sword"],
];

const DIAMOND_ARMOR = [
  ["diamond_helmet", "Diamond Helmet"],
  ["diamond_chestplate", "Diamond Chestplate"],
  ["diamond_leggings", "Diamond Leggings"],
  ["diamond_boots", "Diamond Boots"],
];

// Every book at its max level, Mending included; the curses are left out,
// and so are the Mystic Library's treasure books (Swift Sneak, Soul Speed,
// Wind Burst): those have to be found out in the world and brought home.
// Ids this version of the game doesn't have are skipped.
const BOOK_GROUPS = [
  [
    "Mending & Unbreaking",
    [
      ["mending", "Mending"],
      ["unbreaking", "Unbreaking"],
    ],
  ],
  [
    "Armor",
    [
      ["protection", "Protection"],
      ["fire_protection", "Fire Protection"],
      ["blast_protection", "Blast Protection"],
      ["projectile_protection", "Projectile Protection"],
      ["thorns", "Thorns"],
      ["feather_falling", "Feather Falling"],
      ["respiration", "Respiration"],
      ["aqua_affinity", "Aqua Affinity"],
      ["depth_strider", "Depth Strider"],
      ["frost_walker", "Frost Walker"],
      ["soul_speed", "Soul Speed"],
      ["swift_sneak", "Swift Sneak"],
    ],
  ],
  [
    "Swords & Axes",
    [
      ["sharpness", "Sharpness"],
      ["smite", "Smite"],
      ["bane_of_arthropods", "Bane of Arthropods"],
      ["knockback", "Knockback"],
      ["fire_aspect", "Fire Aspect"],
      ["looting", "Looting"],
    ],
  ],
  [
    "Tools",
    [
      ["efficiency", "Efficiency"],
      ["silk_touch", "Silk Touch"],
      ["fortune", "Fortune"],
    ],
  ],
  [
    "Bows & Crossbows",
    [
      ["power", "Power"],
      ["punch", "Punch"],
      ["flame", "Flame"],
      ["infinity", "Infinity"],
      ["multishot", "Multishot"],
      ["piercing", "Piercing"],
      ["quick_charge", "Quick Charge"],
    ],
  ],
  [
    "Trident, Mace & Spear",
    [
      ["loyalty", "Loyalty"],
      ["riptide", "Riptide"],
      ["channeling", "Channeling"],
      ["impaling", "Impaling"],
      ["density", "Density"],
      ["breach", "Breach"],
      ["wind_burst", "Wind Burst"],
      ["lunge", "Lunge"],
    ],
  ],
  [
    "Fishing",
    [
      ["luck_of_the_sea", "Luck of the Sea"],
      ["lure", "Lure"],
    ],
  ],
];

const TOTEMS = 3; // one pick = this many totems

const APPLES = 8; // enchanted golden apples, one pick

const ROMAN = ["", "I", "II", "III", "IV", "V"];

// A reward: what to call it, how many free inventory slots it needs, and
// grant(player), which gives it (throws if it can't).
export function addItems(player, items) {
  const container = player.getComponent("minecraft:inventory").container;
  for (const item of items) container.addItem(item);
}

function gearReward(id, name) {
  return { name, slots: 1, grant: (player) => addItems(player, [new ItemStack("minecraft:" + id, 1)]) };
}

function bookReward(id, name) {
  const type = EnchantmentTypes.get(id);
  const level = type?.maxLevel ?? 1;
  return {
    name: `${name}${level > 1 ? " " + (ROMAN[level] ?? level) : ""} Book`,
    slots: 1,
    grant: (player) => {
      const book = new ItemStack("minecraft:enchanted_book", 1);
      book.getComponent("minecraft:enchantable").addEnchantment({ type, level });
      addItems(player, [book]);
    },
  };
}

const TOTEM_REWARD = {
  name: `${TOTEMS} Totems of Undying`,
  slots: TOTEMS, // totems don't stack
  grant: (player) => addItems(player, Array.from({ length: TOTEMS }, () => new ItemStack("minecraft:totem_of_undying", 1))),
};

const APPLE_REWARD = {
  name: `${APPLES} Enchanted Golden Apples`,
  slots: 1, // they stack
  grant: (player) => addItems(player, [new ItemStack("minecraft:enchanted_golden_apple", APPLES)]),
};

const itemExists = (id) => ItemTypes.get("minecraft:" + id) !== undefined;
const enchantExists = (id) => EnchantmentTypes.get(id) !== undefined;
const TREASURE_BOOKS = new Set(BOOKS.filter((book) => book.treasure).map((book) => book.id));

export async function show(player, form) {
  for (let i = 0; i <= BUSY_RETRIES; i++) {
    const response = await form.show(player);
    if (response.cancelationReason !== "UserBusy") return response;
    await new Promise((resolve) => system.runTimeout(resolve, BUSY_RETRY_TICKS));
    if (!player.isValid()) return response;
  }
  return { canceled: true };
}

export function freeSlots(player) {
  return player.getComponent("minecraft:inventory")?.container?.emptySlotsCount ?? 0;
}

// Runs the prize menus. Returns the chosen reward, or undefined if the
// player backed out. The text around the menus comes from the caller:
//   title           main menu title
//   intro           main menu text, above status(player)
//   status(player)  a line shown on every menu (pick count, free slots)
//   note(player)    shown when confirming, above "Needs N free slots"
export async function choosePrize(player, { title, intro, status, note }) {
  for (;;) {
    const form = new ActionFormData()
      .title(title)
      .body(`${intro}\n\n${status(player)}`)
      .button("Diamond Tool", "textures/items/diamond_pickaxe")
      .button("Diamond Armor", "textures/items/diamond_chestplate")
      .button(`Totems of Undying (${TOTEMS})`, "textures/items/totem")
      .button("Enchanted Book (max level)", "textures/items/book_enchanted")
      .button(`Enchanted Golden Apples (${APPLES})`, "textures/items/apple_golden");
    const response = await show(player, form);
    if (response.canceled) return undefined;
    let reward;
    if (response.selection === 0) reward = await chooseGear(player, status, "Diamond Tool", DIAMOND_TOOLS);
    else if (response.selection === 1) reward = await chooseGear(player, status, "Diamond Armor", DIAMOND_ARMOR);
    else if (response.selection === 2) reward = TOTEM_REWARD;
    else if (response.selection === 3) reward = await chooseBook(player, status);
    else reward = APPLE_REWARD;
    if (reward && (await confirm(player, reward, note))) return reward;
    // backed out: show the main menu again
  }
}

async function chooseGear(player, status, title, list) {
  const gear = list.filter(([id]) => itemExists(id));
  const form = new ActionFormData().title(title).body(status(player));
  for (const [id, name] of gear) form.button(name, `textures/items/${id}`);
  form.button("« Back");
  const response = await show(player, form);
  if (response.canceled || response.selection >= gear.length) return undefined;
  const [id, name] = gear[response.selection];
  return gearReward(id, name);
}

async function chooseBook(player, status) {
  for (;;) {
    const groups = BOOK_GROUPS.map(([group, books]) => [group, books.filter(([id]) => enchantExists(id) && !TREASURE_BOOKS.has(id))]).filter(
      ([, books]) => books.length > 0
    );
    const form = new ActionFormData().title("Enchanted Book").body(status(player));
    for (const [group] of groups) form.button(group, "textures/items/book_enchanted");
    form.button("« Back");
    const response = await show(player, form);
    if (response.canceled || response.selection >= groups.length) return undefined;

    const [group, books] = groups[response.selection];
    const choices = books.map(([id, name]) => bookReward(id, name));
    const list = new ActionFormData().title(group).body(status(player));
    for (const reward of choices) list.button(reward.name.replace(/ Book$/, ""), "textures/items/book_enchanted");
    list.button("« Back");
    const picked = await show(player, list);
    if (picked.canceled) return undefined;
    if (picked.selection < choices.length) return choices[picked.selection];
    // back: the group list again
  }
}

async function confirm(player, reward, note) {
  const form = new ActionFormData()
    .title("Take this reward?")
    .body(`§l${reward.name}§r\n\n${note(player)}\nNeeds ${reward.slots} free inventory slot${reward.slots > 1 ? "s" : ""}.`)
    .button("Take it")
    .button("« Back");
  const response = await show(player, form);
  return !response.canceled && response.selection === 0;
}
