import { world, system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBlock, frameStand, frameBox, inWorldBox } from "./zone.js";
import { overworld, now, playerById, send, ORDINAL, sliverText, giveSlivers, makeClocks } from "./rooms.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: THE FADING FLOOR (Poise, the magenta gate)
//  Room two of the temple's games. Rules from the fabricator's concept.md
//  and script-todo.md (decided with the user, 2026-12-12); every place is
//  a hook (hooks.js, build 29). The floor rules are the Mending event's
//  Room 4 (dungeon/room4.js), turned into a contest.
//
//  Gates. Stepping into the hall's magenta gate sends a player to the lock;
//  the lock's return gate sends them back. While a round is on, the hall
//  gate sends nobody.
//
//  Start. The button in the lock counts the players standing in the lock.
//  2 or more: a contest starts at once, last one standing wins. Exactly 1:
//  the presser is asked first (a solo round: slivers by how long they stay
//  up); only "Start solo" starts it. Nobody else joins once it has started.
//  The game gate's bars open and the players cross the bridge onto the
//  tiles; once they are all on the floor (or after 30 s, when anyone not
//  on it is out) the bridge goes, the bars close and a 3-2-1 count runs.
//
//  Round. Tiles flash red for a second, then vanish; the rate ramps up
//  until 80% of the floor is gone (about 20 s in). Vanished tiles grow back
//  after 10 s and others go, so the holes keep moving. Standing on one tile
//  for 2 s cracks it. After 60 s regrowth stops and the floor shrinks from
//  the edge, a ring every 5 s (sudden death), so it is all gone by about
//  2 minutes. Anyone below the floor (in the pool, no damage) is out;
//  steps lead from the pool to the viewing gallery, which never reaches the
//  floor again. Both wall clocks count the seconds survived (held at 99).
//  Players can't be hurt or knocked about in the room (Resistance V,
//  Weakness).
//
//  End and slivers (newhaven:wyatt_token_sliver; 9 craft into a Favor):
//    Solo: ends when the player falls. 30 s = 1, 60 s = 2, 90 s or more = 3.
//    Contest: ends when one player is left (they win) or nobody is. Places
//    go in reverse order of falling; players who fall in the same check
//    share the better place. With N players still in the round, place 1
//    earns N slivers down to 1 for last.
//  A contest that is down to one player before the floor starts fading is
//  played as a solo round. Results in a title and chat for 30 s, then
//  everyone in the room past the bars goes back to the hall and the room
//  resets (tiles, bridge, bars, clocks at 00). A player who logs out or
//  dies during the round is out and earns nothing.
//
//  Room state isn't saved: after a reload the room is reset as soon as its
//  chunks are loaded, and anyone found past the bars is sent to the hall.
//
//  Operator commands:
//    /scriptevent season:floor                status
//    /scriptevent season:floor test on|off    test mode: alone, the solo form also offers a test contest
//    /scriptevent season:floor reset          ends any round at once (no slivers) and resets the room
// ─────────────────────────────────────────────

const F = HOOKS.rooms.floor;
const HALL_GATE = HOOKS.hall.gates.floor;

const TICKS = 2;
const COUNTDOWN_SECONDS = 3;
const WALK_IN_SECONDS = 30; // to cross the bridge onto the floor
const GATE_MESSAGE_TICKS = 60;
const TEST_MODE = "season:floor_test";
const AIR = "minecraft:air";
const BARS = "minecraft:iron_bars";

// The floor (Room 4's numbers).
const WARN_TICKS = 20; // red for a second before vanishing
const START_RATE = 8; // random tiles per second at the start of the round
const PEAK_RATE = 50; // ... rising to this over RAMP_TICKS (capped by MAX_GONE)
const RAMP_TICKS = 300;
const REGROW_TICKS = 200; // a vanished tile grows back after 10 s
const STILL_TICKS = 40; // standing on one tile this long cracks it
const MAX_GONE = 0.8; // random collapse keeps the floor at most this far gone
const MAX_BURST = 10; // tiles at most per step
// Sudden death.
const SHRINK_AFTER_TICKS = 60 * 20; // regrowth stops; the outer ring goes
const RING_TICKS = 5 * 20; // then the next ring in, every 5 s
// Solo slivers: one per SOLO_STEP seconds survived, at most SOLO_MAX.
const SOLO_STEP = 30;
const SOLO_MAX = 3;

