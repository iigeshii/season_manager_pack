import * as mc from "@minecraft/server";
import { world, system, ItemStack, BlockPermutation, EquipmentSlot } from "@minecraft/server";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBlock, frameStand, frameBox, frameDirection, inWorldBox } from "./zone.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: THE GALLERY (Precision, the yellow gate)
//  Room one of the temple's games. Rules from the fabricator's concept.md
//  and script-todo.md (decided with the user, 2026-12-09); every place is
//  a hook (hooks.js, build 21).
//
//  Gates. Stepping into the hall's yellow gate sends a player to the lock
//  (the gathering room); the lock's return gate sends them back. While a
//  round is on, the hall gate sends nobody.
//
//  Start. The button in the lock starts a round for everyone standing in
//  the lock (at least 2; 1 in test mode). Nobody else joins once it has
//  started. The chests are always full (Infinity bows, Multishot crossbows,
//  Quick Charge III crossbows, stacks of arrows; take what you like;
//  refilled every second), and everyone in the lock must carry a bow or
//  crossbow and arrows, or the round doesn't start. During the round,
//  anyone carrying a crossbow is kept topped up with arrows. Then the
//  game gate's bars open and the players walk through onto the deck;
//  once they are all through (or after 30 s, when anyone not through is
//  out) the bars close behind them and a 3-2-1 count runs. Anyone not in
//  the round who wanders through is sent back to the lock.
//
//  Round, 90 s. Target blocks appear anywhere on the far wall (inside
//  its frame, never touching each other),
//  4 x (players + 1) at once (2 players: 12), each staying 2-6 s before moving
//  on. Most targets are target blocks worth 1; about 1 in 6 is a gold
//  block worth 3 (up 1.5-3 s), about 1 in 15 a pearlescent froglight worth
//  5 (up 1-2 s). The first arrow to hit a live target scores its points for
//  its shooter and the target moves on. Both wall clocks count down; the action bar shows
//  each player's score, the leader and the time; the sign boards on the
//  deck's side walls show the top six. Anyone who gets downrange is put
//  back on the deck. Players in the Gallery can't be hurt (Resistance V),
//  so stray arrows between players do nothing.
//
//  End. Targets go, placings are made (ties share the better place), and
//  with N players still in the round, place 1 earns N slivers
//  (newhaven:wyatt_token_sliver) down to 1 for last; 9 craft into an
//  Overseer's Favor. Standings on the signs, in a title and in chat for
//  30 s, then everyone goes back to the hall and the room resets. A player
//  who logs out or dies during the round is out and earns nothing.
//
//  Loaner items. The bows and arrows carry a lore line (LOANER_LORE);
//  anyone outside the Gallery loses every loaner item they carry, so
//  nothing handed out here leaves the room. Rewards aren't loaners.
//
//  Room state isn't saved: after a reload the room is reset as soon as its
//  chunks are loaded, and anyone found on the deck or downrange is sent
//  back to the hall.
//
//  Operator commands:
//    /scriptevent season:gallery            status
//    /scriptevent season:gallery test on|off   test mode: 1 player can start; no slivers
//    /scriptevent season:gallery reset      ends any round at once (no slivers) and resets the room
//    /scriptevent season:gallery signs      unwaxes the score signs for 60 s, to apply glow ink
// ─────────────────────────────────────────────

const G = HOOKS.rooms.gallery;
const HALL_GATE = HOOKS.hall.gates.gallery;

const LOOP_TICKS = 5;
const COUNTDOWN_SECONDS = 3;
// Target kinds: block, points, share of targets, how long one stays up
// (ticks), and the sound its shooter hears on a hit.
const TIERS = [
  { block: G.target_block, points: 1, share: 1, life: [40, 120], sound: "random.orb" }, // 2-6 s
  { block: "minecraft:gold_block", points: 3, share: 1 / 6, life: [30, 60], sound: "random.levelup" }, // 1.5-3 s
  { block: "minecraft:pearlescent_froglight", points: 5, share: 1 / 15, life: [20, 40], sound: "random.totem" }, // 1-2 s
];
const TIER_BLOCKS = new Set(TIERS.map((t) => t.block));

