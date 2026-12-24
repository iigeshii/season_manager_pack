import { world, system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBlock, frameStand, frameBox, frameDirection, inWorldBox } from "./zone.js";
import { spawnTempleMob } from "./mobs.js";
import { overworld, now, playerById, send, ORDINAL, fragmentText, giveFragments, placeFragments, showReturnCountdown } from "./rooms.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: THE IRIS RUN (Speed, the orange gate)
//  Room seven, the boat race. Rules from the fabricator's concept.md and
//  script-todo.md (decided with the user, 2026-12-23: "the boat race..
//  maybe on a big eye course", the course cut through the pupil, bumping
//  allowed; all ice since the first ride: the pupil's pool of water made
//  riders get out to get back on the ice); every place is a hook (hooks.js).
//  The orange gate was the Overseer's Lock's (Wit), which waits for another.
//
//  The display. Over the hall's orange gate, a ledge laid in packed ice
//  (hooks: hall.gates.race.display_boat). Structures don't carry entities,
//  so the pack puts a boat there, and a check every 30 s (and on load) puts
//  it back if it's gone and removes any extra display boat, wherever it is
//  (only while the ledge's ice is there, so none fall).
//
//  Gates. Stepping into the hall's orange gate sends a player to the lock;
//  the lock's return gate sends them back. While a round is on, the hall
//  gate sends nobody.
//
//  Start. The button in the lock counts the players standing in the lock.
//  2 or more: a contest starts at once. Exactly 1: a solo form first (in
//  test mode it also offers Contest (test)). The bars open and the players
//  walk down the passage onto the start grid; once all are there (or after
//  30 s, when anyone not there is out) the bars close and each player is
//  put in a boat on a grid spot (9 spots behind the line, front row first),
//  facing down the course. Then a 3-2-1 count (user, 2026-12-23: "put you
//  in a boat, then count down 3 2 1, before letting you move"): gates of
//  orange glass stand across the course just ahead of the front row and
//  just behind the back row ("a starting gate.. and a gate behind the
//  player too.. then they disappear on the start of the race"). "Go"
//  takes them away.
//
//  The course. A figure eight of packed ice in an eye-shaped hall; the loops
//  cross at the pupil, an open round of blue ice in an iris of blue ice.
//  Off the course everything stands a block high, so a boat can't leave it.
//  Progress is counted along the hooks' centre line, a step at a time in
//  the race direction (a player is matched only to the points just ahead of
//  or behind where they were, so crossing at the pupil never confuses the
//  two passes, and a shortcut on foot counts for nothing). A lap is one
//  trip round the centre line from the start line. LAPS laps (the hooks').
//
//  Boats (user: bumping allowed). Boats bump each other. A player out of
//  their boat for a second (they crouched out, or it broke) is put back in
//  a new boat at their last point on the course, facing on. Boat items and
//  boats left empty are cleared. Players can't hurt each other (Resistance V,
//  Weakness).
//
//  Throwers (user, 2026-12-23: "about 12 throwers", doubled to 24 on
//  2026-12-24: "lets double the quantity of them", "just regular snow
//  golems, and the new mob that throws ice balls.. they can move and go on
//  the course too.. that's fine.. it's obstacles"; then, 2026-12-24: "keep
//  these mobs in place by putting them in their own boats all around the
//  outside of the course", and "frostbites on the outside, and snow golems
//  on the inside"). When the count starts, Frostbites sit in boats on the
//  hooks' outside spots and snow golems on the inside ones (the white
//  infield inside the loops), facing the course. Frostbites are named, so
//  they don't despawn away from players. Frostbites hold ice
//  balls and throw them at the racers; golems throw snowballs (at the
//  Frostbites by themselves, at the racers by the pack). Resistance V
//  keeps the racers from harm, the knockback stays. Every 10 s the pack
//  tops them back up, a thrower whose boat broke replaced in a new one;
//  the round's end removes them and their boats, and the reset clears
//  any snow trails off the hall's floor.
//
//  Contest. Places by finish order; a finisher waits in the passage by the
//  bars. Once the first player is in, the rest have FINISH_WINDOW_SECONDS to
//  finish; then (or when everyone is in, or at ROUND_MAX_SECONDS) the round
//  ends and anyone still racing is placed by how far round they got. 1st
//  earns 3 fragments, 2nd 2, everyone else 1 (placeFragments). A contest
//  down to one player before "Go" is played solo.
//
//  Solo. Against the clock: finish the laps within SOLO_MARKS seconds for 1,
//  2 or 3 fragments (the fastest mark pays 3; first guesses, set from play).
//  The round ends at the finish or after the slowest mark.
//
//  Lap, place and time are on the action bar. Results show in a title and
//  chat for 30 s (counted down on the action bar), then everyone in the room
//  past the bars goes back to the hall and the room resets: boats and boat
//  items cleared, the bars shut. A player who logs out during the round is
//  out and earns nothing.
//
//  Room state isn't saved: after a reload the room is reset before the
//  button works, and anyone found past the bars is sent to the hall.
//
//  Operator commands:
//    /scriptevent season:race                  status
//    /scriptevent season:race test on|off      test mode: alone, the solo form also offers a test contest
//    /scriptevent season:race reset            ends any round at once (no fragments) and resets the room
//    /scriptevent season:race laps <1-9>       laps per round until the next reload (default: the hooks')
// ─────────────────────────────────────────────