// ── Places (world) ──────────────────────────

const hallGate = frameBox(HALL_GATE.trigger);
const hallArrival = frameStand(HALL_GATE.arrival);
const returnGate = frameBox(F.return_gate.trigger);
const lockArrival = frameStand(F.return_gate.arrival);
const lock = frameBox(F.gather_zone);
const startButton = frameBlock(F.start_button);
const arena = frameBox(F.arena_box);
const tiles = F.tiles.map(frameBlock);
const bridge = F.bridge.map(frameBlock);
const bars = F.game_gate_bars.map(frameBlock);

function boxAround(blocks) {
  const pick = (axis, f) => f(...blocks.map((b) => b[axis]));
  return {
    min: { x: pick("x", Math.min), y: pick("y", Math.min), z: pick("z", Math.min) },
    max: { x: pick("x", Math.max), y: pick("y", Math.max), z: pick("z", Math.max) },
  };
}
const gateway = boxAround(bars);

const minOf = (points, i) => Math.min(...points.map((p) => p[i]));
const maxOf = (points, i) => Math.max(...points.map((p) => p[i]));

// Past the bars: the bridge, the floor, the pool and the viewing gallery.
const playArea = frameBox([
  [F.pool[0][0], F.pool[0][1] - 1, minOf(F.bridge, 2)],
  [F.pool[1][0], F.arena_box[1][1], F.viewing_gallery[1][2]],
]);
// The whole room: the return gate's alcove through the viewing gallery.
const room = frameBox([
  [F.pool[0][0], F.pool[0][1] - 1, F.return_gate.trigger[0][2]],
  [F.pool[1][0], F.gather_zone[1][1], F.viewing_gallery[1][2]],
]);
// Where a fallen player who somehow gets back onto the floor is put: the
// viewing gallery's middle, a block back from its glass.
const galleryStand = frameStand([
  Math.round((F.viewing_gallery[0][0] + F.viewing_gallery[1][0]) / 2),
  F.viewing_gallery[0][1],
  F.viewing_gallery[0][2] + 1,
]);

// Tile index by world x,z (one layer), and each tile's ring (0 = the edge).
const TILE_AT = new Map(tiles.map((t, i) => [`${t.x},${t.z}`, i]));
const RING = F.tiles.map(([x, , z]) =>
  Math.min(x - minOf(F.tiles, 0), maxOf(F.tiles, 0) - x, z - minOf(F.tiles, 2), maxOf(F.tiles, 2) - z)
);
const RINGS = Math.max(...RING) + 1;

const clocks = makeClocks(F.clocks, F.clock_font_3x5);

const sendToHall = (player) => send(player, hallArrival, HALL_GATE.facing_into_room);
const sendToLock = (player) => send(player, lockArrival, F.return_gate.facing_into_room);
const inTemple = (player) => player.isValid() && player.dimension.id === TEMPLE_DIMENSION;

// ── State ───────────────────────────────────

let phase = "idle"; // idle | walk_in | countdown | round | results
let phaseEnds = 0; // tick
let solo = false;
let testContest = false; // test mode: a contest played alone (it never turns solo)
let lastSecondShown = -1;
const players = new Map(); // id → { name, fellAt: tick | undefined, seconds, place }
let round; // { start, intact: Set, pending, regrowing, still: Map, budget, rings, suddenDeath }
let asking; // id of the player looking at the solo prompt
let needsReset = true;
const gateMessageAt = new Map(); // player id → tick

