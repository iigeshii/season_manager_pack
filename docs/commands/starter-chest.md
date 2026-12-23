# Starter chest

[All commands](../../COMMANDS.md) · details in the [README](../../README.md#starter-chest).

A chest of beginner kits. GeshGiezel (or anyone tagged `season:starter_keeper`) refills it by crouching and right-clicking it. Each row is one kit: leather armor, stone sword, stone pickaxe, 16 torches, 16 bread and a white bed.

| Command | What it does |
|---|---|
| `/function season/starterchest_set` | Makes the chest you're standing on the starter chest and fills it. To give its coordinates instead: `/scriptevent season:starterchest set <x> <y> <z>`. |
| `/function season/starterchest_refill` | Refills it now. |
| `/tag <player> add season:starter_keeper` | Lets that player refill it with a crouch-right-click too. |
| `/function season/starterchest_status` | Where it is and how many kits it holds. |
| `/function season/starterchest_clear` | Forgets the starter chest. The chest and its contents stay. |