const R = HOOKS.rooms.race;
const HALL_GATE = HOOKS.hall.gates.race;

const TICKS = 1; // every tick: boats are fast
const COUNTDOWN_SECONDS = 3;
const WALK_IN_SECONDS = 30;
const RESULTS_SECONDS = R.results_seconds ?? 30;
const GATE_MESSAGE_TICKS = 60;
const TEST_MODE = "season:race_test";
const AIR = "minecraft:air";
const BARS = "minecraft:iron_bars";
const BOAT = "minecraft:boat"; // the display over the gate
// Racers ride chest boats: one seat, so no mob rides along (user, 2026-12-23: "fix the mob joining the boat by
// using a chest boat").
const RACE_BOAT = "minecraft:chest_boat";
// A Bedrock boat's model faces a quarter turn off its yaw (Geyser adds 90 to boats' yaw going to Bedrock; and the
// display boat, set to face along the ledge, pointed out over the hall). Every boat's yaw is the way it should
// face plus this (user, 2026-12-23: "it doesn't aim towards the start line").
const BOAT_YAW_OFFSET = 90;
const boatYaw = (yaw) => yaw + BOAT_YAW_OFFSET;
const BOAT_TAG = "season:race_boat";
const DISPLAY_TAG = "season:race_display";
const DISPLAY_TICKS = 600; // 30 s

const SOLO_MARKS = [150, 110, 80]; // seconds: finish within these for 1, 2, 3 fragments (first guesses)
const FINISH_WINDOW_SECONDS = 30; // contest: the rest's time once the first player is in
const ROUND_MAX_SECONDS = 300; // contest: never longer than this
const RESEAT_TICKS = 20; // out of a boat this long: back in one
const MATCH_AHEAD = 12; // centre-line points searched ahead of the last one (about 24 blocks)
const MATCH_BEHIND = 3;
const MATCH_REACH = 7; // blocks from the centre line: still on the course
const THROWER_TAG = "season:race_thrower"; // the mobs
const THROWER_BOAT_TAG = "season:race_thrower_boat"; // their boats (user, 2026-12-24: "keep these mobs in place by
// putting them in their own boats all around the outside of the course")
const THROWER_STANDING_TAG = "season:race_thrower_standing"; // a mob no boat would take: left on its feet
const THROWER_KINDS = ["minecraft:frostbite", "minecraft:snow_golem"]; // outside the course, inside the loops
// A named mob never despawns. Frostbites are hostile: one far from every player (32+ blocks, at random; 128+ at once)
// despawned, emptying its boat (user, 2026-12-24: "they are going out of loaded chunk range, so despawning").
const FROSTBITE_NAME = "§bFrostbite";
const THROWER_TOPUP_TICKS = 200; // 10 s
const START_GATE = "minecraft:orange_stained_glass"; // across the course, ahead of and behind the grid, for the count

// ── Places (world) ──────────────────────────

const hallGate = frameBox(HALL_GATE.trigger);
const hallArrival = frameStand(HALL_GATE.arrival);
const returnGate = frameBox(R.return_gate.trigger);
const lockArrival = frameStand(R.return_gate.arrival);
const lock = frameBox(R.gather_zone);
const startButton = frameBlock(R.start_button);
const startZone = frameBox(R.start_zone);
const passage = frameBox(R.passage);
const bars = R.game_gate_bars.map(frameBlock);
const hallBox = frameBox(R.hall);
const course = hallBox;
const GRID = R.start_grid.map(frameStand);
// User, 2026-12-24: "frostbites on the outside, and snow golems on the inside".
const THROWER_SPOTS = {
  "minecraft:frostbite": R.throwers.outside.map(frameStand),
  "minecraft:snow_golem": R.throwers.inside.map(frameStand),
};
const THROWERS = Object.values(THROWER_SPOTS).flat();
// The start gates: across the course two blocks ahead of the front row and two behind the back row (the course
// runs +x over the line; a boat is 1.4 long, so each leaves about 0.8 of a block). Each spans the grid's width and
// well past it (the course curves behind the grid); only course cells (air over ice) take glass.
const START_GATE_CELLS = (() => {
  const xs = R.start_grid.map((g) => g[0]);
  const zs = R.start_grid.map((g) => g[2]);
  const y = R.start_grid[0][1];
  const cells = [];
  for (const x of [Math.max(...xs) + 2, Math.min(...xs) - 2]) {
    for (let z = Math.min(...zs) - 12; z <= Math.max(...zs) + 12; z++) cells.push(frameBlock([x, y, z]));
  }
  return cells;
})();
const ICE = new Set(["minecraft:packed_ice", "minecraft:blue_ice"]);
const LINE = R.centreline.map(frameStand);
const N = LINE.length;
const DISPLAY = frameStand(HALL_GATE.display_boat);

function boxAround(blocks) {
  const pick = (axis, f) => f(...blocks.map((b) => b[axis]));
  return {
    min: { x: pick("x", Math.min), y: pick("y", Math.min), z: pick("z", Math.min) },
    max: { x: pick("x", Math.max), y: pick("y", Math.max), z: pick("z", Math.max) },
  };
}
const gateway = boxAround(bars);
const room = boxAround(
  [R.return_gate.trigger, R.gather_zone, R.hall, R.passage].flatMap((box) => {
    const { min, max } = frameBox(box);
    return [min, max];
  }).concat([course.min])
);
// The hall's box is the course's bounding box, and the lock room sits inside its corner: the lock isn't past the bars,
// nor are its walls (bars are thin, so a player can stand partly in the bars' block on the wall line).
const lockWalls = { min: { x: lock.min.x - 1, y: lock.min.y, z: lock.min.z - 1 }, max: { x: lock.max.x + 1, y: lock.max.y, z: lock.max.z + 1 } };
const pastBars = (location) =>
  inWorldBox(location, passage) || (inWorldBox(location, course) && !inWorldBox(location, lockWalls));

