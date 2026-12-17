/**
 * Entities among what surrounds them: standing in water and behind coloured glass (which is drawn first, the
 * entity or the blended block?), and in a dim room with rain on its roof (is the light that of the room, does
 * the rain stay out?). Close up, so that an entity drawn wrong is more of the picture than a view may
 * have wrong.
 */
import type { Point, Scene } from "../scene.js";
import type { PlayerActor } from "./moving.js";

const LATE = ["late"];
/** A mob under water drowns in time, the ticks frozen or not. */
const SAFE = "Invulnerable:1b";

/** Who stands in the pool of `wading`: up to the waist, and up to the neck where it is deeper. */
export const WADING_PLAYERS: PlayerActor[] = [
  { name: "Wade", offset: [2.5, -1, 3.5], yaw: 180, pitch: 0 },
  { name: "Marina", offset: [5.5, -1, 3.5], yaw: 180, pitch: 0, gear: { "armor.chest": "iron_chestplate", "armor.legs": "diamond_leggings", "armor.feet": "golden_boots", "weapon.mainhand": "iron_sword" } },
  { name: "Brook", offset: [-3.5, -2, 12.5], yaw: 0, pitch: 0 },
];

/**
 * A pool seen from every side. Water is meshed by sections of 16 blocks, and whether a whole section counts as
 * nearer than an entity in it depends on the side one looks from: entities stand near each edge of theirs.
 */
export const wading: Scene = {
  name: "wading",
  tags: ["entities", "fluids", "translucent", ...LATE],
  build(builder) {
    // (white, for what is under water to stand out against)
    builder.fill([-9, -3, -1], [17, -1, 17], "white_concrete");
    builder.fill([-8, -1, 0], [14, -1, 15], "water");
    // (the deep end)
    builder.fill([-8, -2, 9], [-1, -2, 15], "water");
    builder.summon("zombie", [8.5, -1, 3.5], 180, SAFE);
    builder.summon("cow", [11.5, -1, 4.5], 150, SAFE);
    builder.summon("skeleton", [8.5, -1, 12.5], 0, SAFE);
    builder.summon("villager", [5.5, -1, 12.5], 0, SAFE);
    builder.summon("pig", [-5.5, -1, 3.5], 180, SAFE);
    builder.set([-3, -1, 3], "chest[facing=north,waterlogged=true]");
    builder.summonRaw("armor_stand", [-1.5, -1, 3.5], `{ShowArms:1b,Rotation:[180f,0f],NoGravity:1b}`);
    // A wall of coloured glass and ice on the bank, with someone behind each pane
    builder.fill([18, 0, 4], [21, 2, 4], "red_stained_glass");
    builder.fill([22, 0, 4], [25, 2, 4], "ice");
    // (a husk: a zombie would burn in the sun)
    builder.summon("husk", [20, 0, 6.5], 180, SAFE);
    builder.summon("creeper", [24, 0, 6.5], 180, SAFE);

    builder.view("players-front", [4, 1.5, 0.6], [4, -0.4, 3.5]);
    builder.view("wade", [2.5, 1.1, 1.6], [2.5, -0.3, 3.5]);
    builder.view("marina", [5.5, 1.1, 1.6], [5.5, -0.3, 3.5]);
    // Down at their legs, which fill the picture: these are what fails when water hides them
    builder.view("wade-legs", [2.5, 0.75, 2.6], [2.5, -0.75, 3.5]);
    builder.view("marina-legs", [5.5, 0.75, 2.6], [5.5, -0.75, 3.5]);
    builder.view("brook-below", [-3.5, 0.5, 13.6], [-3.5, -1.1, 12.5]);
    builder.view("mobs-front", [10, 1.5, 0.8], [10, -0.4, 4]);
    builder.view("chest-and-stand", [-2.6, 1.4, 1], [-2.6, -0.6, 3.5]);
    builder.view("back", [7, 1.5, 15.4], [7, -0.4, 12.5]);
    builder.view("deep", [-3.5, 1.4, 15], [-3.5, -0.9, 12.5]);
    builder.view("side", [15.2, 1.6, 3.6], [8.5, -0.6, 3.8]);
    builder.view("whole", [4, 7, -5], [4, -1, 7]);
    builder.view("players-night", [4, 1.5, 0.6], [4, -0.4, 3.5], { time: 18000, tags: ["midnight"] });
    builder.view("behind-glass", [22, 1.5, 1.2], [22, 1, 6.5]);
  },
};

/** Who stands in the dim room. */
export const DIM_PLAYERS: PlayerActor[] = [
  { name: "Umber", offset: [0.5, 0, 2.5], yaw: 180, pitch: 0, gear: { "armor.head": "iron_helmet", "weapon.mainhand": "diamond_sword" } },
];

/** A closed room lit by next to nothing, five blocks under the open sky, and an awning beside it. */
export const dimRoom: Scene = {
  name: "dim-room",
  tags: ["lighting", "dark", "entities", "block-entities", ...LATE],
  biome: "plains",
  build(builder) {
    builder.fill([-7, -1, -5], [8, 5, 6], "stone", "hollow");
    builder.fill([-6, 0, -4], [7, 4, 5], "air");
    builder.set([0, 4, 0], "light[level=6]");
    builder.set([-3, 0, 2], "chest[facing=north]");
    builder.set([-5, 0, 2], "blue_shulker_box[facing=up]");
    builder.summon("zombie", [2.5, 0, 2.5], 180);
    builder.summon("sheep", [5, 0, 2.5], 160, "Color:0b");
    builder.summonRaw("item", [-1.2, 0, 0.8], `{Item:{id:"minecraft:diamond_sword",count:1},Age:-32768,PickupDelay:32767,NoGravity:1b,Motion:[0d,0d,0d]}`);
    builder.summonRaw("item", [1.6, 0, 0.8], `{Item:{id:"minecraft:hay_block",count:1},Age:-32768,PickupDelay:32767,NoGravity:1b,Motion:[0d,0d,0d]}`);
    // An awning: dry under it, rain beyond
    builder.fill([14, 4, -4], [22, 4, 4], "oak_planks");
    builder.summon("cow", [18, 0, 2.5], 180);

    const eye: Point = [0.5, 1.62, -2.2];
    const target: Point = [0.5, 0.8, 2.5];
    for (const weather of ["clear", "rain"] as const) {
      const name = weather === "rain" ? "-rain" : "";
      const tags = weather === "rain" ? ["rain"] : [];
      builder.view(`room${name}`, eye, target, { weather, tags });
      builder.view(`boxes${name}`, [-4, 1.4, -0.4], [-4, 0.4, 2.5], { weather, tags });
    }
    builder.view("mobs", [3.6, 1.5, -0.4], [3.6, 0.8, 2.5]);
    builder.view("items", [0.2, 0.9, -0.6], [0.2, 0.2, 0.8]);
    builder.view("awning-rain", [18, 1.62, -3], [18, 1.6, 6], { weather: "rain", tags: ["rain"] });
    builder.view("awning-night", [18, 1.62, -1.5], [18, 1, 2.5], { time: 18000, tags: ["midnight"] });
  },
};

export const AMONG_SCENES: Scene[] = [wading, dimRoom];
