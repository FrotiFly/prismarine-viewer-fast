/** Scenes that show blocks by category: rows of exhibits with the standard views. */
import { exhibitRows, type Exhibit, type Scene } from "../scene.js";

const COLOURS = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];
const WOODS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak"];

/** Exhibits of plain blocks. */
function blocks(names: string[]): Exhibit[] {
  return names.map((block) => ({ block }));
}

/** A scene that is one layout of exhibits. */
function rowScene(name: string, tags: string[], exhibits: Exhibit[], perRow = 10): Scene {
  return {
    name,
    tags: ["blocks", ...tags],
    build(builder) {
      exhibitRows(builder, exhibits, { perRow });
    },
  };
}

const cubesNatural = rowScene(
  "cubes-natural",
  ["cubes"],
  blocks([
    "stone", "granite", "diorite", "andesite", "deepslate", "tuff", "calcite", "dripstone_block", "dirt", "coarse_dirt",
    "podzol", "grass_block", "mycelium", "rooted_dirt", "mud", "clay", "sand", "red_sand", "gravel", "moss_block",
    "netherrack", "soul_sand", "soul_soil", "basalt", "blackstone", "end_stone", "obsidian", "crying_obsidian", "bedrock", "snow_block",
    "packed_ice", "blue_ice", "cobblestone", "mossy_cobblestone", "sandstone", "red_sandstone", "terracotta", "magma_block", "sculk", "bone_block",
  ]),
);

const cubesWood = rowScene(
  "cubes-wood",
  ["cubes", "wood"],
  [
    ...blocks(WOODS.map((wood) => `${wood}_log`)),
    { block: "bamboo_block" },
    ...blocks(WOODS.map((wood) => `${wood}_planks`)),
    { block: "bamboo_planks" },
    ...blocks(["oak_log[axis=x]", "oak_log[axis=z]", "spruce_log[axis=x]", "birch_log[axis=z]", "stripped_oak_log", "stripped_spruce_log[axis=x]", "oak_wood", "stripped_birch_wood", "crimson_stem", "warped_stem"]),
    ...blocks(["crimson_planks", "warped_planks", "bookshelf", "chiseled_bookshelf", "crafting_table", "cartography_table", "fletching_table", "smithing_table", "loom", "note_block"]),
  ],
);

const cubesMineral = rowScene(
  "cubes-mineral",
  ["cubes", "ores"],
  blocks([
    "coal_ore", "iron_ore", "copper_ore", "gold_ore", "redstone_ore", "lapis_ore", "diamond_ore", "emerald_ore", "nether_quartz_ore", "nether_gold_ore",
    "deepslate_coal_ore", "deepslate_iron_ore", "deepslate_copper_ore", "deepslate_gold_ore", "deepslate_redstone_ore", "deepslate_lapis_ore", "deepslate_diamond_ore", "deepslate_emerald_ore", "ancient_debris", "raw_iron_block",
    "coal_block", "iron_block", "copper_block", "gold_block", "redstone_block", "lapis_block", "diamond_block", "emerald_block", "netherite_block", "amethyst_block",
    "exposed_copper", "weathered_copper", "oxidized_copper", "cut_copper", "chiseled_copper", "copper_grate", "copper_bulb", "raw_copper_block", "raw_gold_block", "quartz_block",
  ]),
);

const cubesBuilding = rowScene(
  "cubes-building",
  ["cubes"],
  blocks([
    "bricks", "stone_bricks", "mossy_stone_bricks", "cracked_stone_bricks", "chiseled_stone_bricks", "deepslate_bricks", "deepslate_tiles", "polished_andesite", "polished_granite", "polished_diorite",
    "smooth_stone", "cut_sandstone", "chiseled_sandstone", "smooth_sandstone", "prismarine", "prismarine_bricks", "dark_prismarine", "nether_bricks", "red_nether_bricks", "end_stone_bricks",
    "purpur_block", "purpur_pillar", "quartz_pillar", "chiseled_quartz_block", "quartz_bricks", "mud_bricks", "packed_mud", "polished_blackstone_bricks", "tuff_bricks", "hay_block",
    "melon", "pumpkin", "carved_pumpkin[facing=north]", "tnt", "sponge", "wet_sponge", "dried_kelp_block", "honeycomb_block", "target", "resin_bricks",
  ]),
);

