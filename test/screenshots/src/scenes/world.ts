/** Scenes about the world rather than single blocks: biome tints, light, weather, the sky, entities and whole places. */
import { AMONG_SCENES, DIM_PLAYERS, WADING_PLAYERS } from "./among.js";
import type { Actor } from "../manifest.js";
import { MOVING_SCENES, NAMED_PLAYERS, WARDROBE_PLAYERS, type PlayerActor } from "./moving.js";
import { NOON, type Point, type Scene, type SceneBuilder } from "../scene.js";

const LEAVES = "oak_leaves[persistent=true]";

/** A small tree: a trunk with a leaf crown. */
function tree(builder: SceneBuilder, base: Point, log = "oak_log", leaves = LEAVES, height = 4): void {
  const [x, y, z] = base;
  builder.fill([x - 2, y + height - 2, z - 2], [x + 2, y + height - 1, z + 2], leaves);
  builder.fill([x - 1, y + height, z - 1], [x + 1, y + height + 1, z + 1], leaves);
  builder.fill([x, y, z], [x, y + height, z], log);
}

/** A plain hut: plank walls, a door, a window and a slab roof. */
function hut(builder: SceneBuilder, corner: Point, planks = "oak_planks"): void {
  const [x, y, z] = corner;
  builder.fill([x, y, z], [x + 4, y + 2, z + 4], planks, "hollow");
  builder.fill([x + 1, y, z + 1], [x + 3, y + 2, z + 3], "air");
  builder.fill([x - 1, y + 3, z - 1], [x + 5, y + 3, z + 5], "spruce_slab[type=bottom]");
  builder.set([x + 2, y, z], "oak_door[half=lower,facing=south,open=false,hinge=left]");
  builder.set([x + 2, y + 1, z], "oak_door[half=upper,facing=south,open=false,hinge=left]");
  builder.set([x, y + 1, z + 2], "glass_pane[north=true,south=true]");
  builder.set([x + 4, y + 1, z + 2], "glass_pane[north=true,south=true]");
}

/** One biome's colours: grass, leaves, vines, plants and water tinted by it. */
function tintScene(biome: string): Scene {
  return {
    name: `tint-${biome}`,
    tags: ["tinted", "biome", biome],
    biome,
    build(builder) {
      tree(builder, [-4, 0, 3]);
      tree(builder, [4, 0, 4], "birch_log", "birch_leaves[persistent=true]");
      tree(builder, [0, 0, 8], "spruce_log", "spruce_leaves[persistent=true]", 5);
      builder.fill([-3, -1, -3], [3, -1, -1], "water");
      builder.fill([-3, -2, -3], [3, -2, -1], "dirt");
      for (const [x, z, plant] of [[-6, 0, "short_grass"], [-5, 1, "fern"], [5, 0, "short_grass"], [6, 1, "short_grass"], [-2, 1, "short_grass"], [2, 1, "fern"]] as const) {
        builder.set([x, 0, z], plant);
      }
      builder.set([-1, 0, 1], "tall_grass[half=lower]");
      builder.set([-1, 1, 1], "tall_grass[half=upper]");
      builder.set([4, 0, -2], "sugar_cane");
      builder.set([4, 1, -2], "sugar_cane");
      builder.fill([7, 0, 6], [7, 2, 6], "stone");
      builder.fill([7, 0, 5], [7, 2, 5], "vine[south=true]");
      builder.set([-7, 0, -2], "lily_pad");
      builder.set([-7, -1, -2], "water");
      builder.view("front", [0.5, 2.6, -9], [0.5, 1.5, 3]);
      builder.view("corner", [-10, 4.5, -7], [0.5, 1, 3]);
      builder.view("water", [0.5, 1.8, -6.5], [0.5, -1, -2]);
      builder.view("above", [0.5, 12, 1.5], [0.5, 0, 2.5]);
    },
  };
}

const TINT_BIOMES = ["plains", "swamp", "jungle", "badlands", "snowy_taiga", "dark_forest", "cherry_grove", "mangrove_swamp", "desert", "savanna", "warm_ocean", "meadow"];

/** A hut, trees, a path and a lamp: looked at around the clock and in every weather. */
const yard: Scene = {
  name: "yard",
  tags: ["scene", "lighting", "time"],
  build(builder) {
    hut(builder, [-2, 0, 2]);
    tree(builder, [-8, 0, 5]);
    tree(builder, [7, 0, 7], "birch_log", "birch_leaves[persistent=true]", 5);
    builder.fill([0, -1, -6], [0, -1, 1], "dirt_path");
    builder.fill([5, 0, -1], [5, 2, -1], "oak_fence");
    builder.set([5, 3, -1], "lantern[hanging=false]");
    builder.set([-5, 0, -2], "poppy");
    builder.set([-4, 0, -3], "dandelion");
    builder.set([3, 0, -4], "short_grass");
    builder.fill([-12, 0, -3], [-9, 0, -3], "cobblestone_wall");
    const target: Point = [0.5, 1.5, 3];
    const times: [string, number][] = [["sunrise", 23000], ["morning", 1000], ["noon", NOON], ["afternoon", 10000], ["sunset", 12000], ["dusk", 12800], ["nightfall", 13500], ["midnight", 18000], ["late-night", 21000], ["dawn", 22500]];
    for (const [label, time] of times) {
      builder.view(`${label}-south`, [1.5, 3, -12], target, { time, tags: [label] });
      builder.view(`${label}-east`, [-13, 4, -4], target, { time, tags: [label] });
    }
    for (const weather of ["rain", "thunder"] as const) {
      for (const [label, time] of [["noon", NOON], ["midnight", 18000]] as const) {
        builder.view(`${weather}-${label}-south`, [1.5, 3, -12], target, { time, weather, tags: ["weather", weather, label] });
        builder.view(`${weather}-${label}-east`, [-13, 4, -4], target, { time, weather, tags: ["weather", weather, label] });
        builder.view(`${weather}-${label}-up`, [1.5, 2, -8], [1.5, 9, 2], { time, weather, tags: ["weather", weather, label] });
      }
      // From under the hut's roof, looking out through the doorway side.
      builder.view(`${weather}-indoors`, [0.5, 1.62, 5.5], [0.5, 1.4, -6], { time: NOON, weather, tags: ["weather", weather, "cover"] });
    }
  },
};

