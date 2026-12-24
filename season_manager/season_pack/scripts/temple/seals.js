import { world, system, BlockPermutation, ItemStack, MolangVariableMap } from "@minecraft/server";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, TEMPLE_MIN, frameBlock, frameStand, frameBox, inWorldBox, isInsideTemple } from "./zone.js";
import { overworld, now, send } from "./rooms.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: THE SEAL PORTAL
//  Under the dome, in the middle of the Hall of Gates (user, 2026-12-23):
//  a portal that needs the five village seals, each on its own pedestal
//  round it. Where it leads comes later. Every place is a hook
//  (hooks.js: hall.seal_portal, build 57).
//
//  Setting a seal. Use the seal on its own pedestal (each is marked in its
//  seal's colour): it's set on top. Tossing it onto its pedestal works
//  too. The wrong pedestal says which seal it waits for. Taking it back:
//  hit the set seal (or use it with an empty hand, where that is reported). Seals stay in a player's
//  inventory inside the temple (gear.js), but not in the game rooms: a
//  player who goes through a game gate carrying a seal is sent back to the
//  hall (a seal dropped in a room could be thrown away by it).
//
//  As seals go in (user):
//    - each seal's runes light, from its pedestal to the portal, in its
//      colour;
//    - the portal's frame builds itself: a quarter of its height with each
//      of the first four seals; with 4 the surface flickers, with 5 the
//      portal opens (purple glass); stepping up to it says it isn't ready
//      yet;
//    - stronger with each seal (user: "something a little stronger"): a hum
//      every 2 s anywhere in the hall, louder and higher with each seal (a
//      portal's whoosh over it from 3); sparks running along each set seal's
//      runes into the portal and a column of them rising in it; a tremor
//      (screen shake and rumble) as each seal goes in, and lightning on
//      the frame's top with the 5th; a
//      progress bar on the action bar when a seal is set or lifted, and
//      once when a player walks up to the portal (it fades, user: "I don't
//      want it to stay on the screen").
//  Lifting a seal takes it all back a step.
//
//  State is the world itself: which pedestals hold their seal block. So it
//  survives a reload; after one, the runes, frame and surface are set to
//  match.
//
//  Operator commands:
//    /scriptevent season:seals              status: which seals are set
//    /scriptevent season:seals clear        lifts every seal (into the world at the portal) and resets the portal
// ─────────────────────────────────────────────

const H = HOOKS.hall.seal_portal;

const TICKS = 5;
const HUM_TICKS = 40; // the hum repeats every 2 s, heard anywhere in the hall
const WHOOSH_TICKS = 80; // from WHOOSH_FROM seals, a portal's whoosh over it
const WHOOSH_FROM = 3;
const BAR_RADIUS = 20; // walking within this of the portal shows the progress bar once
const PARTICLE_TICKS = 10;
const MESSAGE_TICKS = 60;
const USE_TICKS = 8; // one use per this many ticks (the interaction event repeats while held)
const FLICKER_SHARE = 0.35;
const RUNE_DARK = "minecraft:polished_blackstone"; // the runes as built (fabricator: seal_portal)
const ROOMS_BELOW_Y = TEMPLE_MIN.y + 90; // world Y of the main floor's foundation: the game rooms are under it

const NAMES = {
  hearth: "Seal of the Hearth",
  sun: "Seal of the Sun",
  frost: "Seal of Frost",
  pines: "Seal of the Pines",
  herd: "Seal of the Herd",
};

function permutation(name) {
  try {
    return BlockPermutation.resolve(name);
  } catch {
    return undefined;
  }
}
const AIR = BlockPermutation.resolve("minecraft:air");

