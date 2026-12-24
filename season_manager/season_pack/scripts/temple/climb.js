import { world, system, BlockPermutation } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBlock, frameStand, frameBox, inWorldBox } from "./zone.js";
import { overworld, now, playerById, send, ORDINAL, sliverText, giveSlivers, placeSlivers } from "./rooms.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: THE LONG CLIMB (Ascent, the lime gate)
//  Room six of the temple's games. Rules from the fabricator's concept.md
//  (game 7) and script-todo.md (decided with the user, 2026-12-23); every
//  place is a hook (hooks.js, build 52: the temple shaft from build 48).
//
//  Gates. Stepping into the hall's lime gate sends a player to the lock; the
//  lock's return gate sends them back. While a round is on, the hall gate
//  sends nobody.
//
//  Start. The button in the lock counts the players standing in the lock.
//  2 or more: a contest starts at once. Exactly 1: a solo form first (in
//  test mode it also offers Contest (test)). The bars open and the players
//  walk onto the start landing; once all are there (or after 30 s, when
//  anyone not there is out) the bars close and a 3-2-1 count runs.
//
//  The course. One shared shaft climbed together, in 3 sections from ledge
//  to ledge: the start landing, the south balcony, the north balcony, then
//  the summit under the eye. Each section has a choice of routes (8 in all),
//  each with its own obstacle; players pick freely. Standing on a ledge
//  makes it their checkpoint. A fall (into the pool, or dropping more than
//  3 blocks below where they last stood) sends them back to their
//  checkpoint before they land. Hitting is allowed (user): a punch can
//  knock someone off. Damage from hits, arrows and short drops is healed
//  back at once, so nobody dies here.
//
//  Traps (user: "random things to happen in the course"), new every round:
//    - crumbling pads: hidden; stood on, a pad cracks, drops away, and comes
//      back a few seconds later;
//    - icy pads: some pads are packed ice for the round (you can see them);
//    - moving pads: some pads slide one block sideways and back, carrying
//      whoever stands on them;
//    - launchers: some pads before a ladder are slime; stepping on one
//      throws you to the top of the ladder (a lucky skip);
//    - every few seconds, one of: arrows from the slits in the walls at the
//      climbers nearby, a gust that shoves every climber sideways, or
//      darkness for a few seconds.
//  None can stop a climb: a crumbled pad comes back, and the worst an arrow
//  or a gust does is a fall back to the checkpoint.
//
//  Contest (user). No time limit: places by finish order. When only one
//  player is left behind finishers, they have LAST_ONE_SECONDS to reach the
//  top; then the round ends. Players still climbing are placed by the
//  section they reached, then by how high they got. 1st earns 3 slivers,
//  2nd 2, everyone else 1 (placeSlivers).
//
//  Solo (user). Against the clock (SOLO_SECONDS), paid by the furthest
//  ledge reached: the south balcony 1 sliver, the north balcony 2, the
//  summit 3.
//
//  Time and section are on the action bar. Results show in a title and chat
//  for 30 s, then everyone in the shaft goes back to the hall and the room
//  resets: every pad back as built, the bars shut. A player who logs out
//  during the round is out and earns nothing.
//
//  Room state isn't saved: after a reload every pad is put back before the
//  button works, and anyone found in the shaft is sent to the hall.
//
//  Operator commands:
//    /scriptevent season:climb                  status
//    /scriptevent season:climb test on|off      test mode: alone, the solo form also offers a test contest
//    /scriptevent season:climb reset            ends any round at once (no slivers) and resets the room
//    /scriptevent season:climb trap arrows|gust|darkness   sets off that trap now (during a round)
// ─────────────────────────────────────────────

const R = HOOKS.rooms.climb;
const HALL_GATE = HOOKS.hall.gates.climb;

const TICKS = 1; // every tick: a fall is caught within 3 blocks
const COUNTDOWN_SECONDS = 3;
const WALK_IN_SECONDS = 30;
const RESULTS_SECONDS = R.results_seconds ?? 30;
const GATE_MESSAGE_TICKS = 60;
const TEST_MODE = "season:climb_test";
const AIR = "minecraft:air";
const BARS = "minecraft:iron_bars";

const SOLO_SECONDS = 180; // script-todo.md: about 3 minutes, to set from play
const LAST_ONE_SECONDS = 60; // contest: the last climber's time once everyone else is up
const SOLO_PAY = [0, 1, 2]; // by section reached (1-3); the summit pays SOLO_FINISH
const SOLO_FINISH = 3;
const FALL_DROP = 3.2; // blocks below the last place stood: a fall (fall damage starts past 3)