/** A snowy copy of the yard's corner: snow falls here instead of rain. */
const snowfall: Scene = {
  name: "snowfall",
  tags: ["scene", "weather", "snow"],
  biome: "snowy_plains",
  build(builder) {
    hut(builder, [-2, 0, 2], "spruce_planks");
    tree(builder, [-7, 0, 5], "spruce_log", "spruce_leaves[persistent=true]", 5);
    builder.fill([-12, -1, -8], [12, -1, 12], "grass_block[snowy=true]");
    builder.fill([-12, 0, -8], [12, 0, 0], "snow[layers=1]", "replace air");
    const target: Point = [0.5, 1.5, 3];
    builder.view("clear", [1.5, 3, -11], target);
    builder.view("snowing", [1.5, 3, -11], target, { weather: "rain", tags: ["rain"] });
    builder.view("snowing-east", [-12, 4, -4], target, { weather: "rain", tags: ["rain"] });
    builder.view("snowing-night", [1.5, 3, -11], target, { weather: "rain", time: 18000, tags: ["rain", "midnight"] });
    builder.view("snowing-up", [1.5, 2, -8], [1.5, 9, 2], { weather: "thunder", tags: ["thunder"] });
  },
};

/** A closed room lit only by torches and a lantern. */
const torchRoom: Scene = {
  name: "torch-room",
  tags: ["lighting", "block-light", "indoors"],
  build(builder) {
    builder.fill([-6, -1, -5], [6, 5, 5], "stone_bricks", "hollow");
    builder.fill([-5, -1, -4], [5, -1, 4], "oak_planks");
    builder.set([-5, 1, 0], "wall_torch[facing=east]");
    builder.set([5, 2, -3], "wall_torch[facing=west]");
    builder.set([0, 4, 3], "lantern[hanging=true]");
    builder.set([3, 0, 2], "chest[facing=west,type=single]");
    builder.set([-3, 0, -3], "crafting_table");
    builder.fill([-2, 0, 3], [-1, 1, 4], "bookshelf");
    builder.set([2, 0, -3], "red_bed[part=foot,facing=west]");
    builder.set([1, 0, -3], "red_bed[part=head,facing=west]");
    builder.view("from-door", [4.5, 1.62, 3.5], [-3, 1, -2]);
    builder.view("to-torch", [3.5, 1.62, 0.5], [-5, 1, 0.5]);
    builder.view("corner", [-4.5, 1.62, -3.5], [4, 1, 3]);
    builder.view("ceiling", [0.5, 1.2, -2.5], [0.5, 4, 3]);
    builder.view("floor", [0.5, 3.6, 0.5], [3, 0, 2]);
    builder.view("from-door-flat", [4.5, 1.62, 3.5], [-3, 1, -2], { smooth: false, tags: ["flat-light"] });
    builder.view("corner-flat", [-4.5, 1.62, -3.5], [4, 1, 3], { smooth: false, tags: ["flat-light"] });
  },
};

/** A closed cave with no light at all, one end lit by a single torch, another by lava. */
const cave: Scene = {
  name: "cave",
  tags: ["lighting", "dark", "underground"],
  build(builder) {
    builder.fill([-12, -1, -6], [12, 6, 6], "stone", "hollow");
    builder.fill([-11, 0, -5], [11, 5, 5], "air");
    builder.fill([-11, 0, 3], [-6, 2, 5], "andesite");
    builder.fill([-3, 0, -5], [0, 1, -3], "cobblestone");
    builder.set([-2, 0, 0], "iron_ore");
    builder.set([4, 0, 4], "coal_ore");
    builder.fill([2, 4, -5], [5, 5, -2], "stone");
    builder.set([11, 2, 0], "wall_torch[facing=west]");
    builder.fill([-11, -1, -5], [-9, -1, -3], "lava");
    builder.view("dark-middle", [-2.5, 1.62, 2.5], [-2.5, 1.62, -6]);
    builder.view("to-torch", [-4.5, 1.62, 0.5], [11, 2, 0.5]);
    builder.view("near-torch", [7.5, 1.62, 2.5], [11, 2, 0.5]);
    builder.view("to-lava", [0.5, 1.62, 0.5], [-10, 0, -4]);
    builder.view("near-lava", [-6.5, 2.2, -1.5], [-10, -1, -4]);
    // What the camera's effects do to the dark: night vision lights it, blindness draws the fog in
    builder.view("dark-night-vision", [-2.5, 1.62, 2.5], [-2.5, 1.62, -6], { effects: ["night_vision"], tags: ["effects", "late"] });
    builder.view("to-torch-night-vision", [-4.5, 1.62, 0.5], [11, 2, 0.5], { effects: ["night_vision"], tags: ["effects", "late"] });
    builder.view("to-torch-blind", [-4.5, 1.62, 0.5], [11, 2, 0.5], { effects: ["blindness"], tags: ["effects", "late"] });
    builder.view("dark-corner", [9.5, 1.62, 4.5], [-11, 1, 5]);
    builder.view("to-torch-flat", [-4.5, 1.62, 0.5], [11, 2, 0.5], { smooth: false, tags: ["flat-light"] });
  },
};

/** Sky light through leaves, under overhangs and down a shaft. */
const shade: Scene = {
  name: "shade",
  tags: ["lighting", "sky-light", "shade"],
  build(builder) {
    // A leaf canopy on posts.
    for (const [x, z] of [[-8, -3], [-2, -3], [-8, 3], [-2, 3]] as const) {
      builder.fill([x, 0, z], [x, 3, z], "oak_log");
    }
    builder.fill([-9, 4, -4], [-1, 4, 4], LEAVES);
    builder.fill([-7, 5, -2], [-3, 5, 2], LEAVES);
    // A stone overhang and a slab awning.
    builder.fill([3, 0, 2], [9, 3, 2], "stone");
    builder.fill([3, 3, -2], [9, 3, 1], "stone");
    builder.fill([3, 2, -5], [9, 2, -3], "smooth_stone_slab[type=top]");
    builder.fill([3, 0, -3], [3, 1, -3], "oak_fence");
    builder.fill([9, 0, -3], [9, 1, -3], "oak_fence");
    // A covered pit.
    builder.fill([12, -3, -2], [16, -1, 2], "air");
    builder.fill([12, -4, -2], [16, -4, 2], "stone");
    builder.fill([14, 0, -2], [16, 0, 2], "oak_planks");
    builder.view("canopy-outside", [-5, 2.5, -10], [-5, 2, 0]);
    builder.view("canopy-under", [-7.5, 1.62, -2.5], [-3, 1.5, 3]);
    builder.view("canopy-up", [-5, 1.2, 0.5], [-4, 5, 0.5]);
    builder.view("overhang-outside", [6.5, 2.5, -10], [6.5, 1.5, 0]);
    builder.view("overhang-under", [4.5, 1.62, 0.5], [9, 1, 0.5]);
    builder.view("overhang-out", [6.5, 1.62, 1.2], [6.5, 1.5, -8]);
    builder.view("pit", [11.5, 2.5, -4], [15, -2, 0.5]);
    builder.view("all", [3, 9, -15], [3, 0, 0]);
    builder.view("all-dusk", [3, 9, -15], [3, 0, 0], { time: 12800, tags: ["dusk"] });
    builder.view("canopy-under-flat", [-7.5, 1.62, -2.5], [-3, 1.5, 3], { smooth: false, tags: ["flat-light"] });
    builder.view("overhang-under-flat", [4.5, 1.62, 0.5], [9, 1, 0.5], { smooth: false, tags: ["flat-light"] });
  },
};

