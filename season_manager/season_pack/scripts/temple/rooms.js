import { world, system, ItemStack } from "@minecraft/server";
import { TEMPLE_DIMENSION, frameBlock, frameDirection } from "./zone.js";
import { useEntry, tellPaid } from "./entries.js";

// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: SHARED ROOM HELPERS
//  What every game room uses: teleports, the block-digit wall clocks,
//  places ("1st"), and paying fragments (each payout uses one of the
//  player's temple entries, entries.js; with none left nothing is paid).
// ─────────────────────────────────────────────

export const FRAGMENT = "newhaven:wyatt_token_sliver";

export const overworld = () => world.getDimension(TEMPLE_DIMENSION);
export const now = () => system.currentTick;

export function playerById(id) {
  return world.getAllPlayers().find((p) => p.id === id);
}

// A spot 5 blocks ahead in a build direction ("+z", ...), at eye height.
function facingFrom(location, direction) {
  const step = frameDirection(direction);
  return { x: location.x + step.x * 5, y: location.y + 1.6, z: location.z + step.z * 5 };
}

// Teleports a player to a world location, facing a build direction.
export function send(player, location, direction) {
  player.teleport(location, { dimension: overworld(), facingLocation: facingFrom(location, direction) });
}

export const ORDINAL = (n) =>
  `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

export const fragmentText = (n) => `${n} fragment${n === 1 ? "" : "s"}`;

// A contest's payout by place (user, 2026-12-23): 1st 3 fragments, 2nd 2,
// everyone else 1, however many play. (N down to 1 before.)
// How long every room shows its results before sending everyone back to the
// hall (user, 2027-01-01: 15 s, was 30). Set here rather than from the hooks'
// results_seconds (still 30 there), which hooks.js copies in from the
// fabricator each build.
export const RESULTS_SECONDS = 15;

export const placeFragments = (place) => Math.max(1, 4 - place);

// The results' countdown (user, 2026-12-23): everyone the room will send
// back sees how long until they go, once a second on the action bar.
export function showReturnCountdown(players, secondsLeft) {
  const text = `§7Back to the Hall of Gates in §f${secondsLeft}s`;
  for (const player of players) player.onScreenDisplay.setActionBar(text);
}

// Pays what a player earned if they have a temple entry left, using it; returns what was paid (0 at the limit).
export function giveFragments(player, count) {
  if (count <= 0) return 0;
  const paid = useEntry(player);
  tellPaid(player, paid);
  if (!paid) return 0;
  const container = player.getComponent("minecraft:inventory")?.container;
  const left = container ? container.addItem(new ItemStack(FRAGMENT, count)) : new ItemStack(FRAGMENT, count);
  if (left) player.dimension.spawnItem(left, player.location);
  return count;
}

// A results title's fragment line: what was paid, the limit if something was earned but not paid, or the hint.
export const paidText = (earned, paid, hint = "") =>
  paid > 0 ? `+${fragmentText(paid)}` : earned > 0 ? "§eNo fragments: entry limit" : hint;

// Two-digit block clocks from a room's hooks (`clocks`, `clock_font_3x5`):
// each digit is 5 rows top-down of 3 pixels, left to right as a player
// reads it; a pixel is `on` where the font has "#". Only pixels that change
// are set.
export function makeClocks(hookClocks, font) {
  const clocks = hookClocks.map((c) => ({
    on: c.on ?? "minecraft:ochre_froglight",
    off: c.off ?? "minecraft:black_concrete",
    digits: c.digits_left_to_right.map((rows) => rows.map((row) => row.map(frameBlock))),
  }));
  const shown = clocks.map(() => [null, null]);
  return {
    // 0-99; below 10 with a leading 0.
    draw(seconds) {
      const text = String(Math.max(0, Math.min(99, seconds))).padStart(2, "0");
      const dimension = overworld();
      clocks.forEach((clock, c) => {
        clock.digits.forEach((rows, d) => {
          const ch = text[d];
          if (shown[c][d] === ch) return;
          const was = shown[c][d];
          rows.forEach((row, r) => {
            row.forEach((pixel, col) => {
              const on = font[ch][r][col] === "#";
              if (was !== null && (font[was][r][col] === "#") === on) return;
              dimension.getBlock(pixel)?.setType(on ? clock.on : clock.off);
            });
          });
          shown[c][d] = ch;
        });
      });
    },
    // Forget what is shown, so the next draw sets every pixel.
    forget() {
      shown.forEach((d) => d.fill(null));
    },
  };
}
