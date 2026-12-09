# Wakestones (chunk loaders)

[All commands](../../COMMANDS.md) · details in the [README](../../README.md#usage).

Up to 10, the world's ticking area limit (shared with any made by hand). The Temple of the Overseer's gear vault takes one of them, so 9 are left for Wakestones. Anyone can mine one and place it somewhere else. Right-clicking one opens a menu to show the edges of the areas they cover or locate the others.

| Command | What it does |
|---|---|
| `/give <player> newhaven:wakestone` | Hands out a Wakestone. Placed, it keeps the 9×9 chunks around it running. |
| `/scriptevent season:wakestones` | Lists the Wakestones running now (where, which dimension, who placed each), then Wakestones picked up and not placed again (who, from where, when). |
| `/tickingarea list all-dimensions` | Vanilla: every ticking area in the world. Wakestones show as `wakestone x y z`. The world allows 10 in all. |
