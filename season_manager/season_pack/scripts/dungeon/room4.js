import { world, system, BlockPermutation } from "@minecraft/server";
import { runTicking } from "../ticking.js";
import { isOperator } from "./nether_rules.js";
import { LAYOUT } from "./layout.js";
import { P, NETHER_ID, origin, isEventOn, onRoomRestart } from "./run_state.js";
import { currentStage, isMember } from "./mending_rescue.js";
import { setGate } from "./gates.js";

// ─────────────────────────────────────────────
//  ROOM 4: GLASS FURNACE (collapsing floor)
//  An arena of light blue glass over a basement 3 blocks down. Once every
//  online non-operator party member is on the arena (and at least one
//  party member), the entrance bridge retracts, the entrance gate bars, and
//  a 3-2-1 countdown (on the wall timer) starts the round. Tiles flash red for a second, then
//  vanish — quickly, until 80% of the floor is gone about 20 seconds in —
//  then it stays at 80% gone: tiles grow back 10 seconds after vanishing
//  and others go in their place, so the holes keep moving.
//  Standing on one tile for 2 seconds makes it drop: keep moving. Anyone off the arena (fallen into the basement) is out for
//  the round.
//
//  Time left is shown in lit blocks on the north and south walls (two
//  digits either side of the middle lavafall). No on-screen text; a ping
//  for each countdown second and each of the last 5 seconds. When everyone
//  falls, the walls freeze on the time that was left, in red, so the group
//  can see how far they got; the next round's countdown clears it.
//
//  Win: at least one party member still on the arena when the round ends
//  (60 s). The floor refills, both bridges appear, both
//  gates open, and the room's exit (Airlock 4's back gate) opens.
//  Everyone falls: the floor refills, the entrance bridge returns and its
//  gate opens; the next round starts when everyone is back on the arena.
//
//  Shorter rounds: from the 10th lost round of a run on, each loss takes
//  2 seconds off the round (58 s after the 10th, 56 s after the 11th, ...),
//  down to 20 s. The count is saved with the world and starts again each
//  run (and on `jump 4`). Rounds lost to a script restart don't count.
//
//  Tile colour: the arena was built in orange glass, which was too close to
//  the red warning. The script uses light blue (TILE) and turns any orange
//  tile light blue when it refills the floor, so the dungeon didn't have to
//  be re-pasted. Only the arena's tile cells are touched; the orange glass
//  lavafalls on the walls stay as they are.
//
//  Cleared (floor full, entrance bridge and gate open, exit bridge gone and
//  its gate barred) when the run moves past Room 4 or ends.
// ─────────────────────────────────────────────

const R = LAYOUT.room4;
const STAGE = 4;
const TICKS = 2;
const COUNTDOWN_SECONDS = 3;
const WARN_TICKS = 20; // red for a second before vanishing
const START_RATE = 8; // random tiles per second at the start of the round
const PEAK_RATE = 50; // ... rising to this over RAMP_TICKS, then held (capped by MAX_GONE)
const RAMP_TICKS = 300; // 15 s ramp: 80% of the floor is gone by ~20 s
const REGROW_TICKS = 200; // a vanished tile grows back after 10 seconds
const STILL_TICKS = 40; // standing on one tile this long makes it drop
const MAX_GONE = 0.8; // random collapse keeps the floor at most this far gone (red counts as gone)
const MAX_BURST = 10; // tiles at most per step when regrown tiles free up room
const REFILL_PER_STEP = 30; // tiles restored per step while refilling (~2 s)

const SHRINK_AFTER_LOSSES = 9; // the 10th loss is the first to shorten the round
const SHRINK_SECONDS = 2; // per loss from then on
const MIN_ROUND_SECONDS = 20;

const TILE = "minecraft:light_blue_stained_glass";
const OLD_TILE = R.tile_block; // orange, as built: replaced on refill

const MODE = P + "room4_mode"; // "waiting" | "countdown" | "round" | "refill_won" | "refill_lost" | "won"
const RUN = P + "room4_run"; // run the room was last set up for
const LOSSES = P + "room4_losses"; // rounds lost this run