/** Shapes whose corners and creases show how light is smoothed across vertices. */
const corners: Scene = {
  name: "smooth-corners",
  tags: ["lighting", "smooth-lighting", "ambient-occlusion"],
  build(builder) {
    // A staircase of full blocks.
    for (let step = 0; step < 5; step++) {
      builder.fill([-10 + step, 0, 0], [-10 + step, step, 3], "white_concrete");
    }
    // An inside corner, a pillar on a floor, and a checkerboard of raised blocks.
    builder.fill([-2, 0, 0], [2, 3, 0], "white_concrete");
    builder.fill([-2, 0, 1], [-2, 3, 4], "white_concrete");
    builder.fill([-2, -1, 0], [2, -1, 4], "white_concrete");
    builder.fill([6, -1, 0], [12, -1, 6], "smooth_quartz");
    builder.fill([9, 0, 3], [9, 3, 3], "smooth_quartz");
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        if ((i + j) % 2 === 0) {
          builder.set([14 + i, 0, j], "white_wool");
        }
      }
    }
    builder.fill([14, -1, 0], [17, -1, 3], "white_wool");
    // A torch in a notch, so that block light is smoothed too.
    builder.fill([-4, 0, 8], [4, 2, 10], "stone");
    builder.fill([-1, 0, 8], [1, 1, 8], "air");
    builder.set([0, 0, 8], "torch");
    const shots: [string, Point, Point][] = [
      ["steps", [-8, 4, -5], [-8, 2, 1.5]],
      ["steps-side", [-13, 2.5, 6.5], [-8, 2, 1.5]],
      ["inside-corner", [1.5, 2.2, 5.5], [-1.5, 1, 0.5]],
      ["pillar", [7, 2.5, -1.5], [9.5, 1, 3.5]],
      ["checker", [15.5, 4.5, -3], [16, 0, 2]],
      ["notch", [0.5, 1.8, 3.5], [0.5, 1, 8.5]],
      ["all", [4, 10, -10], [4, 0, 3]],
    ];
    for (const [name, eye, target] of shots) {
      builder.view(name, eye, target);
      builder.view(`${name}-flat`, eye, target, { smooth: false, tags: ["flat-light"] });
    }
    builder.view("notch-night", [0.5, 1.8, 3.5], [0.5, 1, 8.5], { time: 18000, tags: ["midnight"] });
    builder.view("notch-night-flat", [0.5, 1.8, 3.5], [0.5, 1, 8.5], { time: 18000, smooth: false, tags: ["midnight", "flat-light"] });
  },
};

/** The open sky from an empty plain: the sun, the moon and the stars around the clock. */
const sky: Scene = {
  name: "sky",
  tags: ["sky"],
  build(builder) {
    builder.set([0, 0, 6], "stone");
    const eye: Point = [0.5, 1.62, 0.5];
    const shots: [string, number, Point][] = [
      ["noon-up", NOON, [0.5, 40, 0.6]],
      ["noon-horizon-north", NOON, [0.5, 3, -30]],
      ["noon-horizon-east", NOON, [30, 3, 0.5]],
      ["morning-sun", 2000, [30, 22, 0.5]],
      ["sunrise-east", 23200, [30, 3, 0.5]],
      ["sunrise-west", 23200, [-30, 3, 0.5]],
      ["sunset-west", 12300, [-30, 3, 0.5]],
      ["sunset-east", 12300, [30, 3, 0.5]],
      ["dusk-west", 13000, [-30, 6, 0.5]],
      ["midnight-up", 18000, [0.5, 40, 0.6]],
      ["midnight-horizon", 18000, [0.5, 4, 30]],
      ["night-moon-east", 15000, [30, 22, 0.5]],
      ["late-night-west", 21000, [-30, 22, 0.5]],
      ["afternoon-sun", 9500, [-30, 26, 0.5]],
    ];
    for (const [name, time, target] of shots) {
      builder.view(name, eye, target, { time });
    }
    builder.view("rain-up", eye, [0.5, 40, 0.6], { weather: "rain", tags: ["weather", "rain"] });
    builder.view("thunder-horizon", eye, [0.5, 3, -30], { weather: "thunder", tags: ["weather", "thunder"] });
    builder.view("noon-up-large", eye, [0.5, 40, 0.6], { large: true });
    builder.view("midnight-up-large", eye, [0.5, 40, 0.6], { time: 18000, large: true });
    builder.view("midnight-horizon-night-vision", eye, [0.5, 3, -30], { time: 18000, effects: ["night_vision"], tags: ["effects", "late"] });
    builder.view("noon-horizon-blind", eye, [0.5, 3, -30], { effects: ["blindness"], tags: ["effects", "late"] });
    // The game's flat cloud layer through the day, and in steps through dusk and dawn, where its colour
    // goes between the timeline's keyframes (visual/cloud_color: white to #191926 over 11867-13670 and back
    // over 22330-133). Clouds drift with the world's age, which the frozen world holds still.
    const cloudy: [string, number, Point, string[]][] = [
      ["clouds-noon-up", NOON, [8, 40, 20], ["noon"]],
      ["clouds-11800-up", 11800, [8, 40, 20], ["dusk"]],
      ["clouds-12100-up", 12100, [8, 40, 20], ["dusk"]],
      ["clouds-12400-up", 12400, [8, 40, 20], ["dusk"]],
      ["clouds-12700-up", 12700, [8, 40, 20], ["dusk"]],
      ["clouds-13000-up", 13000, [8, 40, 20], ["dusk"]],
      ["clouds-13300-up", 13300, [8, 40, 20], ["dusk"]],
      ["clouds-13600-up", 13600, [8, 40, 20], ["dusk"]],
      ["clouds-12400-west", 12400, [-30, 10, 0.5], ["dusk"]],
      ["clouds-midnight-up", 18000, [8, 40, 20], ["midnight"]],
      ["clouds-22800-up", 22800, [8, 40, 20], ["dawn"]],
      ["clouds-23500-east", 23500, [30, 10, 0.5], ["dawn"]],
    ];
    for (const [name, time, target, tags] of cloudy) {
      builder.view(name, eye, target, { time, clouds: "fast", tags: ["clouds", "time", "late", ...tags] });
    }
    // Fancy clouds (boxes, shaded by the way their faces point): from below, along the horizon, at dusk, and
    // from above the layer and within it (its tops left out below it, its bottoms above it, faces inside)
    const fancy = (name: string, from: Point, target: Point, time = NOON): void => {
      builder.view(name, from, target, { time, clouds: "fancy", tags: ["clouds", "fancy-clouds", "time", "late"] });
    };
    fancy("fancy-clouds-up", eye, [8, 40, 20]);
    fancy("fancy-clouds-horizon", eye, [0.5, 6, -30]);
    fancy("fancy-clouds-dusk-up", eye, [8, 40, 20], 12700);
    fancy("fancy-clouds-above", [0.5, 260, 0.5], [12, 190, 30]);
    fancy("fancy-clouds-inside", [0.5, 254, 0.5], [30, 254, 0.5]);
  },
};