function pickTier() {
  const r = Math.random();
  if (r < TIERS[2].share) return TIERS[2];
  if (r < TIERS[2].share + TIERS[1].share) return TIERS[1];
  return TIERS[0];
}
const TARGETS_MULTIPLIER = 4; // targets up at once: 4 x (players + 1)
const MAX_TARGETS = 40;
const REPLACED = "season:gallery_replaced"; // [[x, y, z, typeId]] under live targets, for a reload
const MIN_PLAYERS = 2;
const SLIVER = "newhaven:wyatt_token_sliver";
export const LOANER_LORE = "§7Loaned by the Overseer";
const TEST_MODE = "season:gallery_test";
const GATE_MESSAGE_TICKS = 60;
const WALK_IN_SECONDS = 30; // to walk through the open game gate
const BARS = "minecraft:iron_bars";

// ── Places (world) ──────────────────────────

const overworld = () => world.getDimension(TEMPLE_DIMENSION);

const hallGate = frameBox(HALL_GATE.trigger);
const hallArrival = frameStand(HALL_GATE.arrival);
const returnGate = frameBox(G.return_gate.trigger);
const lockArrival = frameStand(G.return_gate.arrival);
const lock = frameBox(G.gather_zone);
const startButton = frameBlock(G.start_button);
const deckArrivals = G.deck_arrivals.map(frameStand);
const range = frameBox(G.range);

// The deck, the firing line and the range, a block deeper and higher.
const playArea = frameBox([
  [G.deck[0][0], G.deck[0][1] - 1, G.deck[0][2]],
  [G.range[1][0], G.range[1][1] + 1, G.range[1][2]],
]);
// The whole room: the return gate's alcove through the far wall's holes.
const room = frameBox([
  [G.range[0][0], G.range[0][1] - 1, G.return_gate.trigger[0][2]],
  [G.range[1][0], G.range[1][1] + 1, G.target_spots[0][2]],
]);

// The far wall's face inside its frame (hook target_wall, [min, max]; or
// the box around target_spots). Targets go on any of these cells.
const wallCells = (() => {
  const corners = G.target_wall ?? G.target_spots;
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const wz = corners[0][2];
  const cells = [];
  for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
    for (let y = Math.min(...ys); y <= Math.max(...ys); y++) cells.push(frameBlock([x, y, wz]));
  }
  return cells;
})();
const chests = G.bow_chests.map(frameBlock);
const bars = G.game_gate_bars.map(frameBlock);
const gateway = {
  min: { x: Math.min(...bars.map((b) => b.x)), y: Math.min(...bars.map((b) => b.y)), z: Math.min(...bars.map((b) => b.z)) },
  max: { x: Math.max(...bars.map((b) => b.x)), y: Math.max(...bars.map((b) => b.y)), z: Math.max(...bars.map((b) => b.z)) },
};

// Wall signs: facing given in the build's frame ("east" = +x).
const SIGN_FACING = { east: 3, west: 2 }; // +x → world south (3), -x → world north (2)
const boards = G.score_boards.map((b) => ({
  facing: SIGN_FACING[b.facing],
  signs: b.signs_reading_order.map(frameBlock),
}));

const clocks = G.clocks.map((c) => ({
  on: c.on ?? "minecraft:ochre_froglight",
  off: c.off ?? "minecraft:black_concrete",
  digits: c.digits_left_to_right.map((rows) => rows.map((row) => row.map(frameBlock))),
}));
const FONT = G.clock_font_3x5;

function facingFrom(location, direction) {
  const step = frameDirection(direction);
  return { x: location.x + step.x * 5, y: location.y + 1.6, z: location.z + step.z * 5 };
}

const key = ({ x, y, z }) => `${x},${y},${z}`;
const now = () => system.currentTick;
const randomInt = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));

function send(player, location, direction) {
  player.teleport(location, { dimension: overworld(), facingLocation: facingFrom(location, direction) });
}

const sendToHall = (player) => send(player, hallArrival, HALL_GATE.facing_into_room);

// ── State ───────────────────────────────────

