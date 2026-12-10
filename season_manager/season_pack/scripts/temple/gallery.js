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
//  started. Both bow chests are filled (Infinity bows and stacks of
//  arrows, take what you like; refilled every second during the round),
//  everyone is teleported to the deck, and a 3-2-1 count runs.
//
//  Round, 90 s. Target blocks appear in random holes in the far wall,
//  one more than the number of players, each staying 2-6 s before moving
//  on. The first arrow to hit a live target scores 1 for its shooter and
//  the target moves on. Both wall clocks count down; the action bar shows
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
// ─────────────────────────────────────────────

const G = HOOKS.rooms.gallery;
const HALL_GATE = HOOKS.hall.gates.gallery;

const LOOP_TICKS = 5;
const COUNTDOWN_SECONDS = 3;
const TARGET_LIFE = [40, 120]; // ticks, 2-6 s
const MIN_PLAYERS = 2;
const SLIVER = "newhaven:wyatt_token_sliver";
export const LOANER_LORE = "§7Loaned by the Overseer";
const TEST_MODE = "season:gallery_test";
const GATE_MESSAGE_TICKS = 60;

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

const spots = G.target_spots.map(frameBlock);
const chests = G.bow_chests.map(frameBlock);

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

let phase = "idle"; // idle | countdown | round | results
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

function placeSigns() {
  const dimension = overworld();
  for (const board of boards) {
    const permutation = BlockPermutation.resolve("minecraft:darkoak_wall_sign", { facing_direction: board.facing });
    for (const spot of board.signs) dimension.getBlock(spot)?.setPermutation(permutation);
  }
}

function removeSigns() {
  const dimension = overworld();
  for (const board of boards) {
    for (const spot of board.signs) {
      const block = dimension.getBlock(spot);
      if (block?.typeId.includes("sign")) block.setType("minecraft:air");
    }
  }
}

let shownStandings = "";

