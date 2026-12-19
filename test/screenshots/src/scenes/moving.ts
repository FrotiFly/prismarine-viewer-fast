/**
 * Scenes about what entities wear, hold and do, and blocks that move. Nothing moves in them: a view's
 * `hold` names the moment of every animation at which both renderers are held (client/ Hold.java, the
 * viewer's Entities.hold and BlockEntities.hold).
 */
import type { Hold } from "../manifest.js";
import type { Point, Scene, SceneBuilder } from "../scene.js";

/** A player of a scene: where they stand, and what is done to and by them once they have joined. */
export interface PlayerActor {
  name: string;
  offset: Point;
  yaw: number;
  pitch: number;
  /** What they are given: `item replace entity <name> <slot> with <item>` for each. */
  gear?: Record<string, string>;
  sneak?: boolean;
  /** The hand they use their item with, from when they have it to the end. */
  use?: "main" | "off";
}

const LATE = ["late"];

/** The four views of a row of things along x, held at a moment. */
function around(builder: SceneBuilder, name: string, half: number, hold: Hold | undefined, height = 1): void {
  const centre: Point = [0.5, height, 0.5];
  const options = hold === undefined ? {} : { hold };
  builder.view(`${name}-front`, [0.5, height + 0.8, -half * 0.75 - 1.4], centre, options);
  builder.view(`${name}-behind`, [0.5, height + 1.2, half * 0.75 + 2.4], centre, options);
}

/** Armour of several materials, dyed and trimmed, and everything a hand or a head can have. */
export const WARDROBE_PLAYERS: PlayerActor[] = [
  { name: "Ena", offset: [-6.5, 0, 0.5], yaw: 180, pitch: 0, gear: { "armor.head": "iron_helmet", "armor.chest": "iron_chestplate", "armor.legs": "iron_leggings", "armor.feet": "iron_boots", "weapon.mainhand": "diamond_sword", "weapon.offhand": "shield" } },
  { name: "Finn", offset: [-4.5, 0, 0.5], yaw: 160, pitch: 12, gear: { "armor.head": "leather_helmet[dyed_color=3361970]", "armor.chest": "leather_chestplate[dyed_color=11546150]", "armor.legs": "leather_leggings", "armor.feet": "leather_boots[dyed_color=16383998]", "weapon.mainhand": "bow", "weapon.offhand": "arrow" }, use: "main" },
  { name: "Gus", offset: [-2.5, 0, 0.5], yaw: 180, pitch: -10, gear: { "armor.head": "netherite_helmet", "armor.chest": 'netherite_chestplate[trim={material:"minecraft:gold",pattern:"minecraft:rib"}]', "armor.legs": 'netherite_leggings[trim={material:"minecraft:netherite",pattern:"minecraft:coast"}]', "armor.feet": "netherite_boots", "weapon.mainhand": 'crossbow[charged_projectiles=[{id:"minecraft:arrow",count:1}]]' } },
  { name: "Hana", offset: [-0.5, 0, 0.5], yaw: 200, pitch: 0, sneak: true, gear: { "armor.head": "turtle_helmet", "armor.chest": "diamond_chestplate", "armor.legs": "diamond_leggings", "armor.feet": "golden_boots", "weapon.mainhand": "trident", "weapon.offhand": "torch" } },
  { name: "Ivo", offset: [1.5, 0, 0.5], yaw: 180, pitch: 5, gear: { "armor.chest": "chainmail_chestplate", "armor.legs": "chainmail_leggings", "weapon.mainhand": "iron_axe", "weapon.offhand": "shield" }, use: "off" },
  { name: "Jun", offset: [3.5, 0, 0.5], yaw: 150, pitch: 0, gear: { "armor.head": "carved_pumpkin", "armor.chest": "elytra", "weapon.mainhand": "grass_block", "weapon.offhand": "diamond_pickaxe" } },
  { name: "Kit", offset: [5.5, 0, 0.5], yaw: 180, pitch: 0, gear: { "armor.head": "skeleton_skull", "armor.feet": "copper_boots", "weapon.mainhand": "iron_spear", "weapon.offhand": "potion" } },
  { name: "Lea", offset: [7.5, 0, 0.5], yaw: 215, pitch: 20 },
];

