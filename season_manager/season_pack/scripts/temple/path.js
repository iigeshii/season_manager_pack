import { world, system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBlock, frameStand, frameBox, frameDirection, inWorldBox } from "./zone.js";
import { overworld, now, playerById, send, ORDINAL, fragmentText, giveFragments, paidText, placeFragments, showReturnCountdown } from "./rooms.js";
import { announceEntries } from "./entries.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: THE UNSEEN PATH (Courage, the light blue gate)
//  Room four of the temple's games. Rules from the fabricator's concept.md
//  and script-todo.md (decided with the user, 2026-12-23); every place is a
//  hook (hooks.js, build 36). The room spans both south quarters and is
//  turned, so nothing here assumes an axis: the course's rows run along
//  run_direction.
//
//  Gates. Stepping into the hall's light blue gate sends a player to the
//  lock; the lock's return gate sends them back. While a round is on, the
//  hall gate sends nobody.
//
//  Start. The button in the lock counts the players standing in the lock.
//  2 or more: a contest starts at once. Exactly 1: a solo form first (in
//  test mode it also offers Contest (test): the contest rules alone). The
//  bars open and the players walk onto the start landing; once all are there
//  (or after 30 s, when anyone not there is out) the bars close and a 3-2-1
//  count runs. Nobody may be on the course before "Go".
//
//  The course. One shared course of single-block tiles, 17 across and 45
//  rows long, every tile the same (clear glass, build 41). Each round the pack
//  lays a new hidden network of safe tiles: 3 complete routes from the
//  first row to the last, each winding (forward and sideways runs in
//  turn, never back; forward at least 5 tiles, sideways at least 3; never
//  crossing or touching: at least a tile apart, diagonals too);
//  every other tile is a trap. No dead ends (user): every safe tile
//  is on a way through, so every lit trail leads to the finish. Steps
//  are judged by the tile under a player's centre (the first row's safe
//  tiles are lit at "Go": lightFirstRow):
//    - safe: it lights up in its route's colour (ochre, verdant or
//      pearlescent froglight) and stays
//      lit for the round, for everyone, so anyone can retrace a trail;
//    - a trap: it drops at once and stays a hole for the round, and the
//      player falls through it into the water.
//  Hints: at "Go" the first row's safe tiles and HINTS_PER_ROUTE random
//  safe tiles of each route in each section (between the start and the
//  markers) light up.
//
//  Checkpoints at rows 15 and 30 (CHECKPOINT_ROWS): the first time anyone
//  gets that far, that row and the one before turn solid all across (a
//  sea lantern marker, two rows deep),
//  ladders go up to its two ends and the next row's safe tiles light, so
//  from then on everyone can climb out there and go on from the marker.
//
//  The faller is put into the hole as it opens (so nobody is left hanging on
//  the next tile's edge) and drops into the water, then swims back and
//  climbs out by the ladders at the start end (user, build 37). The ladders'
//  top blocks sit in the first row: they're not tiles.
//
//  Crossing counts only from a safe tile in the last row: a player who jumps
//  onto the finish landing from further back goes into the water under the
//  last row, like a fall (user: nobody can jump to the end).
//
//  Contest (user). No time limit: first to the finish wins, and the round
//  runs on after the first finisher; places by finish order (players
//  crossing in the same check share a place). When only one player is left
//  on the course, every safe tile lights up (user: "let the full path
//  show") and they walk it to finish last; if they haven't crossed
//  LAST_ONE_SECONDS later the round ends anyway. 1st earns 3 fragments, 2nd
//  2, everyone else 1 (placeFragments).
//
//  Solo. Against the clock (SOLO_SECONDS). Crossing earns 3 fragments; time
//  running out, by the furthest row reached: 2 past two thirds of the
//  course, 1 past one third, otherwise nothing.
//
//  Time is on the action bar (the room has no clocks). At the end every
//  safe tile lights up, so everyone sees all the ways through (user).
//  Results show in a title and chat for 30 s, then everyone past the bars goes back to the
//  hall and the room resets: every tile back to clear glass (holes
//  filled, lit tiles back), the bars shut. A player who logs out or dies
//  during the round is out and earns nothing.
//
//  Room state isn't saved: after a reload every tile is put back (a few
//  hundred a tick) before the button works, and anyone found past the bars
//  is sent to the hall.
//
//  Operator commands:
//    /scriptevent season:path                  status
//    /scriptevent season:path test on|off      test mode: alone, the solo form also offers a test contest
//    /scriptevent season:path reset            ends any round at once (no fragments) and resets the room
//    /scriptevent season:path show             lights every safe tile of the current round (to check the routes)
// ─────────────────────────────────────────────

const R = HOOKS.rooms.path;
const HALL_GATE = HOOKS.hall.gates.path;

const TICKS = 1; // every tick: a sprinting player crosses a tile in about 4
const COUNTDOWN_SECONDS = 3;
const WALK_IN_SECONDS = 30;
const RESULTS_SECONDS = R.results_seconds ?? 30; // a hook from build 37
const GATE_MESSAGE_TICKS = 60;
const TEST_MODE = "season:path_test";
const AIR = "minecraft:air";
const BARS = "minecraft:iron_bars";
const RESTORE_PER_TICK = 300; // tiles put back per tick at a reset

const SOLO_SECONDS = 180; // script-todo.md: about 3 minutes
const LAST_ONE_SECONDS = 60; // contest: the last player's time to cross once the whole path is lit
const SOLO_FINISH = 3;