function writeSigns(standings, title) {
  const lines = [];
  for (let i = 0; i < 6; i++) {
    const s = standings[i];
    lines.push(s ? `§l${ORDINAL(s.place)}§r\n${s.name}\n${s.score} pts` : i === 0 ? `§l${title}` : "");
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
      sign.setWaxed(true);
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

function removeTarget(spotKey) {
  const target = live.get(spotKey);
  live.delete(spotKey);
  if (!target) return;
  const block = overworld().getBlock(target.location);
  if (block?.typeId === G.target_block) block.setType("minecraft:air");
}

function clearTargets() {
  for (const spotKey of [...live.keys()]) removeTarget(spotKey);
  // Also any left from before a reload.
  const dimension = overworld();
  for (const spot of spots) {
    const block = dimension.getBlock(spot);
    if (block?.typeId === G.target_block) block.setType("minecraft:air");
  }
}

function tendTargets() {
  for (const [spotKey, target] of live) {
    if (now() >= target.expires) removeTarget(spotKey);
  }
  const wanted = Math.min(players.size + 1, spots.length);
  const dimension = overworld();
  while (live.size < wanted) {
    const free = spots.filter((s) => !live.has(key(s)));
    if (free.length === 0) return;
    const spot = free[Math.floor(Math.random() * free.length)];
    const block = dimension.getBlock(spot);
    if (!block) return;
    block.setType(G.target_block);
    live.set(key(spot), { location: spot, expires: now() + randomInt(...TARGET_LIFE) });
  }
}

world.afterEvents.projectileHitBlock.subscribe((event) => {
  if (phase !== "round") return;
  const block = event.getBlockHit()?.block;
  if (!block || block.dimension.id !== TEMPLE_DIMENSION) return;
  const spotKey = key(block.location);
  if (!live.has(spotKey)) return;
  const shooter = event.source;
  const entry = shooter && players.get(shooter.id);
  if (!entry) return;
  entry.score++;
  removeTarget(spotKey);
  try {
    event.projectile?.remove();
  } catch {
    // already gone
  }
  shooter.playSound?.("random.orb");
});

// ── Loaner items ────────────────────────────

function isLoaner(item) {
  return item ? item.getLore().includes(LOANER_LORE) : false;
}

let infinityWarned = false;

function loanerBow() {
  const bow = new ItemStack("minecraft:bow", 1);
  bow.setLore([LOANER_LORE]);
  try {
    const type = mc.EnchantmentTypes?.get("infinity") ?? mc.EnchantmentTypes?.get("minecraft:infinity");
    bow.getComponent("minecraft:enchantable").addEnchantment({ type, level: 1 });
  } catch (e) {
    if (!infinityWarned) console.warn(`[Gallery] couldn't put Infinity on the loaner bows (the chests still hold arrows): ${e}`);
    infinityWarned = true;
  }
  return bow;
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

// Both chests are kept full: bows and stacks of 64 arrows in alternate
// slots. Players take what they like; any slot found empty is filled
// again (every second while a round is on).
function refillChests() {
  const dimension = overworld();
  for (const c of chests) {
    const container = dimension.getBlock(c)?.getComponent("minecraft:inventory")?.container;
    if (!container) continue;
    for (let i = 0; i < container.size; i++) {
      if (container.getItem(i)) continue;
      container.setItem(i, i % 2 === 0 ? loanerBow() : loanerArrows(64));
    }
  }
}

function emptyChests() {
  const dimension = overworld();
  for (const c of chests) dimension.getBlock(c)?.getComponent("minecraft:inventory")?.container?.clearAll();
}

// ── Phases ──────────────────────────────────

function tell(text) {
  for (const { player } of participants()) player.sendMessage(text);
}

function startRound(starter) {
  const inLock = world.getAllPlayers().filter((p) => p.dimension.id === TEMPLE_DIMENSION && inWorldBox(p.location, lock));
  const needed = testMode() ? 1 : MIN_PLAYERS;
  if (inLock.length < needed) {
    starter?.sendMessage(`§eThe Gallery needs at least ${needed} players in the lock to start.`);
    return;
  }
  const chosen = inLock.slice(0, deckArrivals.length);
  players.clear();
  chosen.forEach((player, i) => players.set(player.id, { name: player.name, score: 0, spot: i }));
  for (const player of inLock.slice(deckArrivals.length)) player.sendMessage("§eThe Gallery is full this round (9 players).");

  clearTargets();
  refillChests();
  placeSigns();
  shownStandings = "";
  drawClocks(G.round_seconds);
  for (const { player, entry } of participants()) {
    send(player, deckArrivals[entry.spot], "+z");
    player.sendMessage("§6The Gallery: take bows and arrows from the chests. Hit the targets on the far wall; the first hit takes each one. 90 seconds.");
  }
  phase = "countdown";
  phaseEnds = now() + COUNTDOWN_SECONDS * 20;
  lastSecondShown = -1;
  if (testMode()) tell("§7(Test mode: no slivers this round.)");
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
  const lines = results.map((s) => `§e${ORDINAL(s.place)}§f ${s.name}: ${s.score} pts${pay ? `, ${n - s.place + 1} slivers` : ""}`);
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
  emptyChests();
  removeSigns();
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
    if (!entry || phase === "idle") sendToHall(player); // logged in here, or not in this round
    else if (inWorldBox(player.location, range)) send(player, deckArrivals[entry.spot], "+z");
  }
}

function everySecond() {
  if (phase === "countdown") {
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
    refillChests();
    drawClocks(left);
    const results = standings();
    writeSigns(results, "Scores");
    const leader = results[0];
    for (const s of results) {
      s.player.onScreenDisplay.setActionBar(`§eYour score §f${s.score}   §eLeader §f${leader.name} ${leader.score}   §e${left}s`);
    }
  }
}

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
    if (phase === "countdown" && now() >= phaseEnds) beginShooting();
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
    reply("§cUse: /scriptevent season:gallery [test on|off | reset]");
    return;
  }
  const lines = [`§6The Gallery: ${phase}${needsReset ? " (waiting to reset)" : ""}. Test mode ${testMode() ? "on" : "off"}.`];
  for (const { entry } of participants()) lines.push(`§7 ${entry.name}: ${entry.score} pts`);
  if (live.size) lines.push(`§7 ${live.size} targets up.`);
  reply(lines.join("\n"));
});