// Yaw (degrees) for a world step: 0 faces +Z (south), 90 faces -X (west).
const yawOf = (dx, dz) => (Math.atan2(-dx, dz) * 180) / Math.PI;
const START_YAW = (() => {
  const step = frameDirection(R.start_facing);
  return yawOf(step.x, step.z);
})();
const flat2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
// The direction of the course at centre-line point i.
function headingAt(i) {
  const a = LINE[(i - 1 + N) % N];
  const b = LINE[(i + 1) % N];
  return yawOf(b.x - a.x, b.z - a.z);
}

const sendToHall = (player) => send(player, hallArrival, HALL_GATE.facing_into_room);
const sendToLock = (player) => send(player, lockArrival, R.return_gate.facing_into_room);
const sendToPassage = (player) => {
  const p = { x: (passage.min.x + passage.max.x + 1) / 2, y: passage.min.y, z: (passage.min.z + passage.max.z + 1) / 2 };
  player.teleport(p, { dimension: overworld(), rotation: { x: 0, y: START_YAW } });
};
const inTemple = (player) => player.isValid() && player.dimension.id === TEMPLE_DIMENSION;

// ── State ───────────────────────────────────

let phase = "idle"; // idle | walk_in | countdown | round | results
let phaseEnds = 0; // tick
let solo = false;
let testContest = false;
let laps = R.laps ?? 3;
let lastSecondShown = -1;
// id → { name, spot, idx, progress, finishedAt, offSince, reseats, place }
const players = new Map();
let round; // { start, firstIn }
let asking;
let needsReset = true;
const gateMessageAt = new Map();

