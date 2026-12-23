import { world, system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBlock, frameStand, frameBox, frameDirection, inWorldBox } from "./zone.js";
import { overworld, now, playerById, send, ORDINAL, sliverText, giveSlivers, placeSlivers } from "./rooms.js";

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
//  lays a new hidden network of safe tiles: 2-3 complete routes from the
//  first row to the last, each winding (runs sideways and, now and then,
//  back); every other tile is a trap. No dead ends (user): every safe tile
//  is on a way through, so every lit trail leads to the finish. Steps
//  are judged by the tile under a player's centre:
//    - safe: it turns yellow (ochre froglight) and stays lit for the round, for everyone,
//      so anyone can retrace a trail;
//    - a trap: it drops at once and stays a hole for the round, and the
//      player falls through it into the water.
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
//  LAST_ONE_SECONDS later the round ends anyway. 1st earns 3 slivers, 2nd
//  2, everyone else 1 (placeSlivers).
//
//  Solo. Against the clock (SOLO_SECONDS). Crossing earns 3 slivers; time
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
//    /scriptevent season:path reset            ends any round at once (no slivers) and resets the room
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

// The hidden routes. Runs are in tiles; weights pick the next run.
const ROUTES = [2, 3]; // complete routes, fewest and most
// Runs alternate: after going forward a route always turns sideways; after
// a sideways run it goes forward or, now and then, back (a hook).
const FORWARD_RUN = [1, 4];
const SIDEWAYS_RUN = [2, 6];
const BACK_RUN = [1, 3];
const RUN_WEIGHTS = { forward: 4, back: 1 };
const KEEP_APART = 0.85; // how often a route refuses to run alongside another (it may still cross)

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
const lit = new Set(); // safe tiles stepped on
const holes = new Set(); // traps stepped on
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
    if (!setBlock(CELLS[i], TILE)) failed.push(i);
  }
  restoreQueue.unshift(...failed);
  restoreStuck = failed.length === tries ? restoreStuck + 1 : 0;
  if (restoreStuck === 100) console.warn(`[Unseen Path] ${restoreQueue.length} tiles can't be reset: ${lastBlockError}`);
}

// ── The hidden routes ───────────────────────

const randInt = ([lo, hi]) => lo + Math.floor(Math.random() * (hi - lo + 1));
const id = (r, c) => r * COLS + c;
const STEPS = { forward: [1, 0], back: [-1, 0], left: [0, -1], right: [0, 1] };

function pickRun(last) {
  if (last === "forward" || last === "back") return Math.random() < 0.5 ? "left" : "right";
  return Math.random() * (RUN_WEIGHTS.forward + RUN_WEIGHTS.back) < RUN_WEIGHTS.back ? "back" : "forward";
}

const runLength = (dir) => randInt(dir === "forward" ? FORWARD_RUN : dir === "back" ? BACK_RUN : SIDEWAYS_RUN);

// One winding route from row 0 to the last row. It never touches itself
// except step to step, so it can't shortcut its own bends, and it mostly
// keeps a tile away from the routes already laid (KEEP_APART).
function walkRoute() {
  for (let attempt = 0; attempt < 50; attempt++) {
    let r = 0;
    let c = Math.floor(Math.random() * COLS);
    while (NOT_TILES.has(id(0, c))) c = Math.floor(Math.random() * COLS);
    const own = new Set([id(r, c)]);
    const cells = [id(r, c)];
    let dir = "forward";
    let left = runLength(dir);
    let stuck = false;
    const fits = (nr, nc, apart) => {
      if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || own.has(id(nr, nc)) || NOT_TILES.has(id(nr, nc))) return false;
      let touching = 0;
      for (const [dr, dc] of Object.values(STEPS)) {
        const tr = nr + dr;
        const tc = nc + dc;
        if (tr < 0 || tr >= ROWS || tc < 0 || tc >= COLS) continue;
        if (own.has(id(tr, tc))) touching++;
        else if (apart && safe.has(id(tr, tc))) return false; // alongside another route
      }
      return touching === 1 && !(apart && safe.has(id(nr, nc))); // only the tile it steps from
    };
    while (r < ROWS - 1 && !stuck) {
      if (left <= 0) {
        dir = pickRun(dir);
        left = runLength(dir);
      }
      const order = [dir, "forward", "left", "right"].filter((d, k, all) => all.indexOf(d) === k);
      const apart = Math.random() < KEEP_APART;
      stuck = true;
      for (const d of [...order.map((d) => [d, apart]), ...order.map((d) => [d, false])]) {
        const [dr, dc] = STEPS[d[0]];
        if (!fits(r + dr, c + dc, d[1])) continue;
        r += dr;
        c += dc;
        own.add(id(r, c));
        cells.push(id(r, c));
        if (d[0] !== dir) {
          dir = d[0];
          left = runLength(dir);
        }
        left--;
        stuck = false;
        break;
      }
    }
    if (!stuck) return cells;
  }
  // Should never happen: a straight line, so a round can always be won.
  const c = Math.floor(COLS / 2);
  return Array.from({ length: ROWS }, (_, r) => id(r, c));
}

function layRoutes() {
  safe = new Set();
  const count = randInt(ROUTES);
  for (let k = 0; k < count; k++) for (const i of walkRoute()) safe.add(i);
  return count;
}

// ── Starting ────────────────────────────────

