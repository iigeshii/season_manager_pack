import { world, system } from "@minecraft/server";
import { runTicking } from "../ticking.js";
import { HOOKS } from "./hooks.js";
import { TEMPLE_DIMENSION, frameBox, frameBlock, frameStand, inWorldBox } from "./zone.js";
import { overworld, send } from "./rooms.js";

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
//
//  The display over the hall's red gate (user: "a short ledge with a few
//  armor stands on it, fully armored and swords"): three armour stands on
//  the gate's ledge (hooks: hall.gates.arena.display_stands), in full
//  diamond armour with diamond swords (two with shields), facing into the
//  hall. Structures don't carry entities, so the pack places them, and a
//  check every 30 s (and on load) puts back any that's missing, removes
//  extras and re-dresses them. The ledge is ~9 blocks up, out of reach, and
//  the temple takes everyone's gear (bows included) at the door.
// ─────────────────────────────────────────────

const A = HOOKS.rooms.arena;
const HALL_GATE = HOOKS.hall.gates.arena;
const TICKS = 5;

const hallGate = frameBox(HALL_GATE.trigger);
const hallArrival = frameStand(HALL_GATE.arrival);
const returnGate = frameBox(A.return_gate.trigger);
const lockArrival = frameStand(A.return_gate.arrival);
const startButton = frameBlock(A.start_button);

const STAND = "minecraft:armor_stand";
const STAND_TAG = "season:arena_display";
const DISPLAY_TICKS = 600; // 30 s
const DISPLAY = HALL_GATE.display_stands.map(frameStand);
const ARMOUR = { head: "diamond_helmet", chest: "diamond_chestplate", legs: "diamond_leggings", feet: "diamond_boots" };
const SHIELDS = [true, false, true]; // north to south: a shield on the outer two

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

// ── The display stands ──────────────────────

function dress(stand, shield) {
  const slots = Object.entries(ARMOUR).map(([slot, item]) => `slot.armor.${slot} 0 ${item}`);
  slots.push("slot.weapon.mainhand 0 diamond_sword");
  slots.push(shield ? "slot.weapon.offhand 0 shield" : "slot.weapon.offhand 0 air");
  for (const slot of slots) stand.runCommand(`replaceitem entity @s ${slot}`);
}

function tendDisplay() {
  DISPLAY.forEach((spot, i) => {
    try {
      const found = overworld().getEntities({ type: STAND, tags: [STAND_TAG], location: spot, maxDistance: 1 });
      for (const extra of found.slice(1)) extra.remove();
      let stand = found[0];
      if (!stand) {
        stand = overworld().spawnEntity(STAND, spot);
        stand.addTag(STAND_TAG);
      }
      send(stand, spot, HALL_GATE.display_facing); // in place, facing into the hall
      dress(stand, SHIELDS[i]);
    } catch (e) {
      console.warn(`[Proving Ground] display stand ${i + 1} not placed (chunk not loaded?): ${e}`);
    }
  });
}

system.runTimeout(tendDisplay, 100);
runTicking(tendDisplay, DISPLAY_TICKS);

world.afterEvents.buttonPush.subscribe(({ block, source }) => {
  if (block.dimension.id !== TEMPLE_DIMENSION) return;
  const { x, y, z } = block.location;
  if (x !== startButton.x || y !== startButton.y || z !== startButton.z) return;
  if (source?.typeId === "minecraft:player") source.sendMessage("§eThe Proving Ground isn't open yet: its game is still being built.");
});