/** A row of mobs, each turned a quarter towards the camera, with views from every side. */
function mobScene(name: string, mobs: [string, string?][], spacing = 3): Scene {
  return {
    name,
    tags: ["entities", "mobs"],
    build(builder) {
      builder.fill([-20, -1, -4], [20, -1, 6], "smooth_stone");
      const x0 = -((mobs.length - 1) * spacing) / 2;
      mobs.forEach(([type, nbt], index) => {
        builder.summon(type, [x0 + index * spacing + 0.5, 0, 0.5], 150, nbt ?? "");
      });
      const half = ((mobs.length - 1) * spacing) / 2 + 2;
      const back = Math.max(5, half / 1.3);
      const centre: Point = [0.5, 1, 0.5];
      builder.view("front", [0.5, 2.2, -back], centre);
      builder.view("behind", [0.5, 2.6, back + 1], centre);
      builder.view("left", [-half - 3, 2.4, -3.5], centre);
      builder.view("right", [half + 4, 2.4, -3.5], centre);
      builder.view("near-left", [x0 + spacing + 0.5, 1.5, -3.2], [x0 + spacing + 0.5, 0.9, 0.5]);
      builder.view("near-right", [-x0 - spacing + 0.5, 1.5, -3.2], [-x0 - spacing + 0.5, 0.9, 0.5]);
      builder.view("far", [4.5, 5, -back * 2.6], centre);
      builder.view("above", [0.5, back * 1.2, -1.5], centre);
    },
  };
}

const MOB_SCENES: Scene[] = [
  mobScene("mobs-farm", [
    ["cow", "variant:\"minecraft:temperate\""],
    ["pig", "variant:\"minecraft:temperate\""],
    ["sheep", "Color:0b"],
    ["chicken", "variant:\"minecraft:temperate\""],
    ["rabbit", "RabbitType:0"],
    ["wolf", "variant:\"minecraft:pale\""],
    ["cat", "variant:\"minecraft:tabby\""],
    ["fox", "Type:\"red\""],
  ]),
  mobScene("mobs-wild", [
    ["horse", "Variant:0"],
    ["donkey"],
    ["llama", "Variant:0"],
    ["panda", "MainGene:\"normal\",HiddenGene:\"normal\""],
    ["polar_bear"],
    ["turtle"],
    ["parrot", "Variant:0"],
    ["bee"],
    ["ocelot"],
    ["mooshroom", "Type:\"red\""],
  ]),
  mobScene("mobs-village", [
    ["villager", "VillagerData:{profession:\"minecraft:farmer\",level:1,type:\"minecraft:plains\"}"],
    ["villager", "VillagerData:{profession:\"minecraft:none\",level:1,type:\"minecraft:plains\"}"],
    ["wandering_trader"],
    ["iron_golem"],
    ["snow_golem"],
    ["witch"],
    ["pillager"],
    ["vindicator"],
    ["evoker"],
  ]),
  mobScene("mobs-undead", [
    ["zombie", "IsBaby:0b"],
    ["husk", "IsBaby:0b"],
    ["drowned", "IsBaby:0b"],
    ["zombie_villager", "IsBaby:0b,VillagerData:{profession:\"minecraft:none\",level:1,type:\"minecraft:plains\"}"],
    ["skeleton"],
    ["stray"],
    ["wither_skeleton"],
    ["zombified_piglin", "IsBaby:0b"],
    ["skeleton_horse"],
    ["zombie_horse"],
  ]),
  mobScene("mobs-monsters", [
    ["creeper"],
    ["spider"],
    ["cave_spider"],
    ["enderman"],
    ["slime", "Size:1"],
    ["magma_cube", "Size:1"],
    ["blaze"],
    ["silverfish"],
    ["endermite"],
    ["shulker", "AttachFace:0b,Color:16b"],
  ]),
  mobScene("mobs-nether-sea", [
    ["piglin", "IsBaby:0b,IsImmuneToZombification:1b"],
    ["piglin_brute", "IsImmuneToZombification:1b"],
    ["hoglin", "IsImmuneToZombification:1b"],
    ["strider"],
    ["guardian"],
    ["squid"],
    ["dolphin"],
    ["cod"],
    ["salmon"],
    ["pufferfish", "PuffState:2"],
    ["tropical_fish", "Variant:65536"],
  ]),
  mobScene(
    "mobs-large",
    [["ravager"], ["ghast"], ["phantom", "size:2"], ["vex"], ["bat"], ["mule"]],
    6,
  ),
];

