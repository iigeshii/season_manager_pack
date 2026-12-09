# Pack control

[All commands](../../COMMANDS.md) · details in the [README](../../README.md#usage).

| Command | What it does |
|---|---|
| `/function season/toggle` | Pauses or resumes the cleanup sweep and banned-mob despawning (not portals). Announces the new state. Resets to on when the world reloads. Same as `/scriptevent season:toggle`. |
| `/scriptevent season:timers off` | Pauses every repeating timer in the pack, for lag testing. Armor bonuses wear off, elite mobs, cleanup, the animal cap and the dungeon rooms stop. Event rules (portals, block breaks, trades) stay on. Announces it. Resets to on when the world reloads. |
| `/scriptevent season:timers on` | Turns them back on. |
| `/scriptevent season:timers` | Says whether the timers are running or paused. |
| `/function season/cleanup` | Runs the banned-item cleanup sweep once, right now. Same as `/scriptevent season:cleanup`. |
