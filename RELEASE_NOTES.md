# Season Manager — Release Notes



## Season Manager v1.0.61 — Standing Rules

The baseline ruleset for the season. This is what's true right now,
regardless of when each piece was actually added:

- Some items disappear the moment you pick them up — crafted or found —
  and can't be crafted either: Elytra, Dispenser, Dropper, Sticky
  Piston, Piston, Conduit, Hopper, Hopper Minecart, Crafter, Observer,
  Blaze Powder, Enchanting Table, Comparator, Daylight Detector,
  Repeater.
- All Diamond tools, weapons, and armor are uncraftable — mining and
  holding diamonds is fine, and any diamond gear you already have or
  find/loot still works.
- Iron Golems, Piglins, and Piglin Brutes never stick around — they're
  removed the instant they appear.
- Nether and End portals can't be lit.
- If you end up in the Nether or End some other way anyway, you'll get
  sent right back to where you came from.
- Villager trading is off for all 13 professions.
- Fishing up treasure never comes pre-enchanted.

## Season Manager v1.0.69 — The Leather Update

- **Anvils are back.** Usable and craftable again.
- **New recipe: Leather → Rabbit Hide.** Turn 1 Leather into 4 Rabbit
  Hide (the reverse of the existing Rabbit Hide → Leather recipe).
- **Leather armor now comes from Rabbit Hide.** Helmets, chestplates,
  leggings, and boots all craft from Rabbit Hide instead of Leather —
  same amounts as before, just a different material.
- **Leather armor gives you a speed boost.** Wear 2-3 pieces for Speed
  I, or a full 4-piece set for Speed II. This is a trial — the goal is
  to give Leather more of a reason to exist. If we like how it plays
  out, we may consider similar full-set bonuses for other armor types
  down the line.

## Season Manager v1.0.99 — The Chainmail Update

- **Chainmail armor is craftable.** Vanilla never gave it a real
  crafting-table recipe — now each piece takes Chain plus Nuggets, in
  the same shapes as Iron armor.
- **Chainmail armor gives a mining boost**, mirroring Leather's Speed
  trial: wear 2-3 pieces for Haste I, or a full 4-piece set for Haste II.
- **Armor Trim Templates are much cheaper to duplicate** — 1 Copper
  Ingot instead of 7 Diamonds plus the trim's base material.
- **Turtles can drop Turtle Scute on death** (a small chance, not
  guaranteed), on top of their usual Seagrass.
- **New recipe: Melon Block → 9 Melon Slices**, the reverse of the
  existing Melon Slices → Melon Block recipe.
- **Fishing treasure is a little more generous again** — Bow and
  Fishing Rod catches can come pre-enchanted, same as vanilla; Book
  catches still never do.
- **Redstone Repeater joins the disappear-on-pickup list** alongside
  the other banned redstone components.
- **Wandering Traders now sell light sources** — torches, candles,
  lanterns, Copper Lanterns, Froglights, and End Rods, priced in
  Emeralds by rarity, with a different random selection offered each
  time you meet one. They'll also always trade 1 Diamond for 4
  Emeralds.
- **Major overhaul to the Elite Zombie mini-boss challenge.** He hits
  harder, he's tougher to put down, and he doesn't come alone anymore —
  expect a much rougher fight than before. Details are best discovered
  in person.

## Season Manager v1.0.108 — The Livestock Update

- **Farm animal population cap.** Bedrock has a hard 200-mob world
  limit — once hit, ALL natural spawning stops everywhere, friendly and
  hostile. Pigs, Chickens, Sheep, and Cows now have a combined cap of
  160 world-wide; go over and the surplus despawns. You'll get a chat
  message whenever it happens, so it's never a mystery why animals went
  missing.
- **Fixed: Leather's Speed boost and Chainmail's Haste boost could drop
  out early during bad server lag** (e.g. a busy mob farm bogging things
  down). Both now have a much wider safety margin so a lag spike can't
  cause them to lapse before they're refreshed.