/** Players with default skins, standing; the camera goes round them. */
const players: Scene = {
  name: "players",
  tags: ["entities", "players"],
  build(builder) {
    builder.fill([-8, -1, -4], [8, -1, 6], "smooth_stone");
    const centre: Point = [0.5, 1, 0.5];
    builder.view("front", [0.5, 1.8, -5], centre);
    builder.view("behind", [0.5, 2.2, 6], centre);
    builder.view("left", [-8, 2.2, -3], centre);
    builder.view("right", [9, 2.2, -3], centre);
    builder.view("near", [-1, 1.62, -2.2], [-1, 1.1, 0.5]);
    builder.view("near2", [2, 1.62, -2.2], [2, 1.1, 0.5]);
    builder.view("far", [3.5, 4, -16], centre);
    builder.view("above", [0.5, 7, -1], centre);
    builder.view("front-night", [0.5, 1.8, -5], centre, { time: 18000, tags: ["midnight"] });
  },
};

/** The players of the `players` scene, relative to its origin (feet positions). */
export const PLAYER_ACTORS: PlayerActor[] = [
  { name: "Ada", offset: [-4, 0, 0.5], yaw: 150, pitch: 0 },
  { name: "Bram", offset: [-1, 0, 0.5], yaw: 180, pitch: 10 },
  { name: "Cleo", offset: [2, 0, 0.5], yaw: -150, pitch: -15 },
  { name: "Dov", offset: [5, 0, 0.5], yaw: 90, pitch: 0 },
];

/** The players of each scene that has any, by its name. */
const SCENE_PLAYERS: Record<string, PlayerActor[]> = { players: PLAYER_ACTORS, wardrobe: WARDROBE_PLAYERS, "name-tags": NAMED_PLAYERS, wading: WADING_PLAYERS, "dim-room": DIM_PLAYERS };

/** A scene's actors in world coordinates. */
export function actorsAt(scene: string, origin: Point): Actor[] {
  return (SCENE_PLAYERS[scene] ?? []).map((actor) => ({
    name: actor.name,
    scene,
    x: origin[0] + actor.offset[0],
    y: origin[1] + actor.offset[1],
    z: origin[2] + actor.offset[2],
    yaw: actor.yaw,
    pitch: actor.pitch,
    ...(actor.gear === undefined ? {} : { commands: Object.entries(actor.gear).map(([slot, item]) => `item replace entity ${actor.name} ${slot} with minecraft:${item}`) }),
    ...(actor.sneak === undefined ? {} : { sneak: actor.sneak }),
    ...(actor.use === undefined ? {} : { use: actor.use }),
  }));
}

/** Things that are entities but not mobs: dropped items, frames, stands, vehicles. */
const objects: Scene = {
  name: "objects",
  tags: ["entities", "objects"],
  build(builder) {
    builder.fill([-12, -1, -4], [12, -1, 6], "smooth_stone");
    builder.fill([-12, 0, 3], [12, 2, 3], "oak_planks");
    const item = (id: string, x: number, count = 1): void => {
      builder.summonRaw("item", [x + 0.5, 0, -1.5], `{Item:{id:"minecraft:${id}",count:${count}},Age:-32768,PickupDelay:32767,NoGravity:1b,Motion:[0d,0d,0d]}`);
    };
    ["diamond", "iron_ingot", "apple", "oak_log", "cobblestone", "diamond_sword", "bread", "torch"].forEach((id, index) => {
      item(id, -10 + index * 2, index === 4 ? 32 : 1);
    });
    const frame = (type: string, x: number, y: number, itemNbt: string): void => {
      builder.summonRaw(type, [x, y, 2], `{Facing:2b,Fixed:1b,Invulnerable:1b${itemNbt}}`);
    };
    frame("item_frame", -10, 1, "");
    frame("item_frame", -8, 1, ',Item:{id:"minecraft:diamond",count:1}');
    frame("item_frame", -6, 1, ',Item:{id:"minecraft:iron_sword",count:1},ItemRotation:2b');
    frame("item_frame", -4, 1, ',Item:{id:"minecraft:grass_block",count:1}');
    frame("glow_item_frame", -2, 1, ',Item:{id:"minecraft:clock",count:1}');
    builder.summonRaw("painting", [1, 1, 2], '{facing:2b,variant:"minecraft:kebab"}');
    builder.summonRaw("painting", [4, 1, 2], '{facing:2b,variant:"minecraft:wanderer"}');
    const stand = (x: number, nbt: string): void => {
      builder.summonRaw("armor_stand", [x + 0.5, 0, 0.5], `{Rotation:[160.3125f,0f],NoGravity:1b,Invulnerable:1b${nbt}}`);
    };
    stand(-10, "");
    stand(-7, ",ShowArms:1b,NoBasePlate:1b");
    stand(-4, ',equipment:{head:{id:"minecraft:iron_helmet",count:1},chest:{id:"minecraft:iron_chestplate",count:1},legs:{id:"minecraft:iron_leggings",count:1},feet:{id:"minecraft:iron_boots",count:1}}');
    stand(-1, ",ShowArms:1b,Pose:{RightArm:[-90f,0f,0f],LeftArm:[0f,0f,-45f],Head:[0f,30f,0f]}");
    builder.summonRaw("minecart", [2.5, 0, 0.5], "{NoGravity:1b,Rotation:[90f,0f]}");
    builder.summonRaw("chest_minecart", [5.5, 0, 0.5], "{NoGravity:1b,Rotation:[60.46875f,0f]}");
    builder.summonRaw("oak_boat", [8.5, 0, 0.5], "{NoGravity:1b,Rotation:[29.53125f,0f]}");
    builder.summonRaw("tnt_minecart", [11, 0, 0.5], "{NoGravity:1b,Rotation:[0f,0f]}");
    builder.summonRaw("arrow", [10.5, 1.2, -1.5], "{NoGravity:1b,pickup:0b,Motion:[0d,0d,0d],Rotation:[90f,19.6875f]}");
    builder.summonRaw("experience_orb", [8.5, 0.3, -1.5], "{NoGravity:1b,Age:-32768,Value:10}");
    const centre: Point = [0.5, 1, 0.5];
    builder.view("front", [0.5, 2.6, -9], centre);
    builder.view("left", [-13, 2.6, -5], centre);
    builder.view("right", [14, 2.6, -5], centre);
    builder.view("items", [-3.5, 1.3, -4.2], [-3.5, 0.3, -1.5]);
    builder.view("items-near", [-8.5, 0.9, -3.2], [-8.5, 0.3, -1.5]);
    builder.view("frames", [-6, 1.62, -1.2], [-6, 1.5, 2]);
    builder.view("paintings", [2.5, 1.62, -1.5], [2.5, 1.5, 2]);
    builder.view("stands", [-5, 1.62, -3], [-5, 1, 0.5]);
    builder.view("vehicles", [6.5, 1.8, -3.5], [6.5, 0.5, 0.5]);
    builder.view("far", [3, 5, -18], centre);
  },
};

