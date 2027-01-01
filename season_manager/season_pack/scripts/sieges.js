import { world, system, BlockPermutation, GameMode, ItemStack } from "@minecraft/server";
import { choosePrize, freeSlots } from "./prizes.js";
import { unlockVillageDishes, lockVillageDishes } from "./dishes.js";
import { commandPlayer } from "./command_source.js";

// ─────────────────────────────────────────────
//  VILLAGE SIEGES
//  A scripted, beefed-up raid on a village, aimed at stealing its seal.
//  See docs/brainstorm/2026-12-15-village-sieges.md for the story.
//
//  Starting one (an admin, standing near the village centre):
//    /function season/siege_<village>   (desert, snowy, taiga or savanna)
//  The pack looks for the village bell within SEARCH_RADIUS blocks and
//  builds a pedestal with the village's seal on it a few blocks from the
//  bell (or near the admin, if there's no bell). Then the waves come.
//
//  The seal:
//  - Seal-seekers (unarmed pillagers named "Seal-seeker") ignore players
//    and walk to the seal. They find their way by "attacking" an
//    invisible marker on it (entities/seal_marker.json).
//  - A seeker standing at the seal pries it loose over PRY_TICKS, with
//    progress shown to everyone nearby. Killing it stops the prying.
//  - A seeker that gets the seal becomes the thief: it carries the seal
//    and runs for the village edge (another marker, VILLAGE_RADIUS + a
//    bit out, on the side the last wave came from). If it gets more than
//    VILLAGE_RADIUS blocks from the pedestal, the seal is lost.
//  - Kill the thief and the seal drops where it fell. Other seekers go
//    for it there and can take it again (PICKUP_TICKS).
//  - Players can never pick the seal up. The pedestal and the seal can't
//    be broken by anyone outside creative, and during a siege nobody can
//    place blocks right next to the seal, so it can't be walled in. Nor
//    moated (user, 2027-01-01: players poured water round it and the
//    seekers couldn't get through): no emptying a bucket within
//    FLUID_RADIUS of the seal, and any water or lava that wasn't there
//    at the start (a dispenser, or flowing in from further off) is
//    cleared from round the pedestal once a second. The village's own
//    water (wells, farms) is noted at the start and left alone.
//  - Nor fenced off (user, 2027-01-01: "walls, fences, enclosing in glass..
//    the seeker just destroys or removes it"). Every block a player
//    (outside creative) places in the village during a siege is noted. A
//    seeker that hasn't got a block closer to the seal for STALL_TICKS
//    breaks the nearest such block within BREAK_REACH, the one nearest the
//    seal first, one every BREAK_GAP_TICKS; it drops as an item. Only
//    blocks placed during the siege: the village's own houses and fences
//    are never touched. A seeker stuck for WARP_TICKS with nothing it may
//    break (a dug trench, walls built before the siege, terrain) finds a
//    way through: it's moved next to the seal. Not while a player is
//    fighting it (hit in the last HIT_GRACE_TICKS). The thief does the
//    same on its way out, toward its exit: it breaks placed blocks in
//    its way, or scrambles 3-8 blocks on past what holds it (not all the
//    way out, so it can still be run down).
//  - When the last wave is beaten, a seal that didn't escape goes back on
//    its pedestal: saved.
//
//  The siege ends:
//  - Saved or lost, when every wave has been spawned and every siege mob
//    is dead. It goes on after a seal is lost, to the last wave.
//  - Lost, if nobody is within PRESENCE_RADIUS of the pedestal for
//    ABANDON_TICKS: the siege mobs and the seal are removed.
//  - By an admin (see Commands below).
//
//  When it ends saved or lost, every defender gets an Overseer's Favor and
//  a prize chest appears by the pedestal: one prize each (see Rewards),
//  and the village teaches its dish (dishes.js).
//
//  Each result is saved with the world (RECORDS_PROPERTY): saved or lost,
//  the date, and who took part. A village that has a result can't be
//  sieged again until an admin clears it.
//
//  Commands (/scriptevent needs operator permission):
//    /scriptevent season:siege start <village>   (or /function season/siege_<village>)
//    /scriptevent season:siege status            seals, and the running siege
//    /scriptevent season:siege wave <n>          jump the running siege to wave n (testing)
//    /scriptevent season:siege end               finish now: stragglers removed, saved unless already lost
//    /scriptevent season:siege cancel            stop, remove mobs, pedestal and seal; nothing recorded
//    /scriptevent season:siege closechest <village>  remove just its prize chest
//    /scriptevent season:siege placechest <village>  put its prize chest where you stand (if it had no room)
//    /scriptevent season:siege clear <village>   forget its result, remove its pedestal, seal and chest (testing)
//
//  If the world reloads during a siege, the siege doesn't resume: its
//  mobs and markers are removed as they load, the seal goes back on its
//  pedestal (unless it was already lost), and nothing is recorded. Start
//  it again; the same pedestal is reused.
// ─────────────────────────────────────────────

const OVERWORLD = "minecraft:overworld";
const MARKER = "season:seal_marker";
// Every siege mob carries this tag. The entity files' hurt_by_target
// filters skip attackers that have it, so siege mobs never turn on each
// other, and main.js lets banned mobs (piglins, brutes) with it stay.
export const MOB_TAG = "season:siege_mob";
// Camel husks: removed with the siege, but not counted as mobs left to
// kill, since one whose riders are dead is passive and would hold up the end.
const MOUNT_TAG = "season:siege_mount";
// Vexes a siege evoker summons: a wave isn't cleared until they're gone
// too, and they're removed with the siege. Not counted on the wave bar.
const VEX_TAG = "season:siege_vex";
const SEEKER_TAG = "season:siege_seeker";
const START_TAG = "season:siege_start_pending";

const STATE_PROPERTY = "season:siege_active"; // the running siege, for clean-up after a reload
const RECORDS_PROPERTY = "season:seal_records"; // results, by village
const PEDESTALS_PROPERTY = "season:seal_pedestals"; // pedestal and seal positions, by village
const VILLAGER_TYPES = ["minecraft:villager_v2", "minecraft:villager"];
const MIN_VILLAGERS = 3; // after a siege, never fewer than this
const OWED_PROPERTY = "season:siege_tokens_owed"; // defender name → Overseer's Favors owed (offline at the end)
const TOKEN_ID = "newhaven:wyatt_token"; // the Overseer's Favor
// On each defender: their spawn point from before the siege, to put back
// after it (JSON { before: {x,y,z,dim} | null, siege: {x,y,z} }).
const SPAWN_BACKUP = "season:siege_spawn_backup";

const SEARCH_RADIUS = 32; // bell search, around the admin
const SEARCH_HEIGHT = 10; // blocks above and below the admin
const SEARCH_BLOCKS_PER_TICK = 4000;
const VILLAGE_RADIUS = 48; // a thief this far from the pedestal has escaped
const PRESENCE_RADIUS = 64; // players this close take part
const ABANDON_TICKS = 1200; // 60 s with nobody near
const PRY_TICKS = 200; // 10 s to pry the seal off its pedestal
const PICKUP_TICKS = 120; // 6 s to pick up a dropped seal
const REACH = 2.2; // horizontal blocks from the seal to pry it
const TOUCH = 1.0; // horizontal blocks from a dropped seal to touch it
const FIRST_WAVE_TICKS = 200; // 10 s after the start
const WAVE_BREAK_TICKS = 200; // 10 s after a wave is cleared, the next comes
const RALLY_DISTANCE = 16; // a siege mob farther than this from every defender gets provoked
const RALLY_EVERY_TICKS = 600; // at most once every 30 s per mob
// Seal-seekers come faster as the siege goes on: from wave `from`, a
// release every gap[0]–gap[1] ticks at random, with at most `atOnce`
// about. A release is a pair (two side by side, from the same direction)
// with chance `pair`, if there's room under `atOnce` for both.
const SEEKER_PACE = [
  { from: 1, gap: [400, 800], atOnce: 3, pair: 0.25 }, // waves 1–3: every 20–40 s
  { from: 4, gap: [300, 600], atOnce: 3, pair: 0.35 }, // waves 4–7: every 15–30 s
  { from: 8, gap: [200, 400], atOnce: 3, pair: 0.5 }, // waves 8–10: every 10–20 s
];
const FIRST_SEEKER_TICKS = [300, 600]; // the first 15–30 s after wave 1 lands
const LAST_FEW = 3; // this few left: each is marked with particles
const STRAGGLERS_AFTER_TICKS = 1200; // a wave older than 60 s...
const STRAGGLERS_EVERY_LOOPS = 120; // ...has its last few's positions told every 30 s
const MAX_PLAYERS_SCALED = 8;
const EFFECT_TICKS = 36000; // 30 min: lasts the whole siege
const LOOP_TICKS = 5;
const STALL_TICKS = 60; // 3 s without getting a block closer to the seal: stuck
const BREAK_GAP_TICKS = 20; // a stuck seeker breaks one placed block a second
const BREAK_REACH = 2.5; // horizontal blocks from a seeker to a block it breaks
const WARP_TICKS = 60; // 3 s stuck with nothing to break: it gets through (user, 2027-01-01: was 15 s)
const HIT_GRACE_TICKS = 100; // no getting through while a player hit it in the last 5 s
const FLUID_RADIUS = 10; // no pouring this close to the seal; new fluid cleared this close to the pedestal
const FLUID_BELOW = 3; // the cleared box: this far below the seal...
const FLUID_ABOVE = 4; // ...and this far above
const PENDING_WARN_TICKS = 600; // tell operators if mobs wait 30 s for a spot

// Wave contents: base + perPlayer × (players near the pedestal), rounded
// down. "seeker" is a seal-seeker pillager; the rest are vanilla mobs.
const W = (type, base, perPlayer = 0) => ({ type, base, perPlayer });
const twice = (wave) => [wave, wave];

// Nether mobs, the same in every village, in waves 1–6 only: they make the
// early waves busier and the late ones stay as they were. A ridden hoglin
// carries one of the wave's piglins (the base 2 includes it).
const NETHER = [
  [W("piglin", 2, 0.25), W("hoglin", 1)], // waves 1–2
  [W("piglin", 1, 0.25), W("ridden_hoglin", 1)], // waves 3–4
  [W("piglin", 2, 0.25), W("hoglin", 1), W("brute", 1)], // waves 5–6
];
const between = ([low, high]) => low + Math.floor(Math.random() * (high - low));

