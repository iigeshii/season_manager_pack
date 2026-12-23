# Village dishes

[All commands](../../COMMANDS.md) · details in the [README](../../README.md#village-dishes).

Five foods, each taught by one of the marked villages when its siege is won. Until then, the dish is taken back from anyone holding it (ingredients returned).

The commands are functions, so they tab-complete, one per village (`<village>`: `desert`, `snowy`, `taiga` or `savanna`). Each runs `/scriptevent season:dishes <command> [village]`, which works from chat too.

| Command | What it does |
|---|---|
| `/function season/dishes_status` | Which villages' dishes are unlocked. |
| `/function season/dishes_unlock_<village>` | Unlocks a village's dishes now. `<village>`: `desert`, `snowy`, `taiga` or `savanna`. Everyone is told. |
| `/function season/dishes_lock_<village>` | Locks them again (testing). `<village>`: `desert`, `snowy`, `taiga` or `savanna`. `/function season/siege_clear_<village>` does this too. |
| `/give <player> newhaven:burger` | A Burger (also `sushi_roll`, `stew`, `taco`, `chili_powder`). Taken back within a second if its village hasn't taught it yet. |