// The hidden routes. Runs are in tiles, shortest and longest.
const ROUTES = [3, 3]; // complete routes, fewest and most (user, 2026-12-29: always 3)
const FEWEST_ROUTES = 2; // a round whose routes can't all be fitted drops one at a time, to this many
// Runs alternate: forward, then sideways, then forward again. No back runs,
// and every run is at least its shortest (user, 2026-12-29: "so many
// drop-offs", so fewer turns to guess): a forward run stops short only at
// the last row. Past its shortest a run may end early, at a wall or where
// it would come too near another route. Routes never cross or touch: at
// least one tile apart, diagonals too (user, 2026-12-29).
const FORWARD_RUN = [5, 8]; // user: longer forward runs (was 3-6)
const SIDEWAYS_RUN = [3, 6];
const LONGEST_FORWARD = 12; // a route with no room to turn may run on forward, to this many tiles in a row
const NETWORK_TRIES = 200; // whole networks tried before the straight-line fallback

// ── Places (world) ──────────────────────────

const hallGate = frameBox(HALL_GATE.trigger);
const hallArrival = frameStand(HALL_GATE.arrival);
const returnGate = frameBox(R.return_gate.trigger);
const lockArrival = frameStand(R.return_gate.arrival);
const lock = frameBox(R.gather_zone);
const startButton = frameBlock(R.start_button);
const startZone = frameBox(R.start_zone);
const finishZone = frameBox(R.finish_zone);
const hall = frameBox(R.hall);
const pit = frameBox(R.pit);
const bars = R.game_gate_bars.map(frameBlock);

function boxAround(blocks) {
  const pick = (axis, f) => f(...blocks.map((b) => b[axis]));
  return {
    min: { x: pick("x", Math.min), y: pick("y", Math.min), z: pick("z", Math.min) },
    max: { x: pick("x", Math.max), y: pick("y", Math.max), z: pick("z", Math.max) },
  };
}
const gateway = boxAround(bars);
const room = boxAround(
  [R.return_gate.trigger, R.gather_zone, R.hall, R.pit].flatMap((box) => {
    const { min, max } = frameBox(box);
    return [min, max];
  })
);

const RUN = frameDirection(R.run_direction); // the world step from the start towards the finish

// The course: ROWS x COLS tiles, row 0 next to the start landing. CELLS[i]
// is the world block of tile i = row * COLS + col.
const { ROWS, COLS, CELLS, CELL_AT, TILE_Y } = (() => {
  const [[x0, y, z0], [x1, , z1]] = R.course;
  const alongX = R.run_direction.endsWith("x");
  const sign = R.run_direction.startsWith("+") ? 1 : -1;
  const [a0, a1] = alongX ? [x0, x1] : [z0, z1]; // along the run
  const [b0, b1] = alongX ? [z0, z1] : [x0, x1]; // across
  const rows = Math.abs(a1 - a0) + 1;
  const cols = Math.abs(b1 - b0) + 1;
  const first = sign > 0 ? Math.min(a0, a1) : Math.max(a0, a1);
  const left = Math.min(b0, b1);
  const cells = [];
  const at = new Map();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = first + sign * r;
      const b = left + c;
      const block = frameBlock(alongX ? [a, y, b] : [b, y, a]);
      at.set(`${block.x},${block.z}`, cells.length);
      cells.push(block);
    }
  }
  return { ROWS: rows, COLS: cols, CELLS: cells, CELL_AT: at, TILE_Y: cells[0].y };
})();
const rowOf = (i) => Math.floor(i / COLS);
// The ladders' top blocks, in the first row: not tiles (no route uses them,
// stepping there does nothing, a reset leaves them alone).
const NOT_TILES = new Set(
  R.ladders
    .map(frameBlock)
    .filter((b) => b.y === TILE_Y)
    .map((b) => CELL_AT.get(`${b.x},${b.z}`))
    .filter((i) => i !== undefined)
);
for (const i of NOT_TILES) CELL_AT.delete(`${CELLS[i].x},${CELLS[i].z}`);
const TILES = CELLS.map((_, i) => i).filter((i) => !NOT_TILES.has(i));
const TILE = R.tile_block.split("[")[0];
const GOOD = R.tile_good.split("[")[0];
// Each route lights in its own colour (user, 2026-12-29): the first in the
// hook's tile_good, the others in the other froglights.
const ROUTE_LIGHTS = [GOOD, ...["minecraft:verdant_froglight", "minecraft:pearlescent_froglight", "minecraft:ochre_froglight"].filter((b) => b !== GOOD)];

// Checkpoints (user, 2026-12-29): the rows the solo marks pay at (15 and
// 30). The first time anyone stands past one, that row and the one before
// it turn solid all across (MARKER: two rows deep, a good place to step),
// ladders like the start's go up to the checkpoint row's two ends, and the next
// row's safe tiles light up: from then on anyone in the water can climb out
// there and carry on from the marker.
const CHECKPOINT_ROWS = [Math.ceil(ROWS / 3) - 1, Math.ceil((ROWS * 2) / 3) - 1]; // 0-based: rows 15 and 30 as shown
const MARKER = "minecraft:sea_lantern";
// Hints (user, 2026-12-29): at "Go" a few random safe tiles of each route
// in each section (start to the first marker, between the markers, the last
// marker to the end) light up. Not in rows that light anyway (the first,
// the markers' and the row after each marker).
const HINTS_PER_ROUTE = 2; // per route, per section
const waterBox = frameBox(R.water);
// The start ladders' blocks, each with its column, so a checkpoint's
// ladders are the same blocks moved up the course to the checkpoint row.
const START_LADDERS = R.ladders
  .map(frameBlock)
  .map((at) => ({ at, cell: CELLS.findIndex((b) => b.x === at.x && b.z === at.z) }))
  .filter(({ cell }) => cell >= 0)
  .map(({ at, cell }) => ({ at, col: cell % COLS }));