- **Named animals are safe.** Give any Pig, Chicken, Cow, or Sheep a
  Name Tag and it's permanently protected from the population cap
  above — it still counts toward the 160 total, but it will never be
  the one despawned.

## Season Manager v1.0.113 — The Copper Update

- **Copper armor is a healer.** Wear 2-3 pieces for Regeneration I, or
  a full 4-piece set for Regeneration II — same tiering as Leather's
  Speed and Chainmail's Haste. Copper's defense is weak on its own, so
  this is meant to be its real value.
- **New cave combo: Copper Helmet + full Chainmail body (Chestplate,
  Leggings, Boots) + a waxed Copper Lantern somewhere in your hotbar +
  being below Y=40 grants Night Vision**, on top of the Haste I the 3
  Chainmail pieces already give you. Climb back up, swap armor, or drop
  the lantern and it fades out on its own rather than cutting off.
- **Wandering Traders now also sell Mob Heads** — Skeleton Skull,
  Zombie Head, Creeper Head, or a rarer Player Head. Each trader offers
  exactly one, and it only sells once.

![Armor set bonus tiers — Leather, Chainmail, Copper, and the Night Vision cave combo are all live; Gold and Iron are planned](docs/armor_bonus_tiers.svg)

## Season Manager v1.0.127 — The Wanderer's Update

- **Wandering Traders now sell Banner Patterns and Pottery Sherds.**
  Every trader carries exactly one random banner pattern (all 10
  patterns, 8-16 Emeralds, sold once) and one random pottery sherd (all
  23 sherds, 1 Emerald each, up to 4 — enough to decorate a whole pot).
- **Minecarts are much faster.** Minecarts and Chest Minecarts now top
  out at 20 blocks per second instead of 8, faster than the best horse.
  Powered rails are still what get them up to speed, so a well-powered
  line is what earns the full 20. **Watch the bends:** at full speed a
  cart can fly off a curve, so slow down before turns (a few unpowered
  Powered Rails make a good brake) until that's smoothed out.
- **The Elite Zombie fight got tougher, and louder.** The boss and its
  guards have more health, and reinforcements now scale with everyone
  in the fight, solo players included — 2 more guards per player each
  wave. Every wave announces itself in chat, so you'll always know when
  more are coming and when the last one has landed.
- **Farm animal cap messages now say what was removed** — one line per
  animal type, like "3 pigs despawned (mob cap)." instead of a single
  total.

## Season Manager v1.0.142 — The Jukebox Update

- **Wandering Traders now sell Music Discs.** One random disc per
  trader (all 22, including the newest ones), priced by rarity, sold
  once.
- Better logging of login/logout times, and recording of specific types of griefing events.

## Season Manager v2.0.36 — The New Haven Update

- **New Haven's Rose Gold gear**, a tier between Iron and Diamond:
  Rose Gold Ingot (1 Gold + 1 Copper), a full armor set, Sword, Axe,
  Pickaxe, Shovel, Hoe, and a Block of Rose Gold (craftable both ways,
  9 Ingots ↔ 1 Block).
- **New Haven's Bubblepearl**, a glowing, animated pastel block line:
  Block, Stairs, Slab, Lantern (stands or hangs from a ceiling), Glass,
  and Pillar. Crafted from any Froglight color + Quartz.
- **Wandering Traders now also sell Bubblepearl and Bubblepearl
  Lantern**, in the same rotating light-source selection as Froglights
  and the vanilla Lanterns.
- **Rose Gold armor grants Strength, and Iron armor now grants
  Resistance** — same tiering as Leather/Chainmail/Copper: 2-3 pieces
  for tier I, a full set for tier II.
- **Repair Rose Gold gear with Rose Gold Ingots** (or raw Gold/Copper
  Ingots at half the effect).

![Armor set bonus tiers — Leather, Chainmail, Copper, Iron, and Rose Gold are all live, plus the Night Vision cave combo](docs/armor_bonus_tiers.svg)