const perms = new Map();
const permOf = (name) => {
  if (!perms.has(name)) perms.set(name, BlockPermutation.resolve(name));
  return perms.get(name);
};
const AIR = "minecraft:air";
const BARS = "minecraft:iron_bars";

// Round state lives in memory; a restart mid-round counts as a lost round.
let round = undefined; // { startTick, endTick, intact: Set, pending, regrowing, still: Map, budget, announced }

// Tile index by its x,z (tiles are one layer), to find the tile under a player.
const TILE_AT = new Map(R.tiles.map((p, i) => [`${p[0]},${p[2]}`, i]));
let countdownStart = 0;
let floorChecked = false; // floor checked for old-colour tiles this script load

// ── Helpers ─────────────────────────────────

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

function swap(rel, from, to) {
  const block = blockAt(rel);
  if (block && block.typeId === from) block.setPermutation(permOf(to));
}

function inBox(player, box) {
  const o = origin();
  const x = Math.floor(player.location.x) - o.x;
  const y = Math.floor(player.location.y) - o.y;
  const z = Math.floor(player.location.z) - o.z;
  return x >= box[0] && y >= box[1] && z >= box[2] && x <= box[3] && y <= box[4] && z <= box[5];
}

const onArena = (player) => inBox(player, R.platform_box);
const mode = () => world.getDynamicProperty(MODE) ?? "waiting";
const setMode = (m) => world.setDynamicProperty(MODE, m);
const currentRun = () => world.getDynamicProperty(P + "run") ?? 0;
const losses = () => world.getDynamicProperty(LOSSES) ?? 0;

// The round's length after this run's losses so far.
function roundSeconds() {
  const cut = Math.max(0, losses() - SHRINK_AFTER_LOSSES) * SHRINK_SECONDS;
  return Math.max(MIN_ROUND_SECONDS, R.round_seconds - cut);
}

function sound(players, id) {
  for (const player of players) {
    try {
      player.playSound(id);
    } catch {
      // unknown sound: skip
    }
  }
}

// ── Wall timer ──────────────────────────────
// Two 3x5 block digits in the north and south wall panels either side of
// the middle lavafall. Lit pixels are shroomlight (red concrete for a lost
// round's frozen time); unlit ones get their original brick back.

const FONT = {
  0: ["111", "101", "101", "101", "111"],
  1: ["010", "110", "010", "010", "111"],
  2: ["111", "001", "111", "100", "111"],
  3: ["111", "001", "111", "001", "111"],
  4: ["101", "101", "111", "001", "001"],
  5: ["111", "100", "111", "001", "111"],
  6: ["111", "100", "111", "101", "111"],
  7: ["111", "001", "001", "001", "001"],
  8: ["111", "101", "111", "101", "111"],
  9: ["111", "101", "111", "001", "111"],
};
const BLANK = ["000", "000", "000", "000", "000"];
const PIXEL_LIT = "minecraft:shroomlight";
const PIXEL_FAILED = "minecraft:red_concrete"; // a lost round's frozen time
const PIXELS = new Set([PIXEL_LIT, PIXEL_FAILED]);

function paintDigit(grid, original, glyph, color) {
  grid.forEach((row, r) =>
    row.forEach((p, c) => {
      const brick = original[p.join(",")];
      const block = blockAt(p);
      if (!block) return;
      if (glyph[r][c] === "1") {
        if (block.typeId !== color && (block.typeId === brick || PIXELS.has(block.typeId))) block.setPermutation(permOf(color));
      } else if (PIXELS.has(block.typeId)) {
        block.setPermutation(permOf(brick));
      }
    })
  );
}

// Seconds 0-99 on both walls; undefined blanks them. `color` is the lit
// pixel block: shroomlight normally, red for a lost round.
function showTimer(seconds, color = PIXEL_LIT) {
  for (const wall of R.timer) {
    const tens = seconds === undefined || seconds < 10 ? BLANK : FONT[Math.floor(seconds / 10) % 10];
    const ones = seconds === undefined ? BLANK : FONT[seconds % 10];
    paintDigit(wall.tens, wall.original, tens, color);
    paintDigit(wall.ones, wall.original, ones, color);
  }
}