const checkpointLadder = (row, { at, col }) => {
  const cell = CELLS[row * COLS + col];
  return { x: cell.x, y: at.y, z: cell.z };
};
// The ladder blocks under the tiles (the top ones are tiles of the row, put
// back with it). A reset puts these back as water or air; they're queued
// with the tiles, numbered after them.
const PIT_SPOTS = CHECKPOINT_ROWS.flatMap((row) =>
  START_LADDERS.filter(({ at }) => at.y < TILE_Y).map((l) => {
    const at = checkpointLadder(row, l);
    return { at, type: inWorldBox(at, waterBox) ? "minecraft:water" : "minecraft:air" };
  })
);
const PIT_IDS = PIT_SPOTS.map((_, k) => CELLS.length + k);

// Spots two blocks back from a line, every third block across.
function spotsBy(line, steps) {
  const { min, max } = frameBox(line);
  const spots = [];
  for (let x = min.x; x <= max.x; x++) {
    for (let z = min.z; z <= max.z; z++) spots.push({ x: x + steps * RUN.x + 0.5, y: min.y + 1, z: z + steps * RUN.z + 0.5 });
  }
  return spots.filter((_, i) => i % 3 === 1);
}
const START_SPOTS = spotsBy(R.start_line, -2);
const FINISH_SPOTS = spotsBy(R.finish_line, 2);
const pickSpot = (spots, i) => spots[(i ?? Math.floor(Math.random() * spots.length)) % spots.length];

const sendToHall = (player) => send(player, hallArrival, HALL_GATE.facing_into_room);
const sendToLock = (player) => send(player, lockArrival, R.return_gate.facing_into_room);
const sendToStart = (player, i) => send(player, pickSpot(START_SPOTS, i), R.run_direction);
const sendToFinish = (player, i) => send(player, pickSpot(FINISH_SPOTS, i), R.run_direction);
const inTemple = (player) => player.isValid() && player.dimension.id === TEMPLE_DIMENSION;

// ── State ───────────────────────────────────

let phase = "idle"; // idle | walk_in | countdown | round | results
let phaseEnds = 0; // tick
let solo = false;
let testContest = false; // test mode: a contest played alone (it never turns solo)
let lastSecondShown = -1;
const players = new Map(); // id → { name, slot, finishedAt, best, falls, place }
let round; // { start, finishers }
let asking; // id of the player looking at the solo prompt
let needsReset = true;
const gateMessageAt = new Map();

let safe = new Set(); // tile indices that hold, this round
let lightOf = new Map(); // safe tile → the block it lights up as
const lit = new Set(); // safe tiles stepped on
const holes = new Set(); // traps stepped on
const marked = new Set(); // checkpoint rows reached this round
const markedCells = new Set(); // tiles turned into the marker
let restoreQueue = []; // tile indices still to put back
let restoreAll = true; // after a reload: every tile

const testMode = () => world.getDynamicProperty(TEST_MODE) === true;
const roomLoaded = () => {
  try {
    return overworld().getBlock(startButton) !== undefined && overworld().getBlock(CELLS[CELLS.length - 1]) !== undefined;
  } catch {
    return false;
  }
};

function participants() {
  const list = [];
  for (const [id, entry] of players) {
    const player = playerById(id);
    if (player?.isValid()) list.push({ player, entry });
  }
  return list;
}

function tell(text) {
  for (const { player } of participants()) player.sendMessage(text);
}

// ── Blocks ──────────────────────────────────

let lastBlockError = ""; // why the last setBlock failed (status shows it)

function setBlock(location, type) {
  try {
    const block = overworld().getBlock(location);
    if (!block) {
      lastBlockError = `no block at ${location.x} ${location.y} ${location.z} (chunk not loaded)`;
      return false;
    }
    if (block.typeId !== type) block.setType(type);
    return true;
  } catch (e) {
    lastBlockError = `${location.x} ${location.y} ${location.z}: ${e}`;
    return false;
  }
}

function setBars(open) {
  for (const b of bars) {
    try {
      const block = overworld().getBlock(b);
      if (!block) continue;
      if (open && block.typeId === BARS) block.setType(AIR);
      else if (!open && block.typeId === AIR) block.setType(BARS);
    } catch {
      // chunk not loaded
    }
  }
}

// Tries up to RESTORE_PER_TICK tiles a tick. A tile that can't be set
// (its chunk isn't running) goes to the back of the queue, so one stuck
// tile never holds up the rest; restoreStuck counts the ticks in a row
// that put nothing back.
let restoreStuck = 0;
function tendRestore() {
  const tries = Math.min(RESTORE_PER_TICK, restoreQueue.length);
  const failed = [];
  for (let n = 0; n < tries; n++) {
    const i = restoreQueue.pop();
    const ok = i < CELLS.length ? setBlock(CELLS[i], TILE) : setBlock(PIT_SPOTS[i - CELLS.length].at, PIT_SPOTS[i - CELLS.length].type);
    if (!ok) failed.push(i);
  }
  restoreQueue.unshift(...failed);
  restoreStuck = failed.length === tries ? restoreStuck + 1 : 0;
  if (restoreStuck === 100) console.warn(`[Unseen Path] ${restoreQueue.length} tiles can't be reset: ${lastBlockError}`);
}