## Season Manager v2.0.44 — The Durability Fix

- **Fixed: Rose Gold tools weren't losing durability while mining.**
  Bedrock never depletes a custom tool's durability from breaking
  blocks on its own — only from hitting something in combat — so the
  Pickaxe, Shovel, Axe, Hoe, and Sword were only taking damage as
  weapons. They now wear down per block broken, at the same rate (and
  with the same Unbreaking behavior) as any vanilla tool — the Sword
  costs double, same as a vanilla sword used to mine instead of the
  correct tool.

## Season Manager v2.0.49 — The Unclaimed Trial

- **New storyline: The Unclaimed Trial.** The village cartographer,
  impressed by New Haven's progress even before Breaking Bread is
  finished, starts selling a map to a sealed, unexplored Trial Chamber
  — a bet on who the settlement is becoming, not a reward for who
  it's already proven to be. Find and clear it together as a group,
  open every vault (ominous included), and record the win in the Hall
  of Heroes to unlock hopper-based automation.
- **The cartographer sells the Trial Chambers Explorer Map** (12
  Emeralds + 1 Compass) to support it — the first cartographer trade
  turned back on since trading was disabled season-wide.
- **Rose Gold damage values corrected to Bedrock's real numbers.**
  They'd been carried over from the source mod's Java-based math,
  which doesn't match Bedrock's own (different) damage scale. Sword,
  Axe, Pickaxe, Shovel, and Hoe are now all set to Bedrock's real
  Iron-tier damage — strictly below Diamond, matching every other
  Rose Gold stat.
- **Fishing: Book catches can come pre-enchanted again**, same as Bow
  and Fishing Rod catches already were. With all three restored, the
  fishing loot table matches vanilla exactly, so the override file was
  removed outright.

## Season Manager v2.0.54 — Trial's End, Hoppers Begin

- **The Unclaimed Trial is complete, and hoppers are open.** New
  Haven's first group expedition into a Trial Chamber — found by its
  own map, cleared together, every vault opened — paid off: Hoppers
  and Hopper Minecarts are no longer auto-cleared on pickup, and their
  real crafting recipes work again. Automated farming and item-storage
  projects are on the table.
- **New: Rose Gold color variants.** Choose Red, Green, Blue, Black, or
  Brown at craft time by adding the matching dye into an already-empty
  slot of the item's normal recipe — same shape, same ingredients,
  just one dye added. There's no way to re-dye a piece after it's
  made, which is deliberate: it keeps durability and enchantments safe
  from ever being reset by a recolor.
- **New: Rose Gold Nugget.** Melt any Rose Gold tool, armor piece, or
  color variant down to 1 nugget, matching vanilla's gold-gear
  smelting exactly, and craft 9 nuggets back into 1 Rose Gold Ingot —
  a way to recover some value from a piece you don't want anymore.

## Season Manager v2.0.68 — The Recolor Update

- **New: Rose Gold Recolor Template.** Change the color of an
  already-enchanted piece of Rose Gold gear at the smithing table,
  enchantments intact — no more need to start over just to switch
  colors. Craft a Template (4 Rose Gold Ingot + 1 Rose Gold Nugget),
  pick a Recolor Catalyst for the color you want, and combine it with
  your gear at a smithing table. Plain Rose Gold can become any of the
  5 colors, any color can switch to any other, and the Original Color
  Catalyst strips a piece back to its plain, undyed look.
- **New: Recolor Catalysts.** Red, Green, Blue, Black, Brown, and
  Original — each crafted from 1 Rose Gold Nugget (the colored ones
  also need the matching dye).
- **New recipe: Rose Gold Ingot → 9 Nuggets**, the reverse of the
  existing Nuggets → Ingot recipe, matching vanilla gold's conversion.

## Season Manager v2.0.100–v2.0.150 — The Librarian Rescue