// Traps: how many pads of each kind, each round (of 67).
const CRUMBLING = 0.25; // share of the pads, hidden
const ICY = 0.12; // share of the pads, packed ice for the round
const MOVING = 6; // pads that slide
const LAUNCHERS = 0.5; // share of the launcher pads that are live
const CRUMBLE_WARN_TICKS = 12; // cracked, then gone
const CRUMBLE_BACK_TICKS = 80; // gone, then back
const MOVE_TICKS = 50; // a moving pad's time at each end
const LAUNCH_COOLDOWN_TICKS = 40;
const EVENT_SECONDS = [7, 12]; // between timed traps (arrows, gust, darkness)
const FIRST_EVENT_SECONDS = 8; // the first one, after "Go"
const WARN_TICKS = 20; // a timed trap's warning
const ARROW_REACH = 14; // a slit fires at climbers within this many blocks
const ARROW_SPEED = 1.3; // blocks a tick
const ARROW_LIFE_TICKS = 60;
const GUST_STRENGTH = 0.8;
const DARKNESS_TICKS = 120;
const EVENT_WEIGHTS = { arrows: 3, gust: 2, darkness: 1 };

const CRACKED = "minecraft:cracked_stone_bricks";
const ICE = "minecraft:packed_ice";
const SLIME = "minecraft:slime";
const ARROW_TAG = "season:climb_arrow";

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
const pool = frameBox(R.pool);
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
  [R.return_gate.trigger, R.gather_zone, R.hall, R.pool].flatMap((box) => {
    const { min, max } = frameBox(box);
    return [min, max];
  })
);
const summit = {
  x: (finishZone.min.x + finishZone.max.x + 1) / 2,
  y: finishZone.min.y,
  z: (finishZone.min.z + finishZone.max.z + 1) / 2,
};
const inShaft = (location) => inWorldBox(location, hall) || inWorldBox(location, pool);

// A step [dx, dz] in the build's frame → a world step { x, z } (zone.js: world X = 608 - z, Z = 458 + x).
const frameStep = ([dx, dz]) => ({ x: -dz, z: dx });
// Where a player stands on top of a block of the build's frame.
const standOn = (cell) => {
  const b = frameBlock(cell);
  return { x: b.x + 0.5, y: b.y + 1, z: b.z + 0.5 };
};

const LEDGE_NAMES = ["the start landing", "the south balcony", "the north balcony"];
const SECTIONS = R.sections.map((s) => ({
  n: s.section,
  ledge: frameBox(s.checkpoint), // the ledge's floor blocks
  spawn: frameStand(s.spawn),
  heading: s.heading,
  routes: s.routes,
  name: LEDGE_NAMES[s.section - 1] ?? `ledge ${s.section}`,
}));

function permutation(name, states) {
  try {
    return BlockPermutation.resolve(name, states);
  } catch {
    return BlockPermutation.resolve(name);
  }
}

// Every pad: its home block, how it looks as built, and where it is now (a
// moving pad is sometimes one block off home).
const PADS = R.pads.map((p, i) => ({
  i,
  home: frameBlock(p.cell),
  at: frameBlock(p.cell),
  perm: permutation(p.block, p.states ?? {}),
  block: p.block,
  section: p.section,
  route: p.route,
  slides: (p.slide ?? []).map(frameStep),
}));
const LAUNCH = R.launchers.map((l) => ({ pad: PADS.findIndex((p) => sameBlock(p.home, frameBlock(l.pad))), target: standOn(l.target), route: l.route })).filter((l) => l.pad >= 0);
const SLITS = R.arrow_slits.map((s) => {
  const b = frameBlock(s.slit);
  const step = frameStep(s.aim);
  return { block: b, from: { x: b.x + 0.5 + step.x * 0.8, y: b.y + 0.5, z: b.z + 0.5 + step.z * 0.8 }, step, route: s.route };
});

function sameBlock(a, b) {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}
const blockKey = (b) => `${b.x},${b.y},${b.z}`;

const sendToHall = (player) => send(player, hallArrival, HALL_GATE.facing_into_room);
const sendToLock = (player) => send(player, lockArrival, R.return_gate.facing_into_room);
const sendToLedge = (player, section) => send(player, SECTIONS[section - 1].spawn, SECTIONS[section - 1].heading);
const inTemple = (player) => player.isValid() && player.dimension.id === TEMPLE_DIMENSION;

// ── State ───────────────────────────────────

let phase = "idle"; // idle | walk_in | countdown | round | results
let phaseEnds = 0; // tick
let solo = false;
let testContest = false;
let lastSecondShown = -1;
const players = new Map(); // id → { name, section, finishedAt, groundY, bestY, falls, place, launchedAt }
let round; // { start, lastOne, nextEvent, events }
let asking;
let needsReset = true;
const gateMessageAt = new Map();