const VILLAGES = {
  desert: {
    name: "Desert",
    seal: "newhaven:seal_sun",
    sealName: "Seal of the Sun",
    pedestal: "minecraft:chiseled_sandstone",
    // Twist: the desert's own undead join (husks, parched, and camel
    // husks with their riders in the last wave), and each wave comes over
    // the dunes from one side.
    // Ten waves (the wave bar's titles in entities/seal_marker.json are
    // written for 10). Each pair carries one vanilla Normal raid wave's
    // illagers in full, whatever the group size (vanilla: 4 pillagers;
    // 3 pillagers, 2 vindicators; 3 pillagers, a ravager; 4 pillagers, a
    // vindicator, 3 witches; 4 pillagers, 4 vindicators, an evoker, a
    // ravager ridden by a pillager). The desert undead come on top and
    // grow with the group, so 4 players face about twice a raid. Seekers
    // aren't part of the waves: they come on their own timer (see Seekers). Totals per wave are in the README.
    waves: [
      ...twice([W("pillager", 4), ...NETHER[0], W("husk", 1, 0.5), W("parched", 0, 0.25)]),
      ...twice([W("pillager", 3), W("vindicator", 2), ...NETHER[1], W("husk", 1, 0.5), W("parched", 1, 0.25)]),
      ...twice([W("pillager", 3), W("ravager", 1), ...NETHER[2], W("husk", 1, 0.5), W("parched", 1, 0.25)]),
      ...twice([
        W("pillager", 4), W("vindicator", 1), W("witch", 3),
        W("husk", 2, 0.75), W("parched", 1, 0.5),
      ]),
      ...twice([
        W("pillager", 4), W("vindicator", 4), W("evoker", 1), W("ridden_ravager", 1),
        W("husk", 2, 0.5), W("parched", 1, 0.25), W("camel_husk", 1, 0.25),
      ]),
    ],
    spawnArc: 100, // degrees: how wide the side a wave comes from is
    approach: "over the dunes", // "Wave 2 of 10 is coming <approach> from the east"
  },
  // The other three follow the Desert pattern: the same ten waves of
  // vanilla raid illagers, plus the village's own twist on top, growing
  // with the group by about as much as the desert undead.
  snowy: {
    name: "Snowy",
    seal: "newhaven:seal_frost",
    sealName: "Seal of Frost",
    pedestal: "minecraft:packed_ice",
    // Twist: strays (the snowy skeleton), whose arrows slow you. They
    // take the desert undead's place, camel husk riders included.
    waves: [
      ...twice([W("pillager", 4), ...NETHER[0], W("stray", 1, 0.75)]),
      ...twice([W("pillager", 3), W("vindicator", 2), ...NETHER[1], W("stray", 2, 0.75)]),
      ...twice([W("pillager", 3), W("ravager", 1), ...NETHER[2], W("stray", 2, 0.75)]),
      ...twice([W("pillager", 4), W("vindicator", 1), W("witch", 3), W("stray", 3, 1.25)]),
      ...twice([W("pillager", 4), W("vindicator", 4), W("evoker", 1), W("ridden_ravager", 1), W("stray", 5, 1)]),
    ],
    spawnArc: 100,
    approach: "across the snow",
  },
  taiga: {
    name: "Taiga",
    seal: "newhaven:seal_pines",
    sealName: "Seal of the Pines",
    pedestal: "minecraft:stripped_spruce_wood",
    // Twist: Pillager Hounds (entities/siege_hound.json), wolves that came
    // with the pillagers. Same numbers as the desert undead.
    waves: [
      ...twice([W("pillager", 4), ...NETHER[0], W("hound", 1, 0.75)]),
      ...twice([W("pillager", 3), W("vindicator", 2), ...NETHER[1], W("hound", 2, 0.75)]),
      ...twice([W("pillager", 3), W("ravager", 1), ...NETHER[2], W("hound", 2, 0.75)]),
      ...twice([W("pillager", 4), W("vindicator", 1), W("witch", 3), W("hound", 3, 1.25)]),
      ...twice([W("pillager", 4), W("vindicator", 4), W("evoker", 1), W("ridden_ravager", 1), W("hound", 5, 1)]),
    ],
    spawnArc: 100,
    approach: "through the trees",
  },
  savanna: {
    name: "Savanna",
    seal: "newhaven:seal_herd",
    sealName: "Seal of the Herd",
    pedestal: "minecraft:orange_terracotta",
    // Twist: extra ravagers, charging across the open ground from farther
    // out than usual. A ravager is worth about four smaller mobs, so they
    // come one per 4 players (two in waves 7–10), on top of the raid's own.
    waves: [
      ...twice([W("pillager", 4), ...NETHER[0], W("ravager", 0, 0.25)]),
      ...twice([W("pillager", 3), W("vindicator", 2), ...NETHER[1], W("ravager", 0, 0.25)]),
      ...twice([W("pillager", 3), W("ravager", 1, 0.25), ...NETHER[2]]),
      ...twice([W("pillager", 4), W("vindicator", 1), W("witch", 3), W("ravager", 1, 0.25)]),
      ...twice([W("pillager", 4), W("vindicator", 4), W("evoker", 1), W("ridden_ravager", 1), W("ravager", 1, 0.25)]),
    ],
    spawnArc: 120,
    approach: "across the grassland",
    distances: { ravager: [36, 44] }, // overrides SPAWN_DISTANCE
  },
};

// Wave types that aren't minecraft:<type>.
const MOB_IDS = { hound: "season:siege_hound", evoker: "minecraft:evocation_illager", brute: "minecraft:piglin_brute" };
const MOB_NAMES = { hound: "§cPillager Hound" };
// Undead that burn in daylight get Fire Resistance, so a daytime siege
// doesn't kill them off.
const BURNS_IN_SUN = new Set(["stray"]);
// Nether mobs get season:become_siege_mob (entities/piglin.json,
// piglin_brute.json, hoglin.json): no zombifying in the Overworld, no
// hunting each other, players hunted from 48 blocks whatever they wear,
// and no despawning. Their own events can bring vanilla targeting back
// (a piglin calming down), so it's re-applied every NETHER_REAPPLY_LOOPS.
const NETHER_TYPES = new Set(["piglin", "brute", "hoglin"]);
const NETHER_EVENT = "season:become_siege_mob";
const NETHER_REAPPLY_LOOPS = 40; // 10 s
// A baby (piglins and hoglins sometimes spawn as one) is swapped for an adult.
const NO_BABIES = new Set(["piglin", "hoglin"]);

// For status. Plains (the Breaking Bread village) has no siege: its seal was taken in
// Breaking Bread.
const SEAL_ORDER = [
  ["plains", "Seal of the Hearth"],
  ["desert", "Seal of the Sun"],
  ["snowy", "Seal of Frost"],
  ["taiga", "Seal of the Pines"],
  ["savanna", "Seal of the Herd"],
];

// How far out each mob type appears. Only pillagers (and seekers) have the
// pack's long-range targeting; the rest only notice what's near them, so
// they start closer. Illagers, witches and ravagers get the
// vanilla raid setup (minecraft:spawn_for_raid), which walks them into the
// village.
const SPAWN_DISTANCE = {
  husk: [22, 28],
  stray: [22, 28],
  hound: [30, 38], // they hunt from 48 blocks, and run
  // Nether mobs hunt from 48 blocks too (their siege mode).
  piglin: [30, 38],
  brute: [30, 38],
  hoglin: [30, 38],
  ridden_hoglin: [30, 38],
  parched: [22, 28],
  // Unlike our pillagers, these use vanilla targeting (short range), so
  // they start closer in, at the village's outskirts.
  vindicator: [24, 32],
  evoker: [24, 32],
  witch: [24, 32],
  ravager: [24, 32],
  ridden_ravager: [24, 32],
  default: [36, 44],
  fallback: [16, 28],
};
const RAID_EVENT_TYPES = new Set(["pillager", "vindicator", "evoker", "witch", "ravager"]);
// Siege mobs are about 1.5× a vanilla raid's (see toughen()). Strength
// only helps melee hits, so only these get it.
const MELEE_TYPES = new Set(["vindicator", "husk", "ravager", "hound", "brute", "hoglin"]);

let siege = null;
let searching = false; // a bell search is under way
let loops = 0; // counts loop runs, for things done every few

// ── Small helpers ───────────────────────────

const overworld = () => world.getDimension(OVERWORLD);
const now = () => system.currentTick;
const floorPos = (p) => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });
const samePos = (a, b) => a && b && a.x === b.x && a.y === b.y && a.z === b.z;
const centre = (p, dy = 0) => ({ x: p.x + 0.5, y: p.y + dy, z: p.z + 0.5 });
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const alive = (e) => e?.isValid() && (e.getComponent("minecraft:health")?.currentValue ?? 1) > 0;
const posText = (p) => `${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`;

function readJson(property, fallback) {
  const raw = world.getDynamicProperty(property);
  if (typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(property, value) {
  world.setDynamicProperty(property, value === undefined ? undefined : JSON.stringify(value));
}

function getBlock(dimension, pos) {
  try {
    return dimension.getBlock(pos);
  } catch {
    return undefined; // not loaded
  }
}

function setBlock(dimension, pos, typeId) {
  const block = getBlock(dimension, pos);
  if (!block) return false;
  block.setPermutation(BlockPermutation.resolve(typeId));
  return true;
}

// Blocks a mob or a pedestal can stand in: air and small plants.
const PLANT = /short_grass|tall_grass|fern|deadbush|dandelion|poppy|orchid|allium|bluet|tulip|daisy|cornflower|lily_of_the_valley|wither_rose|torchflower|snow_layer|^minecraft:vine$/;
function isOpen(block) {
  if (!block) return false;
  const id = block.typeId;
  return id === "minecraft:air" || id === "minecraft:cave_air" || PLANT.test(id);
}

// Blocks a mob or a pedestal can stand on.
const NOT_GROUND = /water|lava|leaves|fence|wall|door|glass_pane|iron_bars|sign|banner|bed$|carpet|rail|pressure_plate|button|lantern|chain|campfire|cactus|bell|fire|torch|scaffolding|^minecraft:farmland$|crop|wheat|carrots|potatoes|beetroot/;
function isGround(block) {
  if (!block || isOpen(block)) return false;
  return !NOT_GROUND.test(block.typeId);
}

function particle(dimension, id, pos) {
  try {
    dimension.spawnParticle(id, pos);
  } catch {
    // not loaded
  }
}

function sound(dimension, id, pos) {
  try {
    dimension.playSound(id, pos);
  } catch {
    // not loaded
  }
}

// Spectators can't touch the seal; dead players aren't standing anywhere.
function canTouch(player) {
  try {
    if (player.getGameMode() === GameMode.spectator) return false;
    return (player.getComponent("minecraft:health")?.currentValue ?? 1) > 0;
  } catch {
    return false;
  }
}

function isCreative(player) {
  try {
    return player.getGameMode() === GameMode.creative;
  } catch {
    return false;
  }
}

function playersNear(pos, radius = PRESENCE_RADIUS) {
  return overworld().getPlayers({ location: pos, maxDistance: radius });
}

// Everyone who's around the siege (a bit wider than taking part).
function tell(message) {
  if (!siege) return;
  for (const player of playersNear(centre(siege.pedestal), PRESENCE_RADIUS + 32)) player.sendMessage(message);
}

// subtitle may be a function of the player, for a line meant for some.
function title(text, subtitleFor) {
  if (!siege) return;
  for (const player of playersNear(centre(siege.pedestal), PRESENCE_RADIUS + 32)) {
    const subtitle = typeof subtitleFor === "function" ? subtitleFor(player) : subtitleFor;
    try {
      player.onScreenDisplay.setTitle(text, { subtitle, fadeInDuration: 10, stayDuration: 60, fadeOutDuration: 20 });
    } catch {
      player.sendMessage(`${text}${subtitle ? ` §r— ${subtitle}` : ""}`);
    }
  }
}

// The raid horn, played to each player near the siege where they stand
// (like a vanilla raid's), so everyone hears it loud and clear, not just
// those near the pedestal.
function horn() {
  if (!siege) return;
  for (const player of playersNear(centre(siege.pedestal), PRESENCE_RADIUS + 32)) {
    try {
      player.playSound("raid.horn", { volume: 1 });
    } catch {
      // gone
    }
  }
}

function actionBar(text) {
  if (!siege) return;
  for (const player of playersNear(centre(siege.pedestal))) {
    try {
      player.onScreenDisplay.setActionBar(text);
    } catch {
      // older client
    }
  }
}

function tellOperators(message) {
  console.warn(`[Siege] ${message}`);
  for (const player of world.getAllPlayers()) {
    if (player.hasTag("season:operator")) player.sendMessage(`§8[Siege] ${message}`);
  }
}

// Compass name for a direction (angle in radians, 0 = east, +z = south).
function directionName(angle) {
  const names = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];
  const i = Math.round(angle / (Math.PI / 4));
  return names[((i % 8) + 8) % 8];
}

function entityById(id) {
  if (!id) return undefined;
  try {
    const entity = world.getEntity(id);
    return entity?.isValid() ? entity : undefined;
  } catch {
    return undefined;
  }
}

// ── Saved records ───────────────────────────

const records = () => readJson(RECORDS_PROPERTY, {});
const pedestals = () => readJson(PEDESTALS_PROPERTY, {});

function setPedestal(village, entry) {
  const all = pedestals();
  if (entry) all[village] = entry;
  else delete all[village];
  writeJson(PEDESTALS_PROPERTY, all);
}

function persist() {
  if (!siege) return writeJson(STATE_PROPERTY, undefined);
  const { village, pedestal, sealPos, sealState, wave } = siege;
  writeJson(STATE_PROPERTY, { village, pedestal, sealPos, sealState, wave });
  setPedestal(village, { pedestal, seal: sealState === "lost" ? null : sealPos });
}

// ── Finding the village centre and the pedestal spot ──

// Scans for bells around the admin a few thousand blocks a tick, then
// calls done(bell position or undefined).
function findBell(dimension, origin, done) {
  const o = floorPos(origin);
  const size = SEARCH_RADIUS * 2 + 1;
  const height = SEARCH_HEIGHT * 2 + 1;
  const total = size * size * height;
  let index = 0;
  let best;
  const job = system.runInterval(() => {
    const end = Math.min(total, index + SEARCH_BLOCKS_PER_TICK);
    for (; index < end; index++) {
      const dy = (index % height) - SEARCH_HEIGHT;
      const dz = (Math.floor(index / height) % size) - SEARCH_RADIUS;
      const dx = Math.floor(index / (height * size)) - SEARCH_RADIUS;
      const pos = { x: o.x + dx, y: o.y + dy, z: o.z + dz };
      if (getBlock(dimension, pos)?.typeId !== "minecraft:bell") continue;
      if (!best || flat(pos, o) < flat(best, o)) best = pos;
    }
    if (index >= total) {
      system.clearRun(job);
      done(best);
    }
  }, 1);
}

// A spot near the centre with ground under it and room for the pedestal,
// the seal and a mob's head above, that mobs can walk up to.
function findPedestalSpot(dimension, c, minR) {
  const directions = [
    [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1],
  ];
  for (const r of [3, 4, 2, 5, 6, 1, 0].filter((n) => n >= minR)) {
    for (const [dx, dz] of r === 0 ? [[0, 0]] : directions) {
      const x = c.x + dx * r;
      const z = c.z + dz * r;
      for (let y = c.y + 4; y >= c.y - 5; y--) {
        if (!isGround(getBlock(dimension, { x, y, z }))) continue;
        const clear = [1, 2, 3].every((h) => isOpen(getBlock(dimension, { x, y: y + h, z })));
        if (!clear) break;
        const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([sx, sz]) =>
          isOpen(getBlock(dimension, { x: x + sx, y: y + 1, z: z + sz })),
        );
        if (sides.length >= 2) return { x, y: y + 1, z };
        break;
      }
    }
  }
  return undefined;
}