- **New event: Rescue the Librarian.** A librarian is held deep in a
  Nether fortress, and New Haven is going in after him. It's a group
  run through eight rooms: puzzles, parkour, a collapsing floor, an
  arena and a maze. It takes at least four players and opens only when
  the event is running; everyone online is told when it opens. Details
  are best discovered in person.
- **Rescue rewards.** After the rescue, each party member gets an
  Overseer's Favor (for the Mystic Library, once it opens), then picks 2
  prizes from the chests in the hall: a diamond tool, a diamond armor
  piece, 3 Totems of Undying, a max-level enchanted book, or 8 enchanted
  golden apples.
- **Keep inventory during the rescue.** From the first airlock through
  Room 7, you respawn at the checkpoint with all your gear.
- **Late arrivals can join the rescue.** Go through a Nether portal
  while a run is on and you join the party in whatever room it's in,
  until the party reaches Room 8. You can light a portal to get in. If
  you log out mid-run, you rejoin at the checkpoint when you come back,
  unless the party has reached Room 8 or the run is over.
- **You can leave the rescue partway.** Crouch in any airlock for 5
  seconds and you'll be asked if you want to leave. Leaving sends you
  home, and you give up the rewards.
- **The Nether has its own rules.** Everyone is in Adventure mode
  there: no breaking or placing blocks, and no beds or TNT. Nether mobs
  only appear where the event puts them. Nether portals open only for
  events. They stay closed the rest of the time. Anyone still in the
  Nether when they close is sent home.
- **Mystic Library infrastructure added.** It isn't active yet.
- **New recipe: Bell.** 2 Stone and a Stick across the top, a Gold
  Ingot in the middle, and Gold Ingot, Redstone Dust, Gold Ingot along
  the bottom.

## Season Manager v2.0.151–v2.0.163 — The Wakestone Update

- **New block: the Wakestone.** It keeps the land around it running
  while nobody is nearby: farms keep growing, furnaces keep smelting,
  redstone keeps going. Each one covers the 9×9 chunks around it (its
  own chunk plus 4 out on every side). Mob farms still need a player
  close by, because mobs only spawn near players. Wakestones are handed
  out by the admins, and there can be up to 10 running in the world.
- **Place it, move it.** Anyone can mine a Wakestone and set it down
  somewhere else, like any block. Explosions can't destroy it.
- **See what it covers.** Placing one tells you the exact area it
  covers and shows its edges as see-through cyan walls for a minute.
  Right-click a Wakestone (not crouching) for its menu: show the walls
  for 1 to 5 minutes, or find every Wakestone in the world, with how far
  away it is, which way, and who placed it.
- **The fisherman is open for business.** The Drowned Monument has been
  explored, so the village fisherman trades again: all his usual trades,
  plus Sponges once he reaches Journeyman (6 emeralds each, 4 per
  restock). The first time you right-click a fisherman, he reopens his
  stall; right-click again to trade.
- **Villagers with nothing to trade say so.** Villagers whose trades
  are still locked now turn you down in chat instead of opening an empty
  trade screen, and some of them hint at what might bring their trade
  back. Name tags still work on them.
- **Closed portals send you back the way you came.** If you get through
  a Nether portal that's closed, you're returned through the portal you
  came in by, back in survival mode.

## Season Manager v2.0.167–v2.0.172 — Breaking Bread

- **Breaking Bread is complete, and the village is trading.** The road
  is in, the village is built out and walled, its leader came through
  three full-strength raids, and it's all on record in the Hall of
  Heroes. The village has seen New Haven stand with it, and three of
  its stalls open again:
  - **Cleric:** all the usual trades, and rotten flesh sells at twice
    the usual rate (16 for an emerald).
  - **Cartographer:** the usual trades, now with village maps to point
    the way to other settlements. The Trial Chamber map stays on sale.
    Woodland Mansion, Ocean Monument, Jungle Temple and Swamp Hut maps
    aren't sold yet.
  - **Fletcher:** all the usual trades.

  The first time you right-click one of them, they reopen their stall
  (as the fisherman did); right-click again to trade. They start again
  as Novices.
