import { world, system, ItemStack, GameMode } from "@minecraft/server";

// ─────────────────────────────────────────────
//  WAKESTONES (chunk loaders)
//  newhaven:wakestone keeps the chunks around it running while nobody
//  is nearby: redstone, furnaces, hoppers, crops and entities already
//  there. Natural mob spawning still needs a player close by.
//
//  Placing one adds a ticking area (radius 4 = 9×9 chunks, the largest
//  /tickingarea allows) centred on it; mining one removes that area and
//  drops the block like any other. Anyone can pick one up and move it.
//  It can't be blown up. Handed out by admins only:
//    /give <player> newhaven:wakestone
//
//  No cap of its own: Bedrock allows 10 ticking areas per world, counting
//  any made by hand, and a Wakestone placed when none are free is taken back
//  and returned to the player.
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

// Takes a just-placed Wakestone back and returns it to the player (survival
// only: creative never used one up).
function refuse(block, player, message) {
  block.setType("minecraft:air");
  if (player.getGameMode() !== GameMode.creative) {
    const left = player.getComponent("minecraft:inventory")?.container?.addItem(new ItemStack(WAKESTONE_ID, 1));
    if (left) player.dimension.spawnItem(left, player.location);
  }
  player.sendMessage(message);
}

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

  list.push({ dim, x: location.x, y: location.y, z: location.z, by: player.name });
  save(list);

  const picked = pickups();
  const mine = picked.findIndex((p) => p.by === player.name);
  if (mine !== -1) {
    picked.splice(mine, 1);
    savePickups(picked);
  }

  player.sendMessage(`§aWakestone running (${list.length} in the world). The 9×9 chunks around it stay loaded.`);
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
system.runInterval(() => {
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

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:wakestones") return;

  const list = wakestones();
  const lines = [`§6Wakestones: ${list.length} running.`];
  for (const entry of list) lines.push(`§7${where(entry)}, placed by ${entry.by}`);

  const picked = pickups();
  if (picked.length) {
    lines.push(`§6Picked up, not placed again:`);
    for (const p of picked) {
      lines.push(`§7${p.by}, from ${where(p)}, ${p.time.slice(0, 16).replace("T", " ")} UTC`);
    }
  }

  const source = event.sourceEntity;
  if (source?.typeId === "minecraft:player") source.sendMessage(lines.join("\n"));
  else console.warn(lines.join("\n"));
});
