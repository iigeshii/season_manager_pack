import { world, system, ItemStack, GameMode } from "@minecraft/server";
import { runTicking } from "./ticking.js";
import { ActionFormData } from "@minecraft/server-ui";

// ─────────────────────────────────────────────
//  WAKESTONES (chunk loaders)
//  newhaven:wakestone keeps the chunks around it running while nobody is
//  nearby: redstone, furnaces, hoppers, crops and entities already there.
//  Natural mob spawning still needs a player close by.
//
//  Placing one adds a ticking area (radius 4: the Wakestone's chunk and 4
//  chunks out on every side, a 9×9 square, the largest /tickingarea
//  allows); mining one removes that area and drops the block like any
//  other. Anyone can pick one up and move it. It can't be blown up.
//  Handed out by admins only:
//    /give <player> newhaven:wakestone
//
//  No cap of its own: Bedrock allows 10 ticking areas per world, counting
//  any made by hand, and a Wakestone placed when none are free is taken
//  back and returned to the player.
//
//  Right-clicking a Wakestone (not crouching) opens its menu: show the
//  coverage outlines for 1-5 minutes (or turn them off), or locate every
//  Wakestone. Placing one shows the outlines for 1 minute. Outlines are
//  drawn around whoever turned them on, and everyone nearby sees them.
//
//  Ticking areas are saved with the world, so nothing is re-added at
//  startup. A sweep removes the area of any Wakestone that's gone without
//  being mined (/fill, /setblock).
//
//    /scriptevent season:wakestones   lists the Wakestones running now,
//                                     and who picked up the rest
// ─────────────────────────────────────────────

const WAKESTONE_ID = "newhaven:wakestone";
const RADIUS = 4; // chunks; /tickingarea's maximum
const SWEEP_TICKS = 600; // 30 seconds
const STORE = "season:wakestones";
const PICKUPS = "season:wakestones_picked";
const MAX_PICKUPS = 20;

// The outline is a see-through cyan wall along each edge, tiled from
// 8×8-block panels: custom particles in the resource pack (particles/),
// one flat in the YZ plane for edges at a fixed x, one in the XY plane for
// edges at a fixed z. A panel lives 1.1 s, so redrawing every second
// keeps the wall up.
const WALL_PARTICLE = { x: "newhaven:wakestone_wall_x", z: "newhaven:wakestone_wall_z" };
const OUTLINE_TICKS = 20; // redraw every second
const PANEL = 8; // blocks; matches the particles' size (4 = half of it)
const WALL_ROWS = [-1, 0, 1, 2]; // panel rows, counted from the one at the player's feet
// The edges are at least 64 blocks from the Wakestone, so the range has
// to reach well past that.
const OUTLINE_RANGE = 96; // blocks from the player to the edge drawn
const MINUTE_TICKS = 1200;
const OUTLINE_MINUTES = [1, 2, 3, 4, 5]; // menu choices
const PLACED_OUTLINE_MINUTES = 1;

const BUSY_RETRIES = 5; // form couldn't show (e.g. chat open): try again
const BUSY_RETRY_TICKS = 10;

function read(key) {
  const raw = world.getDynamicProperty(key);
  return typeof raw === "string" ? JSON.parse(raw) : [];
}

// Running now: [{ dim, x, y, z, by }]
function wakestones() {
  return read(STORE);
}

function save(list) {
  world.setDynamicProperty(STORE, JSON.stringify(list));
}

// Mined and not placed again yet: [{ dim, x, y, z, by, time }], oldest
// first. Placing a Wakestone clears the placer's oldest pickup. A Wakestone
// passed to someone else leaves the first player's pickup standing.
function pickups() {
  return read(PICKUPS);
}

function savePickups(list) {
  world.setDynamicProperty(PICKUPS, JSON.stringify(list.slice(-MAX_PICKUPS)));
}

function areaName({ x, y, z }) {
  return `wakestone ${x} ${y} ${z}`;
}

function samePlace(entry, dim, { x, y, z }) {
  return entry.dim === dim && entry.x === x && entry.y === y && entry.z === z;
}

function where({ dim, x, y, z }) {
  return `${x} ${y} ${z} (${dim.replace("minecraft:", "")})`;
}

// The loaded square: block coordinates of its edges. min is the first
// block inside, max the first block outside.
function bounds({ x, z }) {
  const cx = Math.floor(x / 16);
  const cz = Math.floor(z / 16);
  return {
    minX: (cx - RADIUS) * 16,
    maxX: (cx + RADIUS + 1) * 16,
    minZ: (cz - RADIUS) * 16,
    maxZ: (cz + RADIUS + 1) * 16,
  };
}

