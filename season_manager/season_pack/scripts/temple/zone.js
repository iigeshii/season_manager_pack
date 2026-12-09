// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: ZONE
//  The box the temple rules apply to, in world blocks (inclusive), in the
//  Overworld. From the placement notes (minecraft_fabricator,
//  designs/overseer-temple/placement.md):
//    X 481-608, Z 458-584: the four pieces' footprint.
//    Y -29 to 102: the pieces' bottom (-29, or -28 if the top structure
//    block sits at Y 50; not confirmed) up to their top, so the game rooms
//    under the floor and the grotto over it are both inside.
//  No imports, so the Nether rules can use it without an import cycle.
// ─────────────────────────────────────────────

export const TEMPLE_DIMENSION = "minecraft:overworld";
export const TEMPLE_MIN = { x: 481, y: -29, z: 458 };
export const TEMPLE_MAX = { x: 608, y: 102, z: 584 };

export function isInTempleBox(location) {
  const x = Math.floor(location.x);
  const y = Math.floor(location.y);
  const z = Math.floor(location.z);
  return (
    x >= TEMPLE_MIN.x && x <= TEMPLE_MAX.x &&
    y >= TEMPLE_MIN.y && y <= TEMPLE_MAX.y &&
    z >= TEMPLE_MIN.z && z <= TEMPLE_MAX.z
  );
}

export function isInTemple(entity) {
  return entity.dimension.id === TEMPLE_DIMENSION && isInTempleBox(entity.location);
}
