# Mystic Library tokens

[All commands](../../COMMANDS.md) · details in the [README](../../README.md#usage).

Book names can be typed in any case, with or without spaces, or as the start of the name (`bane`). Players put tokens on a book by right-clicking its frame on the stacks with an Overseer's Favor (the token), and buy unlocked books by right-clicking that group's librarian. Librarians appear on their own once the library is open and their group has an unlocked book; there's no command for them.

| Command | What it does |
|---|---|
| `/give <player> newhaven:wyatt_token <n>` | Hands out Overseer's Favors (the tokens). |
| `/scriptevent season:library open` | Opens the library. Run it once, after Rescue the Librarian. |
| `/scriptevent season:library status` | Every book's level, price once maxed, and progress toward its next step. |
| `/scriptevent season:library status <book>` | One book in detail, including who gave its tokens. |
| `/scriptevent season:library add <book> <n>` | Adds tokens to a book as an admin. It never goes past the book's last step. |
| `/scriptevent season:library remove <book> <n>` | Takes tokens back off a book. It can drop the book a level. |
| `/scriptevent season:library set <book> <level> [discount]` | Puts a book at an exact state, for example `set sharpness 5 1` for Level V at 16 emeralds. |
| `/scriptevent season:library history [player]` | The last 10 entries, or one player's entries and totals. |
| `/scriptevent season:library reset` | Asks for confirmation. Then `reset confirm` within 30 seconds wipes every token and all history, and closes the library. |
| `/scriptevent season:library board` | Stand at the entrance facing in: builds the library stacks in front of you (17 wide, 13 deep, 4 high), or moves them there. Saved books load into their frames; any frame without a saved book is left empty. Fill those by looking at them with an empty hand (the display book appears in your hand) and right-clicking. Refuses if blocks are in the way. |
| `/scriptevent season:library board force` | The same, replacing whatever is in the way. |
| `/scriptevent season:library board books` | Gives you display books to carry, one section at a time, into your hotbar (only if you'd rather not fill by looking). |
| `/scriptevent season:library board capture` | Saves each filled frame. Only runs once all 40 books are in their frames. Then empties the frames of treasure books nobody has found yet. |
| `/scriptevent season:library found <book> [level]` | Marks a treasure book (Swift Sneak, Soul Speed, Wind Burst) found without a real copy, credited to the Overseer, unlocked up to `level` if given. |
| `/scriptevent season:library lost <book>` | Admin correction: a treasure book goes back to not found and its frame is emptied. |
| `/scriptevent season:library board fresh` | Builds the stacks with empty frames, to fill and capture again. |
| `/scriptevent season:library board info` | Where the stacks are, and whether they're captured or still being filled. |
| `/scriptevent season:library board remove` | Removes the stacks (and the old obsidian board, if it's still standing). The ledger and the saved books are kept. |

## What goes in each placeholder

- `<book>`: one of the 40 books, by group, with its top level:
  - Mending: Mending (I)
  - General: Unbreaking (III), Feather Falling (IV), Thorns (III),
    Looting (III)
  - Fishing: Luck of the Sea (III), Lure (III)
  - Armor: Protection (IV), Blast Protection (IV), Projectile
    Protection (IV), Frost Walker (II), Swift Sneak (III)\*, Soul
    Speed (III)\*
  - Melee: Sharpness (V), Smite (V), Bane of Arthropods (V),
    Knockback (II), Density (V), Breach (IV), Lunge (III), Wind
    Burst (III)\*
  - Tools: Efficiency (V), Fortune (III), Silk Touch (I)
  - Ranged: Power (V), Punch (II), Infinity (I), Piercing (IV), Quick
    Charge (III), Multishot (I), Flame (I)
  - Fire: Fire Aspect (II), Fire Protection (IV)
  - Water: Respiration (III), Aqua Affinity (I), Depth Strider (III),
    Impaling (V), Loyalty (III), Riptide (III), Channeling (I)

  \* Treasure books, the only ones `found` and `lost` take.
- `<level>`: a number from 0 (Mending: 1) up to the book's top level.
  For `found`, 0 up to the top level; left out, it's 0 (found, but no
  levels unlocked yet).
- `[discount]`: 0 to 3, and only on a book at its top level: 0 is 32
  emeralds, 1 is 16, 2 is 8 and 3 is 1. Left out, it's 0.
- `<n>`: how many tokens, a whole number.
- `<player>`, `[player]`: a player's name, as shown in chat.
