/**
 * Scenes about whether and how things are seen: invisible creatures, whose bodies a spectator's camera (the
 * tests' camera) sees through while what they wear and their eyes are drawn as ever.
 */
import type { Scene } from "../scene.js";

const LATE = ["late"];
const invisibleForever = 'active_effects:[{id:"minecraft:invisibility",duration:-1,show_particles:0b}]';

/** An armour stand set invisible, dressed and holding a sword, and creatures under invisibility. */
const invisible: Scene = {
  name: "invisible",
  tags: ["entities", "invisible", ...LATE],
  build(builder) {
    builder.fill([-8, -1, -6], [8, -1, 8], "smooth_stone");
    builder.summonRaw("armor_stand", [-4.5, 0, 0.5], '{Invisible:1b,NoGravity:1b,ShowArms:1b,Rotation:[180f,0f],equipment:{head:{id:"minecraft:iron_helmet",count:1},chest:{id:"minecraft:iron_chestplate",count:1},legs:{id:"minecraft:iron_leggings",count:1},feet:{id:"minecraft:iron_boots",count:1},mainhand:{id:"minecraft:iron_sword",count:1}}}');
    builder.summon("zombie", [-1.5, 0, 0.5], 180, `${invisibleForever},equipment:{head:{id:"minecraft:golden_helmet",count:1}}`);
    builder.summon("spider", [1.5, 0, 0.5], 180, invisibleForever);
    builder.summon("sheep", [4.5, 0, 0.5], 180, `${invisibleForever},Color:14b`);
    builder.summon("cow", [6.5, 0, 3.5], 200, "");
    builder.view("front", [0.5, 2.2, -6], [0.5, 1, 0.5]);
    builder.view("near-stand", [-4.5, 1.6, -2.6], [-4.5, 1, 0.5]);
    builder.view("near-spider", [1.5, 1.4, -2.2], [1.5, 0.5, 0.5]);
    builder.view("behind", [0.5, 2.6, 6], [0.5, 1, 0.5]);
  },
};

/** Things on fire (HasVisualFire: they show it without burning): flames as tall and wide as each. */
const burning: Scene = {
  name: "burning",
  tags: ["entities", "burning", ...LATE],
  build(builder) {
    builder.fill([-8, -1, -6], [8, -1, 8], "smooth_stone");
    builder.summon("zombie", [-4.5, 0, 0.5], 180, "HasVisualFire:1b");
    builder.summon("pig", [-1.5, 0, 0.5], 200, "HasVisualFire:1b");
    builder.summon("spider", [2, 0, 0.5], 160, "HasVisualFire:1b");
    builder.summonRaw("armor_stand", [5.5, 0, 0.5], "{HasVisualFire:1b,NoGravity:1b,Rotation:[180f,0f]}");
    builder.summonRaw("oak_boat", [0.5, 0, 4.5], "{HasVisualFire:1b,NoGravity:1b,Rotation:[30f,0f]}");
    // (a tick for the server to set them on fire, which it does only as they tick)
    builder.view("front", [0.5, 2, -6], [0.5, 1, 0.5], { tick: 1 });
    builder.view("near-zombie", [-4.5, 1.6, -2.4], [-4.5, 1, 0.5], { tick: 1 });
    builder.view("side", [7, 2.2, -3], [-1, 0.8, 1.5], { tick: 1 });
    builder.view("dusk", [0.5, 2, -6], [0.5, 1, 0.5], { time: 13000, tick: 1 });
  },
};

/** Glowing creatures (a spectral arrow's mark): outlined in white, through what stands in the way. */
const glowing: Scene = {
  name: "glowing",
  tags: ["entities", "glowing", ...LATE],
  build(builder) {
    builder.fill([-8, -1, -6], [8, -1, 8], "smooth_stone");
    builder.fill([-3, 0, -1], [0, 2, -1], "stone_bricks");
    builder.summon("zombie", [-5.5, 0, 0.5], 180, "Glowing:1b");
    builder.summon("pig", [-1.5, 0, 0.5], 200, "Glowing:1b");
    builder.summon("skeleton", [2.5, 0, 0.5], 160, `Glowing:1b,${invisibleForever}`);
    builder.summonRaw("armor_stand", [5.5, 0, 0.5], '{Glowing:1b,NoGravity:1b,Rotation:[180f,0f],equipment:{head:{id:"minecraft:iron_helmet",count:1},chest:{id:"minecraft:iron_chestplate",count:1}}}');
    builder.summon("cow", [0.5, 0, 4.5], 30, "");
    // (one on a team: outlined in the team's colour)
    builder.summon("husk", [-5.5, 0, 4.5], 160, 'Glowing:1b,Tags:["glowred"]');
    builder.raw("team add glowred");
    builder.raw("team modify glowred color red");
    builder.raw("team join glowred @e[tag=glowred]");
    builder.view("front", [0.5, 2, -6], [0.5, 1, 0.5]);
    builder.view("team", [-3.5, 2, 0.5], [-5.5, 1, 4.5]);
    builder.view("near-wall", [-1.5, 1.6, -4.2], [-1.5, 1, 0.5]);
    builder.view("behind", [0.5, 2.4, 7], [0.5, 1, 0.5]);
    builder.view("night", [0.5, 2, -6], [0.5, 1, 0.5], { time: 18000 });
  },
};