const testMode = () => world.getDynamicProperty(TEST_MODE) === true;
const roomLoaded = () => overworld().getBlock(startButton) !== undefined;

function participants() {
  const list = [];
  for (const [id, entry] of players) {
    const player = playerById(id);
    if (player?.isValid()) list.push({ player, entry });
  }
  return list;
}

const stillUp = () => participants().filter(({ entry }) => entry.fellAt === undefined);

function tell(text) {
  for (const { player } of participants()) player.sendMessage(text);
}

// ── Blocks ──────────────────────────────────

function swap(location, from, to) {
  try {
    const block = overworld().getBlock(location);
    if (block && block.typeId === from) block.setType(to);
  } catch {
    // chunk not loaded
  }
}

function setBridge(present) {
  for (const b of bridge) {
    if (present) swap(b, AIR, F.bridge_block);
    else swap(b, F.bridge_block, AIR);
  }
}

function setBars(open) {
  for (const b of bars) {
    if (open) swap(b, BARS, AIR);
    else swap(b, AIR, BARS);
  }
}

// Every missing or red tile back.
function refillFloor() {
  for (const t of tiles) {
    swap(t, AIR, F.tile_block);
    swap(t, F.warning_block, F.tile_block);
  }
}

// ── Starting ────────────────────────────────

function inLock() {
  return world.getAllPlayers().filter((p) => inTemple(p) && inWorldBox(p.location, lock));
}

async function askSolo(player) {
  asking = player.id;
  const form = new ActionFormData()
    .title("The Fading Floor: solo")
    .body(
      `You're the only one here, so this is you against the floor.\n\n` +
        `You earn slivers by how long you stay up: ${SOLO_STEP} s = 1, ${SOLO_STEP * 2} s = 2, ${SOLO_STEP * 3} s = 3 (the most).` +
        (testMode() ? "\n\n(Test mode: Contest (test) plays the contest rules by yourself.)" : "") +
        `\n\nStart?`
    )
    .button("Start solo");
  const offerContest = testMode(); // test mode: try the contest rules alone (rounds still pay)
  if (offerContest) form.button("Contest (test)");
  form.button("Not now");
  let response;
  try {
    response = await form.show(player);
  } catch {
    response = undefined; // left the game
  } finally {
    asking = undefined;
  }
  if (!response || response.canceled) return;
  const choice = response.selection === 0 ? "solo" : offerContest && response.selection === 1 ? "contest" : undefined;
  if (!choice) return;
  if (phase !== "idle" || needsReset || !player.isValid()) return;
  const here = inLock();
  if (here.length >= 2) begin(here, false);
  else if (here.length === 1 && here[0].id === player.id) {
    if (choice === "contest") player.sendMessage("§7(Test contest: the contest rules, played by yourself.)");
    begin(here, choice === "solo", choice === "contest");
  }
  else player.sendMessage("§eYou need to be standing in the lock to start.");
}

function pressStart(starter) {
  const here = inLock();
  if (here.length === 0) {
    starter?.sendMessage("§eStand in the lock to start a Fading Floor round.");
    return;
  }
  if (here.length >= 2) {
    begin(here, false);
    return;
  }
  const player = here[0];
  if (starter && starter.id !== player.id) {
    starter.sendMessage("§eStand in the lock to start a Fading Floor round.");
    return;
  }
  askSolo(player);
}

function begin(list, isSolo, isTestContest = false) {
  solo = isSolo;
  testContest = isTestContest;
  players.clear();
  for (const player of list) players.set(player.id, { name: player.name, fellAt: undefined, seconds: 0, place: 1 });
  round = undefined;
  refillFloor();
  setBridge(true);
  clocks.draw(0);
  setBars(true);
  const rules = "Tiles flash red, then fall; stand on one tile for 2 seconds and it falls too.";
  if (solo) {
    tell(`§dThe gate is open: cross the bridge onto the floor. It closes behind you. ${rules} Stay up: ${SOLO_STEP} s = 1 sliver, ${SOLO_STEP * 2} s = 2, ${SOLO_STEP * 3} s = 3.`);
  } else {
    tell(`§dThe gate is open: cross the bridge onto the floor. It closes behind you. ${rules} Last one standing wins.`);
  }
  phase = "walk_in";
  phaseEnds = now() + WALK_IN_SECONDS * 20;
  lastSecondShown = -1;
}