function coverage(entry) {
  const b = bounds(entry);
  return `${b.minX}, ${b.minZ} to ${b.maxX - 1}, ${b.maxZ - 1} (x, z)`;
}

const COMPASS = ["S", "SW", "W", "NW", "N", "NE", "E", "SE"];

// "120 blocks NE", or "here" / "in the nether" when that's more useful.
function fromPlayer(entry, player) {
  if (!player) return undefined;
  if (player.dimension.id !== entry.dim) return `in the ${entry.dim.replace("minecraft:", "")}`;
  const dx = entry.x + 0.5 - player.location.x;
  const dz = entry.z + 0.5 - player.location.z;
  const distance = Math.round(Math.hypot(dx, dz));
  if (distance < 4) return "right here";
  // atan2(-dx, dz): 0 = south (+z), going clockwise through west.
  const sector = Math.round(Math.atan2(-dx, dz) / (Math.PI / 4));
  return `${distance} blocks ${COMPASS[(sector + 8) % 8]}`;
}

// Shared by the admin command and the menu's Locate page.
function statusLines(player) {
  const list = wakestones();
  const lines = [`§6Wakestones: ${list.length} running.`];
  for (const entry of list) {
    const away = fromPlayer(entry, player);
    lines.push(`§7${where(entry)}${away ? `, ${away}` : ""}, placed by ${entry.by}`);
  }

  const picked = pickups();
  if (picked.length) {
    lines.push(`§6Picked up, not placed again:`);
    for (const p of picked) {
      lines.push(`§7${p.by}, from ${where(p)}, ${p.time.slice(0, 16).replace("T", " ")} UTC`);
    }
  }
  return lines;
}

// /tickingarea throws when it fails (no slots left, no such area).
function addArea(dimension, location) {
  const { x, y, z } = location;
  try {
    return dimension.runCommand(`tickingarea add circle ${x} ${y} ${z} ${RADIUS} "${areaName(location)}"`).successCount > 0;
  } catch {
    return false;
  }
}

function removeArea(dimension, location) {
  try {
    dimension.runCommand(`tickingarea remove "${areaName(location)}"`);
  } catch {
    // already gone
  }
}

function forget(dim, location) {
  save(wakestones().filter((e) => !samePlace(e, dim, location)));
}

// Takes a just-placed Wakestone back and returns it to the player
// (survival only: creative never used one up).
function refuse(block, player, message) {
  block.setType("minecraft:air");
  if (player.getGameMode() !== GameMode.creative) {
    const left = player.getComponent("minecraft:inventory")?.container?.addItem(new ItemStack(WAKESTONE_ID, 1));
    if (left) player.dimension.spawnItem(left, player.location);
  }
  player.sendMessage(message);
}

// ── Coverage outlines ───────────────────────

// player id → tick the outlines turn off. Not saved: a player who logs
// out comes back with them off.
const outlineUntil = new Map();

function outlineMinutesLeft(player) {
  const left = (outlineUntil.get(player.id) ?? 0) - system.currentTick;
  return left > 0 ? Math.ceil(left / MINUTE_TICKS) : 0;
}

function showOutlineFor(player, count) {
  outlineUntil.set(player.id, system.currentTick + count * MINUTE_TICKS);
}

const minutes = (n) => `${n} minute${n === 1 ? "" : "s"}`;

// One edge of a square: `fixed` is the edge's coordinate on one axis,
// [from, to] its span on the other (144 blocks, 18 panels). Only the
// panels within OUTLINE_RANGE of the player, a few rows around their
// height. Panels sit on a fixed grid (by edge and by multiples of 8 in y)
// and go into `panels` by key, so two players near the same edge don't
// draw it twice.
function drawEdge(panels, player, axis, fixed, from, to) {
  const p = player.location;
  const across = Math.abs((axis === "x" ? p.x : p.z) - fixed); // to the edge
  const along = axis === "x" ? p.z : p.x;
  if (across > OUTLINE_RANGE) return;
  const reach = Math.sqrt(OUTLINE_RANGE ** 2 - across ** 2) + PANEL / 2;
  const feetRow = Math.floor(p.y / PANEL);
  for (let centre = from + PANEL / 2; centre < to; centre += PANEL) {
    if (Math.abs(centre - along) > reach) continue;
    for (const row of WALL_ROWS) {
      const y = (feetRow + row) * PANEL + PANEL / 2;
      const location = axis === "x" ? { x: fixed, y, z: centre } : { x: centre, y, z: fixed };
      panels.set(`${axis} ${location.x} ${y} ${location.z}`, { id: WALL_PARTICLE[axis], location });
    }
  }
}