// ── The hidden routes ───────────────────────

const randInt = ([lo, hi]) => lo + Math.floor(Math.random() * (hi - lo + 1));
const id = (r, c) => r * COLS + c;
const STEPS = { forward: [1, 0], back: [-1, 0], left: [0, -1], right: [0, 1] };

const runLength = (dir) => randInt(dir === "forward" ? FORWARD_RUN : SIDEWAYS_RUN);

// No tile of another route within one tile, diagonals included.
const NEAR = [-1, 0, 1].flatMap((dr) => [-1, 0, 1].map((dc) => [dr, dc]));
const clearOfOthers = (r, c) =>
  NEAR.every(([dr, dc]) => {
    const tr = r + dr;
    const tc = c + dc;
    return tr < 0 || tr >= ROWS || tc < 0 || tc >= COLS || !safe.has(id(tr, tc));
  });

// One winding route from row 0 to the last row: forward and sideways runs
// in turn, each at least its shortest, at least a tile from the routes
// already laid. It never touches itself except step to step, so it can't
// shortcut its own bends. Undefined if it can't be laid.
function walkRoute() {
  const starts = [];
  for (let c = 0; c < COLS; c++) if (!NOT_TILES.has(id(0, c)) && clearOfOthers(0, c)) starts.push(c);
  if (!starts.length) return undefined;
  for (let attempt = 0; attempt < 20; attempt++) {
    let r = 0;
    let c = starts[Math.floor(Math.random() * starts.length)];
    const own = new Set([id(r, c)]);
    const cells = [id(r, c)];
    const fits = (nr, nc) => {
      if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || own.has(id(nr, nc)) || NOT_TILES.has(id(nr, nc))) return false;
      if (!clearOfOthers(nr, nc)) return false;
      let touching = 0;
      for (const [dr, dc] of Object.values(STEPS)) {
        const tr = nr + dr;
        const tc = nc + dc;
        if (tr >= 0 && tr < ROWS && tc >= 0 && tc < COLS && own.has(id(tr, tc))) touching++;
      }
      return touching === 1; // only the tile it steps from
    };
    // Whether n steps in d fit from here, one after another.
    const runFits = (d, n) => {
      const [dr, dc] = STEPS[d];
      const added = [];
      let ok = true;
      for (let k = 1; k <= n && ok; k++) {
        ok = fits(r + dr * k, c + dc * k);
        if (ok) {
          own.add(id(r + dr * k, c + dc * k));
          added.push(id(r + dr * k, c + dc * k));
        }
      }
      for (const i of added) own.delete(i);
      return ok;
    };
    const shortest = (d) => (d === "forward" ? Math.min(FORWARD_RUN[0], ROWS - 1 - r) : SIDEWAYS_RUN[0]);
    let dir = "forward";
    let left = runLength(dir);
    let straight = 0; // tiles forward in a row
    let stuck = !runFits(dir, shortest(dir));
    while (r < ROWS - 1 && !stuck) {
      const [dr, dc] = STEPS[dir];
      // (Within a run's shortest the next step always fits: runFits checked it.)
      if (left > 0 && fits(r + dr, c + dc)) {
        r += dr;
        c += dc;
        own.add(id(r, c));
        cells.push(id(r, c));
        left--;
        straight = dir === "forward" ? straight + 1 : 0;
        continue;
      }
      // The run ends: after forward, left or right (whichever fits its
      // shortest, picked at random if both do; with no room for either, on
      // forward, up to LONGEST_FORWARD in a row); after sideways, forward.
      const sideways = Math.random() < 0.5 ? ["left", "right"] : ["right", "left"];
      const d = dir === "forward" ? sideways.find((n) => runFits(n, shortest(n))) : runFits("forward", shortest("forward")) ? "forward" : undefined;
      if (d) {
        dir = d;
        left = runLength(d);
      } else if (dir === "forward" && straight < LONGEST_FORWARD && runFits("forward", 1)) {
        left = Math.min(runLength("forward"), LONGEST_FORWARD - straight);
      } else stuck = true;
    }
    if (!stuck) return cells;
  }
  return undefined;
}

// The round's network: every route laid, or the whole network tried again;
// if none fits, one route fewer (never under FEWEST_ROUTES).
function layRoutes() {
  let count = randInt(ROUTES);
  for (; count >= FEWEST_ROUTES; count--) {
    for (let attempt = 0; attempt < NETWORK_TRIES; attempt++) {
      safe = new Set();
      lightOf = new Map();
      let k = 0;
      for (; k < count; k++) {
        const cells = walkRoute();
        if (!cells) break;
        for (const i of cells) {
          safe.add(i);
          lightOf.set(i, ROUTE_LIGHTS[k % ROUTE_LIGHTS.length]);
        }
      }
      if (k === count) return count;
    }
  }
  count = FEWEST_ROUTES;
  // Should never happen: straight lines, spread out, so a round can always be won.
  console.warn("[Unseen Path] no winding network fitted; straight routes this round.");
  safe = new Set();
  lightOf = new Map();
  for (let k = 0; k < count; k++) {
    let c = Math.round(((k + 1) * COLS) / (count + 1)) - 1;
    while (NOT_TILES.has(id(0, c))) c++;
    for (let r = 0; r < ROWS; r++) {
      safe.add(id(r, c));
      lightOf.set(id(r, c), ROUTE_LIGHTS[k % ROUTE_LIGHTS.length]);
    }
  }
  return count;
}

// ── Starting ────────────────────────────────