/** The camera in lava and in powder snow: their own fog, near, and no sky (to a spectator, out to half its sight). */
const inside: Scene = {
  name: "inside",
  tags: ["fog", "fluids", ...LATE],
  build(builder) {
    builder.fill([-12, -1, -6], [12, -1, 8], "smooth_stone");
    // (a pool walled in stone above the ground: the scene world's ground is near the bottom of the world)
    builder.fill([-5, 0, -5], [5, 5, 5], "stone");
    builder.fill([-4, 0, -4], [4, 5, 4], "lava");
    builder.fill([2, 0, 2], [3, 1, 3], "gold_block");
    builder.fill([6, 0, -1], [8, 3, 1], "powder_snow");
    builder.fill([-8, 0, 3], [-6, 4, 5], "oak_log");
    builder.fill([10, 0, 4], [11, 3, 5], "bricks");
    builder.view("lava", [-2.5, 2.5, -2.5], [3, 1, 3]);
    builder.view("lava-up", [0.5, 4.4, 0.5], [0.5, 20, 1]);
    builder.view("powder-snow", [7.5, 1.6, 0.5], [12, 1.5, 4]);
    builder.view("powder-snow-back", [7.5, 1.6, 0.5], [-8, 1, 4]);
  },
};

/** Leads: creatures tied to fence posts and one led by another (a lead is restored from its save as its creature ticks). */
const leads: Scene = {
  name: "leads",
  tags: ["entities", "leads", ...LATE],
  build(builder) {
    builder.fill([-8, -1, -6], [8, -1, 8], "smooth_stone");
    builder.set([0, 0, 0], "oak_fence");
    builder.set([-4, 0, 3], "oak_fence");
    const post = (point: [number, number, number]): string => `leash:[I;${builder.at(point).join(",")}]`;
    builder.summon("cow", [2.5, 0, 2.5], 200, `UUID:[I;1,2,3,4],${post([0, 0, 0])}`);
    // (tied, not riding: it stands)
    builder.summon("villager", [-6.5, 0, 1.5], 120, post([-4, 0, 3]));
    builder.summon("wolf", [4.5, 0, 5.5], 160, "leash:{UUID:[I;1,2,3,4]}");
    builder.view("front", [0.5, 2.4, -5], [0.5, 0.8, 2], { tick: 1 });
    builder.view("post", [1.5, 1.8, -2.5], [1, 0.8, 1], { tick: 1 });
    builder.view("side", [7, 2.2, 0], [-2, 0.8, 3], { tick: 1 });
    builder.view("dusk", [0.5, 2.4, -5], [0.5, 0.8, 2], { time: 13000, tick: 1 });
  },
};

/** Creatures riding others and in vehicles: where each sits, and how. */
const riding: Scene = {
  name: "riding",
  tags: ["entities", "riding", ...LATE],
  build(builder) {
    builder.fill([-10, -1, -6], [10, -1, 8], "smooth_stone");
    const rider = (id: string, nbt = ""): string => `Passengers:[{id:"minecraft:${id}",NoAI:1b,Silent:1b,PersistenceRequired:1b,NoGravity:1b${nbt === "" ? "" : `,${nbt}`}}]`;
    // (the undead in helmets: as the world ticks they would catch fire in the sun, or not, by chance)
    const helmet = 'equipment:{head:{id:"minecraft:iron_helmet",count:1}}';
    builder.summon("spider", [-6.5, 0, 0.5], 170, rider("skeleton", helmet));
    // (a baby on a cow, not a chicken: one without gravity counts as in the air, and flaps as it ticks)
    builder.summon("cow", [-3, 0, 0.5], 190, rider("zombie", `IsBaby:1b,${helmet}`));
    builder.summon("pig", [0.5, 0, 0.5], 160, `${rider("zombie", helmet)},equipment:{saddle:{id:"minecraft:saddle",count:1}}`);
    builder.summonRaw("oak_boat", [4, 0, 0.5], `{NoGravity:1b,Rotation:[200f,0f],${rider("villager")}}`);
    builder.summonRaw("minecart", [7.5, 0, 0.5], `{NoGravity:1b,Rotation:[90f,0f],${rider("husk")}}`);
    // (a tick for riders to be set on their seats, which the server and the client do only as they tick)
    builder.view("front", [0.5, 2.4, -6], [0.5, 0.8, 0.5], { tick: 1 });
    builder.view("near-left", [-4.5, 1.8, -3], [-4.5, 0.8, 0.5], { tick: 1 });
    builder.view("near-right", [5.5, 1.8, -3], [5.5, 0.6, 0.5], { tick: 1 });
    builder.view("behind", [0.5, 2.6, 7], [0.5, 0.8, 0.5], { tick: 1 });
  },
};