/** A hamlet of the game's own village house structures along a path. */
const village: Scene = {
  name: "village",
  tags: ["scene", "village"],
  build(builder) {
    builder.fill([-18, -1, -1], [18, -1, 1], "dirt_path");
    const place = (template: string, point: Point): void => {
      const p = builder.at(point);
      builder.raw(`place template minecraft:village/plains/houses/${template} ${p[0]} ${p[1]} ${p[2]}`);
    };
    place("plains_small_house_1", [-16, 0, 4]);
    place("plains_small_house_4", [-7, 0, 4]);
    place("plains_medium_house_1", [3, 0, 4]);
    place("plains_small_farm_1", [-14, 0, -11]);
    place("plains_butcher_shop_1", [0, -1, -16]);
    const lamp = builder.at([-2, 0, -3]);
    builder.raw(`place template minecraft:village/plains/plains_lamp_1 ${lamp[0]} ${lamp[1]} ${lamp[2]}`);
    // The templates carry jigsaw connectors; in a generated village they have become their final blocks.
    builder.fill([-20, -2, -20], [20, 12, 16], "oak_planks", "replace minecraft:jigsaw");
    builder.fill([-20, -2, -20], [20, 12, 16], "air", "replace minecraft:structure_void");
    tree(builder, [14, 0, -7]);
    builder.summon("villager", [0.5, 0, 0.5], 200, 'VillagerData:{profession:"minecraft:farmer",level:1,type:"minecraft:plains"}');
    builder.summon("cow", [10.5, 0, -4.5], 60, 'variant:"minecraft:temperate"');
    const centre: Point = [-2, 2, 0];
    builder.ring("around", centre, 24, 5, 8);
    builder.ring("close", centre, 11, 1.6, 6);
    builder.view("street", [-17.5, 1.62, 0.5], [10, 1.5, 0.5]);
    builder.view("street-dusk", [-17.5, 1.62, 0.5], [10, 1.5, 0.5], { time: 12800, tags: ["dusk"] });
    builder.view("street-night", [-17.5, 1.62, 0.5], [10, 1.5, 0.5], { time: 18000, tags: ["midnight"] });
    builder.view("overview", [-6, 22, -30], centre, { large: true });
    builder.view("overview-night", [-6, 22, -30], centre, { time: 18000, tags: ["midnight"] });
  },
};

/** A stand of the game's own trees meeting open grass. */
const forest: Scene = {
  name: "forest-edge",
  tags: ["scene", "forest", "leaves"],
  biome: "forest",
  // (`place feature` grows each tree from the server's random)
  unrepeatable: true,
  build(builder) {
    const features: [string, number, number][] = [
      ["oak", 2, 6], ["birch", 8, 9], ["oak", -5, 10], ["fancy_oak", 4, 16], ["birch", -9, 17], ["oak", 12, 15],
      ["oak", -14, 8], ["birch", -2, 20], ["oak", 9, 22], ["birch", 16, 8], ["oak", -18, 15], ["fancy_oak", -10, 25],
    ];
    for (const [feature, x, z] of features) {
      const p = builder.at([x, 0, z]);
      builder.raw(`place feature minecraft:${feature} ${p[0]} ${p[1]} ${p[2]}`);
    }
    for (let index = 0; index < 40; index++) {
      const x = ((index * 37) % 41) - 20;
      const z = ((index * 23) % 19) - 9;
      builder.set([x, 0, z], index % 5 === 0 ? "poppy" : index % 7 === 0 ? "fern" : "short_grass");
    }
    const centre: Point = [0, 3, 12];
    builder.view("edge", [0.5, 1.62, -8], centre);
    builder.view("edge-left", [-22, 2.5, -4], centre);
    builder.view("edge-right", [24, 2.5, -2], centre);
    builder.view("inside", [3.5, 1.62, 11.5], [-6, 3, 20]);
    builder.view("inside-up", [3.5, 1.62, 11.5], [2, 9, 14]);
    builder.view("from-behind", [0, 4, 36], centre);
    builder.view("overview", [-8, 24, -22], centre, { large: true });
    builder.view("edge-dusk", [0.5, 1.62, -8], centre, { time: 12800, tags: ["dusk"] });
    builder.view("edge-night", [0.5, 1.62, -8], centre, { time: 18000, tags: ["midnight"] });
    builder.view("edge-rain", [0.5, 1.62, -8], centre, { weather: "rain", tags: ["weather", "rain"] });
  },
};

