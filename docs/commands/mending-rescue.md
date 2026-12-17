# Mending Rescue event

[All commands](../../COMMANDS.md) · details in the [README](../../README.md#usage).

Run everything from chat.

## Running the event

**One-time setup** (saved with the world; redo only if the dungeon moves):

1. `/tag @s add season:operator` — if you haven't already.
2. `/scriptevent season:mending_rescue set_origin <x> <y> <z>` — the dungeon structure's minimum corner (structure block position plus its offset; placed unrotated). For the current placement ([structures/README.md](../../structures/README.md)):

   ```
   /scriptevent season:mending_rescue set_origin -303 18 -108
   ```
3. Stand on the Room 1 dais and run `/scriptevent season:mending_rescue where`. It should say `Fortress Gate (structure 20 65 4)`. If not, the origin is off.

**Every run:**

1. `/scriptevent season:mending_rescue start` — opens Nether portals and tells the server the rescue is open.
2. Players gather in Room 1 and open the gate: four players stand on the four corner pads at once. (Testing solo? `test_mode on` first: each pad stays lit.)
3. Everyone walks through the gate into the first airlock. Once **every** player in the Nether is inside (at least 4) and they hold still for 3 seconds, the run starts: they're the party, the gate closes behind them and the way into Room 2 opens.
4. At each later airlock, once every online party member is inside for 3 seconds, the run moves on to the next room.
5. The finale ends the run by itself once everyone has picked their rewards and gone home.

That's it: `start`, then it runs itself. `/scriptevent season:mending_rescue` on its own shows where things stand. If anything gets stuck, `/scriptevent season:mending_rescue reset` puts it all back.

## Phases

The event is always in one of four phases, in this order:

| Phase | Starts when | Nether portals | A non-operator coming into the Nether |
|---|---|---|---|
| **closed** | The default; the finale is done; the last party member leaves; `reset` | Closed | Sent home |
| **gathering** | `start` | Open | Held to Room 1 to gather |
| **running** | The group gathers in the first airlock (Rooms 2–7) | Open | Joins the party at the current checkpoint |
| **finale** | The party goes through the airlock into Room 8 | Closed | Sent home |

**The party:**

- You're in it from the first airlock, or from joining mid-run.
- Dying keeps you in, and you respawn at the checkpoint.
- Logging out keeps you in. Log back in while the run is still in Rooms 2–7 and you're brought to the checkpoint. If the party reached Room 8 without you, or the run is over, you're sent home.
- The party in Room 8 is whoever was online when it went through the Room 8 airlock. A disconnect after that keeps you in, so you're brought back to the hall for your rewards.
- You're out if you crouch in any airlock for 5 seconds, an operator uses `leave`, or you've picked your rewards and been sent home.

Operators are never held, moved or sent home by any of this. They're only in the party if they were in the first airlock when the run started.

## All Mending Rescue commands

| Command | What it does |
|---|---|
| `/scriptevent season:mending_rescue` | Status: the phase, run, room, origin, checkpoint, portals, the online party, and anyone else in the Nether (operators marked). |
| `/scriptevent season:mending_rescue start` | A fresh event, from any phase. Does everything `reset` does (ends any run, resets the gate, sends everyone in the Nether home, operators included), then opens gathering: Nether portals open, and the whole server is told to light a portal and gather in Room 1. |
| `/scriptevent season:mending_rescue reset` | Back to closed from any phase: ends any run, closes and darkens the Room 1 gate, and sends everyone in the Nether home, operators included. Keeps the origin and test mode. |
| `/scriptevent season:mending_rescue leave <player>` | Takes one player off the party and sends them home (stuck, AFK). If nobody from the party is left online, the run ends. Players can also leave themselves by crouching in any airlock for 5 seconds. |
| `/scriptevent season:mending_rescue set_origin <x> <y> <z>` | Once: where the structure was placed (its minimum corner, unrotated). Every room, airlock and checkpoint follows from it. |
| `/scriptevent season:mending_rescue test_mode on` | Solo testing: each Room 1 pad stays lit once stepped on, so one player can open the gate; the first airlock needs 1 player instead of 4; Room 2's pity ladder comes after 30 seconds instead of 10 minutes; Room 3's guards are killed 3 seconds after they appear; Room 5's mobs 5 seconds after they appear; the maze's mobs about 10 seconds after they're out; Room 7's chickens 10 seconds after they appear. Saved with the world. |
| `/scriptevent season:mending_rescue test_mode off` | Back to normal: all four pads must be stood on at once. |
| `/scriptevent season:mending_rescue reset_gate` | Closes both Room 1 portcullises and darkens the wards and crown. |
| `/scriptevent season:mending_rescue jump <2-8>` | Testing: go straight to that room. Starts a run if none is on (party = everyone in the Nether plus you, even from the Overworld), sets the gates as if the party just came through the airlock, starts that room over from scratch (even if the party is already in it), and teleports the party to the room's checkpoint. |
| `/scriptevent season:mending_rescue answer` | Shows Room 3's counts for this run (testing). |
| `/scriptevent season:mending_rescue keys` | While the run is in the maze (Room 6): how many keys are in their altars, and where each remaining key is: a barrel (which floor, world position), a player's inventory, the wrong altar, or dropped on the floor. |
| `/scriptevent season:mending_rescue where` | Which room or airlock you're in, and whether that's inside the current zone. |

While a run is on, a party member who leaves the current room (and the airlocks either side) is brought back to the checkpoint. `keepinventory` is on from Airlock 1 through Room 7 and goes back off at Airlock 7, when the finale starts.