function inLock() {
  return world.getAllPlayers().filter((p) => inTemple(p) && inWorldBox(p.location, lock));
}

const marks = () => [Math.ceil(ROWS / 3), Math.ceil((ROWS * 2) / 3)];
// One line at the start (user, 2026-12-23: "way too much verbiage on the start. limit it to one line").
const SOLO_LINE = () => `Cross in ${SOLO_SECONDS / 60} min for ${fragmentText(SOLO_FINISH)} (rows ${marks()[0]} and ${marks()[1]} pay 1 and 2). Safe tiles light up and stay lit.`;
const CONTEST_LINE = "Find the safe tiles: they light up and stay lit. First across wins.";

async function askSolo(player) {
  asking = player.id;
  const form = new ActionFormData()
    .title("The Unseen Path: solo")
    .body(SOLO_LINE())
    .button("Start solo");
  const offerContest = testMode();
  if (offerContest) form.button("Contest (test)");
  form.button("Not now");
  let response;
  try {
    response = await form.show(player);
  } catch {
    response = undefined;
  } finally {
    asking = undefined;
  }
  if (!response || response.canceled) return;
  const choice = response.selection === 0 ? "solo" : offerContest && response.selection === 1 ? "contest" : undefined;
  if (!choice) return;
  if (phase !== "idle" || needsReset || restoreQueue.length || !player.isValid()) return;
  const here = inLock();
  if (here.length >= 2) begin(here, false);
  else if (here.length === 1 && here[0].id === player.id) {
    if (choice === "contest") player.sendMessage("§7(Test contest: the contest rules, played by yourself.)");
    begin(here, choice === "solo", choice === "contest");
  } else player.sendMessage("§eYou need to be standing in the lock to start.");
}

function pressStart(starter) {
  const here = inLock();
  if (here.length === 0) {
    starter?.sendMessage("§eStand in the lock to start an Unseen Path round.");
    return;
  }
  if (here.length >= 2) {
    begin(here, false);
    return;
  }
  const player = here[0];
  if (starter && starter.id !== player.id) {
    starter.sendMessage("§eStand in the lock to start an Unseen Path round.");
    return;
  }
  askSolo(player);
}

function begin(list, isSolo, isTestContest = false) {
  announceEntries(list);
  solo = isSolo;
  testContest = isTestContest;
  players.clear();
  list.forEach((player, i) => players.set(player.id, { name: player.name, slot: i, finishedAt: undefined, best: -1, lastRow: -1, falls: 0, place: 1 }));
  round = undefined;
  setBars(true);
  tell(`§b${solo ? SOLO_LINE() : CONTEST_LINE}`);
  phase = "walk_in";
  phaseEnds = now() + WALK_IN_SECONDS * 20;
  lastSecondShown = -1;
}

function checkSolo() {
  if (solo || testContest || players.size !== 1) return;
  solo = true;
  tell(`§bSolo now: ${SOLO_LINE()}`);
}

function tendWalkIn() {
  const list = participants();
  const atStart = (p) => inWorldBox(p.location, startZone);
  if (!list.every(({ player }) => atStart(player)) && now() < phaseEnds) return;
  for (const { player } of list) {
    if (atStart(player)) continue;
    players.delete(player.id);
    player.sendMessage("§eYou didn't get to the start in time, so you're out of this round.");
  }
  for (const player of world.getAllPlayers()) {
    if (!inTemple(player) || players.has(player.id)) continue;
    if (inWorldBox(player.location, hall) || inWorldBox(player.location, gateway) || inWorldBox(player.location, pit)) sendToLock(player);
  }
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
  const routes = layRoutes();
  lightFirstRow();
  lightHints();
  phase = "round";
  round = { start: now(), routes };
  lastSecondShown = -1;
  for (const { player } of participants()) {
    player.onScreenDisplay.setTitle("§bGo!", { subtitle: "§7Find the tiles that hold", fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 10 });
    player.playSound("note.harp");
  }
}

// ── The round ───────────────────────────────

// The tile a player is standing on (their centre over it, feet on top), or
// undefined.
function tileUnder(player) {
  const { x, y, z } = player.location;
  if (y < TILE_Y + 1 || y > TILE_Y + 1.25) return undefined;
  return CELL_AT.get(`${Math.floor(x)},${Math.floor(z)}`);
}

function stepOn(player, entry, i) {
  const row = rowOf(i);
  if (marked.has(row)) {
    // A checkpoint's marker: solid all across.
    entry.best = Math.max(entry.best, row);
    entry.lastRow = row;
    return;
  }
  if (holes.has(i)) return; // already open: they're falling
  if (safe.has(i)) {
    if (!lit.has(i)) {
      if (setBlock(CELLS[i], lightOf.get(i) ?? GOOD)) lit.add(i);
      player.playSound("random.orb", { pitch: 1.4, volume: 0.5 });
    }
    entry.best = Math.max(entry.best, row);
    entry.lastRow = row;
    for (const cp of CHECKPOINT_ROWS) if (entry.best >= cp && !marked.has(cp)) markCheckpoint(cp, entry);
    return;
  }
  // A trap: it drops, and the player is put into the hole (centred, so they
  // can't catch the next tile's edge) and falls into the water.
  if (!setBlock(CELLS[i], AIR)) return;
  holes.add(i);
  entry.falls++;
  entry.lastRow = -1;
  const b = CELLS[i];
  try {
    player.teleport({ x: b.x + 0.5, y: b.y - 0.5, z: b.z + 0.5 }, { dimension: overworld(), rotation: player.getRotation() });
  } catch {
    // they fall anyway
  }
  player.playSound("random.glass");
  const out = marked.size ? "§7Climb out at the start or a marker's ladders" : "§7Swim back and climb out at the start";
  player.onScreenDisplay.setTitle("§cWrong tile", { subtitle: out, fadeInDuration: 0, stayDuration: 30, fadeOutDuration: 10 });
}