const cubesColoured = rowScene(
  "cubes-coloured",
  ["cubes", "coloured"],
  [
    ...blocks(COLOURS.map((colour) => `${colour}_wool`)),
    ...blocks(COLOURS.map((colour) => `${colour}_concrete`)),
    ...blocks(COLOURS.map((colour) => `${colour}_terracotta`)),
    ...blocks(COLOURS.slice(0, 8).map((colour, index) => `${colour}_glazed_terracotta[facing=${["north", "east", "south", "west"][index % 4]}]`)),
    ...blocks(COLOURS.slice(8).map((colour) => `${colour}_concrete_powder`)),
  ],
  16,
);

const slabs = rowScene(
  "slabs",
  ["slabs", "partial"],
  ["oak", "stone", "cobblestone", "sandstone", "brick", "stone_brick", "quartz", "smooth_stone", "spruce", "prismarine"].flatMap((material) => [
    { block: `${material}_slab[type=bottom]` },
    { block: `${material}_slab[type=top]` },
    { block: `${material}_slab[type=double]` },
  ]),
  15,
);

const STAIR_FACINGS = ["north", "east", "south", "west"];
const stairs = rowScene(
  "stairs",
  ["stairs", "partial"],
  [
    ...STAIR_FACINGS.map((facing) => ({ block: `oak_stairs[facing=${facing},half=bottom,shape=straight]` })),
    ...STAIR_FACINGS.map((facing) => ({ block: `stone_brick_stairs[facing=${facing},half=top,shape=straight]` })),
    ...["inner_left", "inner_right", "outer_left", "outer_right"].map((shape) => ({ block: `cobblestone_stairs[facing=north,half=bottom,shape=${shape}]` })),
    ...["inner_left", "inner_right", "outer_left", "outer_right"].map((shape) => ({ block: `sandstone_stairs[facing=east,half=top,shape=${shape}]` })),
    ...["spruce", "birch", "brick", "quartz", "purpur", "nether_brick", "dark_prismarine", "acacia"].map((material, index) => ({
      block: `${material}_stairs[facing=${STAIR_FACINGS[index % 4]},half=bottom,shape=straight]`,
    })),
  ],
  12,
);

/** A post with arms: a fence, wall or pane in the middle and one on each named side, so that they connect. */
function connected(block: string, sides: ("n" | "e" | "s" | "w")[]): Exhibit {
  const offsets = { n: [0, 0, -1], e: [1, 0, 0], s: [0, 0, 1], w: [-1, 0, 0] } as const;
  const names = { n: "north", e: "east", s: "south", w: "west" } as const;
  const opposite = { n: "south", e: "west", s: "north", w: "east" } as const;
  const isWall = block.endsWith("_wall");
  const on = isWall ? "low" : "true";
  const state = sides.map((side) => `${names[side]}=${on}`).join(",");
  return {
    block: state === "" ? block : `${block}[${state}]`,
    extra: sides.map((side) => [offsets[side], `${block}[${opposite[side]}=${on}]`] as [readonly [number, number, number], string]),
  };
}