// A contest down to one player before the floor fades is played solo.
function checkSolo() {
  if (solo || testContest || players.size !== 1) return;
  solo = true;
  tell(`§dYou're the only one left, so this is a solo round: stay up ${SOLO_STEP} s for 1 sliver, ${SOLO_STEP * 2} s for 2, ${SOLO_STEP * 3} s for 3.`);
}

// Once everyone in the round is on the floor (or time is up, and whoever
// isn't is out), the bridge goes, the bars close and the count starts.
function tendWalkIn() {
  const list = participants();
  const onFloor = (p) => inWorldBox(p.location, arena);
  if (!list.every(({ player }) => onFloor(player)) && now() < phaseEnds) return;
  for (const { player } of list) {
    if (onFloor(player)) continue;
    players.delete(player.id);
    player.sendMessage("§eYou didn't get onto the floor in time, so you're out of this round.");
  }
  // Nobody left on the bridge, in the gateway or in the pool.
  for (const player of world.getAllPlayers()) {
    if (!inTemple(player) || players.has(player.id)) continue;
    if (inWorldBox(player.location, playArea) || inWorldBox(player.location, gateway)) sendToLock(player);
  }
  setBridge(false);
  setBars(false);
  if (players.size === 0) {
    resetRoom();
    return;
  }
  checkSolo();
  phase = "countdown";
  phaseEnds = now() + COUNTDOWN_SECONDS * 20;
  lastSecondShown = -1;
}

function beginRound() {
  checkSolo();
  phase = "round";
  round = {
    start: now(),
    intact: new Set(tiles.map((_, i) => i)),
    pending: [], // [{ i, at }] red, vanishing at `at`
    regrowing: [], // [{ i, at }] gone, back at `at`
    still: new Map(), // player id → { tile, since }
    budget: 0,
    rings: 0, // rings cracked so far in sudden death
    suddenDeath: false,
  };
  lastSecondShown = -1;
  clocks.draw(0);
  for (const { player } of participants()) {
    player.onScreenDisplay.setTitle("§dGo!", { fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 10 });
    player.playSound("note.harp");
  }
}

// ── The round ───────────────────────────────

// Starts tile i going: red now, gone after the warning.
function crack(i, tick) {
  if (!round.intact.delete(i)) return;
  swap(tiles[i], F.tile_block, F.warning_block);
  round.pending.push({ i, at: tick + WARN_TICKS });
}

function tileUnder(player) {
  return TILE_AT.get(`${Math.floor(player.location.x)},${Math.floor(player.location.z)}`);
}

const secondsSince = (tick) => Math.floor((tick - round.start) / 20);

