// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: ZONES
//  Two zones, both in the Overworld, from the build's own files
//  (minecraft_fabricator, designs/overseer-temple: placement.md,
//  complete/complete15-hooks.json, buildings/overseer_temple.py hall()).
//
//  GROUNDS: the whole site, a box (world blocks, inclusive):
//    X 481-608, Z 458-584: the four pieces' footprint.
//    Y -64 to 102: the pieces' bottom (the world's floor; -29 until build
//    46 went 35 deeper, user 2026-12-23) up to their top.
//  Plaza, stairs, gardens, colonnades, roofs and the cave around them.
//
//  INSIDE: the temple building itself, a set of boxes:
//    the Hall of Gates (the cross under the dome: entrance arm, crossing,
//    west, east and back arms), the drum and dome over the crossing, the
//    nine gate alcoves, and everything under the main floor's
//    foundation (where the game rooms go, reached through the gates).
//  The front door's threshold counts as outside.
//
//  Boxes are written in the build's frame (x east 0-126, y up from the
//  pieces' bottom, z south 0-127) and turned into world blocks with
//  placement.md: world X = 608 - z, world Z = 458 + x, world Y = -64 + y
//  (from build 46: the frame's Y numbers are 35 higher than before, and
//  every place is where it was in the world). Each hall box reaches one
//  block into the floor and the roof.
//
//  No imports, so the Nether rules can use it without an import cycle.
// ─────────────────────────────────────────────

export const TEMPLE_DIMENSION = "minecraft:overworld";
export const TEMPLE_MIN = { x: 481, y: -64, z: 458 };
export const TEMPLE_MAX = { x: 608, y: 102, z: 584 };

const BOTTOM_Y = -64;
const FRAME_X0 = 608; // world X of design z 0
const FRAME_Z0 = 458; // world Z of design x 0

// [x0, x1, y0, y1, z0, z1] in the build's frame.
const HALL_FLOOR = 100; // floor block under the hall (feet at 101)
const HALL_ROOF = 117; // the arms' roof (interior 101-116)
const ALCOVE_TOP = 107; // the gate alcoves' top
const INSIDE_FRAME = [
  [53, 73, HALL_FLOOR, HALL_ROOF, 37, 61], // entrance arm
  [49, 77, HALL_FLOOR, HALL_ROOF, 62, 90], // crossing
  [20, 48, HALL_FLOOR, HALL_ROOF, 66, 86], // west arm
  [78, 106, HALL_FLOOR, HALL_ROOF, 66, 86], // east arm
  [53, 73, HALL_FLOOR, HALL_ROOF, 91, 118], // back arm
  [52, 74, HALL_ROOF, 148, 65, 87], // drum and dome over the crossing (radius 11.5 around 63, 76)
  // Gate alcoves: each gate's trigger zone (where the pack teleports you),
  // up to the alcove's top. They touch the arm they open off.
  [61, 65, HALL_FLOOR, ALCOVE_TOP, 119, 121], // Watching Eye
  [17, 19, HALL_FLOOR, ALCOVE_TOP, 74, 78], // Iris Run (the Overseer's Lock's until 2026-12-23)
  [32, 36, HALL_FLOOR, ALCOVE_TOP, 63, 65], // Gallery
  [32, 36, HALL_FLOOR, ALCOVE_TOP, 87, 89], // Unseen Path
  [107, 109, HALL_FLOOR, ALCOVE_TOP, 74, 78], // Proving Ground
  [90, 94, HALL_FLOOR, ALCOVE_TOP, 63, 65], // Fading Floor
  [90, 94, HALL_FLOOR, ALCOVE_TOP, 87, 89], // Long Climb
  // The back arm's side walls (hall build 34 on, 2026-12-23): games to come.
  // Missing until then, so stepping into them handed back everyone's gear.
  [50, 52, HALL_FLOOR, ALCOVE_TOP, 103, 107], // gate 8 (cyan, west wall)
  [74, 76, HALL_FLOOR, ALCOVE_TOP, 103, 107], // gate 9 (pink, east wall)
  [0, 126, 0, 89, 0, 127], // under the foundation (89, the foundation at 90): the game rooms
];

function toWorld([x0, x1, y0, y1, z0, z1]) {
  return {
    min: { x: FRAME_X0 - z1, y: BOTTOM_Y + y0, z: FRAME_Z0 + x0 },
    max: { x: FRAME_X0 - z0, y: BOTTOM_Y + y1, z: FRAME_Z0 + x1 },
  };
}

export const INSIDE_BOXES = INSIDE_FRAME.map(toWorld);

// ── Build frame → world (for hooks.js) ──────

// A block [x, y, z] in the build's frame → the world block.
export function frameBlock([x, y, z]) {
  return { x: FRAME_X0 - z, y: BOTTOM_Y + y, z: FRAME_Z0 + x };
}

// The middle of that block's floor: where a player stands.
export function frameStand(point) {
  const b = frameBlock(point);
  return { x: b.x + 0.5, y: b.y, z: b.z + 0.5 };
}

// A box [[x0, y0, z0], [x1, y1, z1]] in the build's frame → { min, max } world blocks.
export function frameBox([[x0, y0, z0], [x1, y1, z1]]) {
  return toWorld([Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1), Math.min(z0, z1), Math.max(z0, z1)]);
}

// A build direction ("+x", "-z", ...) → a world step { x, z }.
const DIRECTIONS = { "+x": { x: 0, z: 1 }, "-x": { x: 0, z: -1 }, "+z": { x: -1, z: 0 }, "-z": { x: 1, z: 0 } };
export function frameDirection(direction) {
  return DIRECTIONS[direction];
}

export function inWorldBox(location, { min, max }) {
  return inBox(blockOf(location), min, max);
}

function blockOf(location) {
  return { x: Math.floor(location.x), y: Math.floor(location.y), z: Math.floor(location.z) };
}

function inBox(b, min, max) {
  return b.x >= min.x && b.x <= max.x && b.y >= min.y && b.y <= max.y && b.z >= min.z && b.z <= max.z;
}

export function isInTempleBox(location) {
  return inBox(blockOf(location), TEMPLE_MIN, TEMPLE_MAX);
}

// On the grounds: adventure mode, no mobs.
export function isOnTempleGrounds(entity) {
  return entity.dimension.id === TEMPLE_DIMENSION && isInTempleBox(entity.location);
}

// Inside the building: gear held.
export function isInsideTemple(entity) {
  if (entity.dimension.id !== TEMPLE_DIMENSION) return false;
  const b = blockOf(entity.location);
  return INSIDE_BOXES.some(({ min, max }) => inBox(b, min, max));
}