const fences: Scene = {
  name: "fences-walls-panes",
  tags: ["blocks", "fences", "partial"],
  build(builder) {
    exhibitRows(
      builder,
      [
        connected("oak_fence", []),
        connected("oak_fence", ["e"]),
        connected("spruce_fence", ["e", "w"]),
        connected("birch_fence", ["n", "e"]),
        connected("nether_brick_fence", ["n", "e", "s", "w"]),
        { block: "oak_fence_gate[facing=north,open=false]" },
        { block: "oak_fence_gate[facing=east,open=true]" },
        { block: "spruce_fence_gate[facing=north,open=false,in_wall=true]", extra: [[[-1, 0, 0], "cobblestone_wall[east=low]"], [[1, 0, 0], "cobblestone_wall[west=low]"]] },
        connected("cobblestone_wall", []),
        connected("cobblestone_wall", ["e", "w"]),
        connected("mossy_cobblestone_wall", ["n", "e"]),
        connected("brick_wall", ["n", "e", "s", "w"]),
        { block: "stone_brick_wall[up=true,east=tall,west=tall]", extra: [[[-1, 0, 0], "stone_brick_wall[east=tall,up=true]"], [[1, 0, 0], "stone_brick_wall[west=tall,up=true]"], [[0, 1, 0], "stone_brick_wall"]] },
        connected("iron_bars", []),
        connected("iron_bars", ["e", "w"]),
        connected("iron_bars", ["n", "e", "s", "w"]),
        connected("glass_pane", ["e", "w"]),
        connected("glass_pane", ["n", "s"]),
        connected("red_stained_glass_pane", ["n", "e"]),
        connected("blue_stained_glass_pane", ["n", "e", "s", "w"]),
        { block: "iron_chain[axis=y]", extra: [[[0, 1, 0], "iron_chain[axis=y]"], [[0, 2, 0], "stone"]] },
        { block: "iron_chain[axis=x]" },
        { block: "ladder[facing=south]", extra: [[[0, 0, -1], "stone"], [[0, 1, -1], "stone"], [[0, 1, 0], "ladder[facing=south]"]] },
        { block: "scaffolding[bottom=false]", extra: [[[0, 1, 0], "scaffolding[bottom=false]"]] },
      ],
      { spacing: 4, rowSpacing: 5, perRow: 8 },
    );
  },
};

const doors: Scene = {
  name: "doors-trapdoors",
  tags: ["blocks", "doors", "partial"],
  build(builder) {
    const door = (wood: string, facing: string, open: boolean, hinge: string): Exhibit => ({
      block: `${wood}_door[half=lower,facing=${facing},open=${open},hinge=${hinge}]`,
      below: "stone",
      extra: [[[0, 1, 0], `${wood}_door[half=upper,facing=${facing},open=${open},hinge=${hinge}]`]],
    });
    exhibitRows(
      builder,
      [
        door("oak", "north", false, "left"),
        door("oak", "north", true, "left"),
        door("spruce", "east", false, "right"),
        door("birch", "south", true, "right"),
        door("jungle", "west", false, "left"),
        door("acacia", "north", false, "right"),
        door("dark_oak", "north", true, "right"),
        door("iron", "south", false, "left"),
        door("cherry", "east", true, "left"),
        door("copper", "north", false, "left"),
        { block: "oak_trapdoor[half=bottom,open=false,facing=north]" },
        { block: "oak_trapdoor[half=top,open=false,facing=north]" },
        { block: "oak_trapdoor[half=bottom,open=true,facing=north]" },
        { block: "spruce_trapdoor[half=bottom,open=true,facing=east]" },
        { block: "birch_trapdoor[half=top,open=true,facing=south]" },
        { block: "iron_trapdoor[half=bottom,open=false,facing=west]" },
        { block: "jungle_trapdoor[half=bottom,open=true,facing=west]" },
        { block: "acacia_trapdoor[half=top,open=false,facing=east]" },
        { block: "dark_oak_trapdoor[half=bottom,open=false,facing=south]" },
        { block: "copper_trapdoor[half=bottom,open=true,facing=north]" },
      ],
      { perRow: 10, rowSpacing: 4 },
    );
  },
};