let phase = "idle"; // idle | walk_in | countdown | round | results
let phaseEnds = 0; // tick
let lastSecondShown = -1;
const players = new Map(); // id → { name, score, spot }
const live = new Map(); // spot key → { block location, expires tick }
let needsReset = true;
const gateMessageAt = new Map(); // player id → tick

const testMode = () => world.getDynamicProperty(TEST_MODE) === true;
const roomLoaded = () => overworld().getBlock(startButton) !== undefined;

function playerById(id) {
  return world.getAllPlayers().find((p) => p.id === id);
}

function participants() {
  const list = [];
  for (const [id, entry] of players) {
    const player = playerById(id);
    if (player?.isValid()) list.push({ player, entry });
  }
  return list;
}

// ── Clocks ──────────────────────────────────

const shownDigits = clocks.map(() => [null, null]);

function drawClocks(seconds) {
  const text = String(Math.max(0, Math.min(99, seconds))).padStart(2, "0");
  const dimension = overworld();
  clocks.forEach((clock, c) => {
    clock.digits.forEach((rows, d) => {
      const ch = text[d];
      if (shownDigits[c][d] === ch) return;
      const was = shownDigits[c][d];
      rows.forEach((row, r) => {
        row.forEach((pixel, col) => {
          const on = FONT[ch][r][col] === "#";
          if (was !== null && (FONT[was][r][col] === "#") === on) return;
          dimension.getBlock(pixel)?.setType(on ? clock.on : clock.off);
        });
      });
      shownDigits[c][d] = ch;
    });
  });
}

// ── Signs ───────────────────────────────────

const ORDINAL = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

// The signs stay up for good, so glow ink an operator puts on them lasts:
// a sign is only placed where one is missing, and the reset clears the
// text instead of removing the sign. They are waxed so players can't edit
// them; /scriptevent season:gallery signs unwaxes them for a minute so an
// operator can apply glow ink.
const UNWAX_TICKS = 1200; // 60 s
let unwaxedUntil = 0;
const unwaxed = () => now() < unwaxedUntil;

function placeSigns() {
  const dimension = overworld();
  for (const board of boards) {
    const permutation = BlockPermutation.resolve("minecraft:birch_wall_sign", { facing_direction: board.facing });
    for (const spot of board.signs) {
      const block = dimension.getBlock(spot);
      if (block && !block.typeId.includes("sign")) block.setPermutation(permutation);
    }
  }
}

function forEachSign(action) {
  const dimension = overworld();
  for (const board of boards) {
    board.signs.forEach((spot, i) => {
      const sign = dimension.getBlock(spot)?.getComponent("minecraft:sign");
      if (sign) action(sign, i);
    });
  }
}

function clearSigns() {
  placeSigns();
  forEachSign((sign) => {
    sign.setText("");
    sign.setWaxed(!unwaxed());
  });
}

let rewaxPending = false;

function unwaxSigns() {
  placeSigns();
  unwaxedUntil = now() + UNWAX_TICKS;
  rewaxPending = true;
  forEachSign((sign) => sign.setWaxed(false));
}

function rewaxIfDue() {
  if (!rewaxPending || unwaxed()) return;
  rewaxPending = false;
  forEachSign((sign) => sign.setWaxed(true));
}

const points = (n) => `${n} pt${n === 1 ? "" : "s"}`;

let shownStandings = "";

function writeSigns(standings, title) {
  const lines = [];
  for (let i = 0; i < 6; i++) {
    const s = standings[i];
    // Dark red / dark purple / dark blue on pale birch: readable plain, and
    // still readable with glow ink (glowing black text was a blur in game).
    lines.push(s ? `§4§l${ORDINAL(s.place)}§r\n§5${s.name}\n§1${points(s.score)}` : i === 0 ? `§4§l${title}` : "");
  }
  const signature = `${title}|${lines.join("|")}`;
  if (signature === shownStandings) return;
  shownStandings = signature;
  const dimension = overworld();
  for (const board of boards) {
    board.signs.forEach((spot, i) => {
      const sign = dimension.getBlock(spot)?.getComponent("minecraft:sign");
      if (!sign) return;
      sign.setText(lines[i]);
      sign.setWaxed(!unwaxed());
    });
  }
}