const PEDESTALS = H.pedestals.map((p) => ({
  key: p.seal,
  name: NAMES[p.seal] ?? p.seal,
  block: p.block,
  perm: permutation(p.block),
  spot: frameBlock(p.spot),
  pedestal: frameBlock(p.pedestal),
  base: frameBlock([p.pedestal[0], p.pedestal[1] - 1, p.pedestal[2]]),
  colour: p.colour.replace(/_/g, " "),
  runes: p.runes.map(frameBlock),
  lit: permutation(p.rune_block),
}));
const DARK = permutation(RUNE_DARK);
const FRAME = H.frame.map((f) => ({ at: frameBlock(f.cell), stage: f.stage, perm: permutation(f.block) }));
const SURFACE = H.surface.map(frameBlock);
const GLASS = permutation(H.surface_block);
const CENTRE = frameStand(H.centre);
const TOP = FRAME.reduce((a, f) => (f.at.y > a.y ? f.at : a), FRAME[0].at); // the frame's highest block
const STRIKE = { x: TOP.x + 0.5, y: TOP.y + 1, z: TOP.z + 0.5 }; // the 5th seal's lightning lands on it
const FIRE_CLEAR_TICKS = [1, 5, 20, 40]; // lightning can leave fire; it's put out
const trigger = frameBox(H.trigger);
const hallSpot = frameStand(HOOKS.hall.keeper_spot);

const same = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;
const sealOf = (typeId) => PEDESTALS.find((p) => p.block === typeId);

// ── Blocks ──────────────────────────────────

function set(location, perm) {
  if (!perm) return;
  try {
    overworld().getBlock(location)?.setPermutation(perm);
  } catch {
    // not loaded
  }
}

// Which pedestals hold their seal (undefined if the hall isn't loaded).
function readSeals() {
  try {
    return PEDESTALS.map((p) => {
      const block = overworld().getBlock(p.spot);
      if (!block) throw new Error("not loaded");
      return block.typeId === p.block;
    });
  } catch {
    return undefined;
  }
}

let shown; // the seals the runes, frame and surface show now (a string of 0/1), or undefined
let count = 0;

function show(placed) {
  count = placed.filter(Boolean).length;
  placed.forEach((on, k) => {
    for (const r of PEDESTALS[k].runes) set(r, on ? PEDESTALS[k].lit : DARK);
  });
  const built = Math.min(count, 4);
  for (const f of FRAME) set(f.at, f.stage <= built ? f.perm : AIR);
  for (const c of SURFACE) set(c, count >= 5 ? GLASS : AIR);
  shown = placed.map((on) => (on ? "1" : "0")).join("");
}

function playersInside() {
  return world.getAllPlayers().filter((p) => p.isValid() && p.dimension.id === TEMPLE_DIMENSION && isInsideTemple(p));
}

function announce(text, sound) {
  for (const p of playersInside()) {
    p.sendMessage(text);
    if (sound) p.playSound(sound, { location: CENTRE, volume: 1 });
  }
}

// ── Setting and lifting ─────────────────────

const lastUse = new Map();

function setSeal(player, ped, takeFromHand) {
  const block = overworld().getBlock(ped.spot);
  if (!block || block.typeId === ped.block) return false;
  if (!block.isAir) {
    player?.sendMessage("§eSomething is in the way on that pedestal.");
    return false;
  }
  if (takeFromHand && !takeFromHand()) return false;
  block.setPermutation(ped.perm);
  return true;
}

function handSlot(player) {
  const inventory = player.getComponent("minecraft:inventory")?.container;
  if (!inventory) return undefined;
  const slot = player.selectedSlotIndex;
  return { inventory, slot, item: inventory.getItem(slot) };
}

function takeOneFromHand(player, typeId) {
  const hand = handSlot(player);
  if (!hand?.item || hand.item.typeId !== typeId) return false;
  if (hand.item.amount > 1) {
    hand.item.amount -= 1;
    hand.inventory.setItem(hand.slot, hand.item);
  } else hand.inventory.setItem(hand.slot, undefined);
  return true;
}

function giveSeal(player, ped) {
  const inventory = player.getComponent("minecraft:inventory")?.container;
  const left = inventory ? inventory.addItem(new ItemStack(ped.block, 1)) : new ItemStack(ped.block, 1);
  if (left) player.dimension.spawnItem(left, player.location);
}

// The pedestal a block belongs to: its seal spot, its gold top or its coloured base.
const pedestalAt = (location) => PEDESTALS.find((p) => same(location, p.spot) || same(location, p.pedestal) || same(location, p.base));