function inLock() {
  return world.getAllPlayers().filter((p) => inTemple(p) && inWorldBox(p.location, lock));
}

const marks = () => [Math.ceil(ROWS / 3), Math.ceil((ROWS * 2) / 3)];
const SOLO_RULES = () =>
  `You have ${SOLO_SECONDS / 60} minutes. Cross the finish line for ${sliverText(SOLO_FINISH)}; otherwise row ${marks()[1]} earns ${sliverText(2)} and row ${marks()[0]} earns ${sliverText(1)} (the furthest you reach).`;
const COURSE_RULES =
  "Only some tiles hold, and every tile looks the same. A safe tile lights up yellow and stays lit for everyone; a wrong one drops and you fall into the water: swim back and climb out by the ladders at the start. There's more than one way through, and every lit trail leads to the finish.";

async function askSolo(player) {
  asking = player.id;
  const form = new ActionFormData()
    .title("The Unseen Path: solo")
    .body(`You're the only one here, so this is you against the path.\n\n${COURSE_RULES}\n\n${SOLO_RULES()}` + (testMode() ? "\n\n(Test mode: Contest (test) plays the contest rules by yourself.)" : "") + `\n\nStart?`)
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
  solo = isSolo;
  testContest = isTestContest;
  players.clear();
  list.forEach((player, i) => players.set(player.id, { name: player.name, slot: i, finishedAt: undefined, best: -1, lastRow: -1, falls: 0, place: 1 }));
  round = undefined;
  setBars(true);
  tell(`§bThe gate is open: walk onto the start landing. ${COURSE_RULES}`);
  if (solo) tell(`§b${SOLO_RULES()}`);
  else tell("§bNo time limit: first to the finish wins. When one player is left on the course, the whole path lights up for them.");
  phase = "walk_in";
  phaseEnds = now() + WALK_IN_SECONDS * 20;
  lastSecondShown = -1;
}

function checkSolo() {
  if (solo || testContest || players.size !== 1) return;
  solo = true;
  tell(`§bYou're the only one left, so this is a solo round. ${SOLO_RULES()}`);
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
  if (holes.has(i)) return; // already open: they're falling
  if (safe.has(i)) {
    if (!lit.has(i)) {
      if (setBlock(CELLS[i], GOOD)) lit.add(i);
      player.playSound("random.orb", { pitch: 1.4, volume: 0.5 });
    }
    entry.best = Math.max(entry.best, rowOf(i));
    entry.lastRow = rowOf(i);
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
  player.onScreenDisplay.setTitle("§cWrong tile", { subtitle: "§7Swim back and climb out at the start", fadeInDuration: 0, stayDuration: 30, fadeOutDuration: 10 });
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

// Every safe tile of the round lights up (the reset puts them back).
function lightAllSafe() {
  for (const i of safe) if (setBlock(CELLS[i], GOOD)) lit.add(i);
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
      const slivers = finished ? SOLO_FINISH : row >= marks()[1] ? 2 : row >= marks()[0] ? 1 : 0;
      giveSlivers(player, slivers);
      const paid = slivers > 0 ? `+${sliverText(slivers)}` : `Reach row ${marks()[0]} for a sliver`;
      player.onScreenDisplay.setTitle(finished ? "§aYou made it!" : "§cOut of time", { subtitle: paid, fadeInDuration: 5, stayDuration: 100, fadeOutDuration: 20 });
      const how = finished ? `crossed in ${seconds} s` : `reached row ${Math.max(0, row)} of ${ROWS}`;
      player.sendMessage(`§6The Unseen Path: you ${how} (${entry.falls} fall${entry.falls === 1 ? "" : "s"})${slivers > 0 ? `, ${sliverText(slivers)}` : ""}.`);
    }
  } else {
    const results = standings();
    for (const { player, entry } of results) {
      const slivers = placeSlivers(entry.place);
      giveSlivers(player, slivers);
      player.onScreenDisplay.setTitle(entry.place === 1 ? "§aYou win!" : `§b${ORDINAL(entry.place)} place`, {
        subtitle: `${progressText(entry)} · +${sliverText(slivers)}`,
        fadeInDuration: 5,
        stayDuration: 100,
        fadeOutDuration: 20,
      });
    }
    const head = why === "last" ? "The last player's time ran out" : "Everyone's across";
    const lines = results.map(({ entry }) => `§e${ORDINAL(entry.place)}§f ${entry.name}: ${progressText(entry)}, ${sliverText(placeSlivers(entry.place))}`);
    tell(`§6The Unseen Path: ${head}. Final standings:\n${lines.join("\n")}`);
  }
  // Show the whole answer while the results are up: every safe tile lit.
  lightAllSafe();
  tell("§7Every safe tile is lit now: the yellow is the whole network of ways through.");
  round = undefined;
  phase = "results";
  phaseEnds = tick + RESULTS_SECONDS * 20;
}

function closeRoom() {
  for (const player of world.getAllPlayers()) {
    if (inTemple(player) && (inWorldBox(player.location, hall) || inWorldBox(player.location, pit))) sendToHall(player);
  }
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
  const changed = restoreAll ? TILES : [...lit, ...holes];
  restoreQueue = [...new Set([...restoreQueue, ...changed])];
  restoreAll = false;
  lit.clear();
  holes.clear();
  safe = new Set();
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