// Time left on the walls every second (no on-screen text); a ping for each
// of the last 5 seconds.
function announceTimeLeft(players) {
  const left = Math.ceil((round.endTick - system.currentTick) / 20);
  if (left === round.announced || left <= 0) return;
  round.announced = left;
  showTimer(left);
  if (left <= 5) sound(players, "note.pling");
}

// ── Bridges, gates, floor ───────────────────

function setBridge(blocks, present) {
  for (const p of blocks) {
    if (present) swap(p, AIR, R.bridge_block);
    else swap(p, R.bridge_block, AIR);
  }
}

function setBars(blocks, open) {
  for (const p of blocks) {
    if (open) swap(p, BARS, AIR);
    else swap(p, AIR, BARS);
  }
}

// Restores up to `limit` missing, red or old-colour tiles. Returns true
// once the whole floor is back.
function refill(limit) {
  let done = 0;
  for (const p of R.tiles) {
    const block = blockAt(p);
    if (!block || block.typeId === TILE) continue;
    if (block.typeId !== AIR && block.typeId !== R.warning_block && block.typeId !== OLD_TILE) continue;
    if (done >= limit) return false;
    block.setPermutation(permOf(TILE));
    done++;
  }
  return true;
}

// How the next group finds the room.
function resetRoom() {
  round = undefined;
  world.setDynamicProperty(LOSSES, undefined);
  showTimer(undefined);
  refill(Infinity);
  setBridge(R.entrance_bridge, true);
  setBars(R.entrance_gate, true);
  setBridge(R.exit_bridge, false);
  setBars(R.exit_gate, false);
  setMode("waiting");
}

// ── The round ───────────────────────────────

function startCountdown(members) {
  setBridge(R.entrance_bridge, false);
  setBars(R.entrance_gate, false);
  countdownStart = system.currentTick;
  setMode("countdown");
  showTimer(COUNTDOWN_SECONDS); // the wall counts 3-2-1, then shows the round time
  sound(members, "note.pling");
}

function startRound() {
  const seconds = roundSeconds();
  round = {
    startTick: system.currentTick,
    endTick: system.currentTick + seconds * 20,
    intact: new Set(R.tiles.map((_, i) => i)), // tiles that can still be picked
    pending: [], // [{ i, at }] red, vanishing at `at`
    regrowing: [], // [{ i, at }] gone, back at `at`
    still: new Map(), // player id -> { tile, since }
    announced: undefined, // last whole second announced
    budget: 0,
  };
  setMode("round");
}

// Starts tile i going: red now, gone after the warning.
function crack(i, now) {
  if (!round.intact.delete(i)) return;
  swap(R.tiles[i], TILE, R.warning_block);
  round.pending.push({ i, at: now + WARN_TICKS });
}

// The tile index a player is standing on, if any.
function tileUnder(player) {
  const o = origin();
  return TILE_AT.get(`${Math.floor(player.location.x) - o.x},${Math.floor(player.location.z) - o.z}`);
}