function use(player, block, itemStack) {
  const ped = pedestalAt(block.location);
  if (!ped) return false;
  const tick = now();
  if (tick - (lastUse.get(player.id) ?? -USE_TICKS) < USE_TICKS) return true;
  lastUse.set(player.id, tick);
  const held = itemStack?.typeId;
  const setHere = overworld().getBlock(ped.spot)?.typeId === ped.block;
  if (held && sealOf(held)) {
    if (sealOf(held) !== ped) {
      player.sendMessage(`§eThis pedestal waits for the ${ped.name}. The ${sealOf(held).name} goes on the ${sealOf(held).colour} pedestal.`);
      return true;
    }
    if (setHere) {
      player.sendMessage(`§eThe ${ped.name} is already set here.`);
      return true;
    }
    if (setSeal(player, ped, () => takeOneFromHand(player, held))) {
      player.playSound("block.end_portal_frame.fill", { location: ped.spot });
      changed(player.name, ped, true);
    }
    return true;
  }
  if (setHere && !held) {
    set(ped.spot, AIR);
    giveSeal(player, ped);
    player.playSound("random.pop", { location: ped.spot });
    changed(player.name, ped, false);
    return true;
  }
  if (setHere) player.sendMessage(`§7The ${ped.name} is set here. Hit it to lift it.`);
  else player.sendMessage(`§7This pedestal waits for the ${ped.name}.`);
  return true;
}

// A seal set or lifted: show it now, and tell everyone inside.
function changed(who, ped, placed) {
  const now_ = readSeals();
  if (!now_) return;
  show(now_);
  const of = `${count} of ${PEDESTALS.length}`;
  if (placed) {
    const extra = count === 4 ? " The portal stirs." : count === 5 ? " The portal opens." : "";
    announce(`§6${who} set the ${ped.name} on its pedestal (${of}).${extra}`, count === 5 ? "beacon.activate" : "beacon.power");
    tremor();
  } else {
    announce(`§7${who} lifted the ${ped.name} from its pedestal (${of}).`, "beacon.deactivate");
  }
  for (const player of inHall()) player.onScreenDisplay.setActionBar(progressBar());
}

function onUse(event) {
  const { player, block } = event;
  if (!player || block?.dimension.id !== TEMPLE_DIMENSION || !pedestalAt(block.location)) return;
  event.cancel = true;
  const itemStack = event.itemStack;
  system.run(() => {
    try {
      if (player.isValid()) use(player, block, itemStack);
    } catch (e) {
      console.warn(`[Seal portal] use failed: ${e}`);
    }
  });
}
world.beforeEvents.playerInteractWithBlock.subscribe(onUse);
world.beforeEvents.itemUseOn.subscribe(onUse);

// Hitting a set seal lifts it: in adventure mode an empty hand's use on the
// seal (a custom block with nothing to interact with) isn't reported, but a
// hit always is.
world.afterEvents.entityHitBlock.subscribe(({ damagingEntity: player, hitBlock }) => {
  if (player?.typeId !== "minecraft:player" || hitBlock?.dimension.id !== TEMPLE_DIMENSION) return;
  const ped = PEDESTALS.find((p) => same(hitBlock.location, p.spot));
  if (!ped || hitBlock.typeId !== ped.block) return;
  const tick = now();
  if (tick - (lastUse.get(player.id) ?? -USE_TICKS) < USE_TICKS) return;
  lastUse.set(player.id, tick);
  set(ped.spot, AIR);
  giveSeal(player, ped);
  player.playSound("random.pop", { location: ped.spot });
  changed(player.name, ped, false);
});