/** What animals wear on their bodies: horse armour plain and dyed, wolf armour dyed, a carpet, a harness. */
const dressedAnimals: Scene = {
  name: "dressed-animals",
  tags: ["entities", "worn", "mobs", ...LATE],
  build(builder) {
    builder.fill([-12, -1, -6], [12, -1, 10], "smooth_stone");
    const body = (item: string, dye?: number): string => `equipment:{body:{id:"minecraft:${item}",${dye === undefined ? "" : `components:{"minecraft:dyed_color":${dye}},`}count:1}}`;
    builder.summon("horse", [-8, 0, 0.5], 160, `Variant:1,${body("iron_horse_armor")}`);
    builder.summon("horse", [-4.5, 0, 0.5], 200, `Variant:0,${body("leather_horse_armor", 3361970)}`);
    builder.summon("wolf", [-1, 0, 0.5], 150, `Owner:[I;1,2,3,4],${body("wolf_armor", 11546150)}`);
    builder.summon("llama", [2, 0, 0.5], 190, `Variant:2,${body("red_carpet")}`);
    builder.summon("happy_ghast", [7.5, 0, 3.5], 170, body("blue_harness"));
    builder.view("front", [-1, 2.6, -8], [0, 1.2, 1]);
    builder.view("near-horses", [-6, 2, -3.5], [-6, 1.2, 0.5]);
    builder.view("near-wolf", [0, 1.4, -2.8], [-0.5, 0.5, 0.5]);
    builder.view("ghast", [2, 4, -6], [7.5, 2.5, 3.5]);
  },
};

/** Pets: tamed, standing and told to sit. */
const pets: Scene = {
  name: "pets",
  tags: ["entities", "mobs", ...LATE],
  build(builder) {
    builder.fill([-8, -1, -6], [8, -1, 8], "smooth_stone");
    const owned = "Owner:[I;1,2,3,4]";
    builder.summon("wolf", [-4.5, 0, 0.5], 170, `${owned},Sitting:1b,CollarColor:11b`);
    builder.summon("wolf", [-2, 0, 0.5], 200, `${owned},variant:"minecraft:ashen"`);
    // (a pig whose variant comes after "saddled" in the file's order)
    builder.summon("pig", [-1, 0, 3.5], 150, 'variant:"minecraft:warm"');
    builder.summon("cat", [0.5, 0, 0.5], 160, `${owned},Sitting:1b,variant:"minecraft:tabby"`);
    builder.summon("cat", [3, 0, 0.5], 190, `${owned},variant:"minecraft:tabby"`);
    builder.summon("parrot", [5.5, 0, 0.5], 180, `${owned},Sitting:1b,Variant:0`);
    builder.view("front", [0.5, 1.8, -5], [0.5, 0.4, 0.5]);
    builder.view("near-wolves", [-3.2, 1.2, -2.2], [-3.2, 0.4, 0.5]);
    builder.view("near-cats", [1.8, 1, -2], [1.8, 0.3, 0.5]);
  },
};

