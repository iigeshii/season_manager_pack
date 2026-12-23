import { world, system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBlock, frameStand, frameBox, frameDirection, inWorldBox } from "./zone.js";
import { overworld, now, playerById, send, ORDINAL, sliverText, giveSlivers } from "./rooms.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: THE WATCHING EYE (Patience, the purple gate)
//  Room three of the temple's games. Rules from the fabricator's concept.md
//  and script-todo.md (decided with the user, 2026-12-23); every place is a
//  hook (hooks.js, build 32), and the run's direction too (run_direction:
//  the room is turned in the layout, so nothing here assumes an axis).
//
//  Gates. Stepping into the hall's purple gate sends a player to the lock;
//  the lock's return gate sends them back. While a round is on, the hall
//  gate sends nobody.
//
//  Start. The button in the lock counts the players standing in the lock.
//  2 or more: a contest starts at once. Exactly 1: the presser is asked
//  first (a solo round: a race against the clock); only "Start solo"
//  starts it. Nobody else joins once it has started. The game gate's bars
//  open and the players walk to the start, behind the gold line; once they
//  are all there (or after 30 s, when anyone not there is out) the bars
//  close and a 3-2-1 count runs. Anyone over the line during the count is
//  put back behind it.
//
//  The eye. On the end wall of a 100-block run (the hall spans both north
//  quarters, build 32). It cycles:
//  shut (1.5-5 s), then open (1-3 s), then shut again. Before it opens it
//  usually warns, but not always (user, 2026-12-23: "sometimes little
//  warning, sometimes no warning"): half open for half a second with a
//  sound, or only a fifth of a second, or no warning at all (then the grace
//  before movement counts is longer). While it is open the
//  signal strips along both side walls glow. Once it is fully open, after a
//  short grace, anyone between the start line and the finish line who moves
//  (more than a tenth of a block sideways or forward, or upwards; turning
//  the head doesn't count) is caught. Players can't hit each other in the
//  hall (Weakness), so nobody can be knocked into moving.
//
//  Caught (contest and solo alike): back behind the start line. The room
//  has no wall clocks (build 33): the action bar shows the time.
//
//  Contest. The round ends as soon as
//  someone crosses the glowing finish line: they win (players crossing in
//  the same check share first). Everyone else is ranked by how close they
//  are to the finish line at that moment (the same distance, to a tenth of
//  a block, shares the better place). With N players, place 1 earns N
//  slivers down to 1 for last.
//  A contest nobody finishes ends after CONTEST_LIMIT_SECONDS, ranked by
//  distance (a safety net; the user hasn't set one).
//
//  Solo. A race against the clock (60 s). Being caught sends you back to the
//  start, as in a contest (user, 2026-12-23: with openings that give no
//  warning, game over was too harsh). Crossing the finish line earns 3
//  slivers; past the halfway mark when time runs out, 1; otherwise nothing.
//  A contest that is down to one player before the count ends is played
//  solo.
//
//  Results show in a title and chat for 30 s, then everyone past the bars
//  goes back to the hall and the room resets (eye shut, strips dark, bars
//  shut). A player who logs out or dies during the round
//  is out and earns nothing.
//
//  Room state isn't saved: after a reload the room is reset as soon as its
//  chunks are loaded, and anyone found past the bars is sent to the hall.
//
//  Operator commands:
//    /scriptevent season:eye                    status
//    /scriptevent season:eye test on|off        test mode: alone, the solo form also offers a test contest
//    /scriptevent season:eye reset              ends any round at once (no slivers) and resets the room
//    /scriptevent season:eye show open|half|shut   sets the eye (when no round is on), to check it in game
// ─────────────────────────────────────────────

const E = HOOKS.rooms.eye;
const HALL_GATE = HOOKS.hall.gates.eye;

const TICKS = 2;
const COUNTDOWN_SECONDS = 3;
const WALK_IN_SECONDS = 30; // to walk from the lock to the start
const GATE_MESSAGE_TICKS = 60;
const TEST_MODE = "season:eye_test";
const AIR = "minecraft:air";
const BARS = "minecraft:iron_bars";