// Ground level near (x, z), searching from yHint up and down.
function surfaceAt(dimension, x, z, yHint, range = 24) {
  for (let y = yHint + range; y >= yHint - range; y--) {
    const below = getBlock(dimension, { x, y, z });
    if (below === undefined) return undefined; // not loaded
    if (!isGround(below)) continue;
    if (isOpen(getBlock(dimension, { x, y: y + 1, z })) && isOpen(getBlock(dimension, { x, y: y + 2, z }))) {
      return { x, y: y + 1, z };
    }
  }
  return undefined;
}

// A standing spot on a roof (or any overhang): there's open air within
// ROOF_DEPTH blocks under the block it stands on, as in a house. Natural
// ground is solid that far down.
const ROOF_DEPTH = 8;
function onRoof(dimension, spot) {
  for (let y = spot.y - 2; y >= spot.y - 1 - ROOF_DEPTH; y--) {
    const id = getBlock(dimension, { x: spot.x, y, z: spot.z })?.typeId;
    if (id === undefined) return false; // not loaded: can't tell
    if (id === "minecraft:air" || id === "minecraft:cave_air") return true;
  }
  return false;
}

// A spawn spot on the given side, between rMin and rMax from the pedestal,
// on the ground (never a roof).
function spawnSpot(dimension, side, arcDegrees, [rMin, rMax]) {
  const p = siege.pedestal;
  const arc = (arcDegrees * Math.PI) / 180;
  for (let attempt = 0; attempt < 24; attempt++) {
    const angle = side + (Math.random() - 0.5) * arc;
    const r = rMin + Math.random() * (rMax - rMin);
    const x = Math.floor(p.x + Math.cos(angle) * r);
    const z = Math.floor(p.z + Math.sin(angle) * r);
    const spot = surfaceAt(dimension, x, z, p.y);
    if (spot && !onRoof(dimension, spot)) return centre(spot);
  }
  return undefined;
}

// ── Markers (what the seekers and the thief walk to) ──

function removeEntity(id) {
  const entity = entityById(id);
  if (entity) entity.remove();
}

// Markers only go where the ground is loaded and ticking; elsewhere the
// game refuses (they're retried from the loop). Any marker already at the
// spot (one that was out of reach in unloaded ground) is cleared first, so
// there's never a stale one left behind.
function spawnMarker(dimension, location) {
  try {
    for (const old of dimension.getEntities({ type: MARKER, location, maxDistance: 0.75 })) old.remove();
    return dimension.spawnEntity(MARKER, location);
  } catch {
    return undefined; // not loaded
  }
}

function placeAnchor(dimension, sealPos) {
  removeEntity(siege.anchorId);
  siege.anchorId = spawnMarker(dimension, centre(sealPos, 0.2))?.id;
}

function placeExit(dimension) {
  removeEntity(siege.exitId);
  const spot =
    spawnSpot(dimension, siege.side, 30, [VILLAGE_RADIUS + 8, VILLAGE_RADIUS + 12]) ??
    spawnSpot(dimension, siege.side, 360, [VILLAGE_RADIUS + 4, VILLAGE_RADIUS + 16]);
  if (!spot) {
    if (!siege.exitWarned) tellOperators("No exit spot found for the thief yet; it has nowhere to run until one is.");
    siege.exitWarned = true;
    siege.exitId = undefined;
    return;
  }
  const exit = spawnMarker(dimension, spot);
  exit?.triggerEvent("season:as_exit");
  siege.exitId = exit?.id;
}

// The raid-style bar at the top of the screen: a marker in its boss mode
// (entities/seal_marker.json), buried 2 blocks under the pedestal.
// Everyone within 55 blocks of it sees the bar; its health is the share of
// the wave still standing.
//
// The bar's text is fixed in the entity file (the boss component's name;
// a name tag doesn't change it), one version per title:
// season:bar_wave_<n> ("Wave n of 10") and season:bar_ready_<n> ("Get
// ready: wave n of 10"). A new title means a new marker in that version.
function placeBar(dimension, key) {
  removeEntity(siege.barId);
  siege.barId = undefined;
  siege.barName = key;
  siege.barHealth = undefined;
  const bar = spawnMarker(dimension, centre(siege.pedestal, -2));
  if (!bar) return; // not loaded: tried again next loop
  siege.barId = bar.id;
  try {
    bar.triggerEvent(`season:bar_${key}`);
  } catch (error) {
    console.warn(`[Siege] no bar for ${key}: ${error}`);
  }
}

function updateBar(dimension, alive) {
  let key;
  let share;
  if (siege.wave === 0 || siege.breakCalled) {
    key = `ready_${siege.wave + 1}`;
    share = 1;
  } else {
    key = `wave_${siege.wave}`;
    share = siege.waveSize ? (alive + siege.pending.length) / siege.waveSize : 0;
  }
  const health = Math.max(1, Math.min(100, Math.round(share * 100)));
  const bar = entityById(siege.barId);
  if (!bar || siege.barName !== key) {
    placeBar(dimension, key);
    return; // its health is set on the next loop
  }
  if (siege.barHealth === health) return;
  try {
    const component = bar.getComponent("minecraft:health");
    component?.setCurrentValue(health);
    // Until the boss mode is in, the maximum is still 20: only call it
    // done once the value took.
    if (component?.currentValue === health) siege.barHealth = health;
  } catch {
    // not ready yet: try again next loop
  }
}

// ── Starting ────────────────────────────────

function start(player, village) {
  const config = VILLAGES[village];
  if (!config) {
    player.sendMessage(`§cNo siege for "${village}". Built so far: ${Object.keys(VILLAGES).join(", ")}.`);
    return;
  }
  if (siege || searching) {
    player.sendMessage("§cA siege is already running. Use /scriptevent season:siege status.");
    return;
  }
  if (player.dimension.id !== OVERWORLD) {
    player.sendMessage("§cSieges happen in the Overworld.");
    return;
  }
  const done = records()[village];
  if (done) {
    player.sendMessage(`§cThe ${config.name} siege already happened (seal ${done.result}). Clear it first: /scriptevent season:siege clear ${village}`);
    return;
  }

  const dimension = player.dimension;
  const kept = pedestals()[village];
  if (kept) {
    // An unfinished siege left its pedestal: reuse it.
    begin(player, village, dimension, kept.pedestal);
    return;
  }

  searching = true;
  player.sendMessage(`§7Looking for the village bell within ${SEARCH_RADIUS} blocks…`);
  const origin = player.location;
  findBell(dimension, origin, (bell) => {
    searching = false;
    if (!player.isValid()) return;
    const c = bell ?? floorPos(origin);
    if (bell) player.sendMessage(`§7Found the bell at ${posText(bell)}.`);
    else player.sendMessage("§eNo bell found nearby; building the pedestal next to you.");
    const spot = findPedestalSpot(dimension, c, bell ? 2 : 1);
    if (!spot) {
      player.sendMessage("§cCouldn't find a clear, flat spot for the pedestal. Stand somewhere open near the village centre and try again.");
      return;
    }
    begin(player, village, dimension, spot);
  });
}

function begin(player, village, dimension, pedestal) {
  const config = VILLAGES[village];
  const sealPos = { x: pedestal.x, y: pedestal.y + 1, z: pedestal.z };
  if (!setBlock(dimension, pedestal, config.pedestal) || !setBlock(dimension, sealPos, config.seal)) {
    player.sendMessage("§cThe pedestal spot isn't loaded. Stand closer and try again.");
    return;
  }

  siege = {
    village,
    config,
    pedestal,
    sealPos,
    sealState: "home", // home | carried | dropped | lost
    wave: 0, // next wave to spawn
    nextWaveAt: now() + FIRST_WAVE_TICKS,
    waveStartedAt: now(),
    breakCalled: true,
    side: Math.random() * Math.PI * 2,
    pry: undefined, // { id, ticks }
    carrierId: undefined,
    carrierLast: undefined,
    carrierDied: false,
    anchorId: undefined,
    exitId: undefined,
    emptyTicks: 0,
    participants: new Set(),
    villagersAtStart: countVillagers(dimension, pedestal),
    pending: [], // mob types still to place (see placePending)
    nextSeekerAt: Infinity, // when the next seal-seeker comes (set when wave 1 lands)
    waveSize: 0, // mobs in the current wave, for the bar
    barId: undefined,
    barName: "", // the bar's title key, e.g. wave_3 (a new title means a new bar)
    barHealth: undefined, // the health last set on it
    pendingSince: 0,
    pendingWarned: false,
    fluidsAtStart: fluidsAround(dimension, sealPos), // the village's own water and lava, kept
    fluidsWarned: false,
    placed: new Set(), // "x,y,z" of blocks players placed in the village during the siege
    seekerTrack: new Map(), // seeker id → { best, since, lastBreak } (see tickStuckSeekers)
    seekerHitAt: new Map(), // seeker id → when a player last hit it
  };
  placeAnchor(dimension, sealPos);
  setKeepInventory(true);
  persist();

  horn();
  title("§6Siege!", `§eProtect the ${config.sealName}`);
  tell(
    `§6The ${config.sealName} stands at ${posText(sealPos)}. §7Seal-seekers will come for it. ` +
      `If one gets out of the village with it, it's lost. First wave in ${FIRST_WAVE_TICKS / 20} seconds. ` +
      `§aKeep inventory is on until the siege ends.`,
  );
  tellOperators(`${player.name} started the ${config.name} siege; pedestal at ${posText(pedestal)}, ${siege.villagersAtStart} villagers.`);
}

// ── Waves ───────────────────────────────────

function spawnWave() {
  const dimension = overworld();
  const config = siege.config;
  const entries = config.waves[siege.wave];
  const scale = Math.min(MAX_PLAYERS_SCALED, Math.max(1, playersNear(centre(siege.pedestal)).length));
  // Each wave comes from a different side, at least 90° from the last.
  siege.side += Math.PI / 2 + Math.random() * Math.PI;
  siege.waveSize = 0;
  for (const { type, base, perPlayer } of entries) {
    const count = base + Math.floor(perPlayer * scale);
    // A camel husk brings two riders (they're what's counted, not the
    // camel); a ridden ravager is two mobs.
    siege.waveSize += count * (RIDDEN.has(type) ? 2 : 1);
    for (let i = 0; i < count; i++) {
      if (!placeMob(dimension, type)) siege.pending.push(type);
    }
  }
  if (siege.pending.length) siege.pendingSince = now();
  if (siege.wave === 0) siege.nextSeekerAt = now() + between(FIRST_SEEKER_TICKS);
  siege.wave++;
  siege.nextWaveAt = Infinity; // set when this wave is cleared
  siege.waveStartedAt = now();
  siege.breakCalled = false;
  persist();

  const total = config.waves.length;
  const from = directionName(siege.side);
  title(`§cWave ${siege.wave} of ${total}`, `§7From the ${from}`);
  tell(`§cWave ${siege.wave} of ${total} is coming ${config.approach} from the ${from}.`);
  horn();
}

// A camel husk brings two riders (counted; the camel isn't), a ridden
// ravager or hoglin is two mobs.
const RIDDEN = new Set(["camel_husk", "ridden_ravager", "ridden_hoglin"]);