/** Signs that say something: standing, on a wall, hanging; dyed, glowing (in colour and in black), styled, cut short, and on the back. */
const signs: Scene = {
  name: "signs",
  tags: ["block-entities", "signs", ...LATE],
  build(builder) {
    builder.fill([-10, -1, -6], [10, -1, 6], "smooth_stone");
    const side = (messages: string[], extra = ""): string => `{messages:[${messages.join(",")}]${extra}}`;
    const plain = (...lines: string[]): string[] => lines.map((line) => JSON.stringify(line));
    builder.set([-6, 0, 0], `oak_sign[rotation=8]{front_text:${side(plain("Hello", "world!", "", "four"))}}`);
    builder.set([-4, 0, 0], `spruce_sign[rotation=8]{front_text:${side(plain("Glowing", "red", "", ""), ',color:"red",has_glowing_text:1b')}}`);
    builder.set([-2, 0, 0], `birch_wall_sign[facing=north]{front_text:${side(plain("Black", "and", "glowing", ""), ",has_glowing_text:1b")}}`);
    builder.set([-2, 0, 1], "stone");
    builder.set([0, 1, 0], `oak_hanging_sign[rotation=8,attached=false]{front_text:${side(plain("Hanging", "", "blue", ""), ',color:"blue"')}}`);
    builder.set([0, 2, 0], "oak_planks");
    builder.set([2, 0, 0], `dark_oak_sign[rotation=8]{front_text:${side(['{text:"Bold",bold:1b}', '{text:"Gold, slanted",italic:1b,color:"gold"}', '{text:"A line far too long to fit"}', '{text:"under",underlined:1b,color:"dark_green"}'])}}`);
    builder.set([4, 0, 0], `acacia_sign[rotation=0]{front_text:${side(plain("Front", "", "", ""))},back_text:${side(plain("", "The back", "", ""), ',color:"white"')}}`);
    builder.set([6, 0, 0], `cherry_sign[rotation=10]{front_text:${side(plain("Turned", "a little", "", ""), ',color:"lime",has_glowing_text:1b')}}`);
    builder.view("front", [0, 1.5, -6], [0, 0.8, 0.5]);
    builder.view("near-glowing", [-3, 1.2, -2.2], [-3, 0.8, 0.5]);
    builder.view("near-styled", [2.5, 1.2, -2.0], [2.5, 0.8, 0.5]);
    builder.view("near-hanging", [0.5, 1.6, -1.8], [0.5, 1.2, 0.5]);
    builder.view("near-back", [4.5, 1.2, -2.0], [4.5, 0.8, 0.5]);
    // (past 16 blocks the outline round glowing text in colour is gone; round black text it stays)
    builder.view("far", [-3, 2.4, -19], [-3, 0.8, 0.5]);
    builder.view("night", [-1, 1.4, -4], [-1, 0.8, 0.5], { time: 18000 });
  },
};

/** Banners with patterns: standing, on a wall, turned, in many layers. */
const banners: Scene = {
  name: "banners",
  tags: ["block-entities", "banners", ...LATE],
  build(builder) {
    builder.fill([-8, -1, -6], [8, -1, 6], "smooth_stone");
    const patterns = (...layers: [string, string][]): string => `{patterns:[${layers.map(([pattern, color]) => `{pattern:"minecraft:${pattern}",color:"${color}"}`).join(",")}]}`;
    builder.set([-4, 0, 0], `white_banner[rotation=8]${patterns(["stripe_top", "red"], ["creeper", "black"])}`);
    builder.set([-2, 0, 0], `black_banner[rotation=8]${patterns(["gradient", "white"], ["border", "yellow"], ["flower", "red"])}`);
    builder.set([0, 1, 0], `blue_wall_banner[facing=north]${patterns(["cross", "white"], ["circle", "red"])}`);
    builder.fill([0, 0, 1], [0, 2, 1], "stone");
    builder.set([2, 0, 0], `red_banner[rotation=6]${patterns(["half_horizontal", "yellow"], ["skull", "black"], ["bricks", "gray"])}`);
    builder.set([4, 0, 0], `lime_banner[rotation=8]${patterns(["rhombus", "purple"], ["triangles_bottom", "cyan"], ["triangles_top", "cyan"], ["mojang", "white"], ["globe", "orange"], ["piglin", "pink"])}`);
    builder.view("front", [0, 1.6, -6], [0, 1, 0.5]);
    builder.view("near", [-3, 1.4, -2.6], [-3, 1.2, 0.5]);
    builder.view("near-right", [3, 1.4, -2.6], [3, 1.2, 0.5]);
    builder.view("behind", [-1, 1.6, 5], [-1, 1, 0]);
    builder.view("night", [0, 1.6, -5], [0, 1, 0.5], { time: 18000 });
  },
};