// The eye's cycle, in ticks: [shortest, longest].
const SHUT_TICKS = [30, 100]; // 1.5-5 s
const OPEN_TICKS = [20, 60]; // 1-3 s
// The warning before it opens, picked each time by weight: how long the
// half-open slit shows (0: none, straight open) and the grace after it opens
// fully before movement counts. Without a warning the grace is longer, so a
// realm's lag and a sprint's slide don't decide it.
const WARNINGS = [
  { name: "warning", halfTicks: 10, graceTicks: 6, weight: 5 }, // half a second, with a sound
  { name: "quick", halfTicks: 4, graceTicks: 6, weight: 3 }, // a fifth of a second, with a sound
  { name: "none", halfTicks: 0, graceTicks: 10, weight: 2 }, // straight open
];
function pickWarning() {
  let roll = Math.random() * WARNINGS.reduce((sum, w) => sum + w.weight, 0);
  for (const w of WARNINGS) {
    roll -= w.weight;
    if (roll < 0) return w;
  }
  return WARNINGS[0];
}
const MOVE_LIMIT = 0.1; // blocks: more than this sideways, forward or up is moving
const SOLO_SECONDS = E.solo_seconds ?? 60;
const SOLO_FINISH = 3; // slivers for crossing solo
const SOLO_HALFWAY = 1; // ... for being past halfway when time runs out
const CONTEST_LIMIT_SECONDS = 300;

// ── Places (world) ──────────────────────────

const hallGate = frameBox(HALL_GATE.trigger);
const hallArrival = frameStand(HALL_GATE.arrival);
const returnGate = frameBox(E.return_gate.trigger);
const lockArrival = frameStand(E.return_gate.arrival);
const lock = frameBox(E.gather_zone);
const startButton = frameBlock(E.start_button);
const startZone = frameBox(E.start_zone);
const finishZone = frameBox(E.finish_zone);
const hall = frameBox(E.hall);
const bars = E.game_gate_bars.map(frameBlock);

function boxAround(blocks) {
  const pick = (axis, f) => f(...blocks.map((b) => b[axis]));
  return {
    min: { x: pick("x", Math.min), y: pick("y", Math.min), z: pick("z", Math.min) },
    max: { x: pick("x", Math.max), y: pick("y", Math.max), z: pick("z", Math.max) },
  };
}
const gateway = boxAround(bars);

// The whole room: the return gate's alcove, the lock, the hall and the end
// wall, down to the floor under the lines.
const room = boxAround(
  [E.return_gate.trigger, E.gather_zone, E.hall, E.end_wall, E.start_line].flatMap((box) => {
    const { min, max } = frameBox(box);
    return [min, max];
  })
);

// ── Keeping the room running ────────────────
// The server only runs chunks near players (the simulation distance: about
// 64 blocks on a realm), and blocks in chunks it isn't running can't be
// changed; players further away still see them, frozen. From the start line
// the eye is about 110 blocks away, so it didn't open or shut (seen in game,
// 2026-12-23). One ticking area over the whole room keeps it running. Like
// the gear vault's, it's removed and added again on every load, so there is
// always exactly one; it takes one of the world's 10 ticking area slots.
const ROOM_AREA = "season_temple_eye";
system.run(() => {
  const { min, max } = room;
  try {
    overworld().runCommand(`tickingarea remove ${ROOM_AREA}`);
  } catch {
    // not there yet
  }
  try {
    overworld().runCommand(`tickingarea add ${min.x} ${min.y} ${min.z} ${max.x} ${max.y} ${max.z} ${ROOM_AREA}`);
  } catch (e) {
    console.warn(`[Watching Eye] couldn't add the room's ticking area (all 10 slots in use?): ${e}`);
  }
});

// How far down the run a point is, in world blocks: RUN is the world step
// towards the eye. A line's edge is where a player first steps onto it.
const RUN = frameDirection(E.run_direction);
const along = (location) => location.x * RUN.x + location.z * RUN.z;
const lineEdge = (line) => along(frameBlock(line[0])) - (RUN.x + RUN.z < 0 ? 1 : 0);
const START_EDGE = lineEdge(E.start_line);
const HALFWAY_EDGE = lineEdge(E.halfway_line);
const FINISH_EDGE = lineEdge(E.finish_line);
// On the start line or past it (the eye can see you there).
const onTrack = (location) => inWorldBox(location, hall) && along(location) > START_EDGE;
const toFinish = (location) => Math.max(0, FINISH_EDGE - along(location));
const tenth = (n) => Math.round(n * 10) / 10;

// Where players wait at the start: a row two blocks behind the line, every
// third block across the hall.
const START_SPOTS = (() => {
  const { min, max } = frameBox(E.start_line);
  const spots = [];
  for (let x = min.x; x <= max.x; x++) {
    for (let z = min.z; z <= max.z; z++) {
      spots.push({ x: x - 2 * RUN.x + 0.5, y: min.y + 1, z: z - 2 * RUN.z + 0.5 });
    }
  }
  return spots.filter((_, i) => i % 3 === 1);
})();
const startSpot = (i) => START_SPOTS[i % START_SPOTS.length];
const randomStartSpot = () => startSpot(Math.floor(Math.random() * START_SPOTS.length));