const onCourse = (entry) => entry.finishedAt === undefined;

// Reached the finish landing without standing on a safe tile in the last row
// (a jump over the end of the course): into the water under the last row,
// like a fall.
const LAST_ROW_MIDDLE = CELLS[(ROWS - 1) * COLS + Math.floor(COLS / 2)];
function jumpedShort(player, entry) {
  entry.falls++;
  entry.lastRow = -1;
  const b = LAST_ROW_MIDDLE;
  try {
    player.teleport({ x: b.x + 0.5, y: b.y - 3, z: b.z + 0.5 }, { dimension: overworld(), rotation: player.getRotation() });
  } catch {
    sendToStart(player, entry.slot);
  }
  player.onScreenDisplay.setTitle("§cNo jumping to the end", { subtitle: "§7Step off a safe tile in the last row", fadeInDuration: 0, stayDuration: 40, fadeOutDuration: 10 });
}

// Lights the safe tiles in the rows that pass (never a marker's).
function lightSafe(inRow = () => true) {
  for (const i of safe) {
    if (marked.has(rowOf(i)) || !inRow(rowOf(i))) continue;
    if (setBlock(CELLS[i], lightOf.get(i) ?? GOOD)) lit.add(i);
  }
}

// Every safe tile of the round lights up (the reset puts them back).
const lightAllSafe = () => lightSafe();

// At "Go" each route's first tile lights up, so everyone sees where the
// ways start (user, 2026-12-29).
const lightFirstRow = () => lightSafe((row) => row === 0);

// A few random safe tiles of each route in each section light up
// (HINTS_PER_ROUTE). A route is told apart by its colour (lightOf).
function lightHints() {
  const skip = new Set([0, ...CHECKPOINT_ROWS.flatMap((row) => [row - 1, row, row + 1])]);
  const bounds = [0, ...CHECKPOINT_ROWS, ROWS];
  for (const light of new Set(lightOf.values())) {
    for (let k = 0; k + 1 < bounds.length; k++) {
      const pool = [...safe].filter((i) => lightOf.get(i) === light && rowOf(i) >= bounds[k] && rowOf(i) < bounds[k + 1] && !skip.has(rowOf(i)));
      for (let n = 0; n < HINTS_PER_ROUTE && pool.length; n++) {
        const [i] = pool.splice(Math.floor(Math.random() * pool.length), 1);
        if (setBlock(CELLS[i], light)) lit.add(i);
      }
    }
  }
}

// A checkpoint reached (see CHECKPOINT_ROWS): the row turns into the
// marker, ladders go up to its ends, and the next row's safe tiles light.
function markCheckpoint(row, entry) {
  for (const r of [row - 1, row]) {
    marked.add(r);
    for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c;
      if (NOT_TILES.has(i)) continue;
      markedCells.add(i);
      setBlock(CELLS[i], MARKER);
    }
  }
  for (const ladder of START_LADDERS) {
    try {
      const from = overworld().getBlock(ladder.at);
      const to = overworld().getBlock(checkpointLadder(row, ladder));
      if (from?.typeId === "minecraft:ladder" && to) to.setPermutation(from.permutation);
    } catch (e) {
      console.warn(`[Unseen Path] checkpoint ladder not placed: ${e}`);
    }
  }
  lightSafe((r) => r === row + 1);
  tell(`§b${entry.name} reached the row ${row + 1} marker: ladders lead up to it now, and the next step is lit.`);
  for (const { player } of participants()) player.playSound("random.levelup", { volume: 0.6 });
}

function stepRound() {
  const tick = now();
  const finishedNow = [];
  for (const { player, entry } of participants()) {
    if (!onCourse(entry)) {
      // Finished: they wait on the finish landing, off the course.
      if (inWorldBox(player.location, hall) && !inWorldBox(player.location, finishZone)) sendToFinish(player, entry.slot);
      continue;
    }
    if (inWorldBox(player.location, pit)) entry.lastRow = -1;
    if (inWorldBox(player.location, finishZone)) {
      // Only from the last row: no jumping over the last tiles onto the landing.
      if (entry.lastRow !== ROWS - 1) {
        jumpedShort(player, entry);
        continue;
      }
      entry.finishedAt = tick;
      entry.best = ROWS;
      finishedNow.push(entry);
      continue;
    }
    const i = tileUnder(player);
    if (i !== undefined) stepOn(player, entry, i);
  }
  for (const entry of finishedNow) {
    const place = 1 + [...players.values()].filter((e) => e.finishedAt !== undefined && e.finishedAt < entry.finishedAt).length;
    if (!solo) tell(`§a${entry.name} crossed the finish line: ${ORDINAL(place)}.`);
  }

  const seconds = Math.floor((tick - round.start) / 20);
  const everyone = participants();
  const left = everyone.filter(({ entry }) => onCourse(entry));
  if (solo) {
    if (left.length === 0) return endRound("finish");
    if (seconds >= SOLO_SECONDS) return endRound("time");
  } else {
    const crossed = everyone.length - left.length;
    // No time limit (user). One player left behind finishers: the whole
    // path lights up for them, and they have LAST_ONE_SECONDS to cross.
    if (left.length === 0) return endRound("finish");
    if (left.length === 1 && crossed >= 1 && round.lastOne === undefined) {
      round.lastOne = tick;
      lightAllSafe();
      tell(`§b${left[0].entry.name} is the last one on the course: every safe tile is lit now. ${LAST_ONE_SECONDS} s to cross.`);
    }
    if (round.lastOne !== undefined && tick - round.lastOne >= LAST_ONE_SECONDS * 20) return endRound("last");
  }

  if (seconds !== lastSecondShown) {
    lastSecondShown = seconds;
    const crossed = everyone.length - left.length;
    for (const { player, entry } of everyone) {
      const row = `§fRow ${Math.max(0, entry.best + 1)}/${ROWS}`;
      if (solo) player.onScreenDisplay.setActionBar(`${row}   §b${Math.max(0, SOLO_SECONDS - seconds)}s left`);
      else if (!onCourse(entry)) player.onScreenDisplay.setActionBar(`§aCrossed   §f${crossed}/${everyone.length} across   §b${seconds}s`);
      else if (round.lastOne !== undefined) player.onScreenDisplay.setActionBar(`${row}   §eThe path is lit   §b${Math.max(0, LAST_ONE_SECONDS - Math.floor((tick - round.lastOne) / 20))}s to cross`);
      else player.onScreenDisplay.setActionBar(`${row}   §f${crossed}/${everyone.length} across   §b${seconds}s`);
    }
  }
}