/** Enchanted armour, wings and what is held: glinting, glinting by nature or made to unenchanted, and enchanted but told not to. */
const enchanted: Scene = {
  name: "enchanted",
  tags: ["entities", "worn", "glint", ...LATE],
  build(builder) {
    builder.fill([-8, -1, -6], [8, -1, 8], "smooth_stone");
    const item = (id: string, components = ""): string => `{id:"minecraft:${id}",count:1${components === "" ? "" : `,components:{${components}}`}}`;
    const enchantedWith = '"minecraft:enchantments":{"minecraft:protection":2}';
    const stand = "ShowArms:1b,NoBasePlate:1b";
    builder.summon("armor_stand", [-3.5, 0, 0.5], 180, `${stand},equipment:{head:${item("diamond_helmet", enchantedWith)},chest:${item("diamond_chestplate", enchantedWith)},legs:${item("diamond_leggings", enchantedWith)},feet:${item("diamond_boots", enchantedWith)}}`);
    builder.summon("armor_stand", [-1, 0, 0.5], 180, `${stand},equipment:{head:${item("leather_helmet", `${enchantedWith},"minecraft:dyed_color":3361970`)},chest:${item("elytra", enchantedWith)},feet:${item("iron_boots", '"minecraft:enchantment_glint_override":true')},offhand:${item("enchanted_book")}}`);
    builder.summon("zombie", [1.5, 0, 0.5], 180, `NoAI:1b,PersistenceRequired:1b,Silent:1b,equipment:{mainhand:${item("diamond_sword", '"minecraft:enchantments":{"minecraft:sharpness":3}')},head:${item("golden_helmet", `${enchantedWith},"minecraft:enchantment_glint_override":false`)},chest:${item("iron_chestplate", enchantedWith)},legs:${item("chainmail_leggings", enchantedWith)}}`);
    builder.summon("armor_stand", [4, 0, 0.5], 150, `${stand},equipment:{head:${item("turtle_helmet", enchantedWith)},chest:${item("netherite_chestplate", `${enchantedWith},"minecraft:trim":{material:"minecraft:gold",pattern:"minecraft:sentry"}`)}}`);
    // (an elytra's wings open to their rest over its wearer's first ticks, ElytraAnimationState: let them)
    const settled = { tick: 20 };
    builder.view("front", [0.2, 1.6, -4.5], [0.2, 1, 0.5], settled);
    builder.view("near", [-2.2, 1.4, -1.8], [-2.2, 1.1, 0.5], settled);
    builder.view("behind", [-0.5, 1.8, 4], [-0.5, 1, 0.5], settled);
    builder.view("near-held", [1.2, 1.3, -1.4], [1.2, 1.1, 0.5], settled);
    builder.view("night", [0.2, 1.6, -4.5], [0.2, 1, 0.5], { time: 18000, ...settled });
  },
};

/** Enchanted things dropped, in frames and held: sprites, a block made to glint, a shield, a trident; and one that glints by nature. */
const enchantedItems: Scene = {
  name: "enchanted-items",
  tags: ["entities", "objects", "glint", ...LATE],
  build(builder) {
    builder.fill([-6, -1, -4], [6, -1, 4], "smooth_stone");
    builder.fill([-6, 0, 3], [6, 2, 3], "oak_planks");
    const enchanted = 'components:{"minecraft:enchantments":{"minecraft:efficiency":1}}';
    const dropped = (id: string, x: number, components = ""): void => {
      builder.summonRaw("item", [x + 0.5, 0, -0.5], `{Item:{id:"minecraft:${id}",count:1${components === "" ? "" : `,${components}`}},Age:-32768,PickupDelay:32767,NoGravity:1b,Motion:[0d,0d,0d]}`);
    };
    dropped("diamond_pickaxe", -3, enchanted);
    dropped("enchanted_golden_apple", -1);
    dropped("iron_sword", 1, enchanted);
    dropped("experience_bottle", 3);
    dropped("diamond_block", 5, 'components:{"minecraft:enchantment_glint_override":true}');
    const frame = (x: number, item: string): void => {
      builder.summonRaw("item_frame", [x, 1, 2], `{Facing:2b,Fixed:1b,Invulnerable:1b,Item:${item}}`);
    };
    frame(-3, `{id:"minecraft:diamond_pickaxe",count:1,${enchanted}}`);
    frame(-1, '{id:"minecraft:enchanted_book",count:1}');
    frame(1, '{id:"minecraft:bow",count:1,components:{"minecraft:enchantment_glint_override":true}}');
    frame(3, `{id:"minecraft:golden_sword",count:1,${enchanted}}`);
    frame(5, `{id:"minecraft:shield",count:1,${enchanted}}`);
    builder.summonRaw("armor_stand", [-5, 0, 0.5], `{ShowArms:1b,NoBasePlate:1b,Rotation:[200f,0f],equipment:{mainhand:{id:"minecraft:trident",count:1,${enchanted}},offhand:{id:"minecraft:shield",count:1,${enchanted}}}}`);
    builder.view("front", [0, 1.6, -4], [0, 0.8, 1]);
    builder.view("near-dropped", [-1.5, 1, -2.2], [-1.5, 0.2, -0.5]);
    builder.view("near-framed", [-1, 1.3, 0.2], [-1, 1.3, 2]);
    builder.view("near-shield", [5.4, 1.5, -2.8], [5.3, 0.6, 1]);
    builder.view("near-stand", [-4.5, 1.5, -1.8], [-5, 1, 0.5]);
  },
};

