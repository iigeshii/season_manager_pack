import { world } from "@minecraft/server";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBox, frameBlock, frameStand, inWorldBox } from "./zone.js";
import { send } from "./rooms.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: THE PROVING GROUND (Endurance, the red gate)
//  Room five, the melee room. Built step by step with the user; the game's
//  rules are in the fabricator's concept.md and script-todo.md (an armory of
//  diamond gear with random enchantments, 8 random waves, points per kill
//  and -5 per death, a death respawns you at the arena's centre with your
//  gear, 3 / 2 / 1 slivers).
//
//  So far (2026-12-23): the gates only, so the room can be walked into and
//  looked at. Stepping into the hall's red gate sends a player to the lock;
//  the lock's return gate sends them back. The start button says the game
//  isn't ready yet.
// ─────────────────────────────────────────────

const A = HOOKS.rooms.arena;
const HALL_GATE = HOOKS.hall.gates.arena;
const TICKS = 5;

const hallGate = frameBox(HALL_GATE.trigger);
const hallArrival = frameStand(HALL_GATE.arrival);
const returnGate = frameBox(A.return_gate.trigger);
const lockArrival = frameStand(A.return_gate.arrival);
const startButton = frameBlock(A.start_button);

const sendToHall = (player) => send(player, hallArrival, HALL_GATE.facing_into_room);
const sendToLock = (player) => send(player, lockArrival, A.return_gate.facing_into_room);

runTicking(() => {
  for (const player of world.getAllPlayers()) {
    if (!player.isValid() || player.dimension.id !== TEMPLE_DIMENSION) continue;
    try {
      if (inWorldBox(player.location, hallGate)) sendToLock(player);
      else if (inWorldBox(player.location, returnGate)) sendToHall(player);
    } catch (e) {
      console.warn(`[Proving Ground] gate check failed for ${player.name}: ${e}`);
    }
  }
}, TICKS);

world.afterEvents.buttonPush.subscribe(({ block, source }) => {
  if (block.dimension.id !== TEMPLE_DIMENSION) return;
  const { x, y, z } = block.location;
  if (x !== startButton.x || y !== startButton.y || z !== startButton.z) return;
  if (source?.typeId === "minecraft:player") source.sendMessage("§eThe Proving Ground isn't open yet: its game is still being built.");
});