const plants = rowScene(
  "plants",
  ["plants", "cross"],
  [
    ...blocks(["short_grass", "fern", "dead_bush", "dandelion", "poppy", "blue_orchid", "allium", "azure_bluet", "red_tulip", "orange_tulip"]),
    ...blocks(["white_tulip", "pink_tulip", "oxeye_daisy", "cornflower", "lily_of_the_valley", "torchflower", "oak_sapling", "spruce_sapling", "birch_sapling", "cherry_sapling"]),
    ...["tall_grass", "large_fern", "sunflower", "lilac", "rose_bush", "peony"].map((plant): Exhibit => ({ block: `${plant}[half=lower]`, extra: [[[0, 1, 0], `${plant}[half=upper]`]] })),
    { block: "sugar_cane", below: "sand", extra: [[[1, -1, 0], "water"], [[0, 1, 0], "sugar_cane"], [[0, 2, 0], "sugar_cane"]] },
    { block: "cactus", below: "sand", extra: [[[0, 1, 0], "cactus"]] },
    { block: "bamboo[age=0,leaves=none,stage=0]", extra: [[[0, 1, 0], "bamboo[age=0,leaves=small,stage=0]"], [[0, 2, 0], "bamboo[age=0,leaves=large,stage=0]"]] },
    { block: "sweet_berry_bush[age=3]" },
    { block: "brown_mushroom", below: "podzol" },
    { block: "red_mushroom", below: "podzol" },
    { block: "vine[south=true]", extra: [[[0, 0, 1], "stone"], [[0, 1, 1], "stone"], [[0, 1, 0], "vine[south=true]"]] },
    { block: "glow_lichen[south=true]", extra: [[[0, 0, 1], "stone"]] },
    { block: "sweet_berry_bush[age=1]" },
    { block: "azalea" },
    { block: "flowering_azalea" },
    { block: "pink_petals[flower_amount=4,facing=north]" },
    { block: "moss_carpet" },
    { block: "big_dripleaf[facing=north]" },
    { block: "small_dripleaf[half=lower,facing=north]", below: "clay", extra: [[[0, 1, 0], "small_dripleaf[half=upper,facing=north]"]] },
    { block: "spore_blossom", extra: [[[0, 1, 0], "stone"]] },
    { block: "cocoa[age=2,facing=south]", extra: [[[0, 0, 1], "jungle_log"]] },
    { block: "pitcher_plant[half=lower]", extra: [[[0, 1, 0], "pitcher_plant[half=upper]"]] },
    { block: "firefly_bush" },
  ],
);

const crops: Scene = {
  name: "crops",
  tags: ["blocks", "plants", "crops", "growth"],
  build(builder) {
    const staged = (crop: string, ages: number[]): Exhibit[] => ages.map((age) => ({ block: `${crop}[age=${age}]`, below: "farmland[moisture=7]" }));
    exhibitRows(
      builder,
      [
        ...staged("wheat", [0, 1, 2, 3, 4, 5, 6, 7]),
        ...staged("carrots", [0, 2, 4, 7]),
        ...staged("potatoes", [0, 2, 4, 7]),
        ...staged("beetroots", [0, 1, 2, 3]),
        ...staged("melon_stem", [0, 3, 7]),
        ...staged("pumpkin_stem", [0, 7]),
        { block: "attached_melon_stem[facing=east]", below: "farmland[moisture=7]", extra: [[[1, 0, 0], "melon"]] },
        ...[0, 1, 2, 3].map((age) => ({ block: `nether_wart[age=${age}]`, below: "soul_sand" })),
        ...[0, 1, 2, 3].map((age) => ({ block: `sweet_berry_bush[age=${age}]` })),
        { below: "farmland[moisture=0]" },
        { below: "farmland[moisture=7]" },
        ...[0, 1, 2].map((age) => ({ block: `torchflower_crop[age=${Math.min(age, 1)}]`, below: "farmland[moisture=7]" })),
      ],
      { perRow: 12 },
    );
  },
};