/** Sleepers in beds facing each way: a villager, a young one, a skeleton and a zombie. */
const sleepers: Scene = {
  name: "sleepers",
  tags: ["entities", "mobs", "sleeping", ...LATE],
  build(builder) {
    builder.fill([-8, -1, -5], [8, -1, 5], "smooth_stone");
    const steps: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
    const sleeper = (type: string, head: [number, number], facing: string, nbt = ""): void => {
      const [dx, dz] = steps[facing] ?? [0, 0];
      builder.set([head[0], 0, head[1]], `red_bed[part=head,facing=${facing}]`);
      builder.set([head[0] - dx, 0, head[1] - dz], `red_bed[part=foot,facing=${facing}]`);
      const [x, y, z] = builder.at([head[0], 0, head[1]]);
      // (LivingEntity.setPosToBed: on the head's block, 0.6875 up)
      builder.summon(type, [head[0] + 0.5, 0.6875, head[1] + 0.5], 0, `NoAI:1b,PersistenceRequired:1b,Silent:1b,sleeping_pos:[I;${x},${y},${z}]${nbt}`);
    };
    sleeper("villager", [-5, 0], "north", ',VillagerData:{type:"minecraft:plains",profession:"minecraft:farmer",level:1}');
    sleeper("villager", [-2, 1], "south", ",Age:-24000");
    sleeper("skeleton", [2, 0], "east", ',equipment:{head:{id:"minecraft:iron_helmet",count:1}}');
    sleeper("zombie", [4, 0], "west", ',equipment:{head:{id:"minecraft:iron_helmet",count:1}}');
    builder.view("front", [-0.5, 3, -6], [-0.5, 0.5, 0.5]);
    builder.view("above", [-0.5, 7, 0.6], [-0.5, 0.5, 0.5]);
    builder.view("near-villagers", [-3.5, 2, -2.5], [-3.5, 0.6, 0.5]);
    builder.view("near-others", [3, 2, -2.5], [3, 0.6, 0.5]);
    builder.view("night", [-0.5, 3, -6], [-0.5, 0.5, 0.5], { time: 18000 });
  },
};

/** Bodies that do not stand: mannequins swimming on land and in water, gliding, and asleep with no bed. */
const bodies: Scene = {
  name: "bodies",
  tags: ["entities", "players", "poses", ...LATE],
  build(builder) {
    builder.fill([-9, -1, -5], [10, -1, 6], "smooth_stone");
    builder.fill([6, -1, -1], [9, -1, 2], "water");
    const still = "NoGravity:1b,Invulnerable:1b";
    builder.summonRaw("mannequin", [-5.5, 0, 0.5], `{${still},pose:"swimming",Rotation:[160f,0f]}`);
    builder.summonRaw("mannequin", [-2.5, 0, 0.5], `{${still},pose:"fall_flying",Rotation:[200f,0f]}`);
    builder.summonRaw("mannequin", [0.5, 2, 0.5], `{${still},pose:"fall_flying",FallFlying:1b,Rotation:[180f,25f],equipment:{chest:{id:"minecraft:elytra",count:1}}}`);
    builder.summonRaw("mannequin", [3.5, 0, 0.5], `{${still},pose:"sleeping",Rotation:[120f,0f]}`);
    builder.summonRaw("mannequin", [7.5, -0.6, 0.5], `{${still},pose:"swimming",Rotation:[150f,-30f]}`);
    // (the swim comes on over ten ticks, and gliding tips the body over as many)
    const settled = { tick: 20 };
    builder.view("front", [0.5, 2.5, -6], [0.5, 0.6, 0.5], settled);
    builder.view("near-swimmers", [-4, 1.6, -2.5], [-4, 0.2, 0.5], settled);
    builder.view("near-glider", [0.5, 2.6, -2.2], [0.5, 2.2, 0.5], settled);
    builder.view("near-sleeper", [3.5, 1.8, -1.8], [3.5, 0.2, 0.5], settled);
    builder.view("in-water", [7.5, 1.4, -2.5], [7.5, -0.4, 0.5], settled);
    builder.view("side", [-8, 2, 0.5], [0, 0.6, 0.5], settled);
  },
};

/**
 * Rain that turns to snow up high: a taiga (0.25), whose temperature falls above the snow line (the sea
 * level, -63 in a superflat world, and 17 more) until it snows, the line wavering column by column.
 */
