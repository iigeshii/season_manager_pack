import { world, system, ItemStack } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";

// ─────────────────────────────────────────────
//  WALDA, NEW HAVEN'S VILLAGE CARTOGRAPHER
//  Her own creature (entities/walda.json, with her model in the resource
//  pack), not a villager, so the trade guard, job blocks and restocking
//  don't apply to her. Right-clicking her opens a shop menu with
//  everything a cartographer sells, every village map included, and the
//  things a cartographer buys. Prices are fixed and nothing runs out.
//  She can't be hurt or renamed, and she's kept inside her office.
//
//  /function season/make_walda, aimed at the villager Walda, swaps her
//  for this one: same name and facing, same spot.
// ─────────────────────────────────────────────

const TYPE = "season:walda";

// ── Her office ──────────────────────────────

// The office floor; she walks freely inside it. Outside it, she's moved
// back to the nearest spot inside. A Walda far from the office (say, one
// spawned from an egg in a test world) is left alone.
const OFFICE = { minX: -1453.14, maxX: -1445.38, minZ: -953.14, maxZ: -941.3, y: 69 };
const OFFICE_MARGIN = 0.5; // how far inside the edge she's put back
const LEAVE_ALONE_BEYOND = 48; // blocks from the office's centre
const OFFICE_CHECK_TICKS = 40; // 2 s

const officeCentre = { x: (OFFICE.minX + OFFICE.maxX) / 2, z: (OFFICE.minZ + OFFICE.maxZ) / 2 };
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function keepInOffice(walda) {
  const { x, y, z } = walda.location;
  if (Math.hypot(x - officeCentre.x, z - officeCentre.z) > LEAVE_ALONE_BEYOND) return;
  const inside = x >= OFFICE.minX && x <= OFFICE.maxX && z >= OFFICE.minZ && z <= OFFICE.maxZ && Math.abs(y - OFFICE.y) < 1.5;
  if (inside) return;
  walda.teleport({
    x: clamp(x, OFFICE.minX + OFFICE_MARGIN, OFFICE.maxX - OFFICE_MARGIN),
    y: OFFICE.y,
    z: clamp(z, OFFICE.minZ + OFFICE_MARGIN, OFFICE.maxZ - OFFICE_MARGIN),
  });
}

system.runInterval(() => {
  try {
    for (const walda of world.getDimension("overworld").getEntities({ type: TYPE })) keepInOffice(walda);
  } catch (error) {
    console.warn(`[Walda] Office check failed: ${error}`);
  }
}, OFFICE_CHECK_TICKS);

// ── What she sells and buys ─────────────────

const EMERALD = "minecraft:emerald";
const COMPASS = "minecraft:compass";

const emeralds = (count) => ({ id: EMERALD, count });
const mapCost = (count) => [emeralds(count), { id: COMPASS, count: 1 }];

// give: { loot: <table under loot_tables/walda/> } makes an explorer map
// (a script can't make one itself), { banner: <colour data value> } a
// plain banner, { item } anything else.
const MAPS = [
  { label: "Plains village map", cost: mapCost(8), give: { loot: "village_plains" }, icon: "textures/items/map_filled" },
  { label: "Desert village map", cost: mapCost(8), give: { loot: "village_desert" }, icon: "textures/items/map_filled" },
  { label: "Savanna village map", cost: mapCost(8), give: { loot: "village_savanna" }, icon: "textures/items/map_filled" },
  { label: "Snowy village map", cost: mapCost(8), give: { loot: "village_snowy" }, icon: "textures/items/map_filled" },
  { label: "Taiga village map", cost: mapCost(8), give: { loot: "village_taiga" }, icon: "textures/items/map_filled" },
  { label: "Trial Chamber map", cost: mapCost(12), give: { loot: "trial_chambers" }, icon: "textures/items/map_filled" },
  { label: "Empty map", cost: [emeralds(7)], give: { item: "minecraft:empty_map" }, icon: "textures/items/map_empty" },
];

const BANNER_COLOURS = [
  ["White", 15], ["Light Gray", 7], ["Gray", 8], ["Black", 0], ["Brown", 3], ["Red", 1], ["Orange", 14], ["Yellow", 11],
  ["Lime", 10], ["Green", 2], ["Cyan", 6], ["Light Blue", 12], ["Blue", 4], ["Purple", 5], ["Magenta", 13], ["Pink", 9],
];
const BANNERS = BANNER_COLOURS.map(([colour, data]) => ({ label: `${colour} banner`, cost: [emeralds(2)], give: { banner: data } }));