- **Breaking Bread counts as New Haven's first village.** The next
  village has to be a kind the group hasn't done yet: Savanna, Snowy,
  Taiga or Desert.
- **New character: Walda,** stationed in the Town Hall.

## Season Manager v2.0.195–v2.0.197 — The Marked Villages

- **The village sieges.** The pillagers' war maps mark four more
  villages: Savanna, Snowy, Taiga and Desert. Each keeps a seal, and the
  pillagers are coming for them. When the group is ready, the admins
  start a village's siege: the seal appears on a pedestal near the
  village bell, and ten waves of raiders come at it, tougher than any
  vanilla raid. Seal-seekers slip in and go straight for the seal; if
  one gets out of the village with it, the seal is lost. Details are
  best discovered in person.
- **Every village fights differently.** The desert brings its own undead,
  strays come in from the snow, Pillager Hounds hunt through the taiga,
  and extra ravagers charge across the savanna.
- **During a siege, keep inventory is on** and your spawn point moves
  next to the pedestal, so a death puts you straight back in the fight.
  Both go back to normal when the siege ends.
- **Siege rewards.** When a siege is over, saved or lost, every defender
  gets an Overseer's Favor and picks one prize from the chest at the
  pedestal (the same prizes as the Librarian Rescue). If you leave before
  taking yours, you're reminded when you next log in. A saved seal can
  then be collected from its pedestal, and the village gets its
  villagers back, at least 3.
- **Village dishes.** Each village teaches the group a dish once its
  siege is over:
  - **Savanna, Burger:** 2 Wheat + Steak. Absorption I for 60 seconds.
  - **Snowy, Stew:** Potato + Carrot + Beetroot + Bowl. Regeneration I
    for 8 seconds, and you keep the bowl.
  - **Taiga, Sushi Roll:** 2 Dried Kelp + Raw Cod. Water Breathing for
    60 seconds.
  - **Desert, Chili Powder:** Spider Eye + Beetroot makes 2. Eat it
    plain any time for Fire Resistance (10 seconds).
  - **Desert, Taco:** Wheat + Steak + Chili Powder. Fire Resistance for
    45 seconds and Speed I for 60 seconds.

  All the recipes go in the crafting table, in any arrangement. Until a
  village's siege is over, its dishes can't be kept: they're taken back
  and you get the ingredients back.
- **The village seals.** Five seal blocks, one for each village, each
  with its own animated symbol. They're story items, handed out by the
  admins.

## Season Manager v2.0.199 — Back in Step with Vanilla

The pack's own copies of the Zombie, Skeleton, Pillager and Piglin had
fallen behind Minecraft, so they were missing some newer vanilla
behaviour. They're now up to date, and the Elite Zombie, its guards,
the Librarian Rescue dungeon mobs and the siege raiders all work the
same as before.

- **Zombies turn into Frostbites again.** A zombie stuck in powder snow
  starts shaking and becomes a Frostbite, same as vanilla. Husks get
  there too, by turning into a zombie first. Leather armor stops it.
- **Zombies and Skeletons no longer freeze** in powder snow.
- **Skeletons wearing leather armor stay Skeletons** in powder snow
  instead of turning into Strays.
- **Drowned keep their gear.** A zombie that turns into a Drowned now
  keeps whatever it was wearing and holding instead of dropping it.
- **Pillager patrols follow their captain** properly again.
- **Mobs stop wearing pet armor.** Zombies, Skeletons, Pillagers and
  Piglins no longer pick up and wear wolf, horse or nautilus armor.

## Season Manager v2.0.206 — The Nether War Bands

- **Nether war bands join the sieges.** In the early waves of every
  village's siege, piglins, hoglins and a piglin brute march in alongside
  the pillagers, and some piglins ride in on hoglins. Outside a siege,
  piglins and brutes still never stick around.