export const wardrobe: Scene = {
  name: "wardrobe",
  tags: ["entities", "worn", ...LATE],
  build(builder) {
    builder.fill([-10, -1, -8], [11, -1, 9], "smooth_stone");
    around(builder, "still", 8, undefined);
    for (const [index, player] of WARDROBE_PLAYERS.entries()) {
      const [x] = player.offset;
      builder.view(`near-${index + 1}`, [x - 0.4, 1.7, -2.1], [x, 1, 0.5]);
      builder.view(`side-${index + 1}`, [x + 1.6, 1.9, 2.3], [x, 1, 0.5]);
    }
    // The swing of either arm, at moments through it, on bare hands, swords, a bow, a spear
    for (const attack of [0.15, 0.4, 0.8]) {
      around(builder, `swing-${attack * 100}`, 8, { attack });
    }
    around(builder, "swing-left", 8, { attack: 0.3, attackArm: "left" });
    around(builder, "hurt", 8, { hurt: true });
    around(builder, "dying", 8, { death: 8 });
    for (const age of [18, 40]) {
      builder.view(`idle-${age}`, [7.1, 1.7, -2.1], [7.5, 1, 0.5], { hold: { age } });
      builder.view(`idle-${age}-left`, [-6.9, 1.7, -2.1], [-6.5, 1, 0.5], { hold: { age } });
    }
    around(builder, "walk", 8, { walk: [2.2, 0.9] });
    builder.view("hurt-night", [0.5, 1.8, -7.4], [0.5, 1, 0.5], { hold: { hurt: true, attack: 0.5 }, time: 18000 });
  },
};

const gear = (slots: Record<string, string>): string => `equipment:{${Object.entries(slots).map(([slot, item]) => `${slot}:{id:"minecraft:${item}",count:1}`).join(",")}}`;
const suit = (material: string): Record<string, string> => ({ head: `${material}_helmet`, chest: `${material}_chestplate`, legs: `${material}_leggings`, feet: `${material}_boots` });

/** Mobs dressed and armed, each kind of arm and of armour model. */
export const armedMobs: Scene = {
  name: "armed-mobs",
  tags: ["entities", "worn", "mobs", ...LATE],
  build(builder) {
    builder.fill([-13, -1, -8], [14, -1, 10], "smooth_stone");
    const row: [string, string][] = [
      ["zombie", gear({ ...suit("iron"), mainhand: "iron_sword", offhand: "shield" })],
      ["zombie", `IsBaby:1b,${gear({ ...suit("golden"), mainhand: "iron_shovel" })}`],
      ["skeleton", gear({ mainhand: "bow", head: "leather_helmet" })],
      ["wither_skeleton", gear({ ...suit("chainmail"), mainhand: "stone_sword" })],
      ["piglin", `IsImmuneToZombification:1b,${gear({ ...suit("golden"), mainhand: "golden_sword" })}`],
      ["pillager", gear({ mainhand: "crossbow" })],
      ["drowned", gear({ mainhand: "trident", offhand: "nautilus_shell" })],
      ["zombified_piglin", gear({ mainhand: "golden_axe", head: "diamond_helmet" })],
      ["husk", `LeftHanded:1b,${gear({ mainhand: "diamond_sword", head: "creeper_head" })}`],
      ["fox", gear({ mainhand: "sweet_berries" })],
      ["vex", gear({ mainhand: "iron_sword" })],
    ];
    row.forEach(([type, nbt], index) => {
      builder.summon(type, [-11.5 + index * 2.2, 0, 0.5], 170 + (index % 3) * 12, nbt);
    });
    builder.summonRaw("armor_stand", [12.5, 0, 0.5], `{Rotation:[189.84375f,0f],NoGravity:1b,ShowArms:1b,Pose:{RightArm:[-70f,20f,0f]},${gear({ ...suit("diamond"), mainhand: "diamond_axe", offhand: "lantern" })}}`);
    around(builder, "still", 10, undefined);
    for (let index = 0; index < 4; index++) {
      const x = -9.5 + index * 6.4;
      builder.view(`near-${index + 1}`, [x, 1.7, -2.6], [x, 0.9, 0.5]);
      builder.view(`near-swing-${index + 1}`, [x, 1.7, -2.6], [x, 0.9, 0.5], { hold: { attack: 0.35 } });
    }
    around(builder, "hurt", 10, { hurt: true });
    around(builder, "walk", 10, { walk: [1.4, 1], age: 25 });
  },
};