// The wave's side first; if that's water or not loaded, any side, then
// closer in. False if there's nowhere to put it yet.
function placeMob(dimension, type) {
  const range = siege.config.distances?.[type] ?? SPAWN_DISTANCE[type] ?? SPAWN_DISTANCE.default;
  const spot =
    spawnSpot(dimension, siege.side, siege.config.spawnArc, range) ??
    spawnSpot(dimension, siege.side, 360, range) ??
    spawnSpot(dimension, siege.side, 360, SPAWN_DISTANCE.fallback);
  return spot !== undefined && spawnSiegeMob(dimension, type, spot);
}

// Mobs that couldn't be placed (usually because nobody is near enough to
// keep the ground loaded) wait here and are tried again every second. A
// wave isn't over until they're all in. A mob the game can't spawn at
// all is dropped, so it can't hold the siege up.
function placePending(dimension) {
  const waiting = [];
  for (const type of siege.pending) {
    if (placeMob(dimension, type)) continue;
    waiting.push(type);
  }
  siege.pending = waiting.filter((type) => !unspawnable.has(type));
  if (siege.pending.length && now() - siege.pendingSince > PENDING_WARN_TICKS && !siege.pendingWarned) {
    siege.pendingWarned = true;
    tellOperators(`${siege.pending.length} wave ${siege.wave} mobs still have nowhere to appear (ground not loaded?). They'll keep trying.`);
  }
  if (!siege.pending.length) siege.pendingWarned = false;
}

// Mob types the game refused to spawn; they're skipped from then on.
const unspawnable = new Set();
let lastSpawned; // the entity spawnSiegeMob made last

// Returns false if the game has no such mob.
function spawnSiegeMob(dimension, type, spot) {
  // Once the seal is lost there's nothing to seek: seekers come as pillagers.
  if (type === "seeker" && siege.sealState === "lost") type = "pillager";
  const seeker = type === "seeker";
  if (type === "ridden_ravager" || type === "ridden_hoglin") {
    // A ravager with a pillager on its back, as in a raid's last wave, or a
    // hoglin with a piglin (hoglin.json gives siege hoglins the seat).
    const [mountType, riderType] = type === "ridden_ravager" ? ["ravager", "pillager"] : ["hoglin", "piglin"];
    if (!spawnSiegeMob(dimension, mountType, spot)) return false;
    const mount = lastSpawned;
    system.runTimeout(() => {
      if (!mount.isValid() || !spawnSiegeMob(dimension, riderType, mount.location)) return;
      try {
        mount.getComponent("minecraft:rideable")?.addRider(lastSpawned);
      } catch {
        // no seat: the rider just walks
      }
    }, 2);
    return true;
  }
  let mob;
  try {
    const id = seeker ? "minecraft:pillager" : (MOB_IDS[type] ?? `minecraft:${type}`);
    mob = dimension.spawnEntity(id, spot);
    for (let tries = 0; NO_BABIES.has(type) && tries < 5 && mob.getComponent("minecraft:is_baby"); tries++) {
      mob.remove();
      mob = dimension.spawnEntity(id, spot);
    }
    lastSpawned = mob;
  } catch (error) {
    // Ground not loaded: the mob waits and is tried again (placePending).
    if (/unloaded|LocationOutOf|not.*loaded/i.test(String(error))) return false;
    if (!unspawnable.has(type)) tellOperators(`Couldn't spawn ${type}, skipping it: ${error}`);
    unspawnable.add(type);
    return false;
  }
  if (type === "camel_husk") {
    mob.addTag(MOUNT_TAG);
    system.runTimeout(() => mountRiders(dimension, mob), 5);
    return true;
  }
  mob.addTag(MOB_TAG);
  if (RAID_EVENT_TYPES.has(type) || seeker) {
    try {
      mob.triggerEvent("minecraft:spawn_for_raid"); // vanilla raid walk-to-village
    } catch {
      // no such event
    }
  }
  if (type === "pillager") mob.triggerEvent("season:become_siege_raider");
  if (NETHER_TYPES.has(type)) mob.triggerEvent(NETHER_EVENT);
  if (MOB_NAMES[type]) mob.nameTag = MOB_NAMES[type];
  if (seeker) {
    mob.addTag(SEEKER_TAG);
    mob.triggerEvent("season:become_siege_seeker");
    mob.nameTag = "§6Seal-seeker";
    mob.addEffect("speed", EFFECT_TICKS, { amplifier: 0, showParticles: false });
  }
  toughen(mob, type);
  if (!seeker) enchantWeapon(mob);
  // Seekers lose their crossbow a moment later, after their spawn equipment.
  if (seeker) {
    system.runTimeout(() => {
      try {
        if (mob.isValid()) mob.runCommand("replaceitem entity @s slot.weapon.mainhand 0 air");
      } catch {
        // gone
      }
    }, 2);
  }
  return true;
}

// About 1.5× a vanilla mob: Resistance I (20% less damage taken) plus
// Health Boost worth a fifth of its health (+4 per level) comes to about
// 1.5× as hard to kill, from a 20-health husk to a 100-health ravager.
// Melee mobs also hit harder (Strength I, +3 a hit).
function toughen(mob, type) {
  const quiet = { showParticles: false };
  const maxHealth = mob.getComponent("minecraft:health")?.effectiveMax ?? 20;
  const levels = Math.max(1, Math.round(maxHealth / 20));
  mob.addEffect("health_boost", EFFECT_TICKS, { ...quiet, amplifier: levels - 1 });
  mob.addEffect("resistance", EFFECT_TICKS, { ...quiet, amplifier: 0 });
  if (MELEE_TYPES.has(type)) mob.addEffect("strength", EFFECT_TICKS, { ...quiet, amplifier: 0 });
  if (BURNS_IN_SUN.has(type)) mob.addEffect("fire_resistance", EFFECT_TICKS, quiet);
  // Health Boost raises the maximum only; fill it up.
  system.runTimeout(() => {
    try {
      if (mob.isValid()) mob.getComponent("minecraft:health")?.resetToMaxValue();
    } catch {
      // gone
    }
  }, 1);
}

// A camel husk normally arrives with a husk and a parched riding it. Tag
// whoever is riding; if nobody is, seat a husk and a parched ourselves.
function mountRiders(dimension, camel) {
  if (!camel.isValid()) return;
  const rideable = camel.getComponent("minecraft:rideable");
  let riders = [];
  try {
    riders = rideable?.getRiders() ?? [];
  } catch {
    // no rider list
  }
  if (riders.length === 0 && rideable) {
    for (const type of ["husk", "parched"]) {
      try {
        const rider = dimension.spawnEntity(`minecraft:${type}`, camel.location);
        rideable.addRider(rider);
        riders.push(rider);
      } catch {
        // full, or no such mob
      }
    }
  }
  for (const rider of riders) {
    if (!rider.isValid() || rider.hasTag(MOB_TAG)) continue;
    rider.addTag(MOB_TAG);
    toughen(rider, rider.typeId.replace("minecraft:", ""));
    enchantWeapon(rider);
  }
}

// Now and then a siege mob's own weapon is enchanted, the vanilla way:
// Punch on a stray's or parched's bow, Knockback on a piglin's gold sword
// or a husk's iron sword (when it has one). Pillagers' crossbows and
// vindicators' axes can't take either, so they're left alone. Done 2 ticks
// after the spawn, once the mob has its own gear; the weapon is swapped
// for the same item, enchanted (loot_tables/siege/), only if it's holding
// that item. Level I twice as often as II.
const WEAPON_ENCHANT_CHANCE = 0.25;
const WEAPON_ENCHANTS = {
  "minecraft:stray": { item: "bow", table: "siege/punch_bow" },
  "minecraft:parched": { item: "bow", table: "siege/punch_bow" },
  "minecraft:piglin": { item: "golden_sword", table: "siege/knockback_golden_sword" },
  "minecraft:husk": { item: "iron_sword", table: "siege/knockback_iron_sword" },
};
function enchantWeapon(mob) {
  const weapon = WEAPON_ENCHANTS[mob.typeId];
  if (!weapon || Math.random() >= WEAPON_ENCHANT_CHANCE) return;
  system.runTimeout(() => {
    try {
      if (!mob.isValid()) return;
      mob.runCommand(
        `execute if entity @s[hasitem={item=${weapon.item},location=slot.weapon.mainhand}] run loot replace entity @s slot.weapon.mainhand 0 loot "${weapon.table}"`,
      );
    } catch (error) {
      console.warn(`[Siege] couldn't enchant ${mob.typeId}'s weapon: ${error}`);
    }
  }, 2);
}

function siegeMobs(dimension) {
  return dimension.getEntities({ tags: [MOB_TAG] });
}

// ── Seekers ─────────────────────────────────
// Seal-seekers aren't part of the waves, so they can't all be picked off
// as a wave lands: from 20–40 s after wave 1, one slips in at random
// intervals that shorten as the siege goes on (SEEKER_PACE), from a random
// side, through the waves and the breaks between them. Chat says where
// it's coming from. They stop once the seal is lost, and once the last
// wave is cleared.
const seekerPace = () => SEEKER_PACE.filter((p) => siege.wave >= p.from).pop() ?? SEEKER_PACE[0];

function tickSeekers(dimension, lastWaveCleared) {
  if (siege.sealState === "lost" || lastWaveCleared || now() < siege.nextSeekerAt) return;
  const pace = seekerPace();
  const about = dimension.getEntities({ tags: [SEEKER_TAG] }).length;
  if (about >= pace.atOnce) {
    siege.nextSeekerAt = now() + Math.floor(between(pace.gap) / 2); // try again a bit later
    return;
  }
  const angle = Math.random() * Math.PI * 2;
  const range = SPAWN_DISTANCE.default;
  const spot = spawnSpot(dimension, angle, 60, range) ?? spawnSpot(dimension, angle, 360, range) ?? spawnSpot(dimension, angle, 360, SPAWN_DISTANCE.fallback);
  if (!spot || !spawnSiegeMob(dimension, "seeker", spot)) return; // nowhere yet: tried again next loop
  siege.nextSeekerAt = now() + between(pace.gap);
  const from = Math.atan2(spot.z - siege.pedestal.z - 0.5, spot.x - siege.pedestal.x - 0.5);
  // Sometimes a second one comes with it, a few blocks over.
  let pair = false;
  if (about + 2 <= pace.atOnce && Math.random() < pace.pair) {
    const r = Math.hypot(spot.x - siege.pedestal.x - 0.5, spot.z - siege.pedestal.z - 0.5);
    const beside = spawnSpot(dimension, from, 15, [Math.max(1, r - 2), r + 2]);
    pair = beside !== undefined && spawnSiegeMob(dimension, "seeker", beside);
  }
  tell(pair ? `§6Two Seal-seekers slip in from the ${directionName(from)}!` : `§6A Seal-seeker slips in from the ${directionName(from)}!`);
}

// ── The seal ────────────────────────────────

function takeSeal(dimension, seeker) {
  const config = siege.config;
  setBlock(dimension, siege.sealPos, "minecraft:air");
  removeEntity(siege.anchorId);
  siege.anchorId = undefined;
  siege.pry = undefined;
  siege.sealState = "carried";
  siege.carrierId = seeker.id;
  siege.carrierLast = seeker.location;
  siege.carrierDied = false;
  seeker.removeTag(SEEKER_TAG);
  seeker.triggerEvent("season:become_siege_carrier");
  seeker.nameTag = "§cSeal thief";
  // Slower than a seeker (entities/pillager.json, season:siege_carrier):
  // the group should be able to run it down.
  try {
    seeker.removeEffect("speed");
  } catch {
    // none to remove
  }
  try {
    seeker.runCommand(`replaceitem entity @s slot.weapon.mainhand 0 ${config.seal}`);
  } catch {
    // cosmetic only
  }
  placeExit(dimension);
  persist();

  sound(dimension, "mob.evocation_illager.prepare_attack", seeker.location);
  title("§cSeal taken!", "§eStop the thief");
  tell(`§cA seal thief has the ${config.sealName} and is running for the ${directionName(siege.side)} edge of the village!`);
}

// The thief holds a real seal item (takeSeal), and a mob drops what it
// holds when it dies. The seal comes back as a block (dropSeal), so that
// item would be a second seal for whoever walks over it. It's removed as
// it appears (entitySpawn, below), and dropSeal sweeps the spot again.
function isStraySeal(entity) {
  if (!siege || (siege.sealState !== "carried" && siege.sealState !== "dropped") || !siege.carrierLast) return false;
  const at = entity.location;
  if (flat(at, siege.carrierLast) > 4 || Math.abs(at.y - siege.carrierLast.y) > 4) return false;
  return entity.getComponent("minecraft:item")?.itemStack?.typeId === siege.config.seal;
}