// A seal tossed onto its own pedestal is set there.
function tossedSeals() {
  let items;
  try {
    items = overworld().getEntities({ type: "minecraft:item", location: CENTRE, maxDistance: 12 });
  } catch {
    return;
  }
  for (const entity of items) {
    const stack = entity.getComponent("minecraft:item")?.itemStack;
    const ped = stack && sealOf(stack.typeId);
    if (!ped) continue;
    const l = entity.location;
    if (Math.hypot(l.x - (ped.spot.x + 0.5), l.z - (ped.spot.z + 0.5)) > 1.2 || Math.abs(l.y - ped.spot.y) > 1.5) continue;
    if (!setSeal(undefined, ped)) continue;
    if (stack.amount > 1) {
      stack.amount -= 1;
      entity.dimension.spawnItem(stack, l);
    }
    entity.remove();
    const thrower = playersInside().sort((a, b) => dist(a.location, l) - dist(b.location, l))[0];
    changed(thrower?.name ?? "Someone", ped, true);
  }
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const inHall = () => playersInside().filter((p) => p.location.y >= ROOMS_BELOW_Y);
const falloff = (player) => Math.max(0.3, 1 - dist(player.location, CENTRE) / 45);

// A seal going in: the hall shakes (harder as the portal nears 5) and rumbles
// (no title: user, "not liking all the big screen prints").
function tremor() {
  const strength = 0.08 + 0.06 * count;
  for (const player of inHall()) {
    try {
      player.runCommand(`camerashake add @s ${strength.toFixed(2)} ${count === 5 ? 2.5 : 1.2} positional`);
    } catch {
      // no camera shake here
    }
    player.playSound("ambient.weather.thunder", { location: player.location, volume: (0.25 + 0.08 * count) * falloff(player), pitch: 0.5 });
  }
  if (count === 5) lightning();
}

// The 5th seal: lightning strikes the top of the portal's frame (user: "a
// lightning effect goes well with it"). It lands about 10 blocks over the
// floor, out of reach of anyone standing there, and any fire it leaves is
// put out.
function lightning() {
  try {
    overworld().spawnEntity("minecraft:lightning_bolt", STRIKE);
  } catch {
    return; // not loaded
  }
  for (const t of FIRE_CLEAR_TICKS) system.runTimeout(putOutFire, t);
}

function putOutFire() {
  const dim = overworld();
  for (let dx = -2; dx <= 2; dx++)
    for (let dy = -2; dy <= 2; dy++)
      for (let dz = -2; dz <= 2; dz++) {
        try {
          const block = dim.getBlock({ x: TOP.x + dx, y: TOP.y + 1 + dy, z: TOP.z + dz });
          if (block?.typeId === "minecraft:fire") block.setPermutation(AIR);
        } catch {
          // unloaded
        }
      }
}

const progressBar = () =>
  count >= PEDESTALS.length
    ? "§dThe portal is open"
    : `§5The portal  §d${"▮".repeat(count)}§8${"▮".repeat(PEDESTALS.length - count)}  §7${count} of ${PEDESTALS.length} seals`;

// ── The loop ────────────────────────────────

const messageAt = new Map();
const nearPortal = new Set(); // players within BAR_RADIUS of the portal, as of the last check
function tellOnce(player, text) {
  if (now() - (messageAt.get(player.id) ?? -MESSAGE_TICKS) < MESSAGE_TICKS) return;
  messageAt.set(player.id, now());
  player.sendMessage(text);
}

const carriesSeal = (player) => {
  const inventory = player.getComponent("minecraft:inventory")?.container;
  if (!inventory) return false;
  for (let i = 0; i < inventory.size; i++) if (inventory.getItem(i)?.typeId.startsWith("newhaven:seal_")) return true;
  return false;
};

function spark(dimension, location) {
  try {
    dimension.spawnParticle("minecraft:endrod", location);
  } catch {
    // no such particle
  }
}

// Every call (each TICKS): a spark one rune further along each set seal's
// runes, toward the portal, and a column of sparks rising in the portal,
// one more for each seal.
let stream = 0;
function streams() {
  if (count === 0) return;
  const dimension = overworld();
  stream++;
  PEDESTALS.forEach((p, k) => {
    if (shown?.[k] !== "1" || !p.runes.length) return;
    for (const lead of [0, Math.floor(p.runes.length / 2)]) {
      const r = p.runes[(stream + lead) % p.runes.length];
      spark(dimension, { x: r.x + 0.5, y: r.y + 1.15, z: r.z + 0.5 });
    }
  });
  const top = Math.max(...FRAME.map((f) => f.at.y));
  for (let n = 0; n < count; n++) {
    const a = Math.random() * Math.PI * 2;
    spark(dimension, { x: CENTRE.x + Math.cos(a) * 0.6, y: CENTRE.y + Math.random() * (top - CENTRE.y), z: CENTRE.z + Math.sin(a) * 0.6 });
  }
}

function particles() {
  const dimension = overworld();
  PEDESTALS.forEach((p) => {
    if (shown?.[PEDESTALS.indexOf(p)] !== "1") return;
    spark(dimension, { x: p.spot.x + 0.5, y: p.spot.y + 0.4 + Math.random() * 0.8, z: p.spot.z + 0.5 });
  });
  if (count >= 4) {
    // The portal particle needs a direction (variable.direction): each drifts in
    // from a little way off the surface, toward it.
    for (let n = 0; n < 3; n++) {
      const c = SURFACE[Math.floor(Math.random() * SURFACE.length)];
      const vars = new MolangVariableMap();
      vars.setVector3("variable.direction", { x: Math.random() - 0.5, y: Math.random() - 0.5, z: Math.random() - 0.5 });
      try {
        dimension.spawnParticle("minecraft:portal_reverse_particle", { x: c.x + Math.random(), y: c.y + Math.random(), z: c.z + Math.random() }, vars);
      } catch {
        // no such particle
      }
    }
  }
}

runTicking(() => {
  const placed = readSeals();
  if (!placed) return;
  const key = placed.map((on) => (on ? "1" : "0")).join("");
  if (key !== shown) show(placed); // after a reload, or a seal broken in creative

  const tick = now();
  if (count === 4) for (const c of SURFACE) set(c, Math.random() < FLICKER_SHARE ? GLASS : AIR);
  if (tick % PARTICLE_TICKS < TICKS) particles();
  streams();
  tossedSeals();

  for (const player of playersInside()) {
    if (player.location.y < ROOMS_BELOW_Y && carriesSeal(player)) {
      send(player, hallSpot, "+z");
      player.sendMessage("§eSeals can't go into the game rooms. Set yours on its pedestal at the portal, or carry it out of the temple, first.");
      continue;
    }
    // The hum, at the player (so it isn't lost with distance), louder nearer the portal.
    if (count > 0 && player.location.y >= ROOMS_BELOW_Y) {
      const near = falloff(player);
      if (tick % HUM_TICKS < TICKS) player.playSound("beacon.ambient", { location: player.location, volume: (0.35 + 0.15 * count) * near, pitch: 0.55 + 0.09 * count });
      if (count >= WHOOSH_FROM && tick % WHOOSH_TICKS < TICKS) player.playSound("portal.portal", { location: player.location, volume: 0.15 * (count - WHOOSH_FROM + 1) * near, pitch: 0.7 + 0.05 * count });
    }
    // The progress bar once as a player walks up to the portal (again after they've walked away).
    const close = player.location.y >= ROOMS_BELOW_Y && dist(player.location, CENTRE) <= BAR_RADIUS;
    if (close && !nearPortal.has(player.id) && count > 0) player.onScreenDisplay.setActionBar(progressBar());
    if (close) nearPortal.add(player.id);
    else nearPortal.delete(player.id);
    if (count >= 5 && inWorldBox(player.location, trigger)) tellOnce(player, "§5The portal is open, but the way beyond isn't ready yet.");
  }
}, TICKS);

// ── Operator commands ───────────────────────

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:seals") return;
  const source = event.sourceEntity;
  const reply = (text) => (source?.typeId === "minecraft:player" ? source.sendMessage(text) : console.warn(text));
  const word = event.message.trim().toLowerCase();
  const placed = readSeals();
  if (!placed) {
    reply("§eThe Hall of Gates isn't loaded.");
    return;
  }
  if (word === "clear") {
    PEDESTALS.forEach((p, k) => {
      if (!placed[k]) return;
      set(p.spot, AIR);
      overworld().spawnItem(new ItemStack(p.block, 1), CENTRE);
    });
    show(PEDESTALS.map(() => false));
    reply("§6Every seal lifted (dropped at the portal) and the portal reset.");
    return;
  }
  if (word) {
    reply("§cUse: /scriptevent season:seals [clear]");
    return;
  }
  const lines = PEDESTALS.map((p, k) => `§7 ${p.name}: ${placed[k] ? "§aset" : "§8empty"}`);
  reply(`§6Seal portal: ${placed.filter(Boolean).length} of ${PEDESTALS.length} seals set${count === 5 ? " (open)" : count === 4 ? " (flickering)" : ""}.\n${lines.join("\n")}`);
});