function stepRound() {
  const tick = now();
  const elapsed = tick - round.start;

  // Sudden death: regrowth stops and the rings go, the edge first.
  if (!round.suddenDeath && elapsed >= SHRINK_AFTER_TICKS) {
    round.suddenDeath = true;
    round.regrowing = [];
    for (const { player } of participants()) {
      player.onScreenDisplay.setTitle("§cSudden death", { subtitle: "The floor shrinks from the edge", fadeInDuration: 5, stayDuration: 40, fadeOutDuration: 10 });
    }
  }
  if (round.suddenDeath) {
    const due = Math.min(RINGS, Math.floor((elapsed - SHRINK_AFTER_TICKS) / RING_TICKS) + 1);
    for (; round.rings < due; round.rings++) {
      RING.forEach((r, i) => {
        if (r === round.rings) crack(i, tick);
      });
    }
  }

  // Red tiles whose second is up vanish (and grow back later, before sudden death).
  round.pending = round.pending.filter(({ i, at }) => {
    if (at > tick) return true;
    swap(tiles[i], F.warning_block, AIR);
    if (!round.suddenDeath) round.regrowing.push({ i, at: tick + REGROW_TICKS });
    return false;
  });
  round.regrowing = round.regrowing.filter(({ i, at }) => {
    if (at > tick) return true;
    swap(tiles[i], AIR, F.tile_block);
    round.intact.add(i);
    return false;
  });

  // Falls: anyone not on the floor any more is out. Players who fall in the
  // same check share the better place.
  const fallers = stillUp().filter(({ player }) => !inWorldBox(player.location, arena));
  for (const { entry } of fallers) {
    entry.fellAt = tick;
    entry.seconds = secondsSince(tick);
  }
  if (fallers.length) {
    const up = stillUp().length;
    for (const { entry } of fallers) entry.place = up + 1;
    for (const { player, entry } of fallers) {
      player.playSound("note.bass");
      if (solo) continue;
      tell(`§7${entry.name} fell after ${entry.seconds} s: ${ORDINAL(entry.place)} place.`);
    }
  }

  const up = stillUp();
  if (solo || testContest ? up.length === 0 : up.length <= 1) {
    endRound();
    return;
  }

  // Standing still: the tile under a player who hasn't left it for
  // STILL_TICKS cracks.
  for (const { player } of up) {
    const tile = tileUnder(player);
    const seen = round.still.get(player.id);
    if (tile === undefined || !seen || seen.tile !== tile) {
      round.still.set(player.id, { tile, since: tick });
    } else if (tick - seen.since >= STILL_TICKS) {
      crack(tile, tick);
      seen.since = tick;
    }
  }

  // Random tiles go: ramping up to 80% gone, then held there while tiles
  // grow back (in sudden death nothing grows back, so only the rings and
  // standing still take tiles).
  const ramp = Math.min(1, elapsed / RAMP_TICKS);
  round.budget = Math.min(MAX_BURST, round.budget + (START_RATE + (PEAK_RATE - START_RATE) * ramp) * (TICKS / 20));
  const maxGone = Math.floor(tiles.length * MAX_GONE);
  while (round.budget >= 1 && tiles.length - round.intact.size < maxGone && round.intact.size > 0) {
    round.budget -= 1;
    const pool = [...round.intact];
    crack(pool[Math.floor(Math.random() * pool.length)], tick);
  }

  // Clocks and the action bar, once a second.
  const seconds = secondsSince(tick);
  if (seconds !== lastSecondShown) {
    lastSecondShown = seconds;
    clocks.draw(seconds);
    const everyone = participants();
    let text;
    if (solo) {
      const earned = Math.min(SOLO_MAX, Math.floor(seconds / SOLO_STEP));
      text = earned >= SOLO_MAX ? `§d${seconds}s   §f${sliverText(earned)}, the most` : `§d${seconds}s   §fnext sliver at ${(earned + 1) * SOLO_STEP}s`;
    } else {
      text = `§dStill up §f${up.length} of ${everyone.length}   §d${seconds}s`;
    }
    for (const { player } of everyone) player.onScreenDisplay.setActionBar(text);
  }
}

// Places at the end: reverse order of falling (still up = first); players
// who fell in the same check share the better place.
function standings() {
  const list = participants().map(({ player, entry }) => ({ player, entry, fell: entry.fellAt ?? Infinity }));
  for (const s of list) s.place = 1 + list.filter((o) => o.fell > s.fell).length;
  list.sort((a, b) => a.place - b.place || a.entry.name.localeCompare(b.entry.name));
  return list;
}