function stepRound(members) {
  const now = system.currentTick;

  // Tiles whose warning is over vanish, and start the clock to grow back.
  round.pending = round.pending.filter(({ i, at: when }) => {
    if (when > now) return true;
    swap(R.tiles[i], R.warning_block, AIR);
    round.regrowing.push({ i, at: now + REGROW_TICKS });
    return false;
  });
  // Vanished tiles grow back, so holes keep moving.
  round.regrowing = round.regrowing.filter(({ i, at: when }) => {
    if (when > now) return true;
    swap(R.tiles[i], AIR, TILE);
    round.intact.add(i);
    return false;
  });

  // Nobody left on the arena: round lost. The walls freeze on the time
  // that was left, in red, until the next round's countdown.
  if (!members.some(onArena)) {
    const left = Math.max(0, Math.ceil((round.endTick - now) / 20));
    round = undefined;
    world.setDynamicProperty(LOSSES, losses() + 1);
    showTimer(left, PIXEL_FAILED);
    setMode("refill_lost");
    sound(members, "note.bass");
    return;
  }
  announceTimeLeft(world.getDimension(NETHER_ID).getPlayers());

  // Time's up with someone still standing: won.
  if (now >= round.endTick) {
    round = undefined;
    showTimer(0);
    setMode("refill_won");
    sound(members, "random.levelup");
    return;
  }

  // Standing still: the tile under a player who hasn't moved off it for
  // STILL_TICKS cracks.
  for (const player of members.filter(onArena)) {
    const tile = tileUnder(player);
    const seen = round.still.get(player.id);
    if (tile === undefined || !seen || seen.tile !== tile) {
      round.still.set(player.id, { tile, since: now });
    } else if (now - seen.since >= STILL_TICKS) {
      crack(tile, now);
      seen.since = now;
    }
  }

  // Random tiles go: ramping up to ~80% gone in the first 20 seconds, then
  // held there — as tiles grow back, others go.
  const ramp = Math.min(1, (now - round.startTick) / RAMP_TICKS);
  round.budget = Math.min(MAX_BURST, round.budget + (START_RATE + (PEAK_RATE - START_RATE) * ramp) * (TICKS / 20));
  const maxGone = Math.floor(R.tiles.length * MAX_GONE);
  while (round.budget >= 1 && R.tiles.length - round.intact.size < maxGone && round.intact.size > 0) {
    round.budget -= 1;
    const pool = [...round.intact];
    crack(pool[Math.floor(Math.random() * pool.length)], now);
  }
}

// ── Main loop ───────────────────────────────

runTicking(() => {
  if (!origin()) return;
  const nether = world.getDimension(NETHER_ID);
  if (nether.getPlayers().length === 0) return; // chunks likely unloaded

  const active = isEventOn() && currentStage() === STAGE;
  if (!active) {
    // Run moved past Room 4, or ended: put the room back once.
    if (world.getDynamicProperty(RUN) !== undefined) {
      resetRoom();
      world.setDynamicProperty(RUN, undefined);
    }
    return;
  }
  // First check in Room 4 this run (or leftovers from an earlier one).
  if (world.getDynamicProperty(RUN) !== currentRun()) {
    resetRoom();
    world.setDynamicProperty(RUN, currentRun());
    return;
  }

  const members = nether.getPlayers().filter(isMember);
  switch (mode()) {
    case "waiting": {
      // Once per script load: an old-colour floor from before the change
      // (the room set up earlier this run) is turned light blue first, so
      // every tile can crack.
      if (!floorChecked) {
        floorChecked = refill(Infinity);
        return;
      }
      const everyone = members.filter((p) => !isOperator(p)).every(onArena);
      if (everyone && members.some(onArena)) startCountdown(members);
      return;
    }
    case "countdown": {
      const elapsed = Math.floor((system.currentTick - countdownStart) / 20);
      if (system.currentTick - countdownStart > (COUNTDOWN_SECONDS + 5) * 20) {
        setMode("refill_lost"); // countdown lost to a restart
        return;
      }
      if ((system.currentTick - countdownStart) % 20 < TICKS && elapsed > 0) {
        const left = COUNTDOWN_SECONDS - elapsed;
        showTimer(left > 0 ? left : roundSeconds());
        sound(members, left > 0 ? "note.pling" : "note.harp");
        if (left <= 0) startRound();
      }
      return;
    }
    case "round": {
      if (!round) {
        setMode("refill_lost"); // round lost to a restart
        return;
      }
      stepRound(members);
      return;
    }
    case "refill_lost": {
      if (!refill(REFILL_PER_STEP)) return;
      setBridge(R.entrance_bridge, true);
      setBars(R.entrance_gate, true);
      setMode("waiting");
      return;
    }
    case "refill_won": {
      if (!refill(REFILL_PER_STEP)) return;
      setBridge(R.entrance_bridge, true);
      setBars(R.entrance_gate, true);
      setBridge(R.exit_bridge, true);
      setBars(R.exit_gate, true);
      setGate(STAGE, "back", true);
      showTimer(undefined);
      setMode("won");
      return;
    }
    default:
      return; // won: nothing more to do
  }
}, TICKS);

// `jump 4`: start over. Marked as set up for no run, so the next check
// puts the room back and sets it up fresh.
onRoomRestart(STAGE, () => world.setDynamicProperty(RUN, -1));