// This round's traps.
const crumbling = new Set(); // pad indices, hidden
const icy = new Set();
const moving = new Map(); // pad index → { step, out: bool, next: tick }
const live = new Set(); // LAUNCH indices that are slime
const crumbles = new Map(); // pad index → { stage: "cracked" | "gone", next: tick }
let pending; // a timed trap after its warning: { kind, at, targets }
const arrows = new Map(); // arrow id → tick fired

const testMode = () => world.getDynamicProperty(TEST_MODE) === true;
const roomLoaded = () => {
  try {
    return overworld().getBlock(startButton) !== undefined && PADS.every((p) => overworld().getBlock(p.home) !== undefined);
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

const climbing = () => participants().filter(({ entry }) => entry.finishedAt === undefined);

// ── Blocks ──────────────────────────────────

function setBlock(location, perm) {
  try {
    const block = overworld().getBlock(location);
    if (!block) return false;
    block.setPermutation(perm);
    return true;
  } catch {
    return false;
  }
}

const AIR_PERM = BlockPermutation.resolve(AIR);
const CRACKED_PERM = BlockPermutation.resolve(CRACKED);
const ICE_PERM = BlockPermutation.resolve(ICE);
const SLIME_PERM = BlockPermutation.resolve(SLIME);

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

// Every pad home and as built; the cells a moving pad slides into, air.
function restorePads() {
  for (const pad of PADS) {
    for (const step of pad.slides) {
      const out = { x: pad.home.x + step.x, y: pad.home.y, z: pad.home.z + step.z };
      try {
        const block = overworld().getBlock(out);
        if (block && !block.isAir) block.setPermutation(AIR_PERM);
      } catch {
        // chunk not loaded
      }
    }
    setBlock(pad.home, pad.perm);
    pad.at = { ...pad.home };
  }
}

function removeArrows() {
  try {
    const { min, max } = room;
    for (const arrow of overworld().getEntities({
      type: "minecraft:arrow",
      location: min,
      volume: { x: max.x - min.x + 1, y: max.y - min.y + 1, z: max.z - min.z + 1 },
    })) {
      arrow.remove();
    }
  } catch {
    // chunk not loaded
  }
  arrows.clear();
}

// ── Starting ────────────────────────────────

function inLock() {
  return world.getAllPlayers().filter((p) => inTemple(p) && inWorldBox(p.location, lock));
}

const SOLO_RULES = `You have ${SOLO_SECONDS / 60} minutes. Reach the summit for ${sliverText(SOLO_FINISH)}; otherwise the north balcony earns ${sliverText(2)} and the south balcony ${sliverText(1)}.`;
const COURSE_RULES =
  "Climb from ledge to ledge to the summit under the eye: each section has several routes, pick any. A ledge you stand on is your checkpoint: fall and you're back there. Watch for traps: pads that crumble, slide or are icy, slime pads that throw you up, arrows from the walls, gusts and darkness. Hitting is allowed.";

async function askSolo(player) {
  asking = player.id;
  const form = new ActionFormData()
    .title("The Long Climb: solo")
    .body(`You're the only one here, so this is you against the climb.\n\n${COURSE_RULES}\n\n${SOLO_RULES}` + (testMode() ? "\n\n(Test mode: Contest (test) plays the contest rules by yourself.)" : "") + `\n\nStart?`)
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
  if (phase !== "idle" || needsReset || !player.isValid()) return;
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
    starter?.sendMessage("§eStand in the lock to start a Long Climb round.");
    return;
  }
  if (here.length >= 2) {
    begin(here, false);
    return;
  }
  const player = here[0];
  if (starter && starter.id !== player.id) {
    starter.sendMessage("§eStand in the lock to start a Long Climb round.");
    return;
  }
  askSolo(player);
}

function begin(list, isSolo, isTestContest = false) {
  solo = isSolo;
  testContest = isTestContest;
  players.clear();
  for (const player of list) {
    players.set(player.id, { name: player.name, section: 1, finishedAt: undefined, groundY: undefined, bestY: -Infinity, falls: 0, place: 1, launchedAt: -LAUNCH_COOLDOWN_TICKS });
  }
  round = undefined;
  setBars(true);
  tell(`§aThe gate is open: walk onto the start landing. ${COURSE_RULES}`);
  if (solo) tell(`§a${SOLO_RULES}`);
  else tell("§aNo time limit: first to the summit wins. When one climber is left, they get " + LAST_ONE_SECONDS + " s to reach the top.");
  phase = "walk_in";
  phaseEnds = now() + WALK_IN_SECONDS * 20;
  lastSecondShown = -1;
}

function checkSolo() {
  if (solo || testContest || players.size !== 1) return;
  solo = true;
  tell(`§aYou're the only one left, so this is a solo round. ${SOLO_RULES}`);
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
    if (inShaft(player.location) || inWorldBox(player.location, gateway)) sendToLock(player);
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

// ── Laying the traps ────────────────────────

function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function layTraps() {
  crumbling.clear();
  icy.clear();
  moving.clear();
  live.clear();
  crumbles.clear();
  const taken = new Set();
  shuffled(LAUNCH.map((_, k) => k))
    .slice(0, Math.max(1, Math.round(LAUNCH.length * LAUNCHERS)))
    .forEach((k) => {
      live.add(k);
      taken.add(LAUNCH[k].pad);
    });
  const free = () => shuffled(PADS.filter((p) => !taken.has(p.i)));
  for (const pad of free().filter((p) => p.slides.length).slice(0, MOVING)) {
    moving.set(pad.i, { step: pad.slides[Math.floor(Math.random() * pad.slides.length)], out: false, next: now() + MOVE_TICKS + Math.floor(Math.random() * MOVE_TICKS) });
    taken.add(pad.i);
  }
  for (const pad of free().slice(0, Math.round(PADS.length * ICY))) {
    icy.add(pad.i);
    taken.add(pad.i);
  }
  for (const pad of free().slice(0, Math.round(PADS.length * CRUMBLING))) crumbling.add(pad.i);
  for (const i of icy) setBlock(PADS[i].home, ICE_PERM);
  for (const k of live) setBlock(PADS[LAUNCH[k].pad].home, SLIME_PERM);
}

function beginRound() {
  checkSolo();
  layTraps();
  phase = "round";
  round = { start: now(), lastOne: undefined, nextEvent: now() + FIRST_EVENT_SECONDS * 20, events: 0 };
  pending = undefined;
  lastSecondShown = -1;
  for (const { player, entry } of participants()) {
    entry.groundY = player.location.y;
    player.onScreenDisplay.setTitle("§aGo!", { subtitle: "§7Climb to the eye", fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 10 });
    player.playSound("note.harp");
  }
}

// ── The round ───────────────────────────────

// The pad a player stands on (feet on its top), or undefined.
let padAt = new Map();
function mapPads() {
  padAt = new Map(PADS.map((p) => [blockKey(p.at), p.i]));
}
function padUnder(player) {
  if (!player.isOnGround) return undefined;
  const { x, y, z } = player.location;
  return padAt.get(`${Math.floor(x)},${Math.floor(y - 0.05)},${Math.floor(z)}`);
}
const ledgeUnder = (player) => {
  if (!player.isOnGround) return undefined;
  const { x, y, z } = player.location;
  const b = { x: Math.floor(x), y: Math.floor(y - 0.05), z: Math.floor(z) };
  return SECTIONS.find((s) => inWorldBox(b, s.ledge));
};

function fall(player, entry) {
  entry.falls++;
  sendToLedge(player, entry.section);
  entry.groundY = SECTIONS[entry.section - 1].spawn.y;
  player.onScreenDisplay.setTitle("§cYou fell", { subtitle: `§7Back to ${SECTIONS[entry.section - 1].name}`, fadeInDuration: 0, stayDuration: 25, fadeOutDuration: 10 });
}

function stepClimber(player, entry, tick) {
  const { location } = player;
  if (inWorldBox(location, finishZone) && player.isOnGround) {
    entry.finishedAt = tick;
    return true;
  }
  if (inWorldBox(location, pool) || player.isInWater) {
    fall(player, entry);
    return false;
  }
  const grounded = player.isOnGround || player.isClimbing === true;
  if (grounded) entry.groundY = location.y;
  else if (entry.groundY !== undefined && location.y < entry.groundY - FALL_DROP) {
    fall(player, entry);
    return false;
  }
  entry.bestY = Math.max(entry.bestY, location.y);
  const ledge = ledgeUnder(player);
  if (ledge && ledge.n > entry.section) {
    entry.section = ledge.n;
    player.onScreenDisplay.setTitle("§aCheckpoint", { subtitle: `§7${ledge.name}`, fadeInDuration: 0, stayDuration: 30, fadeOutDuration: 10 });
    player.playSound("random.levelup", { volume: 0.6 });
    if (!solo) tell(`§7${entry.name} reached ${ledge.name}.`);
  }
  const i = padUnder(player);
  if (i !== undefined) stepOnPad(player, entry, i, tick);
  return false;
}

function stepOnPad(player, entry, i, tick) {
  if (crumbling.has(i) && !crumbles.has(i)) {
    if (setBlock(PADS[i].at, CRACKED_PERM)) {
      crumbles.set(i, { stage: "cracked", next: tick + CRUMBLE_WARN_TICKS });
      player.playSound("dig.stone", { pitch: 0.7 });
    }
    return;
  }
  const k = LAUNCH.findIndex((l) => l.pad === i);
  if (k >= 0 && live.has(k) && tick - entry.launchedAt >= LAUNCH_COOLDOWN_TICKS) {
    entry.launchedAt = tick;
    const { target } = LAUNCH[k];
    try {
      player.teleport(target, { dimension: overworld(), rotation: player.getRotation() });
    } catch {
      return;
    }
    entry.groundY = target.y;
    player.playSound("mob.slime.big");
    player.onScreenDisplay.setTitle(" ", { subtitle: "§aLaunched!", fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 10 });
  }
}

// Crumbling pads crack, drop, come back; moving pads slide, carrying riders.
function tendPads(tick) {
  for (const [i, c] of crumbles) {
    if (tick < c.next) continue;
    const pad = PADS[i];
    if (c.stage === "cracked") {
      if (setBlock(pad.at, AIR_PERM)) {
        c.stage = "gone";
        c.next = tick + CRUMBLE_BACK_TICKS;
      }
    } else if (setBlock(pad.at, pad.perm)) {
      crumbles.delete(i);
    }
  }
  let moved = false;
  for (const [i, m] of moving) {
    if (tick < m.next) continue;
    const pad = PADS[i];
    const to = m.out ? { ...pad.home } : { x: pad.home.x + m.step.x, y: pad.home.y, z: pad.home.z + m.step.z };
    const step = { x: to.x - pad.at.x, z: to.z - pad.at.z };
    let free = false;
    try {
      free = overworld().getBlock(to)?.isAir === true;
    } catch {
      free = false;
    }
    m.next = tick + MOVE_TICKS;
    if (!free) continue;
    const riders = participants().filter(({ player }) => padUnder(player) === i);
    if (!setBlock(to, pad.perm)) continue;
    setBlock(pad.at, AIR_PERM);
    pad.at = to;
    m.out = !m.out;
    moved = true;
    for (const { player } of riders) {
      const l = player.location;
      try {
        player.teleport({ x: l.x + step.x, y: l.y, z: l.z + step.z }, { dimension: overworld(), rotation: player.getRotation() });
      } catch {
        // they stay put and may drop: a fall
      }
    }
  }
  if (moved) mapPads();
}

// ── Timed traps: arrows, a gust, darkness ───

function pickEvent() {
  const total = Object.values(EVENT_WEIGHTS).reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (const [kind, w] of Object.entries(EVENT_WEIGHTS)) {
    if ((r -= w) < 0) return kind;
  }
  return "arrows";
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// Climbers off the ledges (a trap on someone waiting on a ledge is no fun).
const onCourse = () => climbing().filter(({ player }) => !ledgeUnder(player));

function warnEvent(kind, tick) {
  const targets = kind === "arrows" ? aimArrows() : onCourse().map(({ player }) => player.id);
  if (!targets.length) return false;
  pending = { kind, at: tick + WARN_TICKS, targets };
  for (const { player } of participants()) {
    if (kind === "gust") player.onScreenDisplay.setActionBar("§bA gust is coming...");
    if (kind === "darkness") player.onScreenDisplay.setActionBar("§5The eye is closing...");
  }
  if (kind === "arrows") {
    for (const { slit } of targets) for (const { player } of participants()) player.playSound("random.click", { location: SLITS[slit].block, volume: 2 });
  } else {
    for (const { player } of participants()) player.playSound(kind === "gust" ? "elytra.loop" : "mob.warden.heartbeat", { volume: 0.8 });
  }
  return true;
}

// Each climber on the course gets the nearest slit within reach; a slit fires once.
function aimArrows() {
  const used = new Set();
  const out = [];
  for (const { player } of onCourse()) {
    const head = player.getHeadLocation();
    let best;
    SLITS.forEach((s, k) => {
      if (used.has(k)) return;
      const d = distance(s.from, head);
      if (d <= ARROW_REACH && (!best || d < best.d)) best = { k, d };
    });
    if (!best) continue;
    used.add(best.k);
    out.push({ slit: best.k, playerId: player.id });
  }
  return out;
}

function fireEvent(event) {
  if (event.kind === "arrows") {
    for (const { slit, playerId } of event.targets) {
      const player = playerById(playerId);
      if (!player?.isValid() || !players.get(playerId) || players.get(playerId).finishedAt !== undefined) continue;
      shoot(SLITS[slit], player);
    }
    return;
  }
  for (const id of event.targets) {
    const player = playerById(id);
    const entry = players.get(id);
    if (!player?.isValid() || !entry || entry.finishedAt !== undefined) continue;
    if (event.kind === "gust") {
      const angle = Math.random() * Math.PI * 2;
      try {
        player.applyKnockback(Math.cos(angle), Math.sin(angle), GUST_STRENGTH, 0.3);
      } catch {
        // can't push this one
      }
      player.playSound("mob.breeze.wind_burst", { volume: 0.9 });
      try {
        overworld().spawnParticle("minecraft:wind_explosion_emitter", player.location);
      } catch {
        // no such particle
      }
    } else {
      player.addEffect("darkness", DARKNESS_TICKS, { amplifier: 0, showParticles: false });
    }
  }
}

function shoot(slit, player) {
  const head = player.getHeadLocation();
  const from = slit.from;
  const d = distance(from, head);
  const v = {
    x: ((head.x - from.x) / d) * ARROW_SPEED,
    y: ((head.y - from.y) / d) * ARROW_SPEED + d * 0.012, // a little up: the arrow drops
    z: ((head.z - from.z) / d) * ARROW_SPEED,
  };
  try {
    const arrow = overworld().spawnEntity("minecraft:arrow", from);
    arrow.addTag(ARROW_TAG);
    const projectile = arrow.getComponent("minecraft:projectile");
    if (projectile?.shoot) projectile.shoot(v);
    else arrow.applyImpulse(v);
    arrows.set(arrow.id, now());
    player.playSound("random.bow", { location: slit.block });
  } catch {
    // the slit's chunk isn't running
  }
}

function tendEvents(tick) {
  if (pending && tick >= pending.at) {
    fireEvent(pending);
    pending = undefined;
  }
  if (!pending && tick >= round.nextEvent) {
    let kind = pickEvent();
    if (!warnEvent(kind, tick)) kind = undefined;
    round.nextEvent = tick + (EVENT_SECONDS[0] + Math.random() * (EVENT_SECONDS[1] - EVENT_SECONDS[0])) * 20;
    if (kind) round.events++;
  }
  for (const [id, firedAt] of arrows) {
    if (tick - firedAt < ARROW_LIFE_TICKS) continue;
    arrows.delete(id);
    try {
      world.getEntity(id)?.remove();
    } catch {
      // gone
    }
  }
}

function stepRound() {
  const tick = now();
  const finishedNow = [];
  for (const { player, entry } of participants()) {
    if (entry.finishedAt !== undefined) {
      // At the top: they wait on the summit (a fall puts them back there).
      if (inShaft(player.location) && !inWorldBox(player.location, finishZone) && (player.isInWater || player.location.y < finishZone.min.y - FALL_DROP)) {
        send(player, summit, SECTIONS[SECTIONS.length - 1].heading);
      }
      continue;
    }
    if (stepClimber(player, entry, tick)) finishedNow.push(entry);
  }
  for (const entry of finishedNow) {
    const place = 1 + [...players.values()].filter((e) => e.finishedAt !== undefined && e.finishedAt < entry.finishedAt).length;
    if (!solo) tell(`§a${entry.name} reached the summit: ${ORDINAL(place)}.`);
  }
  tendPads(tick);
  tendEvents(tick);

  const seconds = Math.floor((tick - round.start) / 20);
  const everyone = participants();
  const left = everyone.filter(({ entry }) => entry.finishedAt === undefined);
  if (solo) {
    if (left.length === 0) return endRound("finish");
    if (seconds >= SOLO_SECONDS) return endRound("time");
  } else {
    const done = everyone.length - left.length;
    if (left.length === 0) return endRound("finish");
    if (left.length === 1 && done >= 1 && round.lastOne === undefined) {
      round.lastOne = tick;
      tell(`§a${left[0].entry.name} is the last one climbing: ${LAST_ONE_SECONDS} s to reach the summit.`);
    }
    if (round.lastOne !== undefined && tick - round.lastOne >= LAST_ONE_SECONDS * 20) return endRound("last");
  }

  if (seconds !== lastSecondShown && !pending) {
    lastSecondShown = seconds;
    const done = everyone.length - left.length;
    for (const { player, entry } of everyone) {
      const where = `§fSection ${entry.section}/${SECTIONS.length}`;
      if (solo) player.onScreenDisplay.setActionBar(`${where}   §a${Math.max(0, SOLO_SECONDS - seconds)}s left`);
      else if (entry.finishedAt !== undefined) player.onScreenDisplay.setActionBar(`§aAt the summit   §f${done}/${everyone.length} up   §a${seconds}s`);
      else if (round.lastOne !== undefined) player.onScreenDisplay.setActionBar(`${where}   §e${Math.max(0, LAST_ONE_SECONDS - Math.floor((tick - round.lastOne) / 20))}s to reach the top`);
      else player.onScreenDisplay.setActionBar(`${where}   §f${done}/${everyone.length} up   §a${seconds}s`);
    }
  }
}

// Contest places: finishers by when they got up, then by section reached,
// then by the highest point reached.
function standings() {
  const list = participants();
  const score = ({ entry }) => (entry.finishedAt !== undefined ? [0, entry.finishedAt, 0] : [1, -entry.section, -entry.bestY]);
  const better = (a, b) => {
    const sa = score(a);
    const sb = score(b);
    for (let k = 0; k < 3; k++) if (sa[k] !== sb[k]) return sa[k] < sb[k];
    return false;
  };
  for (const s of list) s.entry.place = 1 + list.filter((o) => better(o, s)).length;
  list.sort((a, b) => a.entry.place - b.entry.place || a.entry.name.localeCompare(b.entry.name));
  return list;
}

const progressText = (entry) => (entry.finishedAt !== undefined ? "reached the summit" : entry.section > 1 ? `reached ${SECTIONS[entry.section - 1].name}` : "stayed in section 1");

function endRound(why) {
  const tick = now();
  const seconds = Math.floor((tick - round.start) / 20);
  if (solo) {
    const s = participants()[0];
    if (s) {
      const { player, entry } = s;
      const finished = entry.finishedAt !== undefined;
      const slivers = finished ? SOLO_FINISH : SOLO_PAY[entry.section - 1] ?? 0;
      giveSlivers(player, slivers);
      const paid = slivers > 0 ? `+${sliverText(slivers)}` : "Reach the south balcony for a sliver";
      player.onScreenDisplay.setTitle(finished ? "§aYou made it!" : "§cOut of time", { subtitle: paid, fadeInDuration: 5, stayDuration: 100, fadeOutDuration: 20 });
      const how = finished ? `reached the summit in ${seconds} s` : progressText(entry);
      player.sendMessage(`§6The Long Climb: you ${how} (${entry.falls} fall${entry.falls === 1 ? "" : "s"})${slivers > 0 ? `, ${sliverText(slivers)}` : ""}.`);
    }
  } else {
    const results = standings();
    for (const { player, entry } of results) {
      const slivers = placeSlivers(entry.place);
      giveSlivers(player, slivers);
      player.onScreenDisplay.setTitle(entry.place === 1 ? "§aYou win!" : `§a${ORDINAL(entry.place)} place`, {
        subtitle: `${progressText(entry)} · +${sliverText(slivers)}`,
        fadeInDuration: 5,
        stayDuration: 100,
        fadeOutDuration: 20,
      });
    }
    const head = why === "last" ? "The last climber's time ran out" : "Everyone's at the summit";
    const lines = results.map(({ entry }) => `§e${ORDINAL(entry.place)}§f ${entry.name}: ${progressText(entry)}, ${sliverText(placeSlivers(entry.place))}`);
    tell(`§6The Long Climb: ${head}. Final standings:\n${lines.join("\n")}`);
  }
  round = undefined;
  pending = undefined;
  phase = "results";
  phaseEnds = tick + RESULTS_SECONDS * 20;
}

function closeRoom() {
  for (const player of world.getAllPlayers()) {
    if (inTemple(player) && inShaft(player.location)) sendToHall(player);
  }
  resetRoom();
}

function resetRoom() {
  players.clear();
  round = undefined;
  pending = undefined;
  solo = false;
  testContest = false;
  for (const player of world.getAllPlayers()) {
    if (inTemple(player) && inWorldBox(player.location, gateway)) sendToLock(player);
  }
  setBars(false);
  crumbling.clear();
  icy.clear();
  moving.clear();
  live.clear();
  crumbles.clear();
  restorePads();
  mapPads();
  removeArrows();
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
    starter?.sendMessage("§eA Long Climb round is already on.");
    return;
  }
  if (asking) {
    if (starter && starter.id !== asking) starter.sendMessage("§eSomeone is choosing whether to play solo; wait a moment and press again.");
    return;
  }
  if (needsReset) {
    starter?.sendMessage("§eThe climb can't be reset: the shaft isn't loaded. Check that §f/tickingarea list§e shows season_temple.");
    return;
  }
  pressStart(starter);
});

// ── Hits, arrows, leaving ───────────────────

// Damage to a climber (hits, arrows, short drops) is healed back: hitting is
// allowed for the knockback, and nobody dies here.
world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage }) => {
  if (phase === "idle" || !hurtEntity?.isValid() || hurtEntity.typeId !== "minecraft:player" || !players.has(hurtEntity.id)) return;
  const health = hurtEntity.getComponent("minecraft:health");
  if (!health || health.currentValue <= 0) return;
  health.setCurrentValue(Math.min(health.effectiveMax, health.currentValue + damage));
});