function endRound() {
  const tick = now();
  const results = standings();
  for (const s of results) if (s.entry.fellAt === undefined) s.entry.seconds = secondsSince(tick);
  round = undefined;
  if (solo) {
    const s = results[0];
    if (s) {
      const slivers = Math.min(SOLO_MAX, Math.floor(s.entry.seconds / SOLO_STEP));
      giveSlivers(s.player, slivers);
      const subtitle = slivers > 0 ? `+${sliverText(slivers)}` : `Stay up ${SOLO_STEP} s for a sliver`;
      s.player.onScreenDisplay.setTitle(`§dYou lasted ${s.entry.seconds} s`, { subtitle, fadeInDuration: 5, stayDuration: 100, fadeOutDuration: 20 });
      s.player.sendMessage(`§6The Fading Floor: you lasted ${s.entry.seconds} s${slivers > 0 ? `, ${sliverText(slivers)}` : ""}.`);
      clocks.draw(s.entry.seconds);
    }
  } else {
    const n = results.length;
    for (const s of results) {
      const slivers = n - s.place + 1;
      giveSlivers(s.player, slivers);
      s.player.onScreenDisplay.setTitle(s.place === 1 ? "§dYou win!" : `§d${ORDINAL(s.place)} place`, {
        subtitle: `${s.entry.seconds} s · +${sliverText(slivers)}`,
        fadeInDuration: 5,
        stayDuration: 100,
        fadeOutDuration: 20,
      });
    }
    const lines = results.map((s) => `§e${ORDINAL(s.place)}§f ${s.entry.name}: ${s.entry.seconds} s, ${sliverText(n - s.place + 1)}`);
    tell(`§6The Fading Floor, final standings:\n${lines.join("\n")}`);
  }
  phase = "results";
  phaseEnds = tick + F.results_seconds * 20;
}

// Back to the hall for everyone past the bars, then reset.
function closeRoom() {
  for (const player of world.getAllPlayers()) {
    if (inTemple(player) && inWorldBox(player.location, playArea)) sendToHall(player);
  }
  resetRoom();
}

function resetRoom() {
  players.clear();
  round = undefined;
  solo = false;
  testContest = false;
  // Nobody is left standing in the gateway when the bars come back.
  for (const player of world.getAllPlayers()) {
    if (inTemple(player) && inWorldBox(player.location, gateway)) sendToLock(player);
  }
  refillFloor();
  setBridge(true);
  setBars(false);
  clocks.forget();
  clocks.draw(0);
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
    starter?.sendMessage("§eA Fading Floor round is already on.");
    return;
  }
  if (asking) {
    if (starter && starter.id !== asking) starter.sendMessage("§eSomeone is choosing whether to play solo; wait a moment and press again.");
    return;
  }
  if (needsReset) return;
  pressStart(starter);
});

// ── Leaving a round ─────────────────────────

world.afterEvents.playerLeave.subscribe(({ playerId, playerName }) => {
  if (players.delete(playerId) && phase !== "results") tell(`§7${playerName} left, so they're out of the round.`);
});

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
  if (deadEntity.typeId === "minecraft:player" && players.delete(deadEntity.id) && phase !== "results") {
    tell(`§7${deadEntity.name} is out of the round.`);
  }
});

// ── Main loop ───────────────────────────────

function gates(player) {
  if (inWorldBox(player.location, hallGate)) {
    if (phase === "idle") {
      sendToLock(player);
    } else if (now() - (gateMessageAt.get(player.id) ?? -GATE_MESSAGE_TICKS) >= GATE_MESSAGE_TICKS) {
      gateMessageAt.set(player.id, now());
      player.sendMessage("§eA Fading Floor round is on. Try again when it's over.");
    }
  } else if (inWorldBox(player.location, returnGate)) {
    sendToHall(player);
  }
}