const DECOR = [
  { label: "Item frame", cost: [emeralds(7)], give: { item: "minecraft:frame" }, icon: "textures/items/item_frame" },
  { label: "Globe banner pattern", cost: [emeralds(8)], give: { item: "minecraft:globe_banner_pattern" }, icon: "textures/items/banner_pattern" },
];

const BUYS = [
  { label: "Paper", take: { id: "minecraft:paper", count: 24 }, pays: 1, icon: "textures/items/paper" },
  { label: "Glass panes", take: { id: "minecraft:glass_pane", count: 11 }, pays: 1, icon: "textures/blocks/glass" },
  { label: "Compass", take: { id: COMPASS, count: 1 }, pays: 1, icon: "textures/items/compass_item" },
];

const ITEM_NAMES = { [EMERALD]: ["emerald", "emeralds"], [COMPASS]: ["compass", "compasses"] };
const itemText = ({ id, count }) => {
  const [one, many] = ITEM_NAMES[id] ?? [id.replace("minecraft:", "").replace(/_/g, " "), id.replace("minecraft:", "").replace(/_/g, " ")];
  return `${count} ${count === 1 ? one : many}`;
};
const costText = (cost) => cost.map(itemText).join(" + ");

// ── Inventory ───────────────────────────────

const containerOf = (player) => player.getComponent("minecraft:inventory").container;

function countItem(player, id) {
  const container = containerOf(player);
  let total = 0;
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (item?.typeId === id) total += item.amount;
  }
  return total;
}

function takeItem(player, id, count) {
  const container = containerOf(player);
  let left = count;
  for (let i = 0; i < container.size && left > 0; i++) {
    const item = container.getItem(i);
    if (item?.typeId !== id) continue;
    if (item.amount > left) {
      item.amount -= left;
      container.setItem(i, item);
      left = 0;
    } else {
      left -= item.amount;
      container.setItem(i);
    }
  }
}

function giveItem(player, id, count) {
  const left = containerOf(player).addItem(new ItemStack(id, count));
  if (left) player.dimension.spawnItem(left, player.location);
}

// ── Buying and selling ──────────────────────

function deliver(player, give) {
  if (give.item) {
    giveItem(player, give.item, 1);
    return true;
  }
  const command = give.loot ? `loot give @s loot "walda/${give.loot}"` : `give @s banner 1 ${give.banner}`;
  return player.runCommand(command).successCount > 0;
}

// Returns the line to show at the top of the menu afterwards.
function buy(player, offer) {
  const missing = offer.cost.filter(({ id, count }) => countItem(player, id) < count);
  if (missing.length) return `§cYou need ${costText(offer.cost)} for that.`;
  if (containerOf(player).emptySlotsCount === 0) return "§cMake room in your inventory first.";

  for (const { id, count } of offer.cost) takeItem(player, id, count);
  let delivered = false;
  try {
    delivered = deliver(player, offer.give);
  } catch (error) {
    console.warn(`[Walda] Couldn't give ${offer.label} to ${player.name}: ${error}`);
  }
  if (!delivered) {
    for (const { id, count } of offer.cost) giveItem(player, id, count);
    return `§cWalda couldn't make that one. You got your ${costText(offer.cost)} back.`;
  }
  console.warn(`[Walda] ${player.name} bought ${offer.label} for ${costText(offer.cost)}`);
  return `§aYou bought: ${offer.label}.`;
}

function sell(player, offer) {
  if (countItem(player, offer.take.id) < offer.take.count) return `§cYou need ${itemText(offer.take)} for that.`;
  takeItem(player, offer.take.id, offer.take.count);
  giveItem(player, EMERALD, offer.pays);
  return `§aYou sold ${itemText(offer.take)} for ${itemText(emeralds(offer.pays))}.`;
}

// ── The menu ────────────────────────────────

const BUSY_RETRIES = 10;
const BUSY_RETRY_TICKS = 10;

async function show(player, form) {
  for (let i = 0; i <= BUSY_RETRIES; i++) {
    const response = await form.show(player);
    if (response.cancelationReason !== "UserBusy") return response;
    await new Promise((resolve) => system.runTimeout(resolve, BUSY_RETRY_TICKS));
    if (!player.isValid()) return response;
  }
  return { canceled: true };
}

const BACK = "« Back";
const purse = (player) => `You have §6${itemText(emeralds(countItem(player, EMERALD)))}§r.`;
const body = (player, note) => (note ? `${note}§r\n\n` : "") + purse(player);