// ── Standings ───────────────────────────────

// Ties share the better place.
function standings() {
  const list = participants().map(({ player, entry }) => ({ player, name: entry.name, score: entry.score }));
  list.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  for (const s of list) s.place = 1 + list.filter((o) => o.score > s.score).length;
  return list;
}

// ── Targets ─────────────────────────────────

// What each live target replaced is saved, so a reload mid-round can still
// put the wall back.
function saveReplaced() {
  const list = [...live.values()].map(({ location: { x, y, z }, replaced, tier }) => [x, y, z, replaced, tier.block]);
  world.setDynamicProperty(REPLACED, list.length ? JSON.stringify(list) : undefined);
}

function removeTarget(spotKey) {
  const target = live.get(spotKey);
  live.delete(spotKey);
  if (!target) return;
  const block = overworld().getBlock(target.location);
  if (block?.typeId === target.tier.block) block.setType(target.replaced);
  saveReplaced();
}

function clearTargets() {
  for (const spotKey of [...live.keys()]) removeTarget(spotKey);
  // Any left from before a reload.
  const dimension = overworld();
  let saved = [];
  try {
    saved = JSON.parse(world.getDynamicProperty(REPLACED) ?? "[]");
  } catch {
    // unreadable: nothing to restore
  }
  for (const [x, y, z, typeId, placed] of saved) {
    const block = dimension.getBlock({ x, y, z });
    if (block && block.typeId === (placed ?? G.target_block)) block.setType(typeId);
  }
  world.setDynamicProperty(REPLACED, undefined);
}

// Targets never touch each other (not even corner to corner).
function touchesLive(cell) {
  for (const { location: l } of live.values()) {
    if (Math.abs(l.x - cell.x) <= 1 && Math.abs(l.y - cell.y) <= 1 && Math.abs(l.z - cell.z) <= 1) return true;
  }
  return false;
}

function tendTargets() {
  for (const [spotKey, target] of live) {
    if (now() >= target.expires) removeTarget(spotKey);
  }
  const wanted = Math.min((players.size + 1) * TARGETS_MULTIPLIER, MAX_TARGETS);
  const dimension = overworld();
  let tries = 0;
  while (live.size < wanted && tries++ < 200) {
    const cell = wallCells[Math.floor(Math.random() * wallCells.length)];
    if (live.has(key(cell)) || touchesLive(cell)) continue;
    const block = dimension.getBlock(cell);
    if (!block) return;
    if (TIER_BLOCKS.has(block.typeId)) continue;
    const tier = pickTier();
    live.set(key(cell), { location: cell, replaced: block.typeId, tier, expires: now() + randomInt(...tier.life) });
    block.setType(tier.block);
  }
  saveReplaced();
}

world.afterEvents.projectileHitBlock.subscribe((event) => {
  if (phase !== "round") return;
  const block = event.getBlockHit()?.block;
  if (!block || block.dimension.id !== TEMPLE_DIMENSION) return;
  const spotKey = key(block.location);
  const target = live.get(spotKey);
  if (!target) return;
  const shooter = event.source;
  const entry = shooter && players.get(shooter.id);
  if (!entry) return;
  const { points, sound } = target.tier;
  entry.score += points;
  removeTarget(spotKey);
  try {
    event.projectile?.remove();
  } catch {
    // already gone
  }
  shooter.playSound?.(sound);
  if (points > 1) shooter.onScreenDisplay.setActionBar(`§6§l+${points}`);
});

// ── Loaner items ────────────────────────────

function isLoaner(item) {
  return item ? item.getLore().includes(LOANER_LORE) : false;
}

// The weapons players choose from, all loaners. Multishot is crossbow-only.
const WEAPONS = [
  { item: "minecraft:bow", enchantment: "infinity", level: 1 }, // steady, never runs out
  { item: "minecraft:crossbow", enchantment: "multishot", level: 1 }, // 3 arrows in a spread
  { item: "minecraft:crossbow", enchantment: "quick_charge", level: 3 }, // fast reload
];
const warnedEnchantments = new Set();