/** A mine gallery cut into stone above ground level and roofed over: ores, rails, torches, a drip of water. */
const mine: Scene = {
  name: "underground",
  tags: ["scene", "underground", "lighting"],
  build(builder) {
    builder.fill([-16, -1, -8], [16, 8, 8], "stone");
    builder.fill([-15, 0, -1], [15, 2, 1], "air");
    builder.fill([-4, 0, -6], [-2, 2, -2], "air");
    builder.fill([5, 0, 2], [9, 3, 6], "air");
    for (const [x, y, z, ore] of [[-10, 1, 2, "coal_ore"], [-9, 2, 2, "coal_ore"], [-3, 0, -7, "iron_ore"], [-5, 1, -4, "copper_ore"], [3, 2, -2, "gold_ore"], [10, 2, 4, "diamond_ore"], [7, 4, 4, "redstone_ore"], [12, 1, -2, "lapis_ore"], [6, 0, 7, "emerald_ore"]] as const) {
      builder.set([x, y, z], ore);
    }
    builder.fill([-15, 0, 0], [15, 0, 0], "rail[shape=east_west]");
    for (const x of [-12, -4, 4, 12]) {
      builder.set([x, 2, 1], "wall_torch[facing=north]");
    }
    for (const x of [-8, 0, 8]) {
      builder.set([x, 0, -1], "oak_fence");
      builder.set([x, 1, -1], "oak_fence");
      builder.set([x, 2, -1], "oak_planks");
      builder.set([x, 2, 0], "oak_planks");
    }
    builder.set([7, 3, 5], "water[level=0]");
    builder.fill([6, -1, 3], [8, -1, 5], "gravel");
    builder.set([-3, 0, -5], "chest[facing=south,type=single]");
    builder.set([15, 0, 0], "air");
    builder.set([16, 0, 0], "air");
    builder.set([16, 1, 0], "air");
    builder.set([15, 1, 0], "air");
    builder.view("gallery-east", [-14.5, 1.62, 0.5], [15, 1.5, 0.5]);
    builder.view("gallery-west", [13.5, 1.62, 0.5], [-15, 1.5, 0.5]);
    builder.view("side-room", [-2.5, 1.62, 0.5], [-3, 1, -6]);
    builder.view("chamber", [4.5, 1.62, 0.5], [8, 2, 5]);
    builder.view("ores", [-7.5, 1.62, -0.5], [-10, 1.5, 2]);
    builder.view("to-daylight", [8.5, 1.62, 0.5], [16, 1, 0.5]);
    builder.view("entrance-outside", [24, 2.5, -5], [16, 1, 0.5]);
    builder.view("gallery-east-flat", [-14.5, 1.62, 0.5], [15, 1.5, 0.5], { smooth: false, tags: ["flat-light"] });
  },
};

/** A glass-walled tank of water with a sea bed: seen from outside, from above and from within. */
const tank: Scene = {
  name: "underwater",
  tags: ["scene", "underwater", "translucent", "fluids"],
  biome: "warm_ocean",
  build(builder) {
    builder.fill([-9, -1, -5], [9, 7, 5], "glass", "hollow");
    builder.fill([-9, -1, -5], [9, -1, 5], "sand");
    builder.fill([-8, 0, -4], [8, 6, 4], "water");
    builder.fill([-8, 7, -4], [8, 7, 4], "air");
    builder.fill([-9, 7, -5], [9, 7, 5], "air", "replace glass");
    for (const [x, z, height] of [[-6, -2, 3], [-5, 2, 4], [3, 3, 2], [6, -3, 5]] as const) {
      builder.fill([x, 0, z], [x, height - 2, z], "kelp_plant");
      builder.set([x, height - 1, z], "kelp[age=25]");
    }
    for (const [x, z, block] of [[-2, 0, "seagrass"], [0, -3, "seagrass"], [4, -1, "seagrass"], [-7, 3, "brain_coral[waterlogged=true]"], [1, 2, "fire_coral_fan[waterlogged=true]"], [7, 1, "sea_pickle[pickles=4,waterlogged=true]"]] as const) {
      builder.set([x, 0, z], block);
    }
    builder.fill([-3, 0, 2], [-2, 1, 3], "tube_coral_block");
    builder.set([5, 0, 3], "sea_lantern");
    builder.set([-4, 0, -3], "prismarine");
    builder.set([-4, 1, -3], "magma_block");
    builder.summon("cod", [2.5, 3, 0.5], 90);
    builder.summon("tropical_fish", [-3.5, 4, -1.5], 200, "Variant:65536");
    builder.view("outside-front", [0.5, 3.5, -13], [0.5, 3, 0]);
    builder.view("outside-corner", [-15, 6, -11], [0.5, 2, 0]);
    builder.view("outside-low", [0.5, 1.2, -8], [0.5, 2, 0]);
    builder.view("from-above", [0.5, 14, -3], [0.5, 0, 0.5]);
    builder.view("surface", [0.5, 8.6, -7], [0.5, 6.5, 2]);
    builder.view("inside-east", [-6.5, 3.5, 0.5], [8, 2, 0.5], { tags: ["submerged"] });
    builder.view("inside-west", [6.5, 2.5, -1.5], [-8, 2, 1.5], { tags: ["submerged"] });
    builder.view("inside-up", [0.5, 1.8, 0.5], [2, 8, 1], { tags: ["submerged"] });
    builder.view("inside-floor", [0.5, 5, 0.5], [-3, 0, 2.5], { tags: ["submerged"] });
    builder.view("inside-night", [-6.5, 3.5, 0.5], [8, 2, 0.5], { time: 18000, tags: ["submerged", "midnight"] });
    builder.view("outside-night", [0.5, 3.5, -13], [0.5, 3, 0], { time: 18000, tags: ["midnight"] });
  },
};

/** A room with windows of clear, stained and tinted glass, panes and ice, looked through both ways. */
const windows: Scene = {
  name: "through-glass",
  tags: ["scene", "translucent", "glass"],
  build(builder) {
    builder.fill([-7, 0, 0], [7, 4, 8], "bricks", "hollow");
    builder.fill([-6, 0, 1], [6, 3, 7], "air");
    builder.fill([-7, -1, 0], [7, -1, 8], "oak_planks");
    const panes: [number, string][] = [[-5, "glass"], [-3, "red_stained_glass"], [-1, "blue_stained_glass"], [1, "tinted_glass"], [3, "ice"], [5, "lime_stained_glass"]];
    for (const [x, block] of panes) {
      builder.fill([x, 1, 0], [x, 2, 0], block);
    }
    builder.fill([-7, 1, 3], [-7, 2, 5], "glass_pane[north=true,south=true]");
    builder.fill([7, 1, 3], [7, 2, 5], "white_stained_glass_pane[north=true,south=true]");
    builder.fill([-2, 4, 3], [2, 4, 5], "glass");
    builder.set([0, 0, 6], "gold_block");
    builder.set([-4, 0, 6], "redstone_block");
    builder.set([4, 0, 6], "emerald_block");
    builder.set([0, 0, 4], "torch");
    builder.summon("pig", [-3.5, 0, 4.5], 180, 'variant:"minecraft:temperate"');
    tree(builder, [0, 0, -9]);
    builder.fill([-3, -1, -6], [3, -1, -4], "water");
    builder.view("outside", [0.5, 2, -7], [0.5, 1.5, 4]);
    builder.view("outside-close", [-2.5, 1.62, -2.5], [-2, 1.5, 4]);
    builder.view("outside-oblique", [-11, 2.5, -5], [0.5, 1.5, 4]);
    builder.view("inside-out", [0.5, 1.62, 6.5], [0.5, 1.5, -9]);
    builder.view("inside-oblique", [5.5, 1.62, 6.5], [-5, 1.5, 0]);
    builder.view("inside-side", [4.5, 1.62, 4.5], [-7, 1.5, 4]);
    builder.view("skylight", [0.5, 1.2, 4.5], [0.5, 4, 4.2]);
    builder.view("over-water", [0.5, 3, -11.5], [0.5, 1, 4]);
    builder.view("inside-out-night", [0.5, 1.62, 6.5], [0.5, 1.5, -9], { time: 18000, tags: ["midnight"] });
    builder.view("outside-night", [0.5, 2, -7], [0.5, 1.5, 4], { time: 18000, tags: ["midnight"] });
    builder.view("outside-large", [0.5, 2, -7], [0.5, 1.5, 4], { large: true });
  },
};

