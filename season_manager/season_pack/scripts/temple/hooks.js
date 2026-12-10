// ─────────────────────────────────────────────
//  TEMPLE OF THE OVERSEER: HOOKS (generated, don't edit by hand)
//  Copied from minecraft_fabricator, designs/overseer-temple/complete/
//  complete21-hooks.json: the hall, its gates, and every built room.
//  Coordinates are in the four pieces' shared frame (x east 0-126, y up from
//  the pieces' bottom, z south 0-127); zone.js turns them into world blocks.
//  When a new temple build changes a room, copy its hooks file in again.
// ─────────────────────────────────────────────

export const HOOKS = {
  build: 21,
  levels: {"foundation_y": 55, "plaza_feet": 57, "hall_feet": 66},
  plaza_centre: [63, 57, 8],
  hall: {
    altar: [63, 67, 76],
    keeper_spot: [63, 66, 70],
    front_door: [[61, 66, 36], [65, 72, 36]],
    gates: {
      eye: {"trigger": [[61, 66, 119], [65, 67, 121]], "arrival": [63, 66, 117], "colour": "purple", "facing_into_room": "-z", "game": "Watching Eye", "quality": "Patience"},
      lock: {"trigger": [[17, 66, 74], [19, 67, 78]], "arrival": [21, 66, 76], "colour": "orange", "facing_into_room": "+x", "game": "Overseer's Lock", "quality": "Wit"},
      gallery: {"trigger": [[32, 66, 63], [36, 67, 65]], "arrival": [34, 66, 67], "colour": "yellow", "facing_into_room": "+z", "game": "Gallery", "quality": "Precision", "theme": "archery"},
      path: {"trigger": [[32, 66, 87], [36, 67, 89]], "arrival": [34, 66, 85], "colour": "light_blue", "facing_into_room": "-z", "game": "Unseen Path", "quality": "Courage"},
      arena: {"trigger": [[107, 66, 74], [109, 67, 78]], "arrival": [105, 66, 76], "colour": "red", "facing_into_room": "-x", "game": "Proving Ground", "quality": "Endurance"},
      floor: {"trigger": [[90, 66, 63], [94, 67, 65]], "arrival": [92, 66, 67], "colour": "magenta", "facing_into_room": "+z", "game": "Fading Floor", "quality": "Poise"},
      climb: {"trigger": [[90, 66, 87], [94, 67, 89]], "arrival": [92, 66, 85], "colour": "lime", "facing_into_room": "-z", "game": "Long Climb", "quality": "Ascent"},
    },
  },
  rooms: {
    gallery: {
      piece: "templesw",
      gather_zone: [[35, 39, 75], [47, 47, 82]],
      start_button: [41, 40, 79],
      return_gate: {"trigger": [[39, 39, 72], [43, 40, 74]], "arrival": [41, 39, 76], "colour": "yellow", "facing_into_room": "+z"},
      game_gate_bars: [[40, 39, 83], [40, 40, 83], [40, 41, 83], [41, 39, 83], [41, 40, 83], [41, 41, 83], [42, 39, 83], [42, 40, 83], [42, 41, 83]],
      colour: "yellow",
      deck: [[31, 39, 84], [51, 39, 90]],
      deck_arrivals: [[33, 39, 88], [35, 39, 88], [37, 39, 88], [39, 39, 88], [41, 39, 88], [43, 39, 88], [45, 39, 88], [47, 39, 88], [49, 39, 88]],
      firing_line: [[31, 39, 91], [51, 39, 91]],
      range: [[31, 39, 92], [51, 50, 119]],
      bow_chests: [[34, 39, 84], [48, 39, 84]],
      target_spots: [[32, 40, 120], [34, 40, 120], [36, 40, 120], [38, 40, 120], [40, 40, 120], [42, 40, 120], [44, 40, 120], [46, 40, 120], [48, 40, 120], [50, 40, 120], [33, 42, 120], [35, 42, 120], [37, 42, 120], [39, 42, 120], [41, 42, 120], [43, 42, 120], [45, 42, 120], [47, 42, 120], [49, 42, 120], [32, 44, 120], [34, 44, 120], [36, 44, 120], [38, 44, 120], [40, 44, 120], [42, 44, 120], [44, 44, 120], [46, 44, 120], [48, 44, 120], [50, 44, 120], [33, 46, 120], [35, 46, 120], [37, 46, 120], [39, 46, 120], [41, 46, 120], [43, 46, 120], [45, 46, 120], [47, 46, 120], [49, 46, 120], [32, 48, 120], [34, 48, 120], [36, 48, 120], [38, 48, 120], [40, 48, 120], [42, 48, 120], [44, 48, 120], [46, 48, 120], [48, 48, 120], [50, 48, 120]],
      target_block: "minecraft:target",
      clocks: [{"wall": "west", "digits_left_to_right": [[[[30, 47, 107], [30, 47, 106], [30, 47, 105]], [[30, 46, 107], [30, 46, 106], [30, 46, 105]], [[30, 45, 107], [30, 45, 106], [30, 45, 105]], [[30, 44, 107], [30, 44, 106], [30, 44, 105]], [[30, 43, 107], [30, 43, 106], [30, 43, 105]]], [[[30, 47, 103], [30, 47, 102], [30, 47, 101]], [[30, 46, 103], [30, 46, 102], [30, 46, 101]], [[30, 45, 103], [30, 45, 102], [30, 45, 101]], [[30, 44, 103], [30, 44, 102], [30, 44, 101]], [[30, 43, 103], [30, 43, 102], [30, 43, 101]]]], "pixel_rows_top_down": true, "on": "minecraft:ochre_froglight", "off": "minecraft:black_concrete"}, {"wall": "east", "digits_left_to_right": [[[[52, 47, 101], [52, 47, 102], [52, 47, 103]], [[52, 46, 101], [52, 46, 102], [52, 46, 103]], [[52, 45, 101], [52, 45, 102], [52, 45, 103]], [[52, 44, 101], [52, 44, 102], [52, 44, 103]], [[52, 43, 101], [52, 43, 102], [52, 43, 103]]], [[[52, 47, 105], [52, 47, 106], [52, 47, 107]], [[52, 46, 105], [52, 46, 106], [52, 46, 107]], [[52, 45, 105], [52, 45, 106], [52, 45, 107]], [[52, 44, 105], [52, 44, 106], [52, 44, 107]], [[52, 43, 105], [52, 43, 106], [52, 43, 107]]]], "pixel_rows_top_down": true, "on": "minecraft:ochre_froglight", "off": "minecraft:black_concrete"}],
      clock_font_3x5: {"0": ["###", "#.#", "#.#", "#.#", "###"], "1": [".#.", "##.", ".#.", ".#.", "###"], "2": ["###", "..#", "###", "#..", "###"], "3": ["###", "..#", "###", "..#", "###"], "4": ["#.#", "#.#", "###", "..#", "..#"], "5": ["###", "#..", "###", "..#", "###"], "6": ["###", "#..", "###", "#.#", "###"], "7": ["###", "..#", "..#", "..#", "..#"], "8": ["###", "#.#", "###", "#.#", "###"], "9": ["###", "#.#", "###", "..#", "###"]},
      score_boards: [{"wall": "west", "facing": "east", "signs_reading_order": [[31, 42, 87], [31, 42, 86], [31, 42, 85], [31, 41, 87], [31, 41, 86], [31, 41, 85]]}, {"wall": "east", "facing": "west", "signs_reading_order": [[51, 42, 85], [51, 42, 86], [51, 42, 87], [51, 41, 85], [51, 41, 86], [51, 41, 87]]}],
      round_seconds: 90,
      results_seconds: 30,
    },
  },
};
