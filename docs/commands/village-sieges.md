# Village sieges

[All commands](../../COMMANDS.md) · details in the [README](../../README.md#usage).

A scripted raid on a village to steal its seal: Desert, Snowy, Taiga or Savanna, each with its own twist.

Every command is a function, so it tab-completes. Functions can't take arguments, so there's one per choice: `<village>` is `desert`, `snowy`, `taiga` or `savanna`, and `<n>` is 1 to 10 (e.g. `/function season/siege_wave_7`). Each one runs `/scriptevent season:siege <command> [choice]`, which works from chat too.

| Command | What it does |
|---|---|
| `/function season/siege_desert` | Starts the Desert siege (husks, parched, camel husks). Stand near the village centre: the pedestal and seal go up near the bell. |
| `/function season/siege_snowy` | Starts the Snowy siege (strays). |
| `/function season/siege_taiga` | Starts the Taiga siege (Pillager Hounds). |
| `/function season/siege_savanna` | Starts the Savanna siege (extra ravagers). |
| `/function season/siege_status` | Each seal's result (with its prize chest and how many prizes are taken), and the running siege (wave, mobs left, where the seal is). |
| `/function season/siege_wave_<n>` | Jumps the running siege to wave n (testing): the current wave's mobs and any seekers are removed, and wave n lands at once. `<n>`: 1 to 10. |
| `/function season/siege_end` | Finishes the running siege now. Stragglers removed; the seal is saved unless already lost. |
| `/function season/siege_cancel` | Stops the running siege and removes its mobs, pedestal and seal. Nothing recorded. |
| `/function season/siege_closechest_<village>` | Removes just a village's prize chest (e.g. a defender never came back for theirs). The result stays. `<village>`: `desert`, `snowy`, `taiga` or `savanna`. |
| `/function season/siege_placechest_<village>` | Puts a village's prize chest where you stand, for when the siege ended with no room for it by the pedestal (water, say). Stand on dry, solid ground. Prizes already taken stay taken. `<village>`: `desert`, `snowy`, `taiga` or `savanna`. |
| `/function season/siege_clear_<village>` | Forgets a village's result (and who has taken a prize) and removes its pedestal, seal and prize chest, so it can run again (testing). `<village>`: `desert`, `snowy`, `taiga` or `savanna`. |

## Testing in a test world

1. **Set up.** Make a copy of the realm world (or a new world) with cheats
   on. Delete older Season Manager packs from Minecraft first: a dirty
   build has the same version number as the last clean one, so Minecraft
   may load the cached pack. Open the `.mcaddon` from `dist/<major>.x/` and turn on
   both packs (behaviour and resource) for the test world.
2. **Go to a village of the right kind.** Bedrock's `/locate` only knows
   `village` (any type), so find the biome first, then a village from
   there (`minecraft:desert`, `minecraft:snowy_plains` (snowy villages
   are in snowy plains), `minecraft:taiga` or `minecraft:savanna`):
   ```
   /locate biome minecraft:desert
   /tp @s <x> ~ <z>
   /locate structure village
   /tp @s <x> ~ <z>
   ```
   If that village isn't the right kind, go further into the biome and
   locate again. Walk to the middle of the village, near the bell.
3. **Optional:** `/tag @s add season:operator` to see the siege's admin
   notes in chat.
4. **Switch to survival:** `/gamemode survival`. Mobs ignore players in
   creative, and creative players can break the seal.
5. **Start:** `/function season/siege_desert` (or `siege_snowy`,
   `siege_taiga`, `siege_savanna`). Chat says it found the
   bell, the pedestal and seal appear, and the first wave comes 10
   seconds later.
6. **Watch for:**
   - raiders walking into the village rather than wandering at the edges;
   - Seal-seekers (named, angry particles) walking to the seal and
     prying it (progress bar);
   - a thief running off with the seal, and whether it's in its hand;
   - the seal dropping when the thief dies, and seekers grabbing it again;
   - touching the dropped seal sends it home and leaves no seal item on
     the ground or in your inventory;
   - pouring water or lava near the seal refused, and any that gets
     there anyway (a dispenser) cleared within a second;
   - a wall or fence you build in a seeker's way: once it's stuck for
     3 seconds it breaks through, a block a second (the blocks drop);
     the village's own buildings are never broken;
   - a seeker stuck with nothing to break (a trench you dug) moved next
     to the seal after 3 seconds, unless you keep hitting it;
   - a thief fenced in with the seal breaking out (placed blocks), or
     scrambling a few blocks past the fence, after 3 seconds;
   - breaking the seal or pedestal, and placing blocks next to the seal,
     both refused;
   - at the end, an Overseer's Favor for you and a prize chest by the
     pedestal that gives one prize, then refuses a second.
   - Snowy: strays not burning in daylight. Taiga: Pillager Hounds
     (black, angry, named) coming for you, and your own tamed dogs
     unaffected. Savanna: the extra ravagers charging in from far out.
7. **While it runs:** `/function season/siege_status` shows the wave,
   the mobs left (with where the first few are) and where the seal is.
8. **Run it again:** `/function season/siege_cancel` while it's
   running, or `/function season/siege_clear_desert` (or the village
   you ran) after it has
   finished, then start again.
9. **If something breaks:** turn on the content log (Settings > Creator >
   Content Log GUI) and note any red or yellow lines.