const fluids: Scene = {
  name: "fluids",
  tags: ["blocks", "fluids", "translucent"],
  build(builder) {
    // Still cells of each level, each in its own stone basin so that the level shows at the rim.
    const cell = (fluid: string): Exhibit => ({
      block: fluid,
      extra: [[[-1, 0, 0], "stone"], [[1, 0, 0], "stone"], [[0, 0, 1], "stone"], [[0, 0, -1], "stone_slab[type=bottom]"]],
    });
    exhibitRows(
      builder,
      [
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((level) => cell(`water[level=${level}]`)),
        cell("water[level=8]"),
        ...[0, 2, 4, 6].map((level) => cell(`lava[level=${level}]`)),
        { block: "oak_slab[type=bottom,waterlogged=true]", extra: [[[-1, 0, 0], "glass"], [[1, 0, 0], "glass"], [[0, 0, 1], "glass"], [[0, 0, -1], "glass"]] },
        { block: "oak_stairs[facing=north,waterlogged=true]", extra: [[[-1, 0, 0], "glass"], [[1, 0, 0], "glass"], [[0, 0, 1], "glass"], [[0, 0, -1], "glass"]] },
        { block: "oak_fence[waterlogged=true]", extra: [[[-1, 0, 0], "glass"], [[1, 0, 0], "glass"], [[0, 0, 1], "glass"], [[0, 0, -1], "glass"]] },
      ],
      { spacing: 3, perRow: 8, rowSpacing: 4 },
    );
    // A pool let into the ground, with a lava pool beside it.
    builder.fill([-6, -1, 12], [0, -1, 17], "water");
    builder.fill([-6, -2, 12], [0, -2, 17], "sand");
    builder.fill([3, -1, 12], [7, -1, 16], "lava");
    builder.fill([3, -2, 12], [7, -2, 16], "stone");
    builder.view("pool", [-3, 2.4, 8.5], [-3, -1, 14.5]);
    builder.view("pool-low", [-9, 0.5, 14.5], [-3, -0.8, 14.5]);
    builder.view("lava-pool", [5.5, 2.4, 9], [5.5, -1, 14.5]);
    builder.view("pools-above", [0.5, 9, 13.5], [0.5, -1, 14.5]);
  },
};

const glass = rowScene(
  "glass-translucent",
  ["translucent", "glass"],
  [
    ...blocks(["glass", "tinted_glass", "ice", "slime_block", "honey_block", "white_stained_glass", "red_stained_glass", "blue_stained_glass", "lime_stained_glass", "black_stained_glass"]),
    ...blocks(["yellow_stained_glass", "cyan_stained_glass", "purple_stained_glass", "orange_stained_glass", "frosted_ice[age=0]", "frosted_ice[age=3]", "barrier", "light[level=15]", "structure_void", "spawner"]),
    // Things seen through glass: a block behind each pane of a wall.
    { extra: [[[0, 0, 0], "glass"], [[0, 0, 1], "gold_block"], [[0, 1, 0], "glass"], [[0, 1, 1], "redstone_block"]] },
    { extra: [[[0, 0, 0], "red_stained_glass"], [[0, 0, 1], "quartz_block"], [[0, 1, 0], "blue_stained_glass"], [[0, 1, 1], "quartz_block"]] },
    { extra: [[[0, 0, 0], "ice"], [[0, 0, 1], "oak_planks"], [[0, 1, 0], "tinted_glass"], [[0, 1, 1], "glowstone"]] },
    { extra: [[[0, 0, 0], "lime_stained_glass"], [[0, 0, 1], "magenta_stained_glass"], [[0, 0, 2], "bricks"]] },
  ],
);

const leaves = rowScene(
  "leaves",
  ["leaves", "tinted"],
  [
    ...blocks(WOODS.map((wood) => `${wood}_leaves[persistent=true]`)),
    { block: "azalea_leaves[persistent=true]" },
    { block: "flowering_azalea_leaves[persistent=true]" },
    // A small canopy: leaves three wide over a trunk.
    { block: "oak_log", extra: [[[0, 1, 0], "oak_log"], [[0, 2, 0], "oak_leaves[persistent=true]"], [[-1, 2, 0], "oak_leaves[persistent=true]"], [[1, 2, 0], "oak_leaves[persistent=true]"], [[0, 2, 1], "oak_leaves[persistent=true]"], [[0, 2, -1], "oak_leaves[persistent=true]"], [[0, 3, 0], "oak_leaves[persistent=true]"]] },
  ],
  11,
);