function removeStraySeals(dimension, where) {
  for (const item of dimension.getEntities({ type: "minecraft:item", location: where, maxDistance: 5 })) {
    try {
      if (isStraySeal(item)) item.remove();
    } catch {
      // already gone
    }
  }
}

function dropSeal(dimension, where) {
  const config = siege.config;
  removeStraySeals(dimension, where);
  const p = floorPos(where);
  let spot;
  for (let y = p.y + 2; y >= p.y - 6 && !spot; y--) {
    const below = getBlock(dimension, { x: p.x, y: y - 1, z: p.z });
    const here = getBlock(dimension, { x: p.x, y, z: p.z });
    if (isGround(below) && isOpen(here)) spot = { x: p.x, y, z: p.z };
  }
  spot ??= p;
  setBlock(dimension, spot, config.seal);
  removeEntity(siege.exitId);
  siege.exitId = undefined;
  siege.carrierId = undefined;
  siege.sealState = "dropped";
  siege.sealPos = spot;
  placeAnchor(dimension, spot);
  persist();

  sound(dimension, "random.anvil_land", centre(spot));
  title("§aThief down!", "§eTouch the seal to return it");
  tell(`§aThe ${config.sealName} fell at ${posText(spot)}. §7Touch it to send it back to its pedestal, before a seeker grabs it again.`);
}

// A player touching a dropped seal (standing on it, or right-clicking it)
// sends it straight back to its pedestal. It never goes into an inventory.
function returnSeal(dimension, player) {
  const config = siege.config;
  setBlock(dimension, siege.sealPos, "minecraft:air");
  siege.sealPos = { x: siege.pedestal.x, y: siege.pedestal.y + 1, z: siege.pedestal.z };
  setBlock(dimension, siege.sealPos, config.seal);
  siege.sealState = "home";
  siege.pry = undefined;
  placeAnchor(dimension, siege.sealPos);
  persist();

  sound(dimension, "random.levelup", centre(siege.sealPos));
  particle(dimension, "minecraft:totem_particle", centre(siege.sealPos, 0.5));
  title("§aSeal returned!", `§7${player.name} sent it back`);
  tell(`§a${player.name} returned the ${config.sealName} to its pedestal.`);
}

function touchingSeal(player) {
  const seal = centre(siege.sealPos);
  const dy = player.location.y - siege.sealPos.y;
  return flat(player.location, seal) <= TOUCH && dy >= -1 && dy <= 1.5;
}

// A seeker with no seal left to steal becomes an ordinary armed pillager.
function armSeeker(seeker) {
  try {
    seeker.removeTag(SEEKER_TAG);
    seeker.triggerEvent("season:become_siege_raider");
    seeker.nameTag = "";
    seeker.removeEffect("speed");
    seeker.runCommand("replaceitem entity @s slot.weapon.mainhand 0 crossbow");
  } catch {
    // gone
  }
}

function loseSeal(dimension, carrier) {
  const config = siege.config;
  if (carrier) {
    particle(dimension, "minecraft:huge_explosion_emitter", carrier.location);
    carrier.remove();
  }
  removeEntity(siege.exitId);
  siege.exitId = undefined;
  siege.carrierId = undefined;
  siege.sealState = "lost";
  siege.sealPos = undefined;
  // The remaining seekers have nothing left to steal: they arm and fight.
  for (const seeker of dimension.getEntities({ tags: [SEEKER_TAG] })) armSeeker(seeker);
  persist();

  horn();
  title("§4Seal lost", "§7The thief got away");
  tell(`§4The thief escaped with the ${config.sealName}. §7The siege goes on: survive the remaining waves.`);
}

// Seekers at the seal pry it loose; one at a time.
function tickPrying(dimension) {
  const config = siege.config;
  if (siege.sealState === "dropped") {
    const toucher = playersNear(centre(siege.sealPos), 3).find((p) => touchingSeal(p) && canTouch(p));
    if (toucher) return returnSeal(dimension, toucher);
  }
  const need = siege.sealState === "home" ? PRY_TICKS : PICKUP_TICKS;
  const seal = centre(siege.sealPos);
  const inReach = (e) => flat(e.location, seal) <= REACH && Math.abs(e.location.y - siege.sealPos.y) <= 3;

  let pryer = entityById(siege.pry?.id);
  if (!alive(pryer) || !inReach(pryer)) {
    pryer = dimension
      .getEntities({ tags: [SEEKER_TAG], location: seal, maxDistance: REACH + 3 })
      .find((e) => alive(e) && inReach(e));
    siege.pry = pryer ? { id: pryer.id, ticks: 0 } : undefined;
  }
  if (!pryer) return;

  siege.pry.ticks += LOOP_TICKS;
  pryer.addEffect("slowness", 20, { amplifier: 6, showParticles: false });
  if (siege.pry.ticks % 10 === 0) {
    sound(dimension, "dig.stone", seal);
    particle(dimension, "minecraft:villager_angry", { x: seal.x, y: seal.y + 0.6, z: seal.z });
  }
  const filled = Math.min(10, Math.floor((siege.pry.ticks / need) * 10));
  actionBar(`§cA seal-seeker is ${siege.sealState === "home" ? "prying" : "grabbing"} the ${config.sealName}! §f${"■".repeat(filled)}§8${"■".repeat(10 - filled)}`);
  if (siege.pry.ticks >= need) takeSeal(dimension, pryer);
}

function tickCarrier(dimension) {
  // Killed: the seal drops where it fell.
  if (siege.carrierDied) return dropSeal(dimension, siege.carrierLast);
  // Gone some other way (unloaded, despawned): it got away.
  const carrier = entityById(siege.carrierId);
  if (!carrier) return loseSeal(dimension, undefined);
  siege.carrierLast = carrier.location;
  if (flat(carrier.location, centre(siege.pedestal)) > VILLAGE_RADIUS) {
    loseSeal(dimension, carrier);
    return;
  }
  if (loops % 2 === 0) {
    const { x, y, z } = carrier.location;
    particle(dimension, "minecraft:basic_flame_particle", { x, y: y + 2.2, z });
  }
}

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
  if (siege && deadEntity.id === siege.carrierId) {
    siege.carrierDied = true;
    try {
      siege.carrierLast = deadEntity.location;
    } catch {
      // keep the last known spot
    }
  }
});

// ── No friendly fire ────────────────────────
// In a vanilla raid, raiders don't hurt each other (a witch's splash
// potion or a pillager's arrow spares fellow raiders), but a siege isn't a
// real raid. So damage one siege mob takes from another (or from its
// projectile or potion) is put straight back. Pillagers and witches also
// don't turn on illagers or monsters that hit them (entities/pillager.json,
// entities/witch.json); vindicators and ravagers use vanilla behaviour and
// may still swing back, harmlessly.
const isSiegeMob = (e) => e?.isValid() && (e.hasTag(MOB_TAG) || e.hasTag(MOUNT_TAG) || e.hasTag(VEX_TAG));

world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource, damage }) => {
  if (!siege || !isSiegeMob(hurtEntity)) return;
  const attacker = damageSource.damagingEntity;
  if (!isSiegeMob(attacker) || attacker.id === hurtEntity.id) return;
  try {
    const health = hurtEntity.getComponent("minecraft:health");
    if (health && health.currentValue > 0) health.setCurrentValue(Math.min(health.effectiveMax, health.currentValue + damage));
  } catch {
    // gone
  }
});

// ── Ending ──────────────────────────────────

function removeSiegeEntities(dimension) {
  for (const mob of siegeMobs(dimension)) mob.remove();
  for (const mount of dimension.getEntities({ tags: [MOUNT_TAG] })) mount.remove();
  for (const vex of dimension.getEntities({ tags: [VEX_TAG] })) vex.remove();
  for (const marker of dimension.getEntities({ type: MARKER })) marker.remove();
}

function record(result) {
  const all = records();
  all[siege.village] = {
    result,
    date: new Date().toISOString().slice(0, 10),
    players: [...siege.participants].sort(),
  };
  writeJson(RECORDS_PROPERTY, all);
}

function finish(byAdmin) {
  const dimension = overworld();
  const config = siege.config;
  if (byAdmin) removeSiegeEntities(dimension);
  removeEntity(siege.anchorId);
  removeEntity(siege.exitId);
  removeEntity(siege.barId);

  // Camel husks left without riders go with the siege.
  for (const mount of dimension.getEntities({ tags: [MOUNT_TAG] })) mount.remove();
  for (const vex of dimension.getEntities({ tags: [VEX_TAG] })) vex.remove();

  const lost = siege.sealState === "lost";
  if (!lost) {
    if (siege.sealState === "dropped") setBlock(dimension, siege.sealPos, "minecraft:air");
    if (siege.sealState === "carried") removeEntity(siege.carrierId);
    siege.sealPos = { x: siege.pedestal.x, y: siege.pedestal.y + 1, z: siege.pedestal.z };
    setBlock(dimension, siege.sealPos, config.seal);
    siege.sealState = "home";
  }
  record(lost ? "lost" : "saved");
  setPedestal(siege.village, { pedestal: siege.pedestal, seal: lost ? null : siege.sealPos });
  rewardDefenders(dimension);
  unlockVillageDishes(siege.village); // the village teaches its dish (dishes.js)
  replaceVillagers(dimension);

  if (lost) horn();
  else sound(dimension, "random.levelup", centre(siege.pedestal));
  // Defenders with a prize waiting are told on screen to go and claim it.
  const chest = records()[siege.village]?.chest;
  const claim = (plain) => (player) => (chest && siege.participants.has(player.name) ? "§eClaim your prize at the pedestal" : plain);
  if (lost) title("§6Siege over", claim("§7The seal is lost"));
  else title("§aSeal saved!", claim("§7The siege is over"));
  const who = [...siege.participants].sort().join(", ") || "nobody";
  tell(
    `§6The ${config.name} siege is over. The ${config.sealName} was ${lost ? "§4lost" : "§asaved"}§6. §7Defenders: ${who}.` +
      (lost ? "" : ` §aThe seal can now be collected from its pedestal.`),
  );
  tellOperators(`${config.name} siege finished${byAdmin ? " by an admin" : ""}: seal ${lost ? "lost" : "saved"}.`);
  siege = null;
  persist();
  endSiegeRules();
}

function abandon() {
  const dimension = overworld();
  const config = siege.config;
  removeSiegeEntities(dimension);
  if (siege.sealState === "home" || siege.sealState === "dropped") setBlock(dimension, siege.sealPos, "minecraft:air");
  siege.sealState = "lost";
  record("lost");
  setPedestal(siege.village, { pedestal: siege.pedestal, seal: null });
  const message = `The ${config.name} village was left undefended. The pillagers took the ${config.sealName}.`;
  for (const player of world.getAllPlayers()) player.sendMessage(`§4${message}`);
  tellOperators(`${config.name} siege abandoned (nobody within ${PRESENCE_RADIUS} blocks for ${ABANDON_TICKS / 20} s): seal lost.`);
  siege = null;
  persist();
  endSiegeRules();
}

function cancel() {
  const dimension = overworld();
  removeSiegeEntities(dimension);
  if (siege.sealState === "dropped") setBlock(dimension, siege.sealPos, "minecraft:air");
  setBlock(dimension, { x: siege.pedestal.x, y: siege.pedestal.y + 1, z: siege.pedestal.z }, "minecraft:air");
  setBlock(dimension, siege.pedestal, "minecraft:air");
  setPedestal(siege.village, undefined);
  tell(`§7The ${siege.config.name} siege was called off.`);
  siege = null;
  persist();
  endSiegeRules();
}

// ── Keep inventory ──────────────────────────
// While a siege runs, the keepinventory game rule is on. When it ends,
// however it ends (saved, lost, abandoned, cancelled, or stopped by a
// reload), it goes off. Spawn points are left alone: defenders use beds as
// usual.
//
// Earlier versions moved defenders' spawn points to the pedestal and kept
// the old one in SPAWN_BACKUP; restoreRespawn still puts any such spawn
// point back (unless the player has slept in a bed since).

function setKeepInventory(on) {
  try {
    overworld().runCommand(`gamerule keepinventory ${on}`);
  } catch (error) {
    console.warn(`[Siege] couldn't set keepinventory ${on}: ${error}`);
  }
}