/** Chests of every kind and shulker boxes, bells, pots and an enchanting table. */
export const movingBlocks: Scene = {
  name: "moving-blocks",
  tags: ["block-entities", "moving", ...LATE],
  build(builder) {
    builder.fill([-9, -1, -6], [10, -1, 9], "smooth_stone");
    ["chest[facing=north]", "trapped_chest[facing=west]", "ender_chest[facing=north]", "copper_chest[facing=east]"].forEach((block, index) => {
      builder.set([-8 + index * 2, 0, 0], block);
    });
    builder.set([0, 0, 0], "chest[facing=north,type=right]");
    builder.set([1, 0, 0], "chest[facing=north,type=left]");
    builder.set([3, 0, 0], "shulker_box[facing=up]");
    builder.set([5, 1, 0], "red_shulker_box[facing=north]");
    builder.set([7, 1, 0], "blue_shulker_box[facing=down]");
    builder.set([9, 0, 0], "purple_shulker_box[facing=east]");
    builder.set([-7, 0, 4], "bell[attachment=floor,facing=north]");
    builder.set([-4, 0, 4], "bell[attachment=floor,facing=east]");
    builder.set([-1, 0, 4], "decorated_pot[facing=north]");
    builder.set([1, 0, 4], "decorated_pot[facing=west]");
    builder.set([4, 0, 4], "enchanting_table");
    const lids: Point = [0.5, 0.6, 0.5];
    const chests: Point = [-4.5, 0.6, 0.5];
    const boxes: Point = [6, 0.8, 0.5];
    const back: Point = [-1, 0.6, 4.5];
    builder.view("shut", [0.5, 3, -6], lids);
    for (const lid of [0.2, 0.6, 1]) {
      builder.view(`chests-${lid * 100}`, [-4, 2.2, -2.8], chests, { hold: { lid } });
      builder.view(`boxes-${lid * 100}`, [5.5, 2.2, -3], boxes, { hold: { lid } });
    }
    builder.view("open-above", [0.5, 5.5, -2], lids, { hold: { lid: 1 } });
    for (const [name, bell] of [["north", [4, "north"]], ["west", [7, "west"]], ["late", [22, "south"]]] as const) {
      builder.view(`bell-${name}`, [-5.2, 1.5, 7], [-5, 0.6, 4.5], { hold: { bell: [bell[0], bell[1]] } });
    }
    for (const pot of [0.15, 0.5]) {
      builder.view(`pot-${pot * 100}`, [0.4, 1.7, 7], [0.5, 0.6, 4.5], { hold: { pot } });
    }
    for (const [name, book] of [["open", [30, 0.1, 1, 0.8]], ["flip", [55, 1.45, 0.9, -1.9]], ["half", [10, 0, 0.4, 2.6]]] as const) {
      builder.view(`book-${name}`, [5.2, 1.9, 6.3], [4.5, 0.9, 4.5], { hold: { book: [...book] } });
    }
    builder.view("back", [-1, 2.6, 9], back);
  },
};

/** The players of the `name-tags` scene. */
export const NAMED_PLAYERS: PlayerActor[] = [
  { name: "Mia", offset: [-4.5, 0, 0.5], yaw: 180, pitch: 0 },
  { name: "Ned_the_2nd", offset: [-1.5, 0, 0.5], yaw: 180, pitch: 0, sneak: true },
  { name: "Oda", offset: [1.5, 0, 0.5], yaw: 180, pitch: 0 },
  { name: "Pia", offset: [4.5, 0, 3.5], yaw: 180, pitch: 0 },
];

export const nameTags: Scene = {
  name: "name-tags",
  tags: ["entities", "names", ...LATE],
  build(builder) {
    builder.fill([-9, -1, -12], [10, -1, 8], "smooth_stone");
    // (in front of Pia: her name shows through it, faintly)
    builder.fill([3, 0, 1], [6, 3, 1], "stone_bricks");
    builder.raw("team add reds");
    builder.raw("team modify reds color red");
    builder.raw('team modify reds prefix {text:"[Red] ",color:"gray"}');
    builder.raw("team join reds Oda");
    const named = (name: string): string => `CustomName:${name},CustomNameVisible:1b`;
    builder.summon("cow", [-7, 0, 2], 180, named('{text:"Bessie",color:"gold"}'));
    builder.summon("husk", [8, 0, 1.5], 180, `IsBaby:1b,${named('[{text:"Små ",bold:true},{text:"Ünder",italic:true,color:"aqua"},{text:" x2",underlined:true}]')}`);
    const centre: Point = [0.5, 1.6, 0.5];
    const hold = { names: true };
    builder.view("front", [0.5, 1.8, -6], centre, { hold });
    builder.view("behind", [0.5, 2.4, 7.5], centre, { hold });
    builder.view("near", [-3, 1.9, -2.6], [-3, 2, 0.5], { hold });
    builder.view("team", [1.4, 1.9, -1.8], [1.5, 2, 0.5], { hold });
    builder.view("styled", [8, 1.6, -0.6], [8, 1.2, 1.5], { hold });
    builder.view("wall", [4.5, 1.7, -2], [4.5, 1.9, 3.5], { hold });
    builder.view("oblique", [-8.5, 4.2, -5], centre, { hold });
    builder.view("night", [0.5, 1.8, -6], centre, { hold, time: 18000 });
    builder.view("hidden", [0.5, 1.8, -6], centre);
  },
};

/** (appended to the scenes: a scene's place in the list is its place in the world) */
export const MOVING_SCENES: Scene[] = [wardrobe, armedMobs, movingBlocks, nameTags];