- **Seal-seekers come faster**, and sometimes two slip in together.
- **Some siege mobs carry enchanted weapons:** Knockback swords and Punch
  bows. They drop like any other mob's weapon.
- **Your spawn point no longer moves during a siege.** Keep inventory is
  still on. To respawn close to the fight, sleep in a bed in the village.
- **The Burger is now Bread + Steak** instead of 2 Wheat + Steak.
- **New recipe: Saddle → 1 Leather + 1 Iron Nugget**, for the saddles
  you have no use for.
- **Fixed:** killing a seal thief could leave a second seal behind for
  whoever returned it.

## Season Manager v3.0.49 — The Temple of the Overseer

- **The Temple of the Overseer.** Since the raid, Walda has been
  searching the village's oldest records, and they speak of a forgotten
  sanctuary where the five seals were made to open a gateway. *Where the
  forest meets the snow, seek the violet light.*
- **Trials.** Behind the temple's gates are trial rooms: the Gallery,
  the Fading Floor, the Watching Eye, the Unseen Path, the Proving
  Ground, the Long Climb and the Iris Run. Play them alone or against
  each other. Details are best discovered in person.
- **Fragments of the Overseer's Favor.** Trials pay in fragments: in a
  contest, 3 for 1st place, 2 for 2nd and 1 for everyone else; alone,
  by how well you do. 9 fragments craft into an Overseer's Favor.
- **Three paid trials per 20 hours.** Each trial that pays you fragments
  uses one of your 3 temple entries, and each comes back 20 hours after
  you used it. A solo run that earns nothing costs nothing. With no
  entries left you can still play, with friends or alone, but you won't
  earn fragments.
- **The Overseer holds your gear.** Step inside the temple and your
  gear and XP are held until you leave, then given back exactly as they
  were. The village seals stay with you. On the temple grounds you're
  in adventure mode, you never go hungry inside, and if you die there
  you wake up on the temple's plaza.
- **The gateway.** Five pedestals wait for the five village seals.
  What happens when they're all set is for you to find out.

## Season Manager v3.0.60 — Temple Tune-Up

- **Proving Ground scores stay in the arena.** The scores no longer
  show in the sidebar for everyone on the server. The players in the
  round see them in the action bar instead: their own points, and in a
  contest everyone's place and points on a second line.
- **The Proving Ground is a little easier.** Each wave brings about 15%
  fewer mobs.
- **The Unseen Path is friendlier.** The hidden routes never go back
  any more, and they turn less than half as often: forward stretches
  are 5 to 8 tiles long and sideways ones at least 3. Every round has 3
  routes, and they never cross or touch: there's always a trap tile
  between them. Each route lights up in its own colour (yellow, green
  or purple). At *Go*, each route's first tile is lit, and so are two
  random tiles of each route in each third of the course, as hints.
  Rows 15 and 30 are checkpoints: the first time anyone reaches one,
  that row and the one before it turn into a solid marker, ladders
  lead up to it from the water, and the next row's safe tiles light
  up. Once one player gets there, everyone can climb out at the marker
  instead of swimming back to the start.
- **New music disc: Flurry.** Wandering Traders can now sell it, for
  14 emeralds.

## Season Manager v3.0.66 — Breaking Down, Breaking Through

- **Seal-seekers don't take no for an answer.** Walls, fences or glass
  only slow them down for a moment: they find a way through to the seal.
- **Back to the hall faster.** Every trial now shows its results for 15
  seconds instead of 30 before sending you back to the Hall of Gates.
- **Copper melts down.** Cut Copper and Chiseled Copper, any weathering
  or wax, smelt into 1 Copper Ingot in a furnace or blast furnace. It's
  less than went into them: tearing down a trial chamber only gives
  back some of its copper.
- **New recipe: Clay → 4 Clay Balls**, the reverse of the existing Clay
  Balls → Clay recipe.
