import { world, system } from "@minecraft/server";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBlock } from "./zone.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: DEPLOY
//  The pack carries the temple itself (user, 2026-12-24: "a manual deploy..
//  when manually called, override everything.. just like my mcstructures do
//  today"): the four pieces of the build its hooks come from, in
//  structures/season/temple<piece>.mcstructure (season:templenw and so on;
//  scripts/copy_temple_hooks.py copies them with the hooks, so blocks and
//  hooks always match).
//
//    /scriptevent season:temple_deploy           which build the pack carries,
//                                                which is in the world
//    /scriptevent season:temple_deploy confirm   loads the four pieces
//
//  Each piece loads like the structure blocks in the fabricator's
//  placement.md: rotated 90 degrees, entities included, blocks not
//  waterlogged, at its corner of the footprint (the pieces' bottom is world
//  Y -64). It replaces every block in the temple's footprint but the
//  structure void (the cave round the grotto stays), so anything changed
//  in there is lost; entities stay (the gear vaults under the temple). One
//  piece a second. The world remembers the build it got.
//
//  Nothing else is reset: a round running in a game room should be reset
//  with its own command afterwards.
// ─────────────────────────────────────────────

const PIECES = [
  // name, the piece's corner in the four pieces' frame, its size along frame x
  ["nw", 0, 0, 64],
  ["ne", 64, 0, 63],
  ["sw", 0, 64, 64],
  ["se", 64, 64, 63],
];
const PIECE_DEPTH = 64; // along frame z, every piece
const PIECE_HEIGHT = 166;
const BUILD_PROPERTY = "season:temple_build";
const PIECE_TICKS = 20;

const overworld = () => world.getDimension(TEMPLE_DIMENSION);

// The world corner a piece loads at: the least X, Y, Z of its footprint. The 90-degree turn sends frame +x to
// world +Z and frame +z to world -X, so that's the frame corner with the greatest z.
function corner([, x0, z0]) {
  return frameBlock([x0, 0, z0 + PIECE_DEPTH - 1]);
}

// Both ends of a piece's footprint, to check they're loaded (the season_temple ticking area covers them all; it's
// re-made on every world load and takes a moment).
function ends(piece) {
  const [, x0, z0, width] = piece;
  return [frameBlock([x0, 0, z0 + PIECE_DEPTH - 1]), frameBlock([x0 + width - 1, PIECE_HEIGHT - 1, z0])];
}

function loaded(location) {
  try {
    return overworld().getBlock(location) !== undefined;
  } catch {
    return false;
  }
}

let deploying = false;

function deploy(reply) {
  const unloaded = PIECES.filter((piece) => !ends(piece).every(loaded)).map(([name]) => name);
  if (unloaded.length) {
    reply(`§cThe temple's area isn't all loaded (${unloaded.join(", ")}). Check that §f/tickingarea list§c shows season_temple, wait a moment and try again.`);
    return;
  }
  deploying = true;
  world.sendMessage(`§5The Overseer is rebuilding the Temple (build ${HOOKS.build})...`);
  PIECES.forEach((piece, i) => {
    system.runTimeout(() => {
      const [name] = piece;
      const { x, y, z } = corner(piece);
      try {
        overworld().runCommand(`structure load season:temple${name} ${x} ${y} ${z} 90_degrees none true true false`);
        reply(`§7Temple piece ${name} loaded at ${x} ${y} ${z}.`);
      } catch (e) {
        console.warn(`[Temple] couldn't load season:temple${name} at ${x} ${y} ${z}: ${e}`);
        reply(`§cTemple piece ${name} didn't load: ${e}`);
      }
      if (i === PIECES.length - 1) {
        deploying = false;
        world.setDynamicProperty(BUILD_PROPERTY, HOOKS.build);
        world.sendMessage(`§5The Temple is rebuilt (build ${HOOKS.build}).`);
      }
    }, i * PIECE_TICKS);
  });
}

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:temple_deploy") return;
  const source = event.sourceEntity;
  const reply = (text) => (source?.typeId === "minecraft:player" ? source.sendMessage(text) : console.warn(text));
  const word = event.message.trim().toLowerCase();
  if (deploying) {
    reply("§eThe temple is being deployed right now.");
    return;
  }
  if (word === "confirm") {
    deploy(reply);
    return;
  }
  if (word !== "") {
    reply("§cUse: /scriptevent season:temple_deploy [confirm]");
    return;
  }
  const inWorld = world.getDynamicProperty(BUILD_PROPERTY);
  reply(
    `§6The pack carries temple build ${HOOKS.build}; the world has ${inWorld === undefined ? "no deployed build on record (loaded by hand?)" : `build ${inWorld}`}.\n` +
      `§7/scriptevent season:temple_deploy confirm loads the pack's build over the whole temple (every block but the structure void).`
  );
});
