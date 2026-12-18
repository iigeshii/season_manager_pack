# Village dishes

[All commands](../../COMMANDS.md) · details in the [README](../../README.md#village-dishes).

Five foods, each taught by one of the marked villages when its siege is won. Until then, the dish is taken back from anyone holding it (ingredients returned).

| Command | What it does |
|---|---|
| `/scriptevent season:dishes status` | Which villages' dishes are unlocked. |
| `/scriptevent season:dishes unlock <village>` | Unlocks a village's dishes now (`savanna`, `snowy`, `taiga` or `desert`). Everyone is told. |
| `/scriptevent season:dishes lock <village>` | Locks them again (testing). `/scriptevent season:siege clear <village>` does this too. |
| `/give <player> newhaven:burger` | A Burger (also `sushi_roll`, `stew`, `taco`, `chili_powder`). Taken back within a second if its village hasn't taught it yet. |