function loanerWeapon({ item, enchantment, level }) {
  const weapon = new ItemStack(item, 1);
  weapon.setLore([LOANER_LORE]);
  try {
    const type = mc.EnchantmentTypes?.get(enchantment) ?? mc.EnchantmentTypes?.get(`minecraft:${enchantment}`);
    weapon.getComponent("minecraft:enchantable").addEnchantment({ type, level });
  } catch (e) {
    if (!warnedEnchantments.has(enchantment)) console.warn(`[Gallery] couldn't put ${enchantment} on a loaner ${item}: ${e}`);
    warnedEnchantments.add(enchantment);
  }
  return weapon;
}

function loanerArrows(count) {
  const arrows = new ItemStack("minecraft:arrow", count);
  arrows.setLore([LOANER_LORE]);
  return arrows;
}

const ALL_EQUIPMENT = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand];

function stripLoaners(player) {
  const container = player.getComponent("minecraft:inventory")?.container;
  if (container) {
    for (let i = 0; i < container.size; i++) {
      if (isLoaner(container.getItem(i))) container.setItem(i, undefined);
    }
  }
  const equipment = player.getComponent("minecraft:equippable");
  if (equipment) {
    for (const slot of ALL_EQUIPMENT) {
      if (isLoaner(equipment.getEquipment(slot))) equipment.setEquipment(slot, undefined);
    }
  }
}

// The bow chests are kept full at all times: Infinity bows, Multishot
// crossbows, Quick Charge III crossbows and stacks of 64 arrows, in turn. Players take what they like; any slot found empty is
// filled again every second.
let chestWarned = false;

function refillChests() {
  const dimension = overworld();
  for (const c of chests) {
    const block = dimension.getBlock(c);
    const container = block?.getComponent("minecraft:inventory")?.container;
    if (!container) {
      if (block && !chestWarned) console.warn(`[Gallery] the bow chest at ${c.x} ${c.y} ${c.z} has no inventory (${block.typeId}); can't fill it.`);
      chestWarned = chestWarned || Boolean(block);
      continue;
    }
    for (let i = 0; i < container.size; i++) {
      if (container.getItem(i)) continue;
      // Slots cycle bow, Multishot crossbow, Quick Charge crossbow, arrows.
      const k = i % (WEAPONS.length + 1);
      container.setItem(i, k < WEAPONS.length ? loanerWeapon(WEAPONS[k]) : loanerArrows(64));
    }
  }
}

// Crossbows use up arrows and the chests are behind the bars during a
// round, so a player in the round carrying a crossbow is topped up to at
// least ARROW_FLOOR arrows every second.
const ARROW_FLOOR = 32;

function topUpArrows(player) {
  const container = player.getComponent("minecraft:inventory")?.container;
  if (!container) return;
  let crossbow = false;
  let arrows = 0;
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (item?.typeId === "minecraft:crossbow") crossbow = true;
    if (item?.typeId === "minecraft:arrow") arrows += item.amount;
  }
  const offhand = player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Offhand);
  if (offhand?.typeId === "minecraft:crossbow") crossbow = true;
  if (offhand?.typeId === "minecraft:arrow") arrows += offhand.amount;
  if (!crossbow || arrows >= ARROW_FLOOR) return;
  const left = container.addItem(loanerArrows(64));
  if (left) player.dimension.spawnItem(left, player.location);
}

// Empties the chests and fills them again, so a changed layout (new
// weapons) shows up; done at every reset, which also runs on load.
function restockChests() {
  const dimension = overworld();
  for (const c of chests) dimension.getBlock(c)?.getComponent("minecraft:inventory")?.container?.clearAll();
  refillChests();
}

function hasGear(player) {
  let bow = false;
  let arrow = false;
  const look = (item) => {
    if (item?.typeId === "minecraft:bow" || item?.typeId === "minecraft:crossbow") bow = true;
    if (item?.typeId === "minecraft:arrow") arrow = true;
  };
  const container = player.getComponent("minecraft:inventory")?.container;
  if (container) for (let i = 0; i < container.size; i++) look(container.getItem(i));
  look(player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Offhand));
  return bow && arrow;
}

// ── The game gate ───────────────────────────

