# Village sieges

[All commands](../../COMMANDS.md) · details in the [README](../../README.md#usage).

A scripted raid on a village to steal its seal. Only Desert is built.

| Command | What it does |
|---|---|
| `/function season/siege_desert` | Starts the Desert siege. Stand near the village centre: the pedestal and seal go up near the bell. |
| `/scriptevent season:siege status` | Each seal's result (with its prize chest and how many prizes are taken), and the running siege (wave, mobs left, where the seal is). |
| `/scriptevent season:siege wave <n>` | Jumps the running siege to wave n (testing): the current wave's mobs and any seekers are removed, and wave n lands at once. |
| `/scriptevent season:siege end` | Finishes the running siege now. Stragglers removed; the seal is saved unless already lost. |
| `/scriptevent season:siege cancel` | Stops the running siege and removes its mobs, pedestal and seal. Nothing recorded. |
| `/scriptevent season:siege closechest <village>` | Removes just a village's prize chest (e.g. a defender never came back for theirs). The result stays. |
| `/scriptevent season:siege clear <village>` | Forgets a village's result (and who has taken a prize) and removes its pedestal, seal and prize chest, so it can run again (testing). |

## Testing in a test world

1. **Set up.** Make a copy of the realm world (or a new world) with cheats
   on. Delete older Season Manager packs from Minecraft first: a dirty
   build has the same version number as the last clean one, so Minecraft
   may load the cached pack. Open the `.mcaddon` from `dist/` and turn on
   both packs (behaviour and resource) for the test world.
2. **Go to a desert village.** Bedrock's `/locate` only knows
   `village` (any type), so find a desert first, then a village from
   there:
   ```
   /locate biome minecraft:desert
   /tp @s <x> ~ <z>
   /locate structure village
   /tp @s <x> ~ <z>
   ```
   If that village isn't a desert one, go further into the desert and
   locate again. Walk to the middle of the village, near the bell.
3. **Optional:** `/tag @s add season:operator` to see the siege's admin
   notes in chat.
4. **Switch to survival:** `/gamemode survival`. Mobs ignore players in
   creative, and creative players can break the seal.
5. **Start:** `/function season/siege_desert`. Chat says it found the
   bell, the pedestal and seal appear, and the first wave comes 10
   seconds later.
6. **Watch for:**
   - raiders walking into the village rather than wandering at the edges;
   - Seal-seekers (named, angry particles) walking to the seal and
     prying it (progress bar);
   - a thief running off with the seal, and whether it's in its hand;
   - the seal dropping when the thief dies, and seekers grabbing it again;
   - breaking the seal or pedestal, and placing blocks next to the seal,
     both refused;
   - at the end, an Overseer's Favor for you and a prize chest by the
     pedestal that gives one prize, then refuses a second.
7. **While it runs:** `/scriptevent season:siege status` shows the wave,
   the mobs left (with where the first few are) and where the seal is.
8. **Run it again:** `/scriptevent season:siege cancel` while it's
   running, or `/scriptevent season:siege clear desert` after it has
   finished, then start again.
9. **If something breaks:** turn on the content log (Settings > Creator >
   Content Log GUI) and note any red or yellow lines.