// "67 blocks E": the closest edge of a Wakestone's area from where the
// player stands.
function nearestEdge(entry, player) {
  if (player.dimension.id !== entry.dim) return undefined;
  const b = bounds(entry);
  const { x, z } = player.location;
  const inside = x >= b.minX && x < b.maxX && z >= b.minZ && z < b.maxZ;
  if (!inside) {
    const distance = Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minZ - z, 0, z - b.maxZ));
    return `you're outside it, ${Math.round(distance)} blocks away`;
  }
  const [distance, direction] = [
    [x - b.minX, "W"],
    [b.maxX - x, "E"],
    [z - b.minZ, "N"],
    [b.maxZ - z, "S"],
  ].sort((a, c) => a[0] - c[0])[0];
  return `${Math.round(distance)} blocks ${direction}`;
}

let warnedParticle = false;

function collectOutlines(panels, player, list) {
  for (const entry of list) {
    if (entry.dim !== player.dimension.id) continue;
    const b = bounds(entry);
    drawEdge(panels, player, "x", b.minX, b.minZ, b.maxZ);
    drawEdge(panels, player, "x", b.maxX, b.minZ, b.maxZ);
    drawEdge(panels, player, "z", b.minZ, b.minX, b.maxX);
    drawEdge(panels, player, "z", b.maxZ, b.minX, b.maxX);
  }
}

runTicking(() => {
  if (outlineUntil.size === 0) return;
  for (const [id, until] of outlineUntil) {
    if (until <= system.currentTick) outlineUntil.delete(id);
  }
  if (outlineUntil.size === 0) return;

  const list = wakestones();
  const byDimension = new Map(); // dimension id → (key → { id, location })
  for (const player of world.getPlayers()) {
    if (!outlineUntil.has(player.id)) continue;
    const dim = player.dimension.id;
    if (!byDimension.has(dim)) byDimension.set(dim, new Map());
    collectOutlines(byDimension.get(dim), player, list);
  }

  for (const [dim, panels] of byDimension) {
    const dimension = world.getDimension(dim);
    for (const { id, location } of panels.values()) {
      try {
        dimension.spawnParticle(id, location);
      } catch (error) {
        // Usually unloaded or out of the world: skip it. Logged once, in
        // case it's something else (a bad particle id).
        if (!warnedParticle) console.warn(`[Wakestones] outline particle failed: ${error}`);
        warnedParticle = true;
      }
    }
  }
}, OUTLINE_TICKS);

world.afterEvents.playerLeave.subscribe(({ playerId }) => outlineUntil.delete(playerId));

// ── Placing and mining ──────────────────────

world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  if (block.typeId !== WAKESTONE_ID) return;

  const dim = block.dimension.id;
  const location = block.location;
  const list = wakestones().filter((e) => !samePlace(e, dim, location));

  removeArea(block.dimension, location); // a stale area with the same name
  if (!addArea(block.dimension, location)) {
    refuse(block, player, "§cThe world has no ticking area slots left (10 per world). Pick up a Wakestone first, or ask an admin.");
    return;
  }

  const entry = { dim, x: location.x, y: location.y, z: location.z, by: player.name };
  list.push(entry);
  save(list);

  const picked = pickups();
  const mine = picked.findIndex((p) => p.by === player.name);
  if (mine !== -1) {
    picked.splice(mine, 1);
    savePickups(picked);
  }

  if (outlineMinutesLeft(player) < PLACED_OUTLINE_MINUTES) showOutlineFor(player, PLACED_OUTLINE_MINUTES);
  player.sendMessage(
    `§aWakestone running (${list.length} in the world). It keeps the 9×9 chunks around it loaded: ${coverage(entry)}.\n` +
      `§7Showing its edges for ${minutes(PLACED_OUTLINE_MINUTES)}. Right-click it to show them longer or find the other Wakestones.`
  );
});

world.afterEvents.playerBreakBlock.subscribe(({ block, brokenBlockPermutation, player }) => {
  if (brokenBlockPermutation.type.id !== WAKESTONE_ID) return;

  const dim = block.dimension.id;
  removeArea(block.dimension, block.location);
  forget(dim, block.location);

  const { x, y, z } = block.location;
  savePickups([...pickups(), { dim, x, y, z, by: player.name, time: new Date().toISOString() }]);

  player.sendMessage(`§eWakestone stopped (${wakestones().length} still running).`);
});