// Contest places: finishers by when they crossed (the same check shares a
// place), then everyone else by the furthest row reached (the same row
// shares the better place).
function standings() {
  const list = participants();
  const score = ({ entry }) => (entry.finishedAt !== undefined ? [0, entry.finishedAt] : [1, -entry.best]);
  const better = (a, b) => {
    const [ka, va] = score(a);
    const [kb, vb] = score(b);
    return ka < kb || (ka === kb && va < vb);
  };
  for (const s of list) s.entry.place = 1 + list.filter((o) => better(o, s)).length;
  list.sort((a, b) => a.entry.place - b.entry.place || a.entry.name.localeCompare(b.entry.name));
  return list;
}

const progressText = (entry) => (entry.finishedAt !== undefined ? "crossed" : entry.best < 0 ? "never got on" : `reached row ${entry.best + 1}`);

function endRound(why) {
  const tick = now();
  const seconds = Math.floor((tick - round.start) / 20);
  if (solo) {
    const s = participants()[0];
    if (s) {
      const { player, entry } = s;
      const finished = entry.finishedAt !== undefined;
      const row = entry.best + 1;
      const earned = finished ? SOLO_FINISH : row >= marks()[1] ? 2 : row >= marks()[0] ? 1 : 0;
      const fragments = giveFragments(player, earned);
      const paid = paidText(earned, fragments, `Reach row ${marks()[0]} for a fragment`);
      player.onScreenDisplay.setTitle(finished ? "§aYou made it!" : "§cOut of time", { subtitle: paid, fadeInDuration: 5, stayDuration: 100, fadeOutDuration: 20 });
      const how = finished ? `crossed in ${seconds} s` : `reached row ${Math.max(0, row)} of ${ROWS}`;
      player.sendMessage(`§6The Unseen Path: you ${how} (${entry.falls} fall${entry.falls === 1 ? "" : "s"})${fragments > 0 ? `, ${fragmentText(fragments)}` : ""}.`);
    }
  } else {
    const results = standings();
    for (const { player, entry } of results) {
      const earned = placeFragments(entry.place);
      const fragments = giveFragments(player, earned);
      player.onScreenDisplay.setTitle(entry.place === 1 ? "§aYou win!" : `§b${ORDINAL(entry.place)} place`, {
        subtitle: `${progressText(entry)} · ${paidText(earned, fragments)}`,
        fadeInDuration: 5,
        stayDuration: 100,
        fadeOutDuration: 20,
      });
    }
    const head = why === "last" ? "The last player's time ran out" : "Everyone's across";
    const lines = results.map(({ entry }) => `§e${ORDINAL(entry.place)}§f ${entry.name}: ${progressText(entry)}, ${fragmentText(placeFragments(entry.place))}`);
    tell(`§6The Unseen Path: ${head}. Final standings:\n${lines.join("\n")}`);
  }
  // Show the whole answer while the results are up: every safe tile lit.
  lightAllSafe();
  tell("§7Every safe tile is lit now: every colour is a way through.");
  round = undefined;
  phase = "results";
  phaseEnds = tick + RESULTS_SECONDS * 20;
  lastSecondShown = -1;
}

// Who goes back to the hall when the results end.
const returning = () => world.getAllPlayers().filter((player) => inTemple(player) && (inWorldBox(player.location, hall) || inWorldBox(player.location, pit)));

function closeRoom() {
  for (const player of returning()) sendToHall(player);
  resetRoom();
}