const ourArrow = (projectile) => {
  try {
    return projectile?.isValid() && projectile.hasTag(ARROW_TAG);
  } catch {
    return false;
  }
};

world.afterEvents.projectileHitEntity.subscribe((event) => {
  if (!ourArrow(event.projectile)) return;
  const hit = event.getEntityHit()?.entity;
  const v = event.hitVector;
  if (hit?.typeId === "minecraft:player" && players.has(hit.id) && v) {
    const h = Math.hypot(v.x, v.z) || 1;
    try {
      hit.applyKnockback(v.x / h, v.z / h, 0.6, 0.25);
    } catch {
      // can't push this one
    }
  }
  arrows.delete(event.projectile.id);
  event.projectile.remove();
});

world.afterEvents.projectileHitBlock.subscribe((event) => {
  if (!ourArrow(event.projectile)) return;
  arrows.delete(event.projectile.id);
  event.projectile.remove();
});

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
      player.sendMessage("§eA Long Climb round is on. Try again when it's over.");
    }
  } else if (inWorldBox(player.location, returnGate)) {
    sendToHall(player);
  }
}

function perPlayer(player) {
  if (!inWorldBox(player.location, room)) return;
  const entry = players.get(player.id);
  const inGame = inShaft(player.location);
  // Resistance outside a round (the lock, the results); climbers in a round
  // go without, so a punch or an arrow still knocks them back (the damage
  // is healed back).
  if (now() % 10 === 0 && !(entry && phase === "round")) player.addEffect("resistance", 30, { amplifier: 4, showParticles: false });
  if (!inGame) return;
  if (phase === "idle") sendToHall(player); // e.g. logged in here after a round
  else if (!entry) sendToLock(player); // not in this round
  else if ((phase === "walk_in" || phase === "countdown") && !inWorldBox(player.location, startZone) && !inWorldBox(player.location, gateway)) {
    sendToLedge(player, 1); // nobody climbs before "Go"
  }
}