const snowline: Scene = {
  name: "snowline",
  tags: ["weather", "rain", ...LATE],
  build(builder) {
    builder.biome("taiga", 200);
    builder.fill([-6, -1, -6], [6, -1, 6], "stone");
    builder.view("low", [0.5, 1.6, -3], [0.5, 1.6, 6], { weather: "rain" });
    // (around the line: snow over some columns, rain over others)
    builder.view("at-the-line", [0.5, 95, -3], [0.5, 95, 6], { weather: "rain" });
    builder.view("high", [0.5, 130, -3], [0.5, 130, 6], { weather: "rain" });
  },
};

/**
 * Textures far off, with the game's mipmaps and without: a field of grass and stone, and rows of leaves (dark
 * cut-out), glass, rails, flowers and bars going away from the camera (cut-out, kept as thick far off).
 */
const farTextures: Scene = {
  name: "far-textures",
  tags: ["blocks", "mipmaps", ...LATE],
  build(builder) {
    builder.fill([-10, -1, -4], [10, -1, 60], "grass_block");
    builder.fill([-10, -1, 20], [10, -1, 40], "stone");
    const row = (x: number, block: string): void => {
      builder.fill([x, 0, 4], [x, 0, 60], block);
    };
    row(-8, "oak_leaves[persistent=true]");
    row(-6, "birch_leaves[persistent=true]");
    row(-4, "glass");
    row(-2, "rail");
    row(2, "poppy");
    row(4, "iron_bars");
    row(6, "short_grass");
    row(8, "jungle_leaves[persistent=true]");
    for (const [name, mipmaps] of [["no-mipmaps", undefined], ["mipmaps", 4], ["mipmaps-2", 2]] as const) {
      builder.view(name, [0.5, 2.2, -2], [0.5, 0.4, 40], mipmaps === undefined ? {} : { mipmaps });
    }
    builder.view("mipmaps-low", [0.5, 0.8, -2], [0.5, 0.3, 40], { mipmaps: 4 });
  },
};

/** Shields with patterns, and patterned banners held, framed and dropped: plain, a base colour alone, patterns, enchanted. */
const shields: Scene = {
  name: "shields",
  tags: ["entities", "objects", "banners", ...LATE],
  build(builder) {
    builder.fill([-6, -1, -4], [6, -1, 4], "smooth_stone");
    const patterns = (...layers: [string, string][]): string => `"minecraft:banner_patterns":[${layers.map(([pattern, color]) => `{pattern:"minecraft:${pattern}",color:"${color}"}`).join(",")}]`;
    const stand = (x: number, yaw: number, main: string, off: string): void => {
      builder.summonRaw("armor_stand", [x, 0, 0.5], `{ShowArms:1b,NoBasePlate:1b,Rotation:[${yaw}f,0f],equipment:{mainhand:${main},offhand:${off}}}`);
    };
    const shield = (components: string): string => `{id:"minecraft:shield",count:1${components === "" ? "" : `,components:{${components}}`}}`;
    stand(-4, 200, shield(""), shield('"minecraft:base_color":"red"'));
    stand(-1.5, 180, shield(`"minecraft:base_color":"blue",${patterns(["cross", "white"], ["border", "yellow"])}`), shield(patterns(["creeper", "black"])));
    stand(1, 160, `{id:"minecraft:white_banner",count:1,components:{${patterns(["stripe_top", "red"], ["flower", "lime"])}}}`, shield(`"minecraft:base_color":"black",${patterns(["skull", "white"])},"minecraft:enchantments":{"minecraft:unbreaking":1}`));
    // framed on a wall behind them, and one dropped
    builder.fill([-6, 0, 3], [6, 3, 3], "oak_planks");
    const frame = (x: number, item: string): void => {
      builder.summonRaw("item_frame", [x, 2, 2], `{Facing:2b,Fixed:1b,Invulnerable:1b,Item:${item}}`);
    };
    frame(-4, shield(`"minecraft:base_color":"orange",${patterns(["gradient", "black"])}`));
    frame(-2, `{id:"minecraft:black_banner",count:1,components:{${patterns(["cross", "yellow"])}}}`);
    frame(0, shield(patterns(["mojang", "blue"])));
    builder.summonRaw("item", [3.5, 0, -1.5], `{Item:${shield(`"minecraft:base_color":"green",${patterns(["half_horizontal", "white"])}`)},Age:-32768,PickupDelay:32767,NoGravity:1b,Motion:[0d,0d,0d]}`);
    builder.view("front", [-1.5, 1.5, -3.5], [-1.5, 0.9, 0.5]);
    builder.view("near-left", [-3, 1.2, -1.6], [-3, 0.9, 0.5]);
    builder.view("framed", [-2, 2.6, -1.5], [-2, 2.3, 3]);
    builder.view("dropped", [3.5, 1.2, -3], [3.5, 0.2, -1.5]);
    builder.view("behind", [-1.5, 1.6, 3.5], [-1.5, 0.9, 0.5]);
    // (the shields' faces, which look out to the sides)
    builder.view("from-west", [4, 1.2, 0.3], [-1.5, 0.9, 0.5]);
    builder.view("from-east", [-6.5, 1.2, 0.7], [-1, 0.9, 0.5]);
  },
};