const testMode = () => world.getDynamicProperty(TEST_MODE) === true;
const roomLoaded = () => {
  try {
    const d = overworld();
    return d.getBlock(startButton) !== undefined && [0, Math.floor(N / 3), Math.floor((2 * N) / 3)].every((i) => d.getBlock(LINE[i]) !== undefined);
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

const racing = () => participants().filter(({ entry }) => entry.finishedAt === undefined);
// Laps done (user, 2026-12-23: "shouldn't it be 0/3 laps, and you complete as soon as you get to 3/3"): 0 at the
// start; the round's finish is at laps * N, the moment this reaches laps.
const lapsDone = (entry) => Math.min(laps, Math.max(0, Math.floor(entry.progress / N)));

// ── Blocks and entities ─────────────────────

// ── Throwers ────────────────────────────────

const throwerFails = new Map(); // type → tick of the last warning
const THROWER_WARN_TICKS = 1200;
let unloadedWarned = false;

// Frostbites throw ice balls only while they hold some (about one in four spawns with them), so every thrower
// Frostbite gets a stack in its hand, refilled at each top-up (user, 2026-12-23: "spawn the frostbites with ice
// balls").
const ICE_BALLS = "minecraft:ice_ball";
const ICE_BALL_STACK = 16;
let armWarned = false;
function arm(mob) {
  if (mob.typeId !== "minecraft:frostbite") return;
  try {
    mob.runCommand(`replaceitem entity @s slot.weapon.mainhand 0 ${ICE_BALLS} ${ICE_BALL_STACK}`);
  } catch (e) {
    if (!armWarned) console.warn(`[Iris Run] couldn't give a Frostbite ice balls: ${e}`);
    armWarned = true;
  }
}

// Nothing harms a thrower (a snow golem takes damage in a warm biome; Frostbites and golems fight each other), so the
// 12 stay 12. Renewed with every top-up.
function shield(mob) {
  mob.addEffect("resistance", THROWER_TOPUP_TICKS + 40, { amplifier: 4, showParticles: false });
  mob.addEffect("fire_resistance", THROWER_TOPUP_TICKS + 40, { amplifier: 0, showParticles: false });
}

// Each kind back up to its own spots (Frostbites outside the course, snow golems inside the loops), each thrower in
// its own boat on a free spot (no thrower on it), the loaded spots furthest from any racer first. A thrower out of its boat (ice balls break boats) is
// removed, and so is an empty thrower boat: the next top-up puts both back. A spot whose chunk isn't loaded is
// skipped and tried again at the next top-up: with the temple's ticking area missing, only chunks near a player run
// (the course's far side is over 100 blocks from the grid).
function topUpThrowers() {
  for (const boat of entitiesInRoom({ type: BOAT, tags: [THROWER_BOAT_TAG] })) {
    if (riders(boat).length > 0) continue;
    try {
      boat.remove();
    } catch {
      // gone
    }
  }
  const alive = [];
  for (const mob of entitiesInRoom({ tags: [THROWER_TAG] })) {
    try {
      const seated = mob.getComponent("minecraft:riding")?.entityRidingOn?.hasTag(THROWER_BOAT_TAG);
      if (!seated && !mob.hasTag(THROWER_STANDING_TAG)) {
        mob.remove();
        continue;
      }
      shield(mob);
      arm(mob);
      if (mob.typeId === "minecraft:frostbite" && !mob.nameTag) mob.nameTag = FROSTBITE_NAME;
      alive.push(mob);
    } catch {
      // gone
    }
  }
  const racers = participants().map(({ player }) => player.location);
  const clearance = (spot) => Math.min(Infinity, ...racers.map((r) => flat2(r, spot)));
  const loaded = (spot) => {
    try {
      return overworld().getBlock(spot) !== undefined;
    } catch {
      return false;
    }
  };
  if (THROWERS.some((spot) => !loaded(spot)) && !unloadedWarned) {
    console.warn(`[Iris Run] some thrower spots aren't loaded: check that /tickingarea list shows season_temple.`);
    unloadedWarned = true;
  }
  const taken = alive.map((mob) => mob.location);
  for (const type of THROWER_KINDS) {
    const spots = THROWER_SPOTS[type];
    const missing = spots.length - alive.filter((e) => e.typeId === type).length;
    const free = spots.filter((spot) => loaded(spot) && !taken.some((at) => flat2(at, spot) < 2.25))
      .sort((a, b) => clearance(b) - clearance(a));
    for (const spot of free.slice(0, Math.max(0, missing))) placeThrower(type, spot);
  }
}

// A boat on the spot, facing the course, and a thrower in it.
function placeThrower(type, spot) {
  let boat;
  try {
    const [i] = nearest(spot, 0);
    const yaw = yawOf(LINE[i].x - spot.x, LINE[i].z - spot.z);
    boat = overworld().spawnEntity(BOAT, spot);
    boat.addTag(THROWER_BOAT_TAG);
    boat.teleport(spot, { dimension: overworld(), rotation: { x: 0, y: boatYaw(yaw) } });
    const mob = spawnTempleMob(type, spot); // the temple's no-mobs rule removes any mob spawned another way
    mob.addTag(THROWER_TAG);
    if (type === "minecraft:frostbite") mob.nameTag = FROSTBITE_NAME; // or it despawns away from players
    shield(mob);
    arm(mob);
    if (!(boat.getComponent("minecraft:rideable")?.addRider(mob) ?? false)) {
      mob.addTag(THROWER_STANDING_TAG); // no seat for it: it throws on foot
      boat.remove();
    }
  } catch (e) {
    try {
      if (boat?.isValid() && riders(boat).length === 0) boat.remove();
    } catch {
      // gone
    }
    if (now() - (throwerFails.get(type) ?? -THROWER_WARN_TICKS) >= THROWER_WARN_TICKS) {
      console.warn(`[Iris Run] couldn't place ${type} at ${Math.floor(spot.x)} ${Math.floor(spot.y)} ${Math.floor(spot.z)}: ${e}`);
      throwerFails.set(type, now());
    }
  }
}

// Snow golems only target monsters, never players (user, 2026-12-23: "the ice golems don't throw at players?"), so
// each thrower golem also throws a snowball at the nearest racer still racing within GOLEM_REACH, once a second (about
// vanilla's pace), leading the boat and lifting for the drop, if nothing solid is in the way. No damage, knockback only.
const GOLEM_REACH = 12;
const SNOWBALL_SPEED = 1.5; // blocks a tick, as vanilla's throw
const SNOWBALL_GRAVITY = 0.03;
function golemsThrow() {
  const targets = racing().map(({ player }) => player).filter((p) => p.isValid());
  if (targets.length === 0) return;
  for (const golem of entitiesInRoom({ type: "minecraft:snow_golem", tags: [THROWER_TAG] })) {
    try {
      const from = golem.getHeadLocation();
      let best;
      let bestD = GOLEM_REACH * GOLEM_REACH;
      for (const p of targets) {
        const h = p.getHeadLocation();
        const d = (h.x - from.x) ** 2 + (h.y - from.y) ** 2 + (h.z - from.z) ** 2;
        if (d < bestD) [best, bestD] = [p, d];
      }
      if (!best) continue;
      const boat = riddenBoat(best);
      const v0 = (boat ?? best).getVelocity();
      const h = best.getHeadLocation();
      const t = Math.sqrt(bestD) / SNOWBALL_SPEED; // ticks to get there
      const aim = { x: h.x + v0.x * t, y: h.y - 0.4, z: h.z + v0.z * t };
      const dx = aim.x - from.x, dy = aim.y - from.y, dz = aim.z - from.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const hit = overworld().getBlockFromRay(from, { x: dx / d, y: dy / d, z: dz / d }, { maxDistance: d, includeLiquidBlocks: false, includePassableBlocks: false });
      if (hit) continue; // a wall or the infield's edge in the way
      const start = { x: from.x + (dx / d) * 0.8, y: from.y + (dy / d) * 0.8, z: from.z + (dz / d) * 0.8 };
      const v = { x: (dx / d) * SNOWBALL_SPEED, y: (dy / d) * SNOWBALL_SPEED + (SNOWBALL_GRAVITY * t) / 2, z: (dz / d) * SNOWBALL_SPEED };
      const ball = overworld().spawnEntity("minecraft:snowball", start);
      const projectile = ball.getComponent("minecraft:projectile");
      try {
        if (projectile) projectile.owner = golem; // the hit counts as the golem's
      } catch {
        // read-only here: an ownerless snowball hits just the same
      }
      if (projectile?.shoot) projectile.shoot(v);
      else ball.applyImpulse(v);
      try {
        overworld().playSound("mob.snowgolem.shoot", from);
      } catch {
        // no sound
      }
    } catch {
      // the golem's chunk isn't running, or it's gone
    }
  }
}

// Wherever they've wandered (loaded chunks).
function removeThrowers() {
  const all = [THROWER_TAG, THROWER_BOAT_TAG].flatMap((tag) => overworld().getEntities({ tags: [tag] }));
  for (const e of all) {
    try {
      e.remove();
    } catch {
      // already gone
    }
  }
}

// The snow golems' trails, off the course and the infield.
function clearSnow() {
  const { min, max } = hallBox;
  for (const y of [min.y, min.y + 1]) {
    try {
      overworld().runCommand(`fill ${min.x} ${y} ${min.z} ${max.x} ${y} ${max.z} air replace snow_layer`);
    } catch {
      // chunk not loaded
    }
  }
}

// Only course air (over ice) turns to glass, and only that glass back to air.
function setStartGate(up) {
  for (const b of START_GATE_CELLS) {
    try {
      const block = overworld().getBlock(b);
      if (!block) continue;
      if (up && block.typeId === AIR && ICE.has(overworld().getBlock({ x: b.x, y: b.y - 1, z: b.z })?.typeId)) block.setType(START_GATE);
      else if (!up && block.typeId === START_GATE) block.setType(AIR);
    } catch {
      // chunk not loaded
    }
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

function entitiesInRoom(options) {
  const { min, max } = room;
  try {
    return overworld().getEntities({ ...options, location: min, volume: { x: max.x - min.x + 1, y: max.y - min.y + 2, z: max.z - min.z + 1 } });
  } catch {
    return []; // chunk not loaded
  }
}

function riddenBoat(player) {
  try {
    const on = player.getComponent("minecraft:riding")?.entityRidingOn;
    return on?.isValid() && on.typeId === RACE_BOAT ? on : undefined;
  } catch {
    return undefined;
  }
}

function riders(boat) {
  try {
    return boat.getComponent("minecraft:rideable")?.getRiders() ?? [];
  } catch {
    return [];
  }
}

// Every boat in the room (ours, or placed or dropped somehow) and every
// dropped item: gone. With `keepRidden`, boats with a racer in them stay.
function clearBoats(keepRidden = false) {
  for (const boat of [RACE_BOAT, BOAT].flatMap((type) => entitiesInRoom({ type }))) {
    if (keepRidden && riders(boat).some((r) => players.has(r.id))) continue;
    if (keepRidden && boat.hasTag(THROWER_BOAT_TAG)) continue; // the throwers' (topUpThrowers tends them)
    try {
      boat.remove();
    } catch {
      // already gone
    }
  }
  for (const item of entitiesInRoom({ type: "minecraft:item" })) {
    try {
      item.remove();
    } catch {
      // already gone
    }
  }
}

// Boat items picked up in the room don't leave it.
function stripBoatItems(player) {
  const container = player.getComponent("minecraft:inventory")?.container;
  if (!container) return;
  for (let slot = 0; slot < container.size; slot++) {
    const item = container.getItem(slot);
    if (item && (item.typeId.endsWith("_boat") || item.typeId === "minecraft:chest")) container.setItem(slot); // a broken chest boat drops both
  }
}

// A boat on a spot, facing yaw, with the player in it. True if seated.
function seat(player, spot, yaw) {
  const old = riddenBoat(player);
  if (old) return true;
  player.teleport(spot, { dimension: overworld(), rotation: { x: 0, y: yaw } });
  const at = { x: spot.x, y: spot.y + 0.1, z: spot.z };
  const boat = overworld().spawnEntity(RACE_BOAT, at);
  boat.addTag(BOAT_TAG);
  boat.setRotation({ x: 0, y: boatYaw(yaw) });
  boat.teleport(at, { dimension: overworld(), rotation: { x: 0, y: boatYaw(yaw) } }); // a teleport syncs the turn
  const ok = boat.getComponent("minecraft:rideable")?.addRider(player) ?? false;
  if (!ok) boat.remove();
  return ok;
}

// ── The display boat over the orange gate ───

function tendDisplay() {
  try {
    // Every display boat loaded, nearest the ledge first: keep that one, remove the rest (e.g. the ones that fell
    // to the floor when the pack ran before the ledge was built).
    const away = (e) => flat2(e.location, DISPLAY) + (e.location.y - DISPLAY.y) ** 2;
    const found = overworld().getEntities({ type: BOAT, tags: [DISPLAY_TAG] }).sort((a, b) => away(a) - away(b));
    for (const extra of found.slice(1)) extra.remove();
    // No ledge under the spot (structure not loaded yet): spawn nothing, or it falls.
    const under = overworld().getBlock({ x: DISPLAY.x, y: DISPLAY.y - 1, z: DISPLAY.z });
    if (under?.typeId !== "minecraft:packed_ice") {
      for (const boat of found.slice(0, 1)) boat.remove();
      return;
    }
    let boat = found[0];
    if (!boat) {
      boat = overworld().spawnEntity(BOAT, { x: DISPLAY.x, y: DISPLAY.y + 0.1, z: DISPLAY.z });
      boat.addTag(DISPLAY_TAG);
    }
    const step = frameDirection(HALL_GATE.display_facing);
    boat.teleport(DISPLAY, { dimension: overworld(), rotation: { x: 0, y: boatYaw(yawOf(step.x, step.z)) } }); // in place, along the ledge
  } catch (e) {
    console.warn(`[Iris Run] display boat not placed (chunk not loaded?): ${e}`);
  }
}

system.runTimeout(tendDisplay, 100);
runTicking(tendDisplay, DISPLAY_TICKS);
runTicking(() => {
  if (phase === "idle") removeThrowers(); // left over (e.g. the pack reloaded mid-round)
}, DISPLAY_TICKS);

// ── Starting ────────────────────────────────

function inLock() {
  return world.getAllPlayers().filter((p) => inTemple(p) && inWorldBox(p.location, lock));
}

const soloLine = () => `${laps} laps: under ${SOLO_MARKS[2]} s for 3 fragments, ${SOLO_MARKS[1]} s for 2, ${SOLO_MARKS[0]} s for 1. Crouch to get out if you're stuck.`;
const contestLine = () => `${laps} laps, first home wins. Bumping's allowed. Crouch to get out if you're stuck.`;

async function askSolo(player) {
  asking = player.id;
  const form = new ActionFormData().title("The Iris Run: solo").body(soloLine()).button("Start solo");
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
    starter?.sendMessage("§eStand in the lock to start an Iris Run round.");
    return;
  }
  if (here.length > GRID.length) {
    starter?.sendMessage(`§eThe grid has ${GRID.length} places: no more than ${GRID.length} in the lock, please.`);
    return;
  }
  if (here.length >= 2) {
    begin(here, false);
    return;
  }
  const player = here[0];
  if (starter && starter.id !== player.id) {
    starter.sendMessage("§eStand in the lock to start an Iris Run round.");
    return;
  }
  askSolo(player);
}

function begin(list, isSolo, isTestContest = false) {
  solo = isSolo;
  testContest = isTestContest;
  players.clear();
  for (const player of list) {
    players.set(player.id, { name: player.name, spot: 0, idx: 0, progress: 0, finishedAt: undefined, offSince: undefined, reseats: 0, place: 1 });
  }
  round = undefined;
  clearBoats();
  setBars(true);
  tell(`§a${solo ? soloLine() : contestLine()}`);
  phase = "walk_in";
  phaseEnds = now() + WALK_IN_SECONDS * 20;
  lastSecondShown = -1;
}

function checkSolo() {
  if (solo || testContest || players.size !== 1) return;
  solo = true;
  tell(`§aSolo now: ${soloLine()}`);
}

// The nearest centre-line point to a location, searched in a window
// round `from` (or everywhere): [index, squared distance].
function nearest(location, from, ahead = N, behind = 0) {
  let best = -1;
  let bestD = Infinity;
  for (let k = -behind; k <= ahead && k < N; k++) {
    const i = (((from + k) % N) + N) % N;
    const d = flat2(location, LINE[i]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return [best, bestD];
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
    if (pastBars(player.location) || inWorldBox(player.location, gateway)) sendToLock(player);
  }
  setBars(false);
  if (players.size === 0) {
    resetRoom();
    return;
  }
  checkSolo();
  // A grid spot each, front row first, in the order they reached the lock.
  participants().forEach(({ player, entry }, i) => {
    entry.spot = i;
    const [idx] = nearest(GRID[i], 0);
    entry.idx = idx;
    entry.progress = idx > N / 2 ? idx - N : idx; // behind the line: a little under 0
    seat(player, GRID[i], START_YAW); // tried again every tick of the count if it didn't take
  });
  setStartGate(true);
  topUpThrowers();
  phase = "countdown";
  phaseEnds = now() + COUNTDOWN_SECONDS * 20;
  lastSecondShown = -1;
}

function beginRound() {
  const tick = now();
  setStartGate(false);
  for (const { player, entry } of participants()) {
    if (!riddenBoat(player) && !seat(player, GRID[entry.spot], START_YAW)) entry.offSince = tick - RESEAT_TICKS; // try again at once
  }
  round = { start: tick, firstIn: undefined };
  phase = "round";
  for (const { player } of participants()) {
    player.onScreenDisplay.setTitle("§aGo!", { fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 10 });
    player.playSound("note.pling", { pitch: 2 });
  }
}

// ── The round ───────────────────────────────

function follow(player, entry, tick) {
  const boat = riddenBoat(player);
  if (!boat) {
    if (entry.offSince === undefined) entry.offSince = tick;
    if (tick - entry.offSince < RESEAT_TICKS) return;
    const i = entry.idx;
    if (seat(player, LINE[i], headingAt(i))) {
      entry.offSince = undefined;
      entry.reseats++;
    }
    return;
  }
  entry.offSince = undefined;
  const [i, d] = nearest(boat.location, entry.idx, MATCH_AHEAD, MATCH_BEHIND);
  if (i >= 0 && d <= MATCH_REACH * MATCH_REACH) {
    let delta = i - entry.idx;
    if (delta > N / 2) delta -= N;
    if (delta < -N / 2) delta += N;
    entry.progress += delta;
    entry.idx = i;
  }
  if (entry.progress >= laps * N) finish(player, entry, tick);
}

function finish(player, entry, tick) {
  entry.finishedAt = tick;
  const boat = riddenBoat(player);
  if (boat) boat.remove();
  const seconds = ((tick - round.start) / 20).toFixed(1);
  if (round.firstIn === undefined) round.firstIn = tick;
  if (solo) return;
  const place = participants().filter(({ entry: e }) => e.finishedAt !== undefined && e.finishedAt < tick).length + 1;
  sendToPassage(player);
  player.onScreenDisplay.setTitle(place === 1 ? "§aFirst home!" : `§a${ORDINAL(place)} home`, { subtitle: `${seconds} s`, fadeInDuration: 5, stayDuration: 40, fadeOutDuration: 10 });
  tell(`§e${entry.name}§f is home ${ORDINAL(place)} (${seconds} s).`);
}

function stepRound() {
  const tick = now();
  for (const { player, entry } of participants()) {
    if (entry.finishedAt === undefined) follow(player, entry, tick);
  }
  const seconds = (tick - round.start) / 20;
  const left = racing();
  if (solo) {
    if (left.length === 0 || seconds >= SOLO_MARKS[0]) endRound();
  } else if (left.length === 0 || seconds >= ROUND_MAX_SECONDS) endRound();
  else if (round.firstIn !== undefined && tick - round.firstIn >= FINISH_WINDOW_SECONDS * 20) endRound();
  if (phase === "round" && tick % 20 === 0) clearBoats(true); // empty boats and dropped items
  if (phase !== "round") return;
  if (tick % THROWER_TOPUP_TICKS === 0) topUpThrowers();
  if (tick % 20 === 10) golemsThrow();
  if (tick % 4 === 0) showProgress(tick);
}

function showProgress(tick) {
  const seconds = Math.floor((tick - round.start) / 20);
  const list = standings();
  for (const { player, entry } of list) {
    if (entry.finishedAt !== undefined) {
      if (!solo) player.onScreenDisplay.setActionBar(`§aHome ${ORDINAL(entry.place)}   §f${seconds}s`);
      continue;
    }
    const lap = `§f${lapsDone(entry)}/${laps} laps`;
    if (solo) {
      const mark = SOLO_MARKS.slice().reverse().find((m) => seconds < m);
      player.onScreenDisplay.setActionBar(`${lap}   §a${seconds}s${mark ? `   §7(${mark}s mark)` : ""}`);
    } else {
      const window = round.firstIn !== undefined ? `   §e${Math.max(0, FINISH_WINDOW_SECONDS - Math.floor((tick - round.firstIn) / 20))}s to finish` : "";
      player.onScreenDisplay.setActionBar(`${lap}   §f${ORDINAL(entry.place)} of ${list.length}   §a${seconds}s${window}`);
    }
  }
}

// Places: finishers by when they got in, then by how far round they are.
function standings() {
  const list = participants();
  const score = ({ entry }) => (entry.finishedAt !== undefined ? [0, entry.finishedAt] : [1, -entry.progress]);
  const better = (a, b) => {
    const sa = score(a);
    const sb = score(b);
    for (let k = 0; k < 2; k++) if (sa[k] !== sb[k]) return sa[k] < sb[k];
    return false;
  };
  for (const s of list) s.entry.place = 1 + list.filter((o) => better(o, s)).length;
  list.sort((a, b) => a.entry.place - b.entry.place || a.entry.name.localeCompare(b.entry.name));
  return list;
}

function progressText(entry) {
  if (entry.finishedAt !== undefined) return `finished in ${((entry.finishedAt - round.start) / 20).toFixed(1)} s`;
  const done = Math.max(0, entry.progress) / N;
  return `${Math.floor(done)} lap${Math.floor(done) === 1 ? "" : "s"} and ${Math.round((done % 1) * 100)}% round`;
}

function endRound() {
  const tick = now();
  if (solo) {
    const s = participants()[0];
    if (s) {
      const { player, entry } = s;
      const finished = entry.finishedAt !== undefined;
      const seconds = finished ? (entry.finishedAt - round.start) / 20 : Infinity;
      const fragments = SOLO_MARKS.filter((m) => seconds <= m).length;
      giveFragments(player, fragments);
      const paid = fragments > 0 ? `+${fragmentText(fragments)}` : `Finish within ${SOLO_MARKS[0]} s for a fragment`;
      player.onScreenDisplay.setTitle(finished ? "§aHome!" : "§cOut of time", { subtitle: paid, fadeInDuration: 5, stayDuration: 100, fadeOutDuration: 20 });
      player.sendMessage(`§6The Iris Run: you ${progressText(entry)}${fragments > 0 ? `, ${fragmentText(fragments)}` : ""}.`);
    }
  } else {
    const results = standings();
    for (const { player, entry } of results) {
      const fragments = placeFragments(entry.place);
      giveFragments(player, fragments);
      player.onScreenDisplay.setTitle(entry.place === 1 ? "§aYou win!" : `§a${ORDINAL(entry.place)} place`, {
        subtitle: `${progressText(entry)} · +${fragmentText(fragments)}`,
        fadeInDuration: 5,
        stayDuration: 100,
        fadeOutDuration: 20,
      });
    }
    const lines = results.map(({ entry }) => `§e${ORDINAL(entry.place)}§f ${entry.name}: ${progressText(entry)}, ${fragmentText(placeFragments(entry.place))}`);
    tell(`§6The Iris Run: final standings:\n${lines.join("\n")}`);
  }
  clearBoats(); // everyone out of the boats, onto the ice
  removeThrowers();
  round = { ...round, ended: tick };
  phase = "results";
  phaseEnds = tick + RESULTS_SECONDS * 20;
  lastSecondShown = -1;
}

// Who goes back to the hall when the results end.
const returning = () => world.getAllPlayers().filter((player) => inTemple(player) && pastBars(player.location));

function closeRoom() {
  clearBoats();
  for (const player of returning()) {
    stripBoatItems(player);
    sendToHall(player);
  }
  resetRoom();
}

function resetRoom() {
  players.clear();
  round = undefined;
  solo = false;
  testContest = false;
  for (const player of world.getAllPlayers()) {
    if (inTemple(player) && inWorldBox(player.location, gateway)) sendToLock(player);
  }
  setBars(false);
  setStartGate(false);
  clearBoats();
  removeThrowers();
  clearSnow();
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
    starter?.sendMessage("§eAn Iris Run round is already on.");
    return;
  }
  if (asking) {
    if (starter && starter.id !== asking) starter.sendMessage("§eSomeone is choosing whether to play solo; wait a moment and press again.");
    return;
  }
  if (needsReset) {
    starter?.sendMessage("§eThe Iris Run isn't ready yet (the course isn't loaded). Check that §f/tickingarea list§e shows season_temple.");
    return;
  }
  pressStart(starter);
});

// ── Leaving ─────────────────────────────────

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
      player.sendMessage("§eAn Iris Run round is on. Try again when it's over.");
    }
  } else if (inWorldBox(player.location, returnGate)) {
    sendToHall(player);
  }
}