function openGate() {
  const dimension = overworld();
  for (const b of bars) {
    const block = dimension.getBlock(b);
    if (block?.typeId === BARS) block.setType("minecraft:air");
  }
}

// Nobody is left standing in the gateway when the bars come back:
// players in the round go to the deck, anyone else back to the lock.
function closeGate() {
  for (const player of world.getAllPlayers()) {
    if (player.dimension.id !== TEMPLE_DIMENSION || !inWorldBox(player.location, gateway)) continue;
    const entry = players.get(player.id);
    if (entry) send(player, deckArrivals[entry.spot], "+z");
    else send(player, lockArrival, G.return_gate.facing_into_room);
  }
  const dimension = overworld();
  for (const b of bars) {
    const block = dimension.getBlock(b);
    if (block && block.typeId !== BARS) block.setType(BARS);
  }
}

// ── Phases ──────────────────────────────────

function tell(text) {
  for (const { player } of participants()) player.sendMessage(text);
}

function startRound(starter) {
  const inLock = world.getAllPlayers().filter((p) => p.dimension.id === TEMPLE_DIMENSION && inWorldBox(p.location, lock));
  const tellLock = (text) => inLock.forEach((p) => p.sendMessage(text));
  const needed = testMode() ? 1 : MIN_PLAYERS;
  if (inLock.length < needed) {
    starter?.sendMessage(`§eThe Gallery needs at least ${needed} players in the lock to start.`);
    return;
  }
  const unarmed = inLock.filter((p) => !hasGear(p));
  if (unarmed.length) {
    tellLock(`§eEveryone needs a bow or crossbow and arrows from the chests first. Still empty-handed: ${unarmed.map((p) => p.name).join(", ")}.`);
    return;
  }
  const chosen = inLock.slice(0, deckArrivals.length);
  players.clear();
  chosen.forEach((player, i) => players.set(player.id, { name: player.name, score: 0, spot: i }));
  for (const player of inLock.slice(deckArrivals.length)) {
    player.sendMessage(`§eThe Gallery is full this round (${deckArrivals.length} players).`);
  }

  clearTargets();
  placeSigns();
  shownStandings = "";
  drawClocks(G.round_seconds);
  openGate();
  tell(`§6The gate is open: walk through onto the deck. It closes behind you. Hit the targets on the far wall; the first hit takes each one. ${G.round_seconds} seconds.`);
  if (testMode()) tell("§7(Test mode: no slivers this round.)");
  phase = "walk_in";
  phaseEnds = now() + WALK_IN_SECONDS * 20;
  lastSecondShown = -1;
}

// Once everyone in the round is through (or time is up, and whoever isn't
// through is out), the gate closes and the count starts.
function tendWalkIn() {
  const through = (p) => inWorldBox(p.location, playArea) && !inWorldBox(p.location, gateway);
  const list = participants();
  const allThrough = list.every(({ player }) => through(player));
  if (!allThrough && now() < phaseEnds) return;
  for (const { player } of list) {
    if (through(player)) continue;
    players.delete(player.id);
    player.sendMessage("§eYou didn't go through the gate in time, so you're out of this round.");
  }
  closeGate();
  if (players.size === 0) {
    resetRoom();
    return;
  }
  phase = "countdown";
  phaseEnds = now() + COUNTDOWN_SECONDS * 20;
  lastSecondShown = -1;
}

function beginShooting() {
  phase = "round";
  phaseEnds = now() + G.round_seconds * 20;
  lastSecondShown = -1;
  for (const { player } of participants()) {
    player.onScreenDisplay.setTitle("§eShoot!", { fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 10 });
  }
}

function endRound() {
  clearTargets();
  drawClocks(0);
  const results = standings();
  const n = results.length;
  const pay = !testMode();
  for (const s of results) {
    const slivers = n - s.place + 1;
    if (pay) giveSlivers(s.player, slivers);
    s.player.onScreenDisplay.setTitle(`§e${ORDINAL(s.place)} place`, {
      subtitle: `${s.score} points${pay ? ` · +${slivers} sliver${slivers === 1 ? "" : "s"}` : ""}`,
      fadeInDuration: 5,
      stayDuration: 100,
      fadeOutDuration: 20,
    });
  }
  writeSigns(results, "Final");
  const lines = results.map((s) => `§e${ORDINAL(s.place)}§f ${s.name}: ${points(s.score)}${pay ? `, ${n - s.place + 1} sliver${n - s.place + 1 === 1 ? "" : "s"}` : ""}`);
  tell(`§6The Gallery, final standings:\n${lines.join("\n")}`);
  phase = "results";
  phaseEnds = now() + G.results_seconds * 20;
}