// Back to idle; the tiles go back over the next ticks (tendRestore).
function resetRoom() {
  players.clear();
  round = undefined;
  solo = false;
  testContest = false;
  for (const player of world.getAllPlayers()) {
    if (inTemple(player) && inWorldBox(player.location, gateway)) sendToLock(player);
  }
  setBars(false);
  // (The pit's ladder spots always: after a reload nobody knows which were placed.)
  const changed = restoreAll ? [...TILES, ...PIT_IDS] : [...lit, ...holes, ...markedCells, ...PIT_IDS];
  restoreQueue = [...new Set([...restoreQueue, ...changed])];
  restoreAll = false;
  lit.clear();
  holes.clear();
  marked.clear();
  markedCells.clear();
  safe = new Set();
  lightOf = new Map();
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
    starter?.sendMessage("§eAn Unseen Path round is already on.");
    return;
  }
  if (asking) {
    if (starter && starter.id !== asking) starter.sendMessage("§eSomeone is choosing whether to play solo; wait a moment and press again.");
    return;
  }
  if (needsReset || restoreQueue.length) {
    const stuck = needsReset || restoreStuck >= 40;
    starter?.sendMessage(
      stuck
        ? `§eThe path can't be reset: ${needsReset ? "the room's far end isn't loaded" : `${restoreQueue.length} tiles can't be set (${lastBlockError})`}. Check that §f/tickingarea list§e shows season_temple.`
        : `§eThe path is still being reset (${restoreQueue.length} tiles to go); press again in a moment.`
    );
    return;
  }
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
      player.sendMessage("§eAn Unseen Path round is on. Try again when it's over.");
    }
  } else if (inWorldBox(player.location, returnGate)) {
    sendToHall(player);
  }
}

function perPlayer(player) {
  if (!inWorldBox(player.location, room)) return;
  const renew = now() % 10 === 0; // the loop runs every tick; effects last 30
  if (renew) player.addEffect("resistance", 30, { amplifier: 4, showParticles: false });
  const inGame = inWorldBox(player.location, hall) || inWorldBox(player.location, pit);
  if (!inGame) return;
  // No hitting: a punch could knock someone onto a trap.
  if (renew) player.addEffect("weakness", 30, { amplifier: 255, showParticles: false });
  const entry = players.get(player.id);
  if (phase === "idle") sendToHall(player); // e.g. logged in here after a round
  else if (!entry) sendToLock(player); // not in this round
  else if ((phase === "walk_in" || phase === "countdown") && !inWorldBox(player.location, startZone) && !inWorldBox(player.location, gateway)) {
    sendToStart(player, entry.slot); // nobody on the course before "Go"
  }
}

function everySecond() {
  if (phase === "results") {
    const left = Math.max(0, Math.ceil((phaseEnds - now()) / 20));
    if (left === lastSecondShown) return;
    lastSecondShown = left;
    showReturnCountdown(returning(), left);
    return;
  }
  if (phase === "walk_in") {
    const left = Math.max(0, Math.ceil((phaseEnds - now()) / 20));
    if (left === lastSecondShown) return;
    lastSecondShown = left;
    for (const { player } of participants()) {
      const there = inWorldBox(player.location, startZone);
      player.onScreenDisplay.setActionBar(there ? "§bWaiting for everyone to get to the start..." : `§bWalk onto the start landing §f${left}s`);
    }
  } else if (phase === "countdown") {
    const left = Math.ceil((phaseEnds - now()) / 20);
    if (left === lastSecondShown || left <= 0) return;
    lastSecondShown = left;
    for (const { player } of participants()) {
      player.onScreenDisplay.setTitle(`§b${left}`, { fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 0 });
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
  if (restoreQueue.length) tendRestore();

  for (const player of world.getAllPlayers()) {
    if (!inTemple(player)) continue;
    try {
      gates(player);
      perPlayer(player);
    } catch (e) {
      console.warn(`[Unseen Path] check failed for ${player.name}: ${e}`);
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
    console.warn(`[Unseen Path] round step failed: ${e}`);
  }
}, TICKS);

// ── Operator commands ───────────────────────

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:path") return;
  const source = event.sourceEntity;
  const reply = (text) => (source?.typeId === "minecraft:player" ? source.sendMessage(text) : console.warn(text));
  const [word, arg] = event.message.trim().toLowerCase().split(/\s+/);

  if (word === "test" && (arg === "on" || arg === "off")) {
    world.setDynamicProperty(TEST_MODE, arg === "on" ? true : undefined);
    reply(`§6Unseen Path test mode: ${testMode() ? "on (alone, the solo form also offers a test contest)" : "off"}.`);
    return;
  }
  if (word === "reset") {
    if (!roomLoaded()) {
      needsReset = true;
      restoreAll = true;
      reply("§eThe Unseen Path's chunks aren't loaded; it resets when they are.");
      return;
    }
    tell("§eThe Unseen Path round was stopped by an operator.");
    closeRoom();
    reply("§6The Unseen Path is reset.");
    return;
  }
  if (word === "show") {
    if (phase !== "round") {
      reply("§eOnly during a round (the routes are laid at \"Go\").");
      return;
    }
    lightAllSafe();
    reply(`§6Lit all ${safe.size} safe tiles (${round.routes} routes). They go back at the reset.`);
    return;
  }
  if (word && word !== "") {
    reply("§cUse: /scriptevent season:path [test on|off | reset | show]");
    return;
  }
  const lines = [
    `§6The Unseen Path: ${phase}${solo && phase !== "idle" ? " (solo)" : ""}${needsReset ? " (waiting to reset)" : ""}${restoreQueue.length ? ` (${restoreQueue.length} tiles to put back${restoreStuck ? `, stuck: ${lastBlockError}` : ""})` : ""}. Test mode ${testMode() ? "on" : "off"}.`,
  ];
  if (round) lines.push(`§7 ${round.routes} routes, ${safe.size} safe tiles; ${lit.size} lit, ${holes.size} holes.`);
  for (const { entry } of participants()) lines.push(`§7 ${entry.name}: ${progressText(entry)}, ${entry.falls} falls`);
  reply(lines.join("\n"));
});