function restoreRespawn(player) {
  const raw = player.getDynamicProperty(SPAWN_BACKUP);
  if (typeof raw !== "string") return;
  player.setDynamicProperty(SPAWN_BACKUP, undefined);
  try {
    const { before, siege: spot } = JSON.parse(raw);
    const now = player.getSpawnPoint();
    // Moved since (a bed): leave it.
    if (now && !(now.dimension.id === OVERWORLD && samePos(floorPos(now), spot))) return;
    if (before) player.setSpawnPoint({ dimension: world.getDimension(before.dim), x: before.x, y: before.y, z: before.z });
    else player.setSpawnPoint(undefined);
    player.sendMessage("§7Your spawn point is back where it was.");
  } catch (error) {
    console.warn(`[Siege] couldn't restore ${player.name}'s spawn point: ${error}`);
  }
}

// Every way a siege stops.
function endSiegeRules() {
  setKeepInventory(false);
  for (const player of world.getAllPlayers()) restoreRespawn(player);
}

// Defenders who were offline when it ended get their spawn point back on
// their next spawn.
world.afterEvents.playerSpawn.subscribe(({ player }) => {
  if (!siege) restoreRespawn(player);
});

// ── Villagers ───────────────────────────────
// The villagers within VILLAGE_RADIUS of the pedestal are counted when the
// siege starts. When it ends saved or lost (not when abandoned: with
// nobody near, villagers out in unloaded ground can't be counted; not when
// cancelled), the village is topped back up to that number (and at least
// MIN_VILLAGERS) with new villagers near the pedestal. They're ordinary new villagers: they find
// beds and jobs themselves.
function countVillagers(dimension, pedestal) {
  let count = 0;
  for (const type of VILLAGER_TYPES) {
    count += dimension.getEntities({ type, location: centre(pedestal), maxDistance: VILLAGE_RADIUS }).length;
  }
  return count;
}

function replaceVillagers(dimension) {
  const count = countVillagers(dimension, siege.pedestal);
  const missing = Math.max(siege.villagersAtStart, MIN_VILLAGERS) - count;
  if (missing <= 0) return;
  let placed = 0;
  for (let i = 0; i < missing; i++) {
    const spot = spawnSpot(dimension, Math.random() * Math.PI * 2, 360, [3, 10]);
    if (!spot) continue;
    try {
      dimension.spawnEntity("minecraft:villager_v2", spot);
      placed++;
    } catch {
      // not loaded
    }
  }
  if (placed) tell(`§a${placed === 1 ? "A villager comes" : `${placed} villagers come`} out of hiding.`);
  tellOperators(`${siege.config.name}: ${siege.villagersAtStart} villagers at the start, ${count} left; added ${placed}.`);
}

// ── Rewards ─────────────────────────────────
// When a siege ends (saved or lost; not when abandoned or cancelled),
// every defender (anyone who was within PRESENCE_RADIUS of the pedestal
// during it) gets an Overseer's Favor, and a prize chest appears next to
// the pedestal. Each defender can open it once and take one prize from
// the shared prize menu (prizes.js). Nobody else can open it, nobody can
// break it, and it goes away once every defender has taken theirs.
// Defenders who were offline at the end get their Favor when they next
// join. Saved with the world, in the village's record.

function giveToken(player) {
  const container = player.getComponent("minecraft:inventory")?.container;
  const left = container?.addItem(new ItemStack(TOKEN_ID, 1));
  player.playSound("random.levelup");
  player.sendMessage("§aThe Overseer rewards the village's defenders: you receive an §eOverseer's Favor§a.");
  // A full inventory: it drops at their feet.
  if (left || !container) {
    player.dimension.spawnItem(new ItemStack(TOKEN_ID, 1), player.location);
    player.sendMessage("§eYour inventory is full: the Overseer's Favor dropped at your feet. Pick it up!");
    return "dropped";
  }
  return "given";
}

function rewardDefenders(dimension) {
  const config = siege.config;
  const owed = readJson(OWED_PROPERTY, {});
  const report = [];
  for (const name of siege.participants) {
    const player = world.getPlayers({ name })[0];
    if (player) report.push(giveToken(player) === "dropped" ? `${name} (dropped: inventory full)` : name);
    else {
      owed[name] = (owed[name] ?? 0) + 1;
      report.push(`${name} (offline: on next join)`);
    }
  }
  writeJson(OWED_PROPERTY, Object.keys(owed).length ? owed : undefined);
  tellOperators(`Overseer's Favor given to: ${report.join(", ") || "nobody"}.`);

  if (siege.participants.size === 0) return; // nobody to give prizes to
  const chest = placePrizeChest(dimension);
  const all = records();
  all[siege.village].chest = chest ?? null;
  all[siege.village].taken = [];
  writeJson(RECORDS_PROPERTY, all);
  if (chest) tell(`§6A prize chest stands by the pedestal. §7Each defender can open it once and take one prize.`);
  else tellOperators(`No room for the ${config.name} prize chest next to the pedestal; nobody can take a prize.`);
}

// Next to the pedestal, on the ground.
function placePrizeChest(dimension) {
  const p = siege.pedestal;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const spot = { x: p.x + dx, y: p.y, z: p.z + dz };
    if (!isOpen(getBlock(dimension, spot)) || !isGround(getBlock(dimension, { ...spot, y: p.y - 1 }))) continue;
    if (setBlock(dimension, spot, "minecraft:chest")) return spot;
  }
  return undefined;
}

// Which village's prize chest is at this spot, if any.
function prizeChestAt(pos) {
  for (const [village, r] of Object.entries(records())) {
    if (r.chest && samePos(pos, r.chest)) return village;
  }
  return undefined;
}

const inPrizeMenu = new Set(); // player ids with the prize menu up

async function openPrizeChest(player, village) {
  const config = VILLAGES[village];
  const r = records()[village];
  if (!r?.players.includes(player.name)) {
    player.sendMessage(`§7This chest is for the defenders of the ${config.name} village.`);
    return;
  }
  if (r.taken.includes(player.name)) {
    player.sendMessage("§7You've already taken your prize.");
    return;
  }
  inPrizeMenu.add(player.id);
  try {
    const reward = await choosePrize(player, {
      title: "Defender's Prize",
      intro: `The ${config.name} village thanks its defenders: take one prize.`,
      status: (p) => `One prize. §7Free inventory slots: ${freeSlots(p)}`,
      note: () => "You can take only one.",
    });
    if (!reward || !player.isValid()) return;
    // Checked again: things can change while the menu is up.
    const all = records();
    const rec = all[village];
    if (!rec?.chest || rec.taken.includes(player.name)) return;
    const free = freeSlots(player);
    if (free < reward.slots) {
      player.sendMessage(`§cYou need ${reward.slots} free inventory slot${reward.slots > 1 ? "s" : ""} for ${reward.name} (you have ${free}). Make room and open the chest again.`);
      player.playSound("note.bass");
      return;
    }
    try {
      reward.grant(player);
    } catch (error) {
      console.warn(`[Siege] Couldn't give prize ${reward.name} to ${player.name}: ${error}`);
      player.sendMessage("§cSomething went wrong giving that prize, so it didn't count. Tell an operator.");
      return;
    }
    rec.taken.push(player.name);
    player.playSound("random.levelup");
    player.sendMessage(`§aYou took ${reward.name}. §fThank you for defending the ${config.name} village!`);
    console.warn(`[Siege] Prize: ${player.name} took ${reward.name} (${config.name})`);
    // Everyone has theirs: the chest goes.
    if (rec.players.every((name) => rec.taken.includes(name))) {
      setBlock(overworld(), rec.chest, "minecraft:air");
      rec.chest = null;
    }
    writeJson(RECORDS_PROPERTY, all);
  } finally {
    inPrizeMenu.delete(player.id);
  }
}

// The chest never opens as a chest: it shows the prize menu instead.
world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  if (event.block.typeId !== "minecraft:chest") return;
  const village = prizeChestAt(event.block.location);
  if (!village) return;
  event.cancel = true;
  const player = event.player;
  if (inPrizeMenu.has(player.id)) return; // the event repeats while held
  system.run(() => {
    if (player.isValid() && !inPrizeMenu.has(player.id)) openPrizeChest(player, village);
  });
});

// Favors owed to defenders who were offline when the siege ended.
// A defender who left before taking their prize is reminded on joining,
// while the chest is still there.
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  const waiting = Object.entries(records()).filter(
    ([, r]) => r.chest && r.players?.includes(player.name) && !r.taken?.includes(player.name),
  );
  if (!waiting.length) return;
  system.runTimeout(() => {
    if (!player.isValid()) return;
    for (const [village, r] of waiting) {
      player.sendMessage(`§eYour prize from the ${VILLAGES[village]?.name ?? village} siege is waiting in the chest by its pedestal (${posText(r.chest)}).`);
    }
  }, 80);
});

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  const owed = readJson(OWED_PROPERTY, {});
  const count = owed[player.name];
  if (!count) return;
  delete owed[player.name];
  writeJson(OWED_PROPERTY, Object.keys(owed).length ? owed : undefined);
  system.runTimeout(() => {
    if (!player.isValid()) return;
    for (let i = 0; i < count; i++) giveToken(player);
  }, 60);
});

// Only pillagers have the pack's long-range targeting; vindicators, witches,
// evokers, ravagers, husks and parched notice players only about 16
// blocks away, in sight, and otherwise wander the outskirts. So every 5
// seconds, a siege mob farther than RALLY_DISTANCE from every defender
// takes a harmless hit from the nearest one (its health is put straight
// back): like being shot from afar, it turns on that player and comes
// for them. At most once every RALLY_EVERY_TICKS per mob. Seekers are left
// alone: they ignore players by design.
const lastRallied = new Map(); // mob id → tick it was last provoked

function canBeHunted(player) {
  return canTouch(player) && !isCreative(player);
}

const NETHER_IDS = new Set(["minecraft:piglin", "minecraft:piglin_brute", "minecraft:hoglin"]);
function reapplyNether(mobs) {
  for (const mob of mobs) {
    if (!NETHER_IDS.has(mob.typeId)) continue;
    try {
      mob.triggerEvent(NETHER_EVENT);
    } catch {
      // gone
    }
  }
}

function rally(dimension, mobs, near) {
  const targets = near.filter(canBeHunted);
  if (!targets.length) return;
  const tick = now();
  for (const mob of mobs) {
    if (mob.hasTag(SEEKER_TAG) || !alive(mob)) continue;
    if (tick - (lastRallied.get(mob.id) ?? -Infinity) < RALLY_EVERY_TICKS) continue;
    let nearest;
    let best = Infinity;
    for (const player of targets) {
      const d = flat(player.location, mob.location);
      if (d < best) {
        best = d;
        nearest = player;
      }
    }
    if (best <= RALLY_DISTANCE) continue;
    lastRallied.set(mob.id, tick);
    try {
      const health = mob.getComponent("minecraft:health");
      const before = health?.currentValue;
      mob.applyDamage(1, { cause: "entityAttack", damagingEntity: nearest });
      if (health && before !== undefined && mob.isValid()) health.setCurrentValue(before);
    } catch {
      // gone, or can't be hurt
    }
  }
  for (const id of lastRallied.keys()) {
    if (!entityById(id)) lastRallied.delete(id);
  }
}

// The last few of a wave are easy to lose. Bedrock has no glowing, so a
// column of particles marks each one every second, and once the wave is a
// minute old chat says where they are every 30 seconds.
function markStragglers(dimension, mobs) {
  if (loops % 4 === 0) {
    for (const mob of mobs) {
      const { x, y, z } = mob.location;
      for (let h = 2; h <= 6; h += 2) particle(dimension, "minecraft:basic_flame_particle", { x, y: y + h, z });
    }
  }
  if (now() - siege.waveStartedAt > STRAGGLERS_AFTER_TICKS && loops % STRAGGLERS_EVERY_LOOPS === 0) {
    const where = mobs.map((m) => `${m.typeId.replace("minecraft:", "")} at ${posText(m.location)}`).join(", ");
    tell(`§7Still standing: ${where}.`);
  }
}

// ── The loop ────────────────────────────────