/** What cooks on campfires (unlit, so that nothing cooks or smokes): a slot or all four, items flat and blocks, each way the campfire faces. */
const campfires: Scene = {
  name: "campfires",
  tags: ["block-entities", ...LATE],
  build(builder) {
    builder.fill([-8, -1, -6], [8, -1, 6], "smooth_stone");
    const items = (...ids: string[]): string => `{Items:[${ids.map((id, slot) => id === "" ? "" : `{Slot:${slot}b,id:"minecraft:${id}",count:1}`).filter((one) => one !== "").join(",")}]}`;
    builder.set([-4, 0, 0], `campfire[lit=false,facing=north]${items("beef")}`);
    builder.set([-2, 0, 0], `campfire[lit=false,facing=east]${items("porkchop", "salmon", "potato", "kelp")}`);
    builder.set([0, 0, 0], `soul_campfire[lit=false,facing=south]${items("", "mutton", "", "chicken")}`);
    builder.set([2, 0, 0], `campfire[lit=false,facing=west]${items("diamond_sword", "stone", "rabbit", "cod")}`);
    builder.set([4, 0, 0], `campfire[lit=false,facing=north]`);
    builder.view("front", [0, 2.2, -4], [0, 0.4, 0.5]);
    builder.view("above", [-2.5, 2.4, -0.8], [-2.5, 0.4, 0.5]);
    builder.view("above-right", [1.5, 2.2, 1.6], [1.5, 0.4, 0.5]);
    builder.view("night", [0, 2.2, -4], [0, 0.4, 0.5], { time: 18000 });
  },
};

/** Players' heads in the skins of their profiles: none, an id's default skin, a texture of the game's own; standing, on a wall, worn, held, framed and dropped. */
const heads: Scene = {
  name: "heads",
  tags: ["block-entities", "entities", ...LATE],
  build(builder) {
    builder.fill([-8, -1, -6], [8, -1, 6], "smooth_stone");
    builder.fill([-8, 0, 3], [8, 3, 3], "oak_planks");
    builder.set([-5, 0, 0], "player_head[rotation=8]");
    builder.set([-4, 0, 0], "player_head[rotation=8]{profile:{id:[I;1,2,3,4]}}");
    builder.set([-2, 0, 0], 'player_head[rotation=6]{profile:{texture:"minecraft:entity/player/wide/zuri"}}');
    builder.set([-3, 1, 2], 'player_wall_head[facing=north]{profile:{texture:"entity/player/slim/kai"}}');
    const head = (profile: string): string => `{id:"minecraft:player_head",count:1,components:{"minecraft:profile":${profile}}}`;
    builder.summonRaw("armor_stand", [1, 0, 0.5], `{ShowArms:1b,NoBasePlate:1b,Rotation:[180f,0f],equipment:{head:${head('{texture:"entity/player/wide/efe"}')},mainhand:${head("{id:[I;5,6,7,9]}")}}}`);
    builder.summonRaw("item_frame", [3, 1, 2], `{Facing:2b,Fixed:1b,Invulnerable:1b,Item:${head('{texture:"entity/player/slim/sunny"}')}}`);
    builder.summonRaw("item", [5, 0, 0.5], `{Item:${head('{texture:"entity/player/wide/noor"}')},Age:-32768,PickupDelay:32767,NoGravity:1b,Motion:[0d,0d,0d]}`);
    builder.view("front", [0, 1.8, -4.5], [0, 0.8, 1]);
    builder.view("standing", [-3.5, 1.2, -1.8], [-3.5, 0.5, 0.5]);
    builder.view("worn", [1, 2, -1.4], [1, 1.5, 0.5]);
    builder.view("framed", [4, 1.6, -0.5], [4, 0.8, 1.5]);
  },
};

export const SEEN_SCENES: Scene[] = [invisible, burning, glowing, inside, leads, riding, dressedAnimals, pets, signs, banners, enchanted, enchantedItems, sleepers, bodies, snowline, farTextures, shields, campfires, heads];
