/**
 * Scenes in the nether and the end: their skies (none, and the end's box), their fog, their light (no sky
 * light, the dimension's ambient colour) and the nether's shades of faces and lights on entities. Each is
 * built inside walls of its own, so that nothing of the generated terrain around it is in view.
 */
import type { Scene } from "../scene.js";

const LATE = ["late"];

/** A chamber of netherrack with the nether's blocks, its light and its creatures. */
const nether: Scene = {
  name: "nether",
  tags: ["dimension", "nether", "lighting", ...LATE],
  dimension: "the_nether",
  biome: "nether_wastes",
  build(builder) {
    builder.fill([-22, -4, -22], [22, 18, 22], "netherrack", "hollow");
    builder.fill([-21, -3, -21], [21, 17, 21], "air");
    builder.fill([-21, -3, -21], [21, -1, 21], "netherrack");
    builder.fill([-8, -1, 2], [-3, -1, 7], "soul_sand");
    builder.fill([2, -1, 3], [7, -1, 8], "lava");
    builder.fill([-3, 14, -3], [3, 17, 3], "glowstone");
    builder.fill([-18, 0, -18], [-12, 0, -12], "crimson_nylium");
    builder.set([-15, 1, -15], "crimson_fungus");
    builder.fill([-17, 1, -13], [-17, 5, -13], "crimson_stem");
    builder.fill([-18, 6, -14], [-16, 7, -12], "nether_wart_block");
    builder.fill([10, 0, -10], [16, 3, -10], "nether_bricks");
    builder.fill([10, 4, -10], [16, 4, -10], "nether_brick_fence");
    builder.set([12, 0, -9], "magma_block");
    builder.set([14, 0, -9], "soul_campfire");
    builder.fill([-4, 0, 12], [-4, 4, 12], "obsidian");
    builder.fill([1, 0, 12], [1, 4, 12], "obsidian");
    builder.fill([-3, 0, 12], [0, 0, 12], "obsidian");
    builder.fill([-3, 4, 12], [0, 4, 12], "obsidian");
    builder.fill([-3, 1, 12], [0, 3, 12], "nether_portal[axis=x]");
    builder.set([8, 0, 10], "basalt");
    builder.set([9, 0, 10], "blackstone");
    builder.set([8, 1, 10], "lantern");
    builder.summon("piglin", [-1.5, 0, -2.5], 20, "IsImmuneToZombification:1b");
    builder.summon("strider", [4.5, 0, 5.5], 200);
    builder.summon("hoglin", [-6.5, 0, -6.5], 60, "IsImmuneToZombification:1b");
    builder.view("wide", [-18, 6, 18], [4, 1, -2]);
    builder.view("lava", [0.5, 3, -6], [4, 0, 5]);
    builder.view("creatures", [-1, 2.2, -8], [-2, 1, 0]);
    builder.view("up", [0, 2, 0], [0.5, 16, 0.5]);
    builder.view("far-wall", [18, 3, 18], [-20, 4, -20]);
    builder.view("crimson", [-8, 3, -6], [-15, 2, -14]);
    builder.view("wide-large", [-18, 6, 18], [4, 1, -2], { large: true });
  },
};

/** A platform of end stone over the void, with the end's blocks and creatures, its sky all round. */
const end: Scene = {
  name: "end",
  tags: ["dimension", "end", "sky", ...LATE],
  dimension: "the_end",
  biome: "small_end_islands",
  build(builder) {
    // (the void around it: nothing of the generated islands within reach of the views)
    builder.fill([-30, -20, -30], [30, 40, 30], "air");
    builder.fill([-10, -3, -10], [10, -1, 10], "end_stone");
    builder.fill([-2, 0, 4], [2, 8, 6], "obsidian");
    builder.fill([5, 0, -6], [8, 0, -3], "purpur_block");
    builder.fill([5, 1, -6], [5, 3, -6], "purpur_pillar");
    builder.set([6, 1, -6], "purpur_stairs[facing=west]");
    builder.set([-6, 0, -6], "end_rod[facing=up]");
    builder.set([6, 0, 6], "end_rod[facing=up]");
    builder.set([-5, 0, 3], "chorus_plant[down=true,up=true]");
    builder.set([-5, 1, 3], "chorus_flower");
    builder.set([0, 9, 5], "dragon_egg");
    builder.fill([-9, 0, -2], [-8, 1, -1], "end_stone_bricks");
    builder.summon("enderman", [-3.5, 0, -2.5], 30);
    builder.summon("shulker", [3.5, 0, 0.5], 0);
    builder.view("platform", [-12, 6, -14], [0, 1, 2]);
    builder.view("edge", [9, 2, -12], [-2, 0, 4]);
    builder.view("void", [0, 4, -9], [0, -30, -20]);
    builder.view("up", [0, 1.8, -4], [0.5, 30, 2]);
    builder.view("creatures", [-1, 2, -8], [0, 1, 0]);
    builder.view("platform-large", [-12, 6, -14], [0, 1, 2], { large: true });
  },
};

export const DIMENSION_SCENES: Scene[] = [nether, end];