function giveSlivers(player, count) {
  const container = player.getComponent("minecraft:inventory")?.container;
  const left = container ? container.addItem(new ItemStack(SLIVER, count)) : new ItemStack(SLIVER, count);
  if (left) player.dimension.spawnItem(left, player.location);
}

// Back to the hall for everyone on the deck or downrange, then reset.
function closeRoom() {
  for (const player of world.getAllPlayers()) {
    if (player.dimension.id === TEMPLE_DIMENSION && inWorldBox(player.location, playArea)) sendToHall(player);
  }
  resetRoom();
}

function resetRoom() {
  players.clear();
  clearTargets();
  closeGate();
  restockChests();
  clearSigns();
  shownStandings = "";
  shownDigits.forEach((d) => d.fill(null));
  drawClocks(G.round_seconds);
  const dimension = overworld();
  for (const entity of dimension.getEntities({ location: room.min, volume: { x: room.max.x - room.min.x + 1, y: room.max.y - room.min.y + 1, z: room.max.z - room.min.z + 1 } })) {
    if ((entity.typeId === "minecraft:item" || entity.typeId === "minecraft:arrow") && inWorldBox(entity.location, room)) entity.remove();
  }
  phase = "idle";
  needsReset = false;
}

// ── Start button ────────────────────────────

world.afterEvents.buttonPush.subscribe(({ block, source }) => {
  if (block.dimension.id !== TEMPLE_DIMENSION) return;
  const { x, y, z } = block.location;
  if (x !== startButton.x || y !== startButton.y || z !== startButton.z) return;
  const starter = source?.typeId === "minecraft:player" ? source : undefined;
  if (phase !== "idle") {
    starter?.sendMessage("§eA Gallery round is already on.");
    return;
  }
  if (needsReset) return;
  startRound(starter);
});

// ── Leaving a round ─────────────────────────

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  players.delete(playerId);
});

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
  if (deadEntity.typeId === "minecraft:player" && players.delete(deadEntity.id)) {
    tell(`§7${deadEntity.name} is out of the round.`);
  }
});

// ── Main loop ───────────────────────────────

function gates(player) {
  if (inWorldBox(player.location, hallGate)) {
    if (phase === "idle") {
      send(player, lockArrival, G.return_gate.facing_into_room);
    } else if (now() - (gateMessageAt.get(player.id) ?? -GATE_MESSAGE_TICKS) >= GATE_MESSAGE_TICKS) {
      gateMessageAt.set(player.id, now());
      player.sendMessage("§eA Gallery round is on. Try again when it's over.");
    }
  } else if (inWorldBox(player.location, returnGate)) {
    sendToHall(player);
  }
}

function perPlayer(player) {
  const inRoom = inWorldBox(player.location, room);
  if (!inRoom) {
    stripLoaners(player);
    return;
  }
  player.addEffect("resistance", 30, { amplifier: 4, showParticles: false });
  const entry = players.get(player.id);
  if (inWorldBox(player.location, playArea)) {
    if (phase === "idle") sendToHall(player); // e.g. logged in here after a round
    else if (!entry) send(player, lockArrival, G.return_gate.facing_into_room); // not in this round
    else if (inWorldBox(player.location, range)) send(player, deckArrivals[entry.spot], "+z");
  }
}