const lights: Scene = {
  name: "light-sources",
  tags: ["blocks", "light", "emitters"],
  build(builder) {
    exhibitRows(
      builder,
      [
        { block: "torch" },
        { block: "wall_torch[facing=south]", extra: [[[0, 0, -1], "stone"]] },
        { block: "soul_torch" },
        { block: "redstone_torch[lit=true]" },
        { block: "lantern[hanging=false]" },
        { block: "soul_lantern[hanging=true]", extra: [[[0, 1, 0], "stone"]] },
        { block: "glowstone" },
        { block: "sea_lantern" },
        { block: "shroomlight" },
        { block: "jack_o_lantern[facing=north]" },
        { block: "redstone_lamp[lit=true]" },
        { block: "campfire[lit=true,facing=north]" },
        { block: "soul_campfire[lit=true,facing=north]" },
        { block: "candle[candles=3,lit=true]" },
        { block: "end_rod[facing=up]" },
        { block: "ochre_froglight" },
        { block: "furnace[facing=north,lit=true]" },
        { block: "magma_block" },
        { block: "fire", below: "netherrack" },
        { block: "copper_bulb[lit=true]" },
      ],
      { spacing: 4, rowSpacing: 5, perRow: 10, noViews: true },
    );
    const centre = [0.5, 0.5, 2.5] as const;
    for (const [label, time] of [["noon", 6000], ["dusk", 12800], ["night", 18000]] as const) {
      builder.view(`front-${label}`, [0.5, 3, -11], centre, { time, tags: [label] });
      builder.view(`corner-${label}`, [-21, 4, -6], centre, { time, tags: [label] });
      builder.view(`near-${label}`, [-12, 1.6, -3], [-12, 0.5, 2.5], { time, tags: [label] });
      builder.view(`near2-${label}`, [10, 1.6, -3], [10, 0.5, 2.5], { time, tags: [label] });
    }
    builder.view("above-night", [0.5, 14, 2], centre, { time: 18000, tags: ["night"] });
  },
};

const blockEntities: Scene = {
  name: "block-entities",
  tags: ["blocks", "block-entities"],
  build(builder) {
    exhibitRows(
      builder,
      [
        { block: "chest[facing=north,type=single]" },
        { block: "chest[facing=north,type=left]", extra: [[[1, 0, 0], "chest[facing=north,type=right]"]] },
        { block: "trapped_chest[facing=east,type=single]" },
        { block: "ender_chest[facing=south]" },
        { block: "barrel[facing=up]" },
        { block: "barrel[facing=north,open=true]" },
        { block: "shulker_box[facing=up]" },
        { block: "purple_shulker_box[facing=north]" },
        { block: "oak_sign[rotation=8]{front_text:{messages:[\"Hello\",\"world\",\"\",\"\"]}}" },
        { block: "spruce_sign[rotation=6]{front_text:{messages:[\"\",\"Sign\",\"\",\"\"]}}" },
        { block: "birch_wall_sign[facing=north]{front_text:{messages:[\"Wall\",\"sign\",\"\",\"\"]}}", extra: [[[0, 0, 1], "stone"]] },
        { block: "oak_hanging_sign[rotation=8,attached=false]", extra: [[[0, 1, 0], "oak_planks"]] },
        { block: "red_bed[part=foot,facing=east]", extra: [[[1, 0, 0], "red_bed[part=head,facing=east]"]] },
        { block: "blue_bed[part=foot,facing=south]", extra: [[[0, 0, 1], "blue_bed[part=head,facing=south]"]] },
        { block: "white_banner[rotation=8]" },
        { block: "red_banner[rotation=4]" },
        { block: "blue_wall_banner[facing=north]", extra: [[[0, 0, 1], "stone"], [[0, 1, 1], "stone"]] },
        { block: "skeleton_skull[rotation=8]" },
        { block: "zombie_head[rotation=6]" },
        { block: "creeper_head[rotation=10]" },
        { block: "player_head[rotation=8]" },
        { block: "wither_skeleton_wall_skull[facing=north]", extra: [[[0, 0, 1], "stone"]] },
        { block: "dragon_head[rotation=8]" },
        { block: "piglin_head[rotation=8]" },
        { block: "bell[attachment=floor,facing=north]" },
        { block: "lectern[facing=north,has_book=true]" },
        { block: "enchanting_table" },
        { block: "brewing_stand" },
        { block: "beacon" },
        { block: "decorated_pot[facing=north]" },
        { block: "furnace[facing=north,lit=false]" },
        { block: "hopper[facing=down]" },
        { block: "end_portal_frame[eye=true,facing=north]" },
        { block: "conduit" },
        { block: "jukebox" },
        { block: "bee_nest[facing=north,honey_level=5]" },
      ],
      { spacing: 3, rowSpacing: 4, perRow: 9 },
    );
  },
};