// A Wakestone removed some other way (/fill, /setblock) gives its slot back.
// Its chunks are kept loaded by its own area, so getBlock only comes back
// undefined if that area is already gone too.
runTicking(() => {
  const list = wakestones();
  const kept = list.filter((entry) => {
    const dimension = world.getDimension(entry.dim);
    let block;
    try {
      block = dimension.getBlock(entry);
    } catch {
      return true;
    }
    if (!block || block.typeId === WAKESTONE_ID) return true;
    removeArea(dimension, entry);
    return false;
  });
  if (kept.length !== list.length) save(kept);
}, SWEEP_TICKS);

// ── Menu ────────────────────────────────────

const inMenu = new Set(); // player ids with a menu up

async function show(player, form) {
  for (let i = 0; i <= BUSY_RETRIES; i++) {
    const response = await form.show(player);
    if (response.cancelationReason !== "UserBusy") return response;
    await new Promise((resolve) => system.runTimeout(resolve, BUSY_RETRY_TICKS));
    if (!player.isValid()) return response;
  }
  return { canceled: true };
}

// Pick how long to show the outlines, or turn them off. Returns false for
// « Back.
async function outlineMenu(player) {
  const left = outlineMinutesLeft(player);
  const form = new ActionFormData()
    .title("Coverage outlines")
    .body(
      "See-through cyan walls along the edges of every Wakestone's area within " +
        `${OUTLINE_RANGE} blocks of you, around your height. Everyone nearby sees them.` +
        (left ? `

On now, ${minutes(left)} left.` : "")
    );
  for (const n of OUTLINE_MINUTES) form.button(`Show for ${minutes(n)}`);
  if (left) form.button("Turn off");
  form.button("« Back");

  const response = await show(player, form);
  if (response.canceled || !player.isValid()) return true;

  const choice = OUTLINE_MINUTES[response.selection];
  if (choice) {
    showOutlineFor(player, choice);
    player.sendMessage(`§7Wakestone outlines on for ${minutes(choice)}.`);
    return true;
  }
  if (left && response.selection === OUTLINE_MINUTES.length) {
    outlineUntil.delete(player.id);
    player.sendMessage("§7Wakestone outlines off.");
    return true;
  }
  return false;
}

async function runMenu(player, dim, location) {
  for (;;) {
    const entry = wakestones().find((e) => samePlace(e, dim, location));
    const about = entry
      ? `This Wakestone keeps the 9×9 chunks around it running while nobody is nearby.\n\nCovers ${coverage(entry)}.\nNearest edge: ${nearestEdge(entry, player)}.\nPlaced by ${entry.by}.`
      : "§cThis Wakestone isn't loading anything.§r Pick it up and place it again.";
    const left = outlineMinutesLeft(player);

    const response = await show(
      player,
      new ActionFormData()
        .title("Wakestone")
        .body(`${about}

${wakestones().length} Wakestones running in the world.`)
        .button(left ? `Coverage outlines (on, ${minutes(left)} left)` : "Show coverage outlines")
        .button("Locate Wakestones")
        .button("Close")
    );
    if (response.canceled || !player.isValid()) return;

    if (response.selection === 0) {
      const done = await outlineMenu(player);
      if (done || !player.isValid()) return;
      continue;
    }

    if (response.selection === 1) {
      const list = await show(
        player,
        new ActionFormData()
          .title("Wakestones")
          .body(statusLines(player).join("\n"))
          .button("« Back")
          .button("Close")
      );
      if (list.canceled || list.selection !== 0 || !player.isValid()) return;
      continue;
    }

    return;
  }
}

// Right-click opens the menu. Crouching lets a block be placed against it
// as usual.
world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  const { block, player } = event;
  if (block.typeId !== WAKESTONE_ID || player.isSneaking) return;
  event.cancel = true;
  if (inMenu.has(player.id)) return; // the event repeats while held

  const dim = block.dimension.id;
  const location = { x: block.location.x, y: block.location.y, z: block.location.z };
  inMenu.add(player.id);
  system.run(async () => {
    try {
      if (player.isValid()) await runMenu(player, dim, location);
    } finally {
      inMenu.delete(player.id);
    }
  });
});

// ── Admin command ───────────────────────────

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:wakestones") return;

  const source = event.sourceEntity?.typeId === "minecraft:player" ? event.sourceEntity : undefined;
  const lines = statusLines(source).join("\n");
  if (source) source.sendMessage(lines);
  else console.warn(lines);
});