function everySecond() {
  if (phase === "walk_in") {
    const left = Math.max(0, Math.ceil((phaseEnds - now()) / 20));
    if (left === lastSecondShown) return;
    lastSecondShown = left;
    for (const { player } of participants()) {
      const through = inWorldBox(player.location, playArea) && !inWorldBox(player.location, gateway);
      player.onScreenDisplay.setActionBar(through ? "§eWaiting for everyone to come through..." : `§eWalk through the gate onto the deck §f${left}s`);
    }
  } else if (phase === "countdown") {
    const left = Math.ceil((phaseEnds - now()) / 20);
    if (left !== lastSecondShown && left > 0) {
      lastSecondShown = left;
      for (const { player } of participants()) {
        player.onScreenDisplay.setTitle(`§e${left}`, { fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 0 });
      }
    }
  } else if (phase === "round") {
    const left = Math.max(0, Math.ceil((phaseEnds - now()) / 20));
    if (left === lastSecondShown) return;
    lastSecondShown = left;
    drawClocks(left);
    const results = standings();
    writeSigns(results, "Scores");
    const leader = results[0];
    for (const s of results) {
      s.player.onScreenDisplay.setActionBar(`§eYour score §f${s.score}   §eLeader §f${leader.name} ${leader.score}   §e${left}s`);
    }
  }
}

let loops = 0;

runTicking(() => {
  if (needsReset) {
    if (!roomLoaded()) {
      for (const player of world.getAllPlayers()) if (player.dimension.id === TEMPLE_DIMENSION) gates(player);
      return;
    }
    resetRoom();
  }

  for (const player of world.getAllPlayers()) {
    if (!player.isValid() || player.dimension.id !== TEMPLE_DIMENSION) {
      if (player.isValid()) stripLoaners(player);
      continue;
    }
    try {
      gates(player);
      perPlayer(player);
    } catch (e) {
      console.warn(`[Gallery] check failed for ${player.name}: ${e}`);
    }
  }

  try {
    if (phase !== "idle" && participants().length === 0) {
      resetRoom();
      return;
    }
    if (++loops % 4 === 0 && roomLoaded()) {
      refillChests();
      rewaxIfDue();
      if (phase !== "idle") for (const { player } of participants()) topUpArrows(player);
    }
    if (phase === "walk_in") tendWalkIn();
    else if (phase === "countdown" && now() >= phaseEnds) beginShooting();
    else if (phase === "round") {
      if (now() >= phaseEnds) endRound();
      else tendTargets();
    } else if (phase === "results" && now() >= phaseEnds) closeRoom();
    everySecond();
  } catch (e) {
    console.warn(`[Gallery] round step failed: ${e}`);
  }
}, LOOP_TICKS);

// ── Operator commands ───────────────────────

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:gallery") return;
  const source = event.sourceEntity;
  const reply = (text) => (source?.typeId === "minecraft:player" ? source.sendMessage(text) : console.warn(text));
  const [word, arg] = event.message.trim().toLowerCase().split(/\s+/);

  if (word === "test" && (arg === "on" || arg === "off")) {
    world.setDynamicProperty(TEST_MODE, arg === "on" ? true : undefined);
    reply(`§6Gallery test mode: ${testMode() ? "on (1 player can start; no slivers)" : "off"}.`);
    return;
  }
  if (word === "signs") {
    if (!roomLoaded()) {
      reply("§eThe Gallery's chunks aren't loaded; stand near it and try again.");
      return;
    }
    unwaxSigns();
    reply(`§6The Gallery's score signs are unwaxed for ${UNWAX_TICKS / 20} seconds: apply glow ink now. They wax again after that.`);
    return;
  }
  if (word === "reset") {
    if (!roomLoaded()) {
      needsReset = true;
      reply("§eThe Gallery's chunks aren't loaded; it resets when someone is near.");
      return;
    }
    tell("§eThe Gallery round was stopped by an operator.");
    closeRoom();
    reply("§6The Gallery is reset.");
    return;
  }
  if (word && word !== "") {
    reply("§cUse: /scriptevent season:gallery [test on|off | signs | reset]");
    return;
  }
  const lines = [`§6The Gallery: ${phase}${needsReset ? " (waiting to reset)" : ""}. Test mode ${testMode() ? "on" : "off"}.`];
  for (const { entry } of participants()) lines.push(`§7 ${entry.name}: ${points(entry.score)}`);
  if (live.size) lines.push(`§7 ${live.size} targets up.`);
  reply(lines.join("\n"));
});