const sendToHall = (player) => send(player, hallArrival, HALL_GATE.facing_into_room);
const sendToLock = (player) => send(player, lockArrival, E.return_gate.facing_into_room);
const sendToStart = (player, i) => send(player, i === undefined ? randomStartSpot() : startSpot(i), E.run_direction);
const inTemple = (player) => player.isValid() && player.dimension.id === TEMPLE_DIMENSION;

// ── State ───────────────────────────────────

let phase = "idle"; // idle | walk_in | countdown | round | results
let phaseEnds = 0; // tick
let solo = false;
let testContest = false; // test mode: a contest played alone (it never turns solo)
let lastSecondShown = -1;
const players = new Map(); // id → { name, slot, finished, caught, distance, place, watchFrom }
let round; // { start, eye: "shut" | "half" | "open", eyeEnds, watching, caughtCount }
let asking; // id of the player looking at the solo prompt
let needsReset = true;
const gateMessageAt = new Map(); // player id → tick

const testMode = () => world.getDynamicProperty(TEST_MODE) === true;
// The lock and the eye at the far end (the ticking area keeps both running).
const roomLoaded = () => {
  try {
    return overworld().getBlock(startButton) !== undefined && overworld().getBlock(EYE_CELLS[0].at) !== undefined;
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

// Hook blocks can carry Java states ("...[axis=y]"); the defaults are right
// for every block the eye and strips use, so only the type is set.
const typeOf = (block) => block.split("[")[0];

// True once the block is `type` (false: its chunk isn't running; try again).
function setBlock(location, type) {
  try {
    const block = overworld().getBlock(location);
    if (!block) return false;
    if (block.typeId !== type) block.setType(type);
    return true;
  } catch {
    return false; // chunk not loaded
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

const EYE_CELLS = E.eye_cells.map((c) => ({
  at: frameBlock(c.at),
  open: typeOf(c.open),
  half: typeOf(c.half),
  shut: typeOf(c.shut),
}));
const STRIPS = E.signal_strips.cells.map(frameBlock);
const STRIP_ON = typeOf(E.signal_strips.on);
const STRIP_OFF = typeOf(E.signal_strips.off);
let eyeShown; // "open" | "half" | "shut" | undefined (unknown: set every cell)

// Only recorded as shown if every block took, so a failed change is retried
// in full (stepRound asks again every step until it holds).
function showEye(state) {
  if (eyeShown === state) return;
  let ok = true;
  for (const cell of EYE_CELLS) {
    if (eyeShown === undefined || cell[eyeShown] !== cell[state]) ok = setBlock(cell.at, cell[state]) && ok;
  }
  const lit = state === "open";
  if (eyeShown === undefined || (eyeShown === "open") !== lit) {
    for (const s of STRIPS) ok = setBlock(s, lit ? STRIP_ON : STRIP_OFF) && ok;
  }
  eyeShown = ok ? state : undefined;
}

// ── Starting ────────────────────────────────

function inLock() {
  return world.getAllPlayers().filter((p) => inTemple(p) && inWorldBox(p.location, lock));
}

const SOLO_RULES = `If the Eye sees you move, you go back to the start. Cross the finish line within ${SOLO_SECONDS} seconds for ${sliverText(SOLO_FINISH)}; past the halfway mark when time runs out earns ${sliverText(SOLO_HALFWAY)}.`;
const MOVE_RULES = "Move only while the Eye is shut. Freeze when it opens: it usually narrows to a slit first, but not always.";

async function askSolo(player) {
  asking = player.id;
  const form = new ActionFormData()
    .title("The Watching Eye: solo")
    .body(`You're the only one here, so this is you against the Eye.\n\n${MOVE_RULES}\n\n${SOLO_RULES}` + (testMode() ? "\n\n(Test mode: Contest (test) plays the contest rules by yourself.)" : "") + `\n\nStart?`)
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
    starter?.sendMessage("§eStand in the lock to start a Watching Eye round.");
    return;
  }
  if (here.length >= 2) {
    begin(here, false);
    return;
  }
  const player = here[0];
  if (starter && starter.id !== player.id) {
    starter.sendMessage("§eStand in the lock to start a Watching Eye round.");
    return;
  }
  askSolo(player);
}

function begin(list, isSolo, isTestContest = false) {
  solo = isSolo;
  testContest = isTestContest;
  players.clear();
  list.forEach((player, i) =>
    players.set(player.id, { name: player.name, slot: i, finished: false, caught: false, distance: undefined, place: 1, watchFrom: undefined })
  );
  round = undefined;
  showEye("shut");
  setBars(true);
  if (solo) tell(`§5The gate is open: walk to the start, behind the gold line. ${MOVE_RULES} ${SOLO_RULES}`);
  else tell(`§5The gate is open: walk to the start, behind the gold line. ${MOVE_RULES} Caught means back to the start. The first over the glowing finish line wins; the rest are ranked by how close they got.`);
  phase = "walk_in";
  phaseEnds = now() + WALK_IN_SECONDS * 20;
  lastSecondShown = -1;
}

// A contest down to one player before the count ends is played solo.
function checkSolo() {
  if (solo || testContest || players.size !== 1) return;
  solo = true;
  tell(`§5You're the only one left, so this is a solo round. ${SOLO_RULES}`);
}

// Once everyone in the round is at the start (or time is up, and whoever
// isn't is out), the bars close and the count starts.
function tendWalkIn() {
  const list = participants();
  const atStart = (p) => inWorldBox(p.location, startZone);
  if (!list.every(({ player }) => atStart(player)) && now() < phaseEnds) return;
  for (const { player } of list) {
    if (atStart(player)) continue;
    players.delete(player.id);
    player.sendMessage("§eYou didn't get to the start in time, so you're out of this round.");
  }
  // Nobody left in the hall or the gateway who isn't in the round.
  for (const player of world.getAllPlayers()) {
    if (!inTemple(player) || players.has(player.id)) continue;
    if (inWorldBox(player.location, hall) || inWorldBox(player.location, gateway)) sendToLock(player);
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
  phase = "round";
  round = { start: now(), eye: "shut", eyeEnds: now() + between(SHUT_TICKS), watching: false, warning: WARNINGS[0] };
  showEye("shut");
  lastSecondShown = -1;
  for (const { player } of participants()) {
    player.onScreenDisplay.setTitle("§aGo!", { subtitle: "§7The Eye is shut", fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 10 });
    player.playSound("note.harp");
  }
}

const between = ([lo, hi]) => lo + Math.floor(Math.random() * (hi - lo + 1));

// ── The round ───────────────────────────────

function openEye(tick) {
  round.eye = "open";
  round.openedAt = tick;
  round.eyeEnds = tick + between(OPEN_TICKS);
  round.watching = false;
  showEye("open");
  for (const { player } of participants()) player.playSound("mob.endermen.stare", { volume: 0.6 });
}

function stepEye(tick) {
  if (tick < round.eyeEnds) {
    // Fully open and past the grace: from here on, moving is caught.
    if (round.eye === "open" && !round.watching && tick >= round.openedAt + round.warning.graceTicks) {
      round.watching = true;
      for (const { player, entry } of participants()) entry.watchFrom = { ...player.location };
    }
    return;
  }
  if (round.eye === "shut") {
    round.warning = pickWarning();
    if (round.warning.halfTicks === 0) {
      openEye(tick);
      return;
    }
    round.eye = "half";
    round.eyeEnds = tick + round.warning.halfTicks;
    showEye("half");
    for (const { player } of participants()) player.playSound("note.bell", { pitch: 0.5 });
  } else if (round.eye === "half") {
    openEye(tick);
  } else {
    round.eye = "shut";
    round.eyeEnds = tick + between(SHUT_TICKS);
    round.watching = false;
    for (const { entry } of participants()) entry.watchFrom = undefined;
    showEye("shut");
  }
}

function moved(player, from) {
  const at = player.location;
  return Math.hypot(at.x - from.x, at.z - from.z) > MOVE_LIMIT || at.y - from.y > MOVE_LIMIT;
}

// Anyone the open eye sees moving between the lines.
function catchMovers() {
  if (!round.watching) return [];
  const caught = [];
  for (const { player, entry } of participants()) {
    if (entry.finished || !entry.watchFrom) continue;
    if (!onTrack(player.location)) {
      entry.watchFrom = { ...player.location }; // behind the start line: safe
      continue;
    }
    if (moved(player, entry.watchFrom)) caught.push({ player, entry });
  }
  return caught;
}

function stepRound() {
  const tick = now();
  stepEye(tick);
  if (eyeShown !== round.eye) showEye(round.eye); // a change that didn't take

  // Crossing the finish line.
  const crossers = participants().filter(({ player, entry }) => !entry.finished && inWorldBox(player.location, finishZone));
  if (crossers.length) {
    for (const { entry } of crossers) entry.finished = true;
    endRound("finish");
    return;
  }

  // Caught.
  for (const { player, entry } of catchMovers()) {
    player.playSound("note.bass");
    sendToStart(player);
    entry.watchFrom = undefined;
    entry.caught = true;
    player.onScreenDisplay.setTitle("§cThe Eye saw you", { subtitle: "§7Back to the start", fadeInDuration: 0, stayDuration: 30, fadeOutDuration: 10 });
    if (!solo) tell(`§7${entry.name} moved while the Eye was open: back to the start.`);
  }

  // The time and the action bar.
  const seconds = Math.floor((tick - round.start) / 20);
  if (solo && seconds >= SOLO_SECONDS) {
    endRound("time");
    return;
  }
  if (!solo && seconds >= CONTEST_LIMIT_SECONDS) {
    endRound("time");
    return;
  }
  const eyeText = round.eye === "open" ? "§c§lOPEN: freeze" : round.eye === "half" ? "§6§lOPENING" : "§a§lShut: move";
  const everyone = participants();
  for (const { player, entry } of everyone) {
    if (entry.finished) continue;
    const left = Math.ceil(toFinish(player.location));
    const extra = solo ? `§f${Math.max(0, SOLO_SECONDS - seconds)}s left   ${left} to go` : `§f${left} to go`;
    player.onScreenDisplay.setActionBar(`${eyeText}   ${extra}`);
  }
}

// Contest places: whoever crossed is first (together if several did in the
// same check); everyone else by distance to the finish line, nearest first;
// the same distance (to a tenth of a block) shares the better place.
function standings() {
  const list = participants().map(({ player, entry }) => {
    entry.distance = entry.finished ? 0 : tenth(toFinish(player.location));
    return { player, entry };
  });
  for (const s of list) s.entry.place = 1 + list.filter((o) => o.entry.distance < s.entry.distance).length;
  list.sort((a, b) => a.entry.place - b.entry.place || a.entry.name.localeCompare(b.entry.name));
  return list;
}

const distanceText = (entry) => (entry.finished ? "crossed the line" : `${entry.distance} blocks from the line`);

function endRound(why) {
  const tick = now();
  const seconds = Math.floor((tick - round.start) / 20);
  round = undefined;
  showEye("shut");
  if (solo) {
    const s = participants()[0];
    if (s) {
      const { player, entry } = s;
      if (entry.distance === undefined) entry.distance = toFinish(player.location);
      const pastHalfway = entry.finished || entry.distance < FINISH_EDGE - HALFWAY_EDGE;
      const slivers = entry.finished ? SOLO_FINISH : pastHalfway ? SOLO_HALFWAY : 0;
      giveSlivers(player, slivers);
      const headline = entry.finished ? "§aYou made it!" : "§cOut of time";
      const paid = slivers > 0 ? `+${sliverText(slivers)}` : "Get past the halfway mark for a sliver";
      player.onScreenDisplay.setTitle(headline, { subtitle: paid, fadeInDuration: 5, stayDuration: 100, fadeOutDuration: 20 });
      const how = entry.finished ? `crossed the line in ${seconds} s` : `ran out of time ${tenth(entry.distance)} blocks from the line`;
      player.sendMessage(`§6The Watching Eye: you ${how}${slivers > 0 ? `, ${sliverText(slivers)}` : ""}.`);
    }
  } else {
    const results = standings();
    const n = results.length;
    for (const { player, entry } of results) {
      const slivers = n - entry.place + 1;
      giveSlivers(player, slivers);
      player.onScreenDisplay.setTitle(entry.place === 1 ? "§aYou win!" : `§5${ORDINAL(entry.place)} place`, {
        subtitle: `${distanceText(entry)} · +${sliverText(slivers)}`,
        fadeInDuration: 5,
        stayDuration: 100,
        fadeOutDuration: 20,
      });
    }
    const winners = results.filter(({ entry }) => entry.finished).map(({ entry }) => entry.name);
    const head = winners.length ? `${winners.join(" and ")} crossed the line` : `Time's up (${CONTEST_LIMIT_SECONDS / 60} minutes)`;
    const lines = results.map(({ entry }) => `§e${ORDINAL(entry.place)}§f ${entry.name}: ${distanceText(entry)}, ${sliverText(n - entry.place + 1)}`);
    tell(`§6The Watching Eye: ${head}. Final standings:\n${lines.join("\n")}`);
  }
  phase = "results";
  phaseEnds = tick + E.results_seconds * 20;
}

// Back to the hall for everyone past the bars, then reset.
function closeRoom() {
  for (const player of world.getAllPlayers()) {
    if (inTemple(player) && inWorldBox(player.location, hall)) sendToHall(player);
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
  setBars(false);
  eyeShown = undefined;
  showEye("shut");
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
    starter?.sendMessage("§eA Watching Eye round is already on.");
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
      player.sendMessage("§eA Watching Eye round is on. Try again when it's over.");
    }
  } else if (inWorldBox(player.location, returnGate)) {
    sendToHall(player);
  }
}

function perPlayer(player) {
  if (!inWorldBox(player.location, room)) return;
  player.addEffect("resistance", 30, { amplifier: 4, showParticles: false });
  if (!inWorldBox(player.location, hall)) return;
  // No hitting: a punch would knock someone into moving.
  player.addEffect("weakness", 30, { amplifier: 255, showParticles: false });
  const entry = players.get(player.id);
  if (phase === "idle") sendToHall(player); // e.g. logged in here after a round
  else if (!entry) sendToLock(player); // not in this round
  else if (phase === "countdown" && !inWorldBox(player.location, startZone)) sendToStart(player, entry.slot); // no head start
}

function everySecond() {
  if (phase === "walk_in") {
    const left = Math.max(0, Math.ceil((phaseEnds - now()) / 20));
    if (left === lastSecondShown) return;
    lastSecondShown = left;
    for (const { player } of participants()) {
      const there = inWorldBox(player.location, startZone);
      player.onScreenDisplay.setActionBar(there ? "§5Waiting for everyone to get to the start..." : `§5Walk to the start, behind the gold line §f${left}s`);
    }
  } else if (phase === "countdown") {
    const left = Math.ceil((phaseEnds - now()) / 20);
    if (left === lastSecondShown || left <= 0) return;
    lastSecondShown = left;
    for (const { player } of participants()) {
      player.onScreenDisplay.setTitle(`§5${left}`, { fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 0 });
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
      console.warn(`[Watching Eye] check failed for ${player.name}: ${e}`);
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
    console.warn(`[Watching Eye] round step failed: ${e}`);
  }
}, TICKS);

// ── Operator commands ───────────────────────

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:eye") return;
  const source = event.sourceEntity;
  const reply = (text) => (source?.typeId === "minecraft:player" ? source.sendMessage(text) : console.warn(text));
  const [word, arg] = event.message.trim().toLowerCase().split(/\s+/);

  if (word === "test" && (arg === "on" || arg === "off")) {
    world.setDynamicProperty(TEST_MODE, arg === "on" ? true : undefined);
    reply(`§6Watching Eye test mode: ${testMode() ? "on (alone, the solo form also offers a test contest)" : "off"}.`);
    return;
  }
  if (word === "reset") {
    if (!roomLoaded()) {
      needsReset = true;
      reply("§eThe Watching Eye's chunks aren't loaded; it resets when someone is near.");
      return;
    }
    tell("§eThe Watching Eye round was stopped by an operator.");
    closeRoom();
    reply("§6The Watching Eye is reset.");
    return;
  }
  if (word === "show" && ["open", "half", "shut"].includes(arg)) {
    if (phase !== "idle" || !roomLoaded()) {
      reply("§eOnly when no round is on and the room's chunks are loaded.");
      return;
    }
    showEye(arg);
    reply(`§6The Eye is ${arg}${arg === "open" ? " (strips lit)" : ""}. It shuts again at the next reset.`);
    return;
  }
  if (word && word !== "") {
    reply("§cUse: /scriptevent season:eye [test on|off | reset | show open|half|shut]");
    return;
  }
  const lines = [`§6The Watching Eye: ${phase}${solo && phase !== "idle" ? " (solo)" : ""}${needsReset ? " (waiting to reset)" : ""}. Test mode ${testMode() ? "on" : "off"}.`];
  if (round) lines.push(`§7 The Eye is ${round.eye} (last warning: ${round.warning.name}).`);
  for (const { player, entry } of participants()) {
    lines.push(`§7 ${entry.name}: ${entry.finished ? "crossed" : `${tenth(toFinish(player.location))} blocks to go`}`);
  }
  reply(lines.join("\n"));
});
