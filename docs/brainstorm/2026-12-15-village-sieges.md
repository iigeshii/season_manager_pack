# The village sieges (brainstorm, 2026-12-15)

Eric's planning session for the next big event, after Breaking Bread.
Builds on the [storyline notes](2026-12-13-storyline-notes.md), which
called them keys; the story now calls them seals. Not yet put to the
group vote.

## The event in brief

The pillagers' war map marks four villages: Savanna, Snowy, Taiga and
Desert. Each village guards a seal, and the pillagers are collecting
them. The first village's seal (Plains) was taken from its town hall
vault in the Breaking Bread raid. The group travels to each village and
defends it in a scripted siege. If the pillagers get away with a
village's seal, it's lost, and the group has to recover it later.

## Each village, step by step

1. **Find it.** Using the cartographer's map. When the siege happens is
   part of event planning.
2. **The siege.** An admin starts it when the group is ready (for
   example `/function season/siege_desert`).
3. **Saved or lost.** The story goes on either way.

Dropped 2026-12-16 (Eric): warning Walda's relative (there's no real way
to do it in game), fortifying the village, and building a trade route to
it.

## The siege

Decided:

- **Scripted, not a vanilla raid.** The pack spawns the waves itself,
  like the dungeon rooms, so it controls what comes in each wave, scales
  it to the number of players, and makes the raiders tougher (the elite
  mob pattern: better gear, effects, health).
- **Seal-seekers.** Some raiders in each wave are marked thieves (named,
  glowing). They ignore players and go for the seal. The rest fight
  normally. The seal is a target the mobs walk to on their own, so they
  find their way through the village.
- **The point of no return is the pedestal.** A seeker that reaches it
  starts prying the seal loose, with visible progress, so the group
  has a few seconds to stop it.
- **Seekers flee with the seal.** A seeker that gets it runs for the
  edge of the village. Killing it in time is the group's last chance.
- **Every village's siege is different** (see the seals below).

Decided 2026-12-16, when the Desert siege was built:

- **Players can't pick the seal up.** When a thief dies, the seal drops
  where it fell and chat says where. Other seekers go for it there and
  can take it again. The seal is lost only if a seeker carrying it gets
  out of the village. When the siege is over, a seal that didn't escape
  goes back on its pedestal. (This replaces the earlier lean, where the
  first player to reach a dropped seal recovered it.)
- **Touching a dropped seal sends it home** (decided the same day, after
  the first test). A player who walks onto it or right-clicks it sends
  it straight back to its pedestal; it still never goes into an
  inventory. So a dropped seal is a race after all: seekers grab it in
  6 seconds, a player returns it with a touch.
- **Seekers come on their own timer, not with the waves** (after a
  test, where the group simply killed each wave's seekers first): at
  random from a random side, with a chat warning, speeding up through
  the siege, from every 30 to 60 seconds early on to every 15 to 30
  seconds in the last waves.
- **The pedestal and seal appear when the siege starts**, near the
  village centre: the pack finds the village bell and builds them a few
  blocks from it.
- **Desert first**, since its twist (the desert's own undead: husks,
  parched and camel husks) is the simplest; the other three reuse the
  same core.
- Defaults taken: raiders hurt villagers and ravagers trample crops as
  in a vanilla raid; nobody near the pedestal for 60 seconds means the
  siege is abandoned and the seal lost.
- **Size: twice a vanilla Normal raid.** Ten waves (vanilla has 5; in
  Breaking Bread the group fought 3 waves back to back). Each vanilla
  wave's illagers come twice, always in full, so even a small group
  meets the whole raid (witches, evoker, ridden ravager); the desert
  undead come on top and grow with the group, so 4 players face about
  twice a raid. About 1.5x as strong: Resistance I and Health Boost on
  every siege mob, Strength I on the melee ones. Details are in the
  README under "Village sieges".

Decided 2026-12-16, when the other three were built on the Desert
template:

- **Same waves, own twist.** Every village gets the same ten waves of
  vanilla raid illagers; the twist comes on top and grows with the group
  about as much as the desert undead. Snowy: strays (with Fire
  Resistance, so daylight doesn't burn them). Taiga: Pillager Hounds.
  Savanna: extra ravagers, one per 4 players (fewer mobs, since a
  ravager is worth about four), starting farther out so they charge in.
- **Pillager Hounds** are their own entity (a black angry wolf, named),
  so vanilla wolves and dogs are untouched. They hunt players and iron
  golems, not villagers (the open question below, answered by default
  for now).
- **Not built yet:** the non-mob twists, powder snow at Snowy's
  approaches and a siege at dusk for Taiga.

## Lost seals

- The pack keeps track of which seals were saved and which were lost.
- Lost seals have to be recovered later. That ties into the Nether
  forge arc, where the captives are.
- The Breaking Bread village's seal is already lost.

## The seals

One per village, each with its own look and its own siege twist.
Working names; the art brief is in
[2026-12-15-seal-art-brief.md](2026-12-15-seal-art-brief.md).

| Village | Seal | Look | Siege twist |
|---|---|---|---|
| Plains (the Breaking Bread village) | Seal of the Hearth | Wheat sheaf, warm gold | Already stolen |
| Desert | Seal of the Sun | Sandstone and gold, a sun disc | Husks and parched join, camel husks charge in the last wave, seekers come over the dunes |
| Snowy | Seal of Frost | Blue ice, a snowflake | Strays slow you, powder snow at the approaches |
| Taiga | Seal of the Pines | Spruce and amber, a pinecone or wolf | A siege at dusk, with hostile wolves |
| Savanna | Seal of the Herd | Acacia and terracotta, a horn or a horse | Extra ravagers charging across open ground |

**Hostile wolves (Taiga).** Wolves are neutral in vanilla, but the pack
can give only the wolves it spawns a raid setup: they attack players,
stay angry, can't be tamed mid-fight, and count toward the wave. Normal
wolves and tamed dogs are unchanged, and tamed dogs will fight them.
Possible look: named "Pillager Hound", glowing, and maybe a darker wolf
type (not yet checked whether the pack can choose it).

**At the temple door.** Each keyhole could carry its seal's symbol, so
the group can see which seals they hold and which are missing.

## Pass criteria (per village)

Draft, for Eric to confirm (warning, fortifying and the trade route
dropped 2026-12-16):

- The cartographer sells the village's map, and the village is found
- At least 4 people take part in the siege (see the Commonhold Ethos)
- The group survives every wave of the siege; it passes whether the
  seal is saved or lost
- The siege is recorded in the Hall of Heroes, noting when it happened,
  who took part, and whether the seal was saved or lost

## Open

- Should hostile wolves attack villagers too, or only players?
- Whether saving a seal also unlocks something (as Breaking Bread
  restored trades).
