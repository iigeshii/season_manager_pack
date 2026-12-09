import { world, system } from "@minecraft/server";

// ─────────────────────────────────────────────
//  TIMERS SWITCH
//  Every repeating job in the pack runs through runTicking instead of
//  system.runInterval, so an admin can pause all of them at once to see
//  whether the pack is behind server lag:
//    /scriptevent season:timers off
//    /scriptevent season:timers on
//    /scriptevent season:timers        (says which)
//  Event handlers (block breaks, portals, trades, spawns) are not timers
//  and stay on. Not saved: the timers come back on when the world reloads.
// ─────────────────────────────────────────────

let paused = false;

export function runTicking(callback, ticks) {
  return system.runInterval(() => {
    if (!paused) callback();
  }, ticks);
}

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:timers") return;
  const arg = event.message.trim().toLowerCase();
  const reply = (text) => {
    if (event.sourceEntity?.typeId === "minecraft:player") event.sourceEntity.sendMessage(text);
    else console.warn(text);
  };

  if (arg === "") {
    reply(`§eSeason Manager timers are ${paused ? "§cpaused" : "§arunning"}§e.`);
    return;
  }
  if (arg !== "on" && arg !== "off") {
    reply("§cUse: /scriptevent season:timers on|off");
    return;
  }

  const pause = arg === "off";
  if (pause === paused) {
    reply(`§eSeason Manager timers are already ${paused ? "paused" : "running"}.`);
    return;
  }
  paused = pause;
  world.sendMessage(
    paused
      ? "§6Season Manager timers paused for a lag test. Armor bonuses, elite mobs, the item cleanup, the animal cap, the dungeon rooms and the temple's gear check stop until they're back on."
      : "§6Season Manager timers back on."
  );
});