function perPlayer(player) {
  if (!inWorldBox(player.location, room)) return;
  const entry = players.get(player.id);
  // Nobody hurts anybody here (user: bumping, not hitting).
  if (now() % 10 === 0) {
    player.addEffect("resistance", 30, { amplifier: 4, showParticles: false });
    player.addEffect("weakness", 30, { amplifier: 255, showParticles: false });
  }
  if (!pastBars(player.location)) return;
  if (phase === "idle") sendToHall(player); // e.g. logged in here after a round
  else if (!entry) {
    if (!riddenBoat(player)) sendToLock(player); // not in this round
  } else if (phase === "countdown") {
    const spot = GRID[entry.spot];
    if (!riddenBoat(player)) seat(player, spot, START_YAW); // crouched out, or the first seat didn't take
  } else if (phase === "round" && entry.finishedAt !== undefined && !solo && !inWorldBox(player.location, passage)) {
    sendToPassage(player); // finishers watch from the passage, off the course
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
      player.onScreenDisplay.setActionBar(there ? "§aWaiting for everyone to get to the grid..." : `§aWalk down onto the start grid §f${left}s`);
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
      console.warn(`[Iris Run] check failed for ${player.name}: ${e}`);
    }
  }

  try {
    if (phase !== "idle" && participants().length === 0) {
      closeRoom();
      return;
    }
    if (phase === "walk_in") tendWalkIn();
    else if (phase === "countdown" && now() >= phaseEnds) beginRound();
    else if (phase === "round") stepRound();
    else if (phase === "results" && now() >= phaseEnds) closeRoom();
    everySecond();
  } catch (e) {
    console.warn(`[Iris Run] round step failed: ${e}`);
  }
}, TICKS);