system.runInterval(() => {
  if (!siege) return;
  loops++;
  const dimension = overworld();
  const here = centre(siege.pedestal);

  const near = playersNear(here);
  for (const player of near) {
    siege.participants.add(player.name);
  }
  siege.emptyTicks = near.length ? 0 : siege.emptyTicks + LOOP_TICKS;
  if (siege.emptyTicks >= ABANDON_TICKS) return abandon();

  // A marker that couldn't be placed (ground not loaded then) is retried.
  if ((siege.sealState === "home" || siege.sealState === "dropped") && !siege.anchorId) placeAnchor(dimension, siege.sealPos);
  if (siege.sealState === "carried" && !siege.exitId && loops % 4 === 0) placeExit(dimension);
  if (siege.sealState === "home" || siege.sealState === "dropped") tickPrying(dimension);
  else if (siege.sealState === "carried") tickCarrier(dimension);
  if (!siege) return;

  if (loops % 4 === 0) {
    for (const seeker of dimension.getEntities({ tags: [SEEKER_TAG] })) {
      // Backstop: any seeker still about after the seal is lost gets armed.
      if (siege.sealState === "lost") {
        armSeeker(seeker);
        continue;
      }
      const { x, y, z } = seeker.location;
      particle(dimension, "minecraft:villager_angry", { x, y: y + 2.3, z });
    }
  }

  // With nobody near, the ground around the village may not be loaded:
  // the siege holds (no mobs placed, the next wave's countdown stopped) until
  // someone is back, or it's abandoned.
  if (!near.length) {
    siege.nextWaveAt += LOOP_TICKS;
    siege.nextSeekerAt += LOOP_TICKS;
    return;
  }
  if (siege.pending.length && loops % 4 === 0) placePending(dimension);
  if (loops % 4 === 2) clearNewFluids(dimension);
  tickStuckSeekers(dimension);

  const total = siege.config.waves.length;
  const mobs = siegeMobs(dimension);
  // Seekers come on their own timer: they don't count toward a wave (a
  // thief carrying the seal does: it's no longer tagged a seeker).
  const waveMobs = mobs.filter((m) => !m.hasTag(SEEKER_TAG));
  const alive = waveMobs.length;
  const vexes = dimension.getEntities({ tags: [VEX_TAG] });
  if (alive > 0 && alive <= LAST_FEW) markStragglers(dimension, waveMobs);
  else if (alive === 0 && vexes.length) markStragglers(dimension, vexes);
  if (loops % 20 === 0) rally(dimension, mobs, near);
  if (loops % NETHER_REAPPLY_LOOPS === 0) reapplyNether(mobs);
  updateBar(dimension, alive);
  const lastWaveCleared = siege.wave >= total && alive === 0 && !vexes.length && !siege.pending.length;
  tickSeekers(dimension, lastWaveCleared);
  if (siege.pending.length) return; // the wave isn't all in yet
  if (siege.wave < total) {
    // The next wave comes only once every mob of this one is dead, its
    // evokers' vexes included.
    if (siege.wave > 0 && !siege.breakCalled && alive === 0 && !vexes.length) {
      siege.breakCalled = true;
      siege.nextWaveAt = now() + WAVE_BREAK_TICKS;
      tell(`§eWave ${siege.wave} of ${total} cleared! The next wave arrives in ${WAVE_BREAK_TICKS / 20} seconds.`);
    }
    if (now() >= siege.nextWaveAt) spawnWave();
  } else if (mobs.length === 0 && !vexes.length) {
    // Last wave cleared and no seekers left about.
    finish(false);
  }
}, LOOP_TICKS);

// ── Protecting the seal ─────────────────────

// Pedestals are always protected. A seal is protected only until its
// siege is over: a saved seal can then be collected (mined off its
// pedestal; it drops as an item), for the temple.
function isProtected(pos) {
  if (siege && (samePos(pos, siege.pedestal) || (siege.sealState !== "carried" && samePos(pos, siege.sealPos)))) return true;
  const done = records();
  for (const [village, entry] of Object.entries(pedestals())) {
    if (samePos(pos, entry.pedestal)) return true;
    if (samePos(pos, entry.seal) && !done[village]) return true;
  }
  return prizeChestAt(pos) !== undefined;
}

// Someone collecting a saved seal from its pedestal: told to everyone and
// remembered in the village's record.
world.afterEvents.playerBreakBlock.subscribe(({ player, block, brokenBlockPermutation }) => {
  const all = pedestals();
  for (const [village, entry] of Object.entries(all)) {
    if (!entry.seal || !samePos(block.location, entry.seal)) continue;
    if (brokenBlockPermutation.type.id !== VILLAGES[village]?.seal) return;
    entry.seal = null;
    writeJson(PEDESTALS_PROPERTY, all);
    const done = records();
    if (done[village]) {
      done[village].collectedBy = player.name;
      writeJson(RECORDS_PROPERTY, done);
    }
    for (const p of world.getAllPlayers()) p.sendMessage(`§6${player.name} collected the ${VILLAGES[village].sealName} from its pedestal.`);
    console.warn(`[Siege] ${player.name} collected the ${VILLAGES[village].sealName}`);
    return;
  }
});

world.beforeEvents.playerBreakBlock.subscribe((event) => {
  if (!isProtected(event.block.location) || isCreative(event.player)) return;
  event.cancel = true;
  const player = event.player;
  system.run(() => player.sendMessage("§cThat can't be moved: the seal stays put until the siege is over, and the pedestal and prize chest always do."));
});

// Right-clicking a dropped seal also returns it.
world.afterEvents.playerInteractWithBlock?.subscribe(({ player, block }) => {
  if (!siege || siege.sealState !== "dropped" || !samePos(block.location, siege.sealPos) || !canTouch(player)) return;
  returnSeal(overworld(), player);
});

// No walling the seal in: no placing blocks within 2 of it during a siege.
world.beforeEvents.playerPlaceBlock?.subscribe((event) => {
  if (!siege || !siege.sealPos || siege.sealState === "carried" || isCreative(event.player)) return;
  const b = event.block.location;
  const s = siege.sealPos;
  if (Math.abs(b.x - s.x) > 2 || Math.abs(b.z - s.z) > 2 || b.y < s.y - 1 || b.y > s.y + 3) return;
  event.cancel = true;
  const player = event.player;
  system.run(() => player.sendMessage("§cYou can't build right next to the seal during the siege."));
});

// No moat: no emptying a bucket near the seal, and new water or lava round
// the pedestal cleared (see the header). Empty buckets (to scoop it up) and
// milk are fine.
const isFluid = (block) => /water|lava/.test(block?.typeId ?? "");
const POURS = /^minecraft:(water|lava|powder_snow|cod|salmon|pufferfish|tropical_fish|axolotl|tadpole)_bucket$/;

// Every fluid block (or waterlogged block) in the box round the seal, as "x,y,z".
function fluidsAround(dimension, sealPos, visit) {
  const found = new Set();
  for (let dx = -FLUID_RADIUS; dx <= FLUID_RADIUS; dx++) {
    for (let dz = -FLUID_RADIUS; dz <= FLUID_RADIUS; dz++) {
      for (let dy = -FLUID_BELOW; dy <= FLUID_ABOVE; dy++) {
        const pos = { x: sealPos.x + dx, y: sealPos.y + dy, z: sealPos.z + dz };
        const block = getBlock(dimension, pos);
        if (!block) continue;
        let wet = isFluid(block);
        if (!wet) {
          try {
            wet = block.isWaterlogged;
          } catch {
            // can't tell
          }
        }
        if (!wet) continue;
        const key = `${pos.x},${pos.y},${pos.z}`;
        found.add(key);
        visit?.(block, key);
      }
    }
  }
  return found;
}

function clearNewFluids(dimension) {
  const home = { x: siege.pedestal.x, y: siege.pedestal.y + 1, z: siege.pedestal.z };
  let cleared = 0;
  fluidsAround(dimension, home, (block, key) => {
    if (siege.fluidsAtStart.has(key)) return;
    try {
      if (isFluid(block)) block.setType("minecraft:air");
      else block.setWaterlogged(false);
      cleared++;
    } catch {
      // not loaded
    }
  });
  if (cleared && !siege.fluidsWarned) {
    siege.fluidsWarned = true;
    tell("§7The Overseer dries the ground round the seal: no moats.");
    tellOperators(`Cleared ${cleared} new water/lava blocks round the ${siege.config.name} seal.`);
  }
}

// No fencing the seal off (see the header): blocks placed during the siege
// are noted, and stuck seekers break them, or get through anyway.
const posKey = (p) => `${p.x},${p.y},${p.z}`;
const keyPos = (key) => {
  const [x, y, z] = key.split(",").map(Number);
  return { x, y, z };
};

world.afterEvents.playerPlaceBlock.subscribe(({ player, block }) => {
  if (!siege || isCreative(player)) return;
  if (flat(block.location, centre(siege.pedestal)) > VILLAGE_RADIUS + 8) return;
  siege.placed.add(posKey(block.location));
});

world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
  if (!siege || damageSource.damagingEntity?.typeId !== "minecraft:player") return;
  try {
    if (hurtEntity.hasTag(SEEKER_TAG) || hurtEntity.id === siege.carrierId) siege.seekerHitAt.set(hurtEntity.id, now());
  } catch {
    // gone
  }
});

// The placed block nearest the seal within reach of the seeker, if any.
function placedBlockNear(dimension, at, seal) {
  let best;
  let bestDistance = Infinity;
  for (const key of siege.placed) {
    const pos = keyPos(key);
    // Its feet and head height only: never the ground under it.
    if (flat(centre(pos), at) > BREAK_REACH || pos.y < Math.floor(at.y) || pos.y > Math.floor(at.y) + 1) continue;
    const block = getBlock(dimension, pos);
    if (!block) continue;
    if (isOpen(block) || isFluid(block)) {
      siege.placed.delete(key); // broken or gone already
      continue;
    }
    const d = flat(centre(pos), seal);
    if (d < bestDistance) {
      best = pos;
      bestDistance = d;
    }
  }
  return best;
}

function breakPlaced(dimension, pos) {
  siege.placed.delete(posKey(pos));
  try {
    dimension.runCommand(`setblock ${pos.x} ${pos.y} ${pos.z} air destroy`); // drops it, with the breaking sound
  } catch {
    setBlock(dimension, pos, "minecraft:air");
  }
  particle(dimension, "minecraft:villager_angry", centre(pos, 0.5));
}

// A spot to stand within reach of the seal: ground under it, room for a mob.
function spotBySeal(dimension) {
  const s = siege.sealPos;
  const spots = [];
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      if (!dx && !dz) continue;
      for (let y = s.y + 1; y >= s.y - 2; y--) {
        const pos = { x: s.x + dx, y, z: s.z + dz };
        if (flat(centre(pos), centre(s)) > REACH) continue;
        if (isGround(getBlock(dimension, { ...pos, y: y - 1 })) && isOpen(getBlock(dimension, pos)) && isOpen(getBlock(dimension, { ...pos, y: y + 1 }))) {
          spots.push(pos);
          break;
        }
      }
    }
  }
  return spots[Math.floor(Math.random() * spots.length)];
}

// A spot to stand a few blocks on from `from` toward `to`: past whatever
// is in the way, but not far, so a thief can still be run down.
function spotToward(dimension, from, to) {
  const d = flat(from, to);
  if (d < 1) return undefined;
  const dx = (to.x - from.x) / d;
  const dz = (to.z - from.z) / d;
  for (let step = 3; step <= Math.min(8, d); step++) {
    const x = Math.floor(from.x + dx * step);
    const z = Math.floor(from.z + dz * step);
    const y0 = Math.floor(from.y);
    for (let y = y0 + 3; y >= y0 - 3; y--) {
      const pos = { x, y, z };
      if (siege.placed.has(posKey(pos))) continue;
      if (isGround(getBlock(dimension, { x, y: y - 1, z })) && isOpen(getBlock(dimension, pos)) && isOpen(getBlock(dimension, { x, y: y + 1, z }))) return pos;
    }
  }
  return undefined;
}

// One mob trying to get to `target` (a seeker to the seal, the thief to its
// exit). Stuck for STALL_TICKS: it breaks a block placed during the siege
// in its way; with nothing to break for WARP_TICKS, and nobody fighting
// it, `getThrough` moves it on. Returns nothing; keeps its own record.
function tickRunner(dimension, mob, target, arrived, getThrough) {
  const d = flat(mob.location, target);
  const t = siege.seekerTrack.get(mob.id);
  if (!t || d <= arrived || d < t.best - 1) {
    siege.seekerTrack.set(mob.id, { best: d, since: now(), lastBreak: t?.lastBreak ?? -Infinity });
    return;
  }
  if (now() - t.since < STALL_TICKS) return;
  if (now() - t.lastBreak >= BREAK_GAP_TICKS) {
    const pos = placedBlockNear(dimension, mob.location, target);
    if (pos) {
      breakPlaced(dimension, pos);
      t.lastBreak = now();
      return;
    }
  }
  const fought = now() - (siege.seekerHitAt.get(mob.id) ?? -Infinity) < HIT_GRACE_TICKS;
  if (now() - t.since < WARP_TICKS || now() - t.lastBreak < WARP_TICKS || fought) return;
  if (getThrough()) siege.seekerTrack.delete(mob.id); // a fresh record from where it lands
}