function everySecond() {
  if (phase === "walk_in") {
    const left = Math.max(0, Math.ceil((phaseEnds - now()) / 20));
    if (left === lastSecondShown) return;
    lastSecondShown = left;
    for (const { player } of participants()) {
      const there = inWorldBox(player.location, startZone);
      player.onScreenDisplay.setActionBar(there ? "§aWaiting for everyone to get to the start..." : `§aWalk onto the start landing §f${left}s`);
    }
  } else if (phase === "countdown") {
    const left = Math.ceil((phaseEnds - now()) / 20);
    if (left === lastSecondShown || left <= 0) return;
    lastSecondShown = left;
    for (const { player } of participants()) {
      player.onScreenDisplay.setTitle(`§a${left}`, { fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 0 });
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
      console.warn(`[Long Climb] check failed for ${player.name}: ${e}`);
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
    console.warn(`[Long Climb] round step failed: ${e}`);
  }
}, TICKS);

// ── Operator commands ───────────────────────

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:climb") return;
  const source = event.sourceEntity;
  const reply = (text) => (source?.typeId === "minecraft:player" ? source.sendMessage(text) : console.warn(text));
  const [word, arg] = event.message.trim().toLowerCase().split(/\s+/);

  if (word === "test" && (arg === "on" || arg === "off")) {
    world.setDynamicProperty(TEST_MODE, arg === "on" ? true : undefined);
    reply(`§6Long Climb test mode: ${testMode() ? "on (alone, the solo form also offers a test contest)" : "off"}.`);
    return;
  }
  if (word === "reset") {
    if (!roomLoaded()) {
      needsReset = true;
      reply("§eThe Long Climb's chunks aren't loaded; it resets when they are.");
      return;
    }
    tell("§eThe Long Climb round was stopped by an operator.");
    closeRoom();
    reply("§6The Long Climb is reset.");
    return;
  }
  if (word === "trap" && ["arrows", "gust", "darkness"].includes(arg)) {
    if (phase !== "round") {
      reply("§eOnly during a round.");
      return;
    }
    if (pending) {
      reply("§eA trap is already on its way.");
      return;
    }
    reply(warnEvent(arg, now()) ? `§6${arg} on its way.` : "§eNobody is off the ledges to aim at.");
    return;
  }
  if (word && word !== "") {
    reply("§cUse: /scriptevent season:climb [test on|off | reset | trap arrows|gust|darkness]");
    return;
  }
  const lines = [`§6The Long Climb: ${phase}${solo && phase !== "idle" ? " (solo)" : ""}${needsReset ? " (waiting to reset)" : ""}. Test mode ${testMode() ? "on" : "off"}.`];
  if (round) lines.push(`§7 Traps: ${crumbling.size} crumbling, ${icy.size} icy, ${moving.size} moving, ${live.size} launchers; ${round.events} timed traps so far.`);
  for (const { entry } of participants()) lines.push(`§7 ${entry.name}: ${progressText(entry)}, ${entry.falls} falls`);
  reply(lines.join("\n"));
});