const redstone: Scene = {
  name: "redstone",
  tags: ["blocks", "redstone"],
  build(builder) {
    exhibitRows(
      builder,
      [
        { block: "redstone_wire[power=0,east=none,west=none,north=none,south=none]", below: "stone" },
        { block: "redstone_wire[power=15,east=side,west=side,north=none,south=none]", below: "stone" },
        { block: "redstone_wire[power=8,east=side,west=none,north=side,south=none]", below: "stone" },
        { block: "redstone_wire[power=4,east=side,west=side,north=side,south=side]", below: "stone" },
        { block: "redstone_wire[power=12,east=up,west=side,north=none,south=none]", below: "stone", extra: [[[1, 0, 0], "stone"]] },
        { block: "repeater[facing=north,delay=1,powered=false]", below: "stone" },
        { block: "repeater[facing=east,delay=4,powered=true]", below: "stone" },
        { block: "comparator[facing=north,mode=compare,powered=false]", below: "stone" },
        { block: "comparator[facing=south,mode=subtract,powered=true]", below: "stone" },
        { block: "lever[face=floor,facing=north,powered=false]", below: "stone" },
        { block: "lever[face=wall,facing=south,powered=true]", extra: [[[0, 0, -1], "stone"]] },
        { block: "stone_button[face=floor,facing=north,powered=false]", below: "stone" },
        { block: "oak_button[face=wall,facing=south,powered=true]", extra: [[[0, 0, -1], "stone"]] },
        { block: "stone_pressure_plate[powered=false]", below: "stone" },
        { block: "oak_pressure_plate[powered=true]", below: "stone" },
        { block: "light_weighted_pressure_plate[power=0]", below: "stone" },
        { block: "redstone_torch[lit=true]", below: "stone" },
        { block: "redstone_wall_torch[lit=false,facing=south]", extra: [[[0, 0, -1], "stone"]] },
        { block: "piston[facing=up,extended=false]" },
        { block: "sticky_piston[facing=north,extended=false]" },
        { block: "piston[facing=up,extended=true]", extra: [[[0, 1, 0], "piston_head[facing=up,type=normal,short=false]"]] },
        { block: "sticky_piston[facing=east,extended=true]", extra: [[[1, 0, 0], "piston_head[facing=east,type=sticky,short=false]"]] },
        { block: "observer[facing=north,powered=false]" },
        { block: "dispenser[facing=north]" },
        { block: "dropper[facing=up]" },
        { block: "hopper[facing=north]" },
        { block: "rail[shape=north_south]", below: "stone" },
        { block: "rail[shape=south_east]", below: "stone" },
        { block: "powered_rail[shape=east_west,powered=true]", below: "stone" },
        { block: "detector_rail[shape=north_south,powered=false]", below: "stone" },
        { block: "activator_rail[shape=ascending_east,powered=false]", below: "stone", extra: [[[1, 0, 0], "stone"]] },
        { block: "daylight_detector[inverted=false,power=0]" },
        { block: "tripwire_hook[facing=south,attached=false,powered=false]", extra: [[[0, 0, -1], "stone"]] },
        { block: "redstone_lamp[lit=false]" },
        { block: "redstone_lamp[lit=true]" },
        { block: "target" },
        { block: "lightning_rod[facing=up]" },
        { block: "sculk_sensor" },
        { block: "crafter" },
        { block: "tnt" },
      ],
      { spacing: 3, rowSpacing: 4, perRow: 10 },
    );
  },
};