function tickStuckSeekers(dimension) {
  const seen = new Set();
  if (siege.sealState === "home" || siege.sealState === "dropped") {
    const seal = centre(siege.sealPos);
    for (const seeker of dimension.getEntities({ tags: [SEEKER_TAG] })) {
      if (!alive(seeker)) continue;
      seen.add(seeker.id);
      tickRunner(dimension, seeker, seal, REACH, () => {
        const spot = spotBySeal(dimension);
        if (!spot) return false;
        particle(dimension, "minecraft:large_explosion", seeker.location);
        seeker.teleport(centre(spot), { facingLocation: seal });
        sound(dimension, "mob.endermen.portal", centre(spot));
        tell("§6A Seal-seeker finds a way through to the seal!");
        return true;
      });
    }
  } else if (siege.sealState === "carried") {
    // The thief, on its way out (user, 2027-01-01: fenced in with the seal, it couldn't get out).
    const thief = entityById(siege.carrierId);
    const exit = entityById(siege.exitId);
    if (alive(thief) && exit?.isValid()) {
      seen.add(thief.id);
      tickRunner(dimension, thief, exit.location, 2, () => {
        const spot = spotToward(dimension, thief.location, exit.location);
        if (!spot) return false;
        particle(dimension, "minecraft:large_explosion", thief.location);
        thief.teleport(centre(spot), { facingLocation: exit.location });
        sound(dimension, "mob.endermen.portal", centre(spot));
        tell("§cThe seal thief scrambles past! After it!");
        return true;
      });
    }
  }
  for (const id of siege.seekerTrack.keys()) if (!seen.has(id)) siege.seekerTrack.delete(id);
  for (const id of siege.seekerHitAt.keys()) if (!seen.has(id)) siege.seekerHitAt.delete(id);
}

world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  if (!siege || !POURS.test(event.itemStack?.typeId ?? "") || isCreative(event.player)) return;
  const b = event.block.location;
  const near = (p) => p && Math.abs(b.x - p.x) <= FLUID_RADIUS + 1 && Math.abs(b.z - p.z) <= FLUID_RADIUS + 1 && Math.abs(b.y - p.y) <= FLUID_RADIUS;
  if (!near(siege.pedestal) && !(siege.sealState !== "carried" && near(siege.sealPos))) return;
  event.cancel = true;
  const player = event.player;
  system.run(() => player.sendMessage("§cNo pouring near the seal during the siege: the seekers must be able to reach it."));
});

// ── After a reload ──────────────────────────

// Siege mobs and markers that load with no siege running are leftovers.
world.afterEvents.entityLoad.subscribe(({ entity }) => {
  if (siege || !entity.isValid()) return;
  if (entity.typeId === MARKER || entity.hasTag(MOB_TAG) || entity.hasTag(MOUNT_TAG) || entity.hasTag(VEX_TAG)) entity.remove();
});

// A vex that appears next to a siege evoker is one it summoned.
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (!siege || entity.typeId !== "minecraft:vex" || !entity.isValid()) return;
  const evokers = entity.dimension.getEntities({
    type: "minecraft:evocation_illager",
    tags: [MOB_TAG],
    location: entity.location,
    maxDistance: 8,
  });
  if (evokers.length) entity.addTag(VEX_TAG);
});

// The seal item a killed thief drops is removed before anyone can pick it
// up (see isStraySeal).
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (!siege || entity.typeId !== "minecraft:item" || !entity.isValid()) return;
  try {
    if (isStraySeal(entity)) entity.remove();
  } catch {
    // already gone
  }
});

system.runTimeout(() => {
  const saved = readJson(STATE_PROPERTY, undefined);
  if (!saved) return;
  const dimension = overworld();
  const config = VILLAGES[saved.village];
  removeSiegeEntities(dimension);
  if (config && saved.sealState !== "lost") {
    if (saved.sealState === "dropped" && saved.sealPos) setBlock(dimension, saved.sealPos, "minecraft:air");
    setBlock(dimension, { x: saved.pedestal.x, y: saved.pedestal.y + 1, z: saved.pedestal.z }, config.seal);
  }
  writeJson(STATE_PROPERTY, undefined);
  endSiegeRules();
  tellOperators(`The ${config?.name ?? saved.village} siege was interrupted by a reload and has stopped. Nothing was recorded; start it again when ready.`);
}, 40);

// ── Commands ────────────────────────────────

function status() {
  const all = records();
  const lines = ["§6Village seals:"];
  for (const [village, sealName] of SEAL_ORDER) {
    const r = all[village];
    let text;
    if (village === "plains") text = "§4lost§7 (taken in Breaking Bread)";
    else if (siege?.village === village) text = `§esiege running`;
    else if (r) {
      text = `${r.result === "saved" ? "§asaved" : "§4lost"}§7 on ${r.date} (${r.players.join(", ") || "nobody"})`;
      if (r.collectedBy) text += `; collected by ${r.collectedBy}`;
      if (r.chest) text += `; prize chest at ${posText(r.chest)}, ${r.taken?.length ?? 0} of ${r.players.length} prizes taken`;
    }
    else text = VILLAGES[village] ? "§7not yet" : "§8not yet (siege not built)";
    lines.push(`§f ${sealName}: ${text}`);
  }
  if (siege) {
    const dimension = overworld();
    const mobs = siegeMobs(dimension);
    const vexCount = dimension.getEntities({ tags: [VEX_TAG] }).length;
    lines.push(
      `§6Running: ${siege.config.name}§7, wave ${siege.wave} of ${siege.config.waves.length} spawned, ` +
        `${mobs.length} siege mobs left${vexCount ? ` (and ${vexCount} vexes)` : ""}${siege.pending.length ? ` (${siege.pending.length} more waiting for a spot)` : ""}, seal ${siege.sealState}${siege.sealPos && siege.sealState !== "lost" ? ` at ${posText(siege.sealPos)}` : ""}.`,
    );
    for (const mob of mobs.slice(0, 6)) lines.push(`§7  ${mob.typeId.replace("minecraft:", "")} at ${posText(mob.location)}`);
  }
  return lines.join("\n");
}

// Jumps the running siege to wave n: the current wave's mobs and any
// seekers go, and wave n lands at once. A seal being carried goes back on
// its pedestal; a dropped one stays where it is.
function jumpToWave(n) {
  const total = siege.config.waves.length;
  if (!Number.isInteger(n) || n < 1 || n > total) return `§cPick a wave from 1 to ${total}.`;
  const dimension = overworld();
  if (siege.sealState === "carried") {
    removeEntity(siege.exitId);
    siege.exitId = undefined;
    siege.carrierId = undefined;
    siege.sealPos = { x: siege.pedestal.x, y: siege.pedestal.y + 1, z: siege.pedestal.z };
    setBlock(dimension, siege.sealPos, siege.config.seal);
    siege.sealState = "home";
  }
  for (const mob of siegeMobs(dimension)) mob.remove();
  for (const mount of dimension.getEntities({ tags: [MOUNT_TAG] })) mount.remove();
  for (const vex of dimension.getEntities({ tags: [VEX_TAG] })) vex.remove();
  siege.pending = [];
  siege.pry = undefined;
  if (siege.sealState !== "lost") placeAnchor(dimension, siege.sealPos);
  siege.wave = n - 1;
  siege.breakCalled = true;
  siege.nextWaveAt = now();
  if (n > 1 && siege.nextSeekerAt === Infinity) siege.nextSeekerAt = now() + between(FIRST_SEEKER_TICKS);
  persist();
  tellOperators(`Jumped the ${siege.config.name} siege to wave ${n}.`);
  return `§aJumping to wave ${n} of ${total}.`;
}

// Takes a finished siege's prize chest away, leaving its result alone.
function closeChest(village) {
  const config = VILLAGES[village];
  if (!config) return `§cNo siege for "${village}".`;
  const all = records();
  const r = all[village];
  if (!r?.chest) return `§7The ${config.name} village has no prize chest.`;
  setBlock(overworld(), r.chest, "minecraft:air");
  const taken = r.taken?.length ?? 0;
  r.chest = null;
  writeJson(RECORDS_PROPERTY, all);
  return `§aRemoved the ${config.name} prize chest (${taken} of ${r.players.length} prizes had been taken).`;
}

// Puts a finished siege's prize chest where the player stands, for when
// there was no room for it by the pedestal (water, say).
function placeChest(player, village) {
  const config = VILLAGES[village];
  if (!config) return `§cNo siege for "${village}".`;
  if (!player) return "§cRun this as a player, standing where the chest should go.";
  const all = records();
  const r = all[village];
  if (!r?.players?.length) return `§7The ${config.name} village has no finished siege with defenders.`;
  if (r.chest) return `§7The ${config.name} prize chest is already at ${posText(r.chest)}.`;
  const taken = r.taken ?? [];
  if (r.players.every((name) => taken.includes(name))) return `§7Every ${config.name} defender has taken a prize already.`;
  const dimension = player.dimension;
  if (dimension.id !== overworld().id) return "§cStand in the Overworld.";
  const l = player.location;
  const spot = { x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) };
  if (!isOpen(getBlock(dimension, spot)) || !isGround(getBlock(dimension, { ...spot, y: spot.y - 1 })))
    return "§cStand on dry, solid ground, out of water, with nothing in the block you're standing in.";
  if (!setBlock(dimension, spot, "minecraft:chest")) return "§cCouldn't place the chest there.";
  r.chest = spot;
  r.taken = taken;
  writeJson(RECORDS_PROPERTY, all);
  return `§aPlaced the ${config.name} prize chest at ${posText(spot)} (${taken.length} of ${r.players.length} prizes taken).`;
}

function clear(village) {
  const config = VILLAGES[village];
  if (!config) return `§cNo siege for "${village}".`;
  if (siege?.village === village) return "§cThat siege is running; cancel it first.";
  const entry = pedestals()[village];
  if (entry) {
    const dimension = overworld();
    if (entry.seal) setBlock(dimension, entry.seal, "minecraft:air");
    setBlock(dimension, { x: entry.pedestal.x, y: entry.pedestal.y + 1, z: entry.pedestal.z }, "minecraft:air");
    setBlock(dimension, entry.pedestal, "minecraft:air");
    setPedestal(village, undefined);
  }
  const all = records();
  if (all[village]?.chest) setBlock(overworld(), all[village].chest, "minecraft:air");
  delete all[village];
  writeJson(RECORDS_PROPERTY, all);
  const relocked = lockVillageDishes(village);
  return `§aCleared the ${config.name} siege: result, pedestal, seal and prize chest removed${relocked ? ", and its dishes locked again" : ""}.`;
}

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:siege") return;
  const [command = "status", arg = ""] = event.message.trim().toLowerCase().split(/\s+/);
  const source = commandPlayer(event); // chat, or a function file (command_source.js)
  const reply = (text) => (source ? source.sendMessage(text) : console.warn(text.replace(/§./g, "")));

  if (command === "start") {
    // From /function season/siege_<village> (tagged) or straight from chat.
    const starters = world.getPlayers({ tags: [START_TAG] });
    for (const player of starters) player.removeTag(START_TAG);
    const player = starters[0] ?? source;
    if (!player) return reply("§cRun this as a player, standing near the village centre.");
    start(player, arg);
    return;
  }
  if (command === "status") return reply(status());
  if (command === "end") {
    if (!siege) return reply("§7No siege is running.");
    finish(true);
    return;
  }
  if (command === "cancel") {
    if (!siege) return reply("§7No siege is running.");
    cancel();
    return reply("§7Siege cancelled: mobs, pedestal and seal removed, nothing recorded.");
  }
  if (command === "clear") return reply(clear(arg));
  if (command === "closechest") return reply(closeChest(arg));
  if (command === "placechest") return reply(placeChest(source, arg));
  if (command === "wave") {
    if (!siege) return reply("§7No siege is running.");
    return reply(jumpToWave(Number(arg)));
  }
  reply("§7Usage: /scriptevent season:siege start <village> | status | wave <n> | end | cancel | closechest <village> | placechest <village> | clear <village>");
});
