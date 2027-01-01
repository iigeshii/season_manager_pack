# Temple of the Overseer

[All commands](../../COMMANDS.md) · details in the [README](../../README.md#temple-of-the-overseer).

| Command | What it does |
|---|---|
| `/scriptevent season:gallery` | Gallery status: phase, players and scores. |
| `/scriptevent season:gallery test on` | Test mode: a player alone in the lock can pick **Contest (test)** on the solo form to play the contest rules by themselves. Rounds pay fragments as usual. Saved with the world. `test off` turns it off. |
| `/scriptevent season:gallery reset` | Stops any Gallery round at once (no fragments), sends players on the deck back to the hall and resets the room. |
| `/scriptevent season:gallery signs` | Unwaxes the Gallery's 12 score signs for 60 seconds so you can apply glow ink; they wax again afterwards. Run it near the Gallery. |
| `/scriptevent season:floor` | Fading Floor status: phase (solo or contest), who is up or when they fell, tiles left. |
| `/scriptevent season:floor test on` | Test mode: a player alone in the lock can pick **Contest (test)** (the contest rules alone; it ends when they fall). Rounds pay fragments as usual. Saved with the world. `test off` turns it off. |
| `/scriptevent season:floor reset` | Stops any Fading Floor round at once (no fragments), sends everyone past the bars back to the hall and resets the room. |
| `/scriptevent season:eye` | Watching Eye status: phase (solo or contest), whether the eye is shut, half or open, and how far each player has to go. |
| `/scriptevent season:eye test on` | Test mode: a player alone in the lock can pick **Contest (test)** to play the contest rules by themselves. Rounds pay fragments as usual. Saved with the world. `test off` turns it off. |
| `/scriptevent season:eye reset` | Stops any Watching Eye round at once (no fragments), sends everyone past the bars back to the hall and resets the room. |
| `/scriptevent season:path` | Unseen Path status: phase (solo or contest), the round's routes, safe, lit and dropped tiles, and each player's furthest row and falls. |
| `/scriptevent season:path test on` | Test mode: a player alone in the lock can pick **Contest (test)** to play the contest rules by themselves. Rounds pay fragments as usual. Saved with the world. `test off` turns it off. |
| `/scriptevent season:path reset` | Stops any Unseen Path round at once (no fragments), sends everyone past the bars back to the hall and puts every tile back. |
| `/scriptevent season:path show` | During a round: lights every safe tile (every route), to check them in game. They go back at the reset. |
| `/scriptevent season:arena` | Proving Ground status: phase (solo or contest), the wave and how many mobs are still to come, mobs in the arena, how many players the armory is stocked for, and each player's points, kills and deaths. |
| `/scriptevent season:arena test on` | Test mode: a player alone in the armory can pick **Contest (test)** to play the contest rules by themselves. Rounds pay fragments as usual. Saved with the world. `test off` turns it off. |
| `/scriptevent season:arena reset` | Stops any Proving Ground round at once (no fragments), sends everyone past the bars back to the hall and resets the room (mobs and items cleared, the armory re-rolled, bars shut). |
| `/scriptevent season:arena next` | During a round: ends the current wave (its mobs are removed) or the break, to get to the later waves quickly. |
| `/scriptevent season:arena fill [players]` | Not during a round. Empties the Proving Ground's armory and fills it again with freshly rolled gear for that many players (default 4, up to 9), and re-labels the chests. |
| `/scriptevent season:eye show open` | Sets the eye to `open` (strips lit), `half` or `shut` when no round is on, to check it in game. It shuts again at the next reset. |
| `/scriptevent season:climb` | Long Climb status: phase (solo or contest), this round's traps (crumbling, icy, moving pads and launchers, timed traps so far), and each player's ledge and falls. |
| `/scriptevent season:climb test on` | Test mode: a player alone in the lock can pick **Contest (test)** to play the contest rules by themselves. Rounds pay fragments as usual. Saved with the world. `test off` turns it off. |
| `/scriptevent season:climb reset` | Stops any Long Climb round at once (no fragments), sends everyone in the shaft back to the hall and puts every pad back. |
| `/scriptevent season:climb trap arrows` | During a round: sets off a trap now (`arrows`, `gust` or `darkness`) at the climbers off the ledges, to check it in game. |
| `/scriptevent season:seals` | Seal portal status: which of the five seals are set on their pedestals, and whether the portal is flickering (4) or open (5). |
| `/scriptevent season:seals clear` | Lifts every set seal (each dropped as an item at the portal) and resets the portal: runes dark, no frame. |
| `/scriptevent season:race` | Iris Run status: phase (solo or contest), laps and lap length, and each racer's place, progress and how often they were put back in a boat. |
| `/scriptevent season:race test on` | Test mode: a player alone in the lock can pick **Contest (test)** to play the contest rules by themselves. Rounds pay fragments as usual. Saved with the world. `test off` turns it off. |
| `/scriptevent season:race reset` | Stops any Iris Run round at once (no fragments), sends everyone past the bars back to the hall, and clears every boat and boat item in the room. |
| `/scriptevent season:race laps 2` | Laps per round (1-9) until the next reload, to test quickly; not during a round. The default comes from the hooks (3). |
| `/scriptevent season:temple_deploy` | Says which temple build the pack carries and which build the world last got from it. |
| `/scriptevent season:temple_deploy confirm` | Loads the pack's four temple pieces over the whole temple, one a second, as the structure blocks in `placement.md` do: every block in the footprint is replaced but the structure void (the cave round the grotto). Entities stay. If the temple isn't loaded, it adds the `season_temple` ticking area and waits up to 30 s first. Doesn't reset a game round in progress. |
| `/scriptevent season:temple` | Says whether you're on the temple grounds and whether you're inside the temple, the grounds' bounds, how many stacks and how much XP the Overseer is holding for you, and how many room entries you have left. |
| `/scriptevent season:temple_entries` | Room entries left for everyone online (3 per rolling 20 hours, one used each time a room pays fragments), and when each player's next one comes back. |
| `/scriptevent season:temple_gear` | Who has gear backups (a copy of what the temple took, made each time it takes gear; a new one only replaces an older one it holds everything of, so going in and out repeatedly can't push a good copy out; up to 10 per player), and when the newest was made. |
| `/scriptevent season:temple_gear show Steve` | A player's backups, newest first (1), with their items. |
| `/scriptevent season:temple_gear restore Steve 1` | Gives backup 1 (from `show`) to that player and removes it. They must be online, alive and out of the temple building. Armor goes back on if the slot is free, the rest into the inventory, anything that doesn't fit at their feet. |
| `/scriptevent season:temple_entries reset Steve` | Gives a player all 3 entries back (they must be online). `reset all` does everyone online. |
