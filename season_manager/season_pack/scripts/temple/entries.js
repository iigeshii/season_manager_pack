import { world, system } from "@minecraft/server";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: ROOM ENTRIES
//  The rate limit (user, 2026-12-24): each player has 3 room entries,
//  rolling over 20 hours. An entry is used only when a room pays the player
//  fragments, so a solo run that earns nothing costs nothing (a contest
//  always pays at least 1, so it always uses one). Each used entry comes
//  back 20 hours after it was used.
//
//  With none left a player can still play, solo or in a contest ("maybe
//  there was no one to play with earlier, and now there is"), but earns no
//  fragments, and is told so when the round begins and again at the end.
//
//  Stored on the player (season:temple_entries): the times, in ms since
//  1970, of the entries used in the last 20 hours.
//
//    /scriptevent season:temple_entries               everyone online: entries left
//    /scriptevent season:temple_entries reset <name>  gives a player all 3 back
//    /scriptevent season:temple_entries reset all     everyone online
// ─────────────────────────────────────────────

export const DAILY_ENTRIES = 3;
export const ENTRY_HOURS = 20;
const ENTRY_MS = ENTRY_HOURS * 60 * 60 * 1000;
const ENTRIES = "season:temple_entries";

// The entries used in the last 20 hours, oldest first.
function used(player) {
  let list = [];
  try {
    list = JSON.parse(player.getDynamicProperty(ENTRIES) ?? "[]");
  } catch {
    list = [];
  }
  const since = Date.now() - ENTRY_MS;
  return (Array.isArray(list) ? list : []).filter((t) => typeof t === "number" && t > since).sort((a, b) => a - b);
}

function save(player, list) {
  player.setDynamicProperty(ENTRIES, list.length ? JSON.stringify(list) : undefined);
}

export const entriesLeft = (player) => Math.max(0, DAILY_ENTRIES - used(player).length);

// "4h 12m": until the oldest used entry comes back.
export function nextEntryIn(player) {
  const oldest = used(player)[0];
  if (oldest === undefined) return "now";
  const minutes = Math.max(1, Math.ceil((oldest + ENTRY_MS - Date.now()) / 60000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

// Uses an entry if there's one left; false if not.
export function useEntry(player) {
  const list = used(player);
  if (list.length >= DAILY_ENTRIES) {
    save(player, list);
    return false;
  }
  list.push(Date.now());
  save(player, list);
  return true;
}

export function entriesText(player) {
  const left = entriesLeft(player);
  const next = left < DAILY_ENTRIES ? ` (next back in ${nextEntryIn(player)})` : "";
  return `${left} of ${DAILY_ENTRIES} temple entries left${next}`;
}

// When a round begins: everyone hears how many entries they have; anyone with none hears that they'll earn nothing.
export function announceEntries(players) {
  for (const player of players) {
    if (!player?.isValid()) continue;
    if (entriesLeft(player) === 0) {
      player.sendMessage(
        `§eYou've used all ${DAILY_ENTRIES} temple entries for now: you can play, but this round earns you §lno fragments§r§e. Your next entry is back in ${nextEntryIn(player)}.`
      );
    } else {
      player.sendMessage(`§7${entriesText(player)}. An entry is used only if you earn fragments.`);
    }
  }
}

// After a payout: what it cost, or why nothing was paid.
export function tellPaid(player, paid) {
  if (paid) player.sendMessage(`§7Entry used: ${entriesText(player)}.`);
  else
    player.sendMessage(
      `§eNo fragments this time: you've used all ${DAILY_ENTRIES} temple entries in the last ${ENTRY_HOURS} hours. Your next entry is back in ${nextEntryIn(player)}.`
    );
}

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id !== "season:temple_entries") return;
  const source = event.sourceEntity;
  const reply = (text) => (source?.typeId === "minecraft:player" ? source.sendMessage(text) : console.warn(text));
  const [word, ...rest] = event.message.trim().split(/\s+/).filter(Boolean);
  const players = world.getAllPlayers();
  if (!word) {
    const lines = players.map((p) => `§f${p.name}§7: ${entriesText(p)}`);
    reply(`§6Temple entries (${DAILY_ENTRIES} per ${ENTRY_HOURS} hours, used when a room pays fragments):\n${lines.join("\n") || "§7nobody online"}`);
    return;
  }
  if (word.toLowerCase() === "reset" && rest.length) {
    const name = rest.join(" ");
    const targets = name.toLowerCase() === "all" ? players : players.filter((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!targets.length) {
      reply(`§cNo player online called ${name}.`);
      return;
    }
    for (const p of targets) save(p, []);
    reply(`§aGave all ${DAILY_ENTRIES} temple entries back to ${targets.map((p) => p.name).join(", ")}.`);
    return;
  }
  reply("§cUse: /scriptevent season:temple_entries [reset <name>|reset all]");
});