/** Every scene of this file. */
/** Block items whose faces differ (a log's ends and bark, a furnace's front), dropped and framed, seen close and from mid distance. */
export const FACED_ITEMS = ["oak_log", "stripped_oak_log", "crimson_stem", "quartz_pillar", "hay_block", "bone_block", "furnace", "crafting_table", "carved_pumpkin", "tnt", "grass_block", "bookshelf"];

const itemBlocks: Scene = {
  name: "item-blocks",
  tags: ["entities", "objects", "items"],
  build(builder) {
    builder.fill([-14, -1, -6], [14, -1, 6], "smooth_stone");
    builder.fill([-14, 0, 3], [14, 2, 3], "oak_planks");
    FACED_ITEMS.forEach((id, index) => {
      const x = -11 + index * 2;
      builder.summonRaw("item", [x + 0.5, 0, -1.5], `{Item:{id:"minecraft:${id}",count:1},Age:-32768,PickupDelay:32767,NoGravity:1b,Motion:[0d,0d,0d]}`);
      builder.summonRaw("item_frame", [x, 1, 2], `{Facing:2b,Fixed:1b,Invulnerable:1b,Item:{id:"minecraft:${id}",count:1}}`);
    });
    // Frames lying on the floor, looking up.
    ["oak_log", "furnace", "grass_block"].forEach((id, index) => {
      builder.summonRaw("item_frame", [-2 + index * 2, 0, 0], `{Facing:1b,Fixed:1b,Invulnerable:1b,Item:{id:"minecraft:${id}",count:1}}`);
    });
    for (const [name, x] of [["left", -8], ["middle", 0], ["right", 8]] as const) {
      builder.view(`side-${name}`, [x + 0.5, 0.75, -3.4], [x + 0.5, 0.3, -1.5]);
      builder.view(`above-${name}`, [x + 0.5, 2.6, -2.3], [x + 0.5, 0.3, -1.5]);
      builder.view(`frames-${name}`, [x + 0.5, 1.62, -0.6], [x + 0.5, 1.5, 2]);
    }
    builder.view("behind-middle", [0.5, 0.9, 0.3], [0.5, 0.3, -1.5]);
    // One dropped item filling a good part of the picture, from the wall's side (no frame in sight). From
    // a block away a quarter-block item is two pixels in a hundred, fewer than a view may have wrong:
    // these are half a block from it. The `fallback` ones also pass without the game's models file,
    // where the viewer draws a block item from the block's own model (`VIEWER_MODELS=0 ... --only fallback`).
    builder.view("close-log", [-10.35, 0.45, -1.0], [-10.5, 0.28, -1.5], { tags: ["fallback", "late"] });
    builder.view("close-hay", [-2.35, 0.45, -1.0], [-2.5, 0.28, -1.5], { tags: ["fallback", "late"] });
    builder.view("close-furnace", [1.7, 0.45, -1.0], [1.5, 0.28, -1.5], { tags: ["fallback", "late"] });
    builder.view("close-grass", [9.65, 0.45, -1.0], [9.5, 0.28, -1.5], { tags: ["late"] });
    // A dropped item is turned by its spin alone, never by the entity's yaw: a carved pumpkin seen from
    // the south shows its side, from the north its face (a viewer that turned it by the yaw showed the face
    // to the south). From above: a log's end grain, a crafting table's top.
    builder.view("close-pumpkin", [5.65, 0.45, -1.0], [5.5, 0.28, -1.5], { tags: ["fallback", "late"] });
    // (not `fallback`: the frames on the wall are in sight, and without the models file they are plain boxes)
    builder.view("close-pumpkin-front", [5.35, 0.45, -2.0], [5.5, 0.28, -1.5], { tags: ["late"] });
    builder.view("close-log-above", [-10.5, 0.95, -1.2], [-10.5, 0.3, -1.5], { tags: ["fallback", "late"] });
    builder.view("close-crafting-above", [3.5, 0.95, -1.2], [3.5, 0.3, -1.5], { tags: ["fallback", "late"] });
    // Framed (the fixed display), close enough that the block in the frame fills a good part of the picture.
    builder.view("close-frame-log", [-10.4, 1.55, 2.25], [-10.5, 1.5, 2.95], { tags: ["late"] });
    builder.view("close-frame-furnace", [1.6, 1.55, 2.25], [1.5, 1.5, 2.95], { tags: ["late"] });
    builder.view("close-frame-pumpkin", [5.35, 1.6, 2.3], [5.5, 1.5, 2.95], { tags: ["late"] });
    builder.view("close-floor-frame", [0.5, 0.85, -0.25], [0.5, 0.05, 0.5], { tags: ["late"] });
    builder.view("floor-frames", [0.5, 1.8, -1], [0.5, 0, 0.5]);
    builder.view("mid", [0.5, 1.8, -8], [0.5, 0.6, 0.5]);
    builder.view("mid-oblique", [-10, 1.8, -9], [2, 0.6, 0.5]);
    // Beyond the 16 blocks at which the game stops drawing dropped items; the frames stay.
    builder.view("far", [0.5, 2.5, -20], [0.5, 0.6, 0.5]);
    builder.view("edge", [0.5, 2, -15], [0.5, 0.6, 0.5]);
  },
};

export const WORLD_SCENES: Scene[] = [...TINT_BIOMES.map(tintScene), yard, snowfall, torchRoom, cave, shade, corners, sky, ...MOB_SCENES, players, objects, village, forest, mine, tank, windows, itemBlocks, ...MOVING_SCENES, ...AMONG_SCENES];