// One page of offers. Returns false if the menu was closed, true for Back.
async function offerPage(player, title, offers, act, label) {
  let note = "";
  for (;;) {
    const form = new ActionFormData().title(title).body(body(player, note));
    form.button(BACK);
    for (const offer of offers) form.button(label(offer), offer.icon);
    const response = await show(player, form);
    if (response.canceled || !player.isValid()) return false;
    if (response.selection === 0) return true;
    note = act(player, offers[response.selection - 1]);
  }
}

const buyPage = (player, title, offers) => offerPage(player, title, offers, buy, (o) => `${o.label}\n§8${costText(o.cost)}`);
const sellPage = (player) =>
  offerPage(player, "Sell to Walda", BUYS, sell, (o) => `${itemText(o.take)}\n§8for ${itemText(emeralds(o.pays))}`);

// Like a buy page, with one extra button leading to the banner colours.
async function decorPage(player) {
  let note = "";
  for (;;) {
    const form = new ActionFormData().title("Banners and frames").body(body(player, note));
    form.button(BACK);
    form.button(`Banners\n§8${costText(BANNERS[0].cost)} each, any colour`);
    for (const offer of DECOR) form.button(`${offer.label}\n§8${costText(offer.cost)}`, offer.icon);
    const response = await show(player, form);
    if (response.canceled || !player.isValid()) return false;
    if (response.selection === 0) return true;
    if (response.selection === 1) {
      if (!(await buyPage(player, "Banners", BANNERS))) return false;
      note = "";
      continue;
    }
    note = buy(player, DECOR[response.selection - 2]);
  }
}

const PAGES = [
  { label: "Maps", icon: "textures/items/map_filled", open: (player) => buyPage(player, "Maps", MAPS) },
  { label: "Banners and frames", icon: "textures/items/item_frame", open: decorPage },
  { label: "Sell to Walda", icon: "textures/items/emerald", open: sellPage },
];

const inMenu = new Set();

async function runShop(player) {
  inMenu.add(player.id);
  try {
    for (;;) {
      const form = new ActionFormData().title("Walda").body(`"Maps to anywhere worth going. And I'll buy your paper."\n\n${purse(player)}`);
      for (const page of PAGES) form.button(page.label, page.icon);
      const response = await show(player, form);
      if (response.canceled || !player.isValid()) return;
      if (!(await PAGES[response.selection].open(player)) || !player.isValid()) return;
    }
  } catch (error) {
    console.warn(`[Walda] Shop menu failed for ${player.name}: ${error}`);
  } finally {
    inMenu.delete(player.id);
  }
}

// Right-clicking her opens the shop. Cancelling the interaction also
// stops a name tag from being used on her.
const interact = world.beforeEvents.playerInteractWithEntity;
if (interact) {
  interact.subscribe((event) => {
    const { target, player } = event;
    if (target?.typeId !== TYPE) return;
    event.cancel = true;
    if (inMenu.has(player.id)) return;
    system.run(() => {
      if (player.isValid() && !inMenu.has(player.id)) runShop(player);
    });
  });
} else {
  console.warn("[Walda] This version has no beforeEvents.playerInteractWithEntity: Walda's shop won't open.");
}

// ── /function season/make_walda ─────────────
// Same tag-then-scriptevent workaround as the other functions: aim at
// the villager Walda (within 8 blocks) and run it.

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:make_walda") return;

  for (const player of world.getPlayers({ tags: ["season:make_walda_pending"] })) {
    player.removeTag("season:make_walda_pending");

    const hit = player
      .getEntitiesFromViewDirection({ maxDistance: 8 })
      .find((h) => h.entity.typeId === "minecraft:villager_v2" || h.entity.typeId === TYPE);
    if (!hit) {
      player.sendMessage("§cLook directly at the villager Walda (within 8 blocks), then run this again.");
      continue;
    }
    if (hit.entity.typeId === TYPE) {
      player.sendMessage("§eThat's already Walda.");
      continue;
    }

    const old = hit.entity;
    const name = old.nameTag || "Walda";
    const { location, dimension } = old;
    const rotation = old.getRotation();

    // Only ever one Walda.
    for (const other of dimension.getEntities({ type: TYPE })) other.remove();

    old.remove();
    const walda = dimension.spawnEntity(TYPE, location);
    walda.nameTag = name;
    walda.setRotation(rotation);

    player.sendMessage(`§a${name} is now New Haven's cartographer. Right-click her to open her shop.`);
    console.warn(`[Walda] ${player.name} made ${name} at ${Math.floor(location.x)} ${Math.floor(location.y)} ${Math.floor(location.z)}`);
  }
});