function perPlayer(player) {
  if (!inWorldBox(player.location, room)) return;
  player.addEffect("resistance", 30, { amplifier: 4, showParticles: false });
  if (!inWorldBox(player.location, playArea)) return;
  // No hitting: weakness this strong takes all the force out of a punch.
  player.addEffect("weakness", 30, { amplifier: 255, showParticles: false });
  const entry = players.get(player.id);
  if (phase === "idle") sendToHall(player); // e.g. logged in here after a round
  else if (!entry) sendToLock(player); // not in this round
  else if (phase === "round" && entry.fellAt !== undefined && inWorldBox(player.location, arena)) {
    send(player, galleryStand, "-z"); // fallen: no way back onto the floor
  }
}

function everySecond() {
  if (phase === "walk_in") {
    const left = Math.max(0, Math.ceil((phaseEnds - now()) / 20));
    if (left === lastSecondShown) return;
    lastSecondShown = left;
    for (const { player } of participants()) {
      const on = inWorldBox(player.location, arena);
      player.onScreenDisplay.setActionBar(on ? "§dWaiting for everyone to get onto the floor..." : `§dCross the bridge onto the floor §f${left}s`);
    }
  } else if (phase === "countdown") {
    const left = Math.ceil((phaseEnds - now()) / 20);
    if (left === lastSecondShown || left <= 0) return;
    lastSecondShown = left;
    clocks.draw(left);
    for (const { player } of participants()) {
      player.onScreenDisplay.setTitle(`§d${left}`, { fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 0 });
      player.playSound("note.pling");
    }
  }
}

runTicking(() => {
  if (needsReset) {
    if (!roomLoaded()) {
      for (const player of world.getAllPlayers()) if (inTemple(player)) gates(player);
      return;
    }
    resetRoom();
  }

  for (const player of world.getAllPlayers()) {
    if (!inTemple(player)) continue;
    try {
      gates(player);
      perPlayer(player);
    } catch (e) {
      console.warn(`[Fading Floor] check failed for ${player.name}: ${e}`);
    }
  }

  try {
    if (phase !== "idle" && participants().length === 0) {
      resetRoom();
      return;
    }
    if (phase === "walk_in") tendWalkIn();
    else if (phase === "countdown" && now() >= phaseEnds) beginRound();
    else if (phase === "round") stepRound();
    else if (phase === "results" && now() >= phaseEnds) closeRoom();
    everySecond();
  } catch (e) {
    console.warn(`[Fading Floor] round step failed: ${e}`);
  }
}, TICKS);

// ── Operator commands ───────────────────────

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:floor") return;
  const source = event.sourceEntity;
  const reply = (text) => (source?.typeId === "minecraft:player" ? source.sendMessage(text) : console.warn(text));
  const [word, arg] = event.message.trim().toLowerCase().split(/\s+/);

  if (word === "test" && (arg === "on" || arg === "off")) {
    world.setDynamicProperty(TEST_MODE, arg === "on" ? true : undefined);
    reply(`§6Fading Floor test mode: ${testMode() ? "on (alone, the solo form also offers a test contest)" : "off"}.`);
    return;
  }
  if (word === "reset") {
    if (!roomLoaded()) {
      needsReset = true;
      reply("§eThe Fading Floor's chunks aren't loaded; it resets when someone is near.");
      return;
    }
    tell("§eThe Fading Floor round was stopped by an operator.");
    closeRoom();
    reply("§6The Fading Floor is reset.");
    return;
  }
  if (word && word !== "") {
    reply("§cUse: /scriptevent season:floor [test on|off | reset]");
    return;
  }
  const lines = [`§6The Fading Floor: ${phase}${solo && phase !== "idle" ? " (solo)" : ""}${needsReset ? " (waiting to reset)" : ""}. Test mode ${testMode() ? "on" : "off"}.`];
  for (const { entry } of participants()) {
    lines.push(`§7 ${entry.name}: ${entry.fellAt === undefined ? "up" : `fell after ${entry.seconds} s`}`);
  }
  if (round) lines.push(`§7 ${round.intact.size} of ${tiles.length} tiles whole${round.suddenDeath ? `, sudden death (ring ${round.rings} of ${RINGS})` : ""}.`);
  reply(lines.join("\n"));
});