const snow: Scene = {
  name: "snow-layers",
  tags: ["blocks", "snow", "partial"],
  biome: "snowy_plains",
  build(builder) {
    exhibitRows(
      builder,
      [
        ...[1, 2, 3, 4, 5, 6, 7, 8].map((layers) => ({ block: `snow[layers=${layers}]`, below: "grass_block[snowy=true]" })),
        { block: "powder_snow" },
        { block: "snow_block" },
        { block: "snow[layers=1]", below: "stone" },
        { block: "snow[layers=2]", below: "spruce_leaves[persistent=true]" },
        { block: "ice" },
        { block: "packed_ice" },
        { block: "snow[layers=1]", below: "dirt_path" },
        { block: "spruce_sapling", below: "podzol[snowy=false]" },
      ],
      { perRow: 8 },
    );
  },
};

const shapes: Scene = {
  name: "odd-shapes",
  tags: ["blocks", "partial", "shapes"],
  build(builder) {
    exhibitRows(
      builder,
      [
        { block: "anvil[facing=north]" },
        { block: "damaged_anvil[facing=east]" },
        { block: "cauldron" },
        { block: "water_cauldron[level=2]" },
        { block: "lava_cauldron" },
        { block: "composter[level=4]" },
        { block: "grindstone[face=floor,facing=north]" },
        { block: "stonecutter[facing=north]" },
        { block: "white_carpet" },
        { block: "red_carpet", below: "oak_planks" },
        { block: "cake[bites=0]" },
        { block: "cake[bites=3]" },
        { block: "flower_pot" },
        { block: "potted_poppy" },
        { block: "potted_cactus" },
        { block: "pointed_dripstone[vertical_direction=up,thickness=tip]" },
        { block: "pointed_dripstone[vertical_direction=down,thickness=tip]", extra: [[[0, 1, 0], "dripstone_block"]] },
        { block: "amethyst_cluster[facing=up]", below: "amethyst_block" },
        { block: "small_amethyst_bud[facing=up]", below: "amethyst_block" },
        { block: "sea_pickle[pickles=3,waterlogged=false]" },
        { block: "turtle_egg[eggs=2,hatch=0]", below: "sand" },
        { block: "cobweb" },
        { block: "dragon_egg" },
        { block: "dirt_path" , extra: [[[0, 1, 0], "air"]] },
        { block: "farmland[moisture=0]" },
        { block: "soul_sand" },
        { block: "honey_block" },
        { block: "chorus_plant", below: "end_stone", extra: [[[0, 1, 0], "chorus_flower[age=0]"]] },
        { block: "end_rod[facing=north]" },
        { block: "lightning_rod[facing=east]" },
        { block: "brain_coral", below: "sand" },
        { block: "tube_coral_fan", below: "sand" },
        { block: "fire_coral_block" },
        { block: "dead_bubble_coral" },
        { block: "bamboo_mosaic" },
        { block: "heavy_core" },
        { block: "candle[candles=1,lit=false]" },
        { block: "red_candle[candles=4,lit=false]" },
        { block: "sniffer_egg[hatch=0]" },
        { block: "mangrove_roots" },
      ],
      { spacing: 3, rowSpacing: 4, perRow: 10 },
    );
  },
};

/** Every block scene. */
export const BLOCK_SCENES: Scene[] = [cubesNatural, cubesWood, cubesMineral, cubesBuilding, cubesColoured, slabs, stairs, fences, doors, plants, crops, fluids, glass, leaves, lights, blockEntities, redstone, snow, shapes];