// ── Operator commands ───────────────────────

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:race") return;
  const source = event.sourceEntity;
  const reply = (text) => (source?.typeId === "minecraft:player" ? source.sendMessage(text) : console.warn(text));
  const [word, arg] = event.message.trim().toLowerCase().split(/\s+/);

  if (word === "test" && (arg === "on" || arg === "off")) {
    world.setDynamicProperty(TEST_MODE, arg === "on" ? true : undefined);
    reply(`§6Iris Run test mode: ${testMode() ? "on (alone, the solo form also offers a test contest)" : "off"}.`);
    return;
  }
  if (word === "reset") {
    if (!roomLoaded()) {
      needsReset = true;
      reply("§eThe Iris Run's chunks aren't loaded; it resets when they are.");
      return;
    }
    tell("§eThe Iris Run round was stopped by an operator.");
    closeRoom();
    reply("§6The Iris Run is reset.");
    return;
  }
  if (word === "laps") {
    const n = Number(arg);
    if (!Number.isInteger(n) || n < 1 || n > 9) {
      reply("§cUse: /scriptevent season:race laps <1-9>");
      return;
    }
    if (phase !== "idle") {
      reply("§eNot during a round.");
      return;
    }
    laps = n;
    reply(`§6Iris Run: ${laps} lap${laps === 1 ? "" : "s"} a round until the next reload (the hooks say ${R.laps}).`);
    return;
  }
  if (word && word !== "") {
    reply("§cUse: /scriptevent season:race [test on|off | reset | laps <1-9>]");
    return;
  }
  const lines = [`§6The Iris Run: ${phase}${solo && phase !== "idle" ? " (solo)" : ""}${needsReset ? " (waiting to reset)" : ""}. ${laps} laps, ${R.lap_blocks} blocks a lap. Test mode ${testMode() ? "on" : "off"}.`];
  const throwers = entitiesInRoom({ tags: [THROWER_TAG] });
  lines.push(`§7Throwers: ${throwers.length} of ${THROWERS.length} (${THROWER_KINDS.map((type) => `${throwers.filter((e) => e.typeId === type).length} ${type.replace("minecraft:", "")}`).join(", ")})${throwerFails.size ? `; spawn failed for ${[...throwerFails.keys()].join(", ")} (see the content log)` : ""}.`);
  if (round && phase === "round") {
    for (const { entry } of standings()) lines.push(`§7 ${ORDINAL(entry.place)} ${entry.name}: ${progressText(entry)}, back in a boat ${entry.reseats} time${entry.reseats === 1 ? "" : "s"}`);
  }
  reply(lines.join("\n"));
});
