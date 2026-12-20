/**
 * The game's own entity and block entity models, written down by the dev client for the viewer: the
 * client mod (client/, ModelDumper) asks each of the game's renderers what it draws and saves the
 * answer as `game-data/<version>/models.json` at the repository root. Generated from the game, so not committed.
 */
import type { ChildProcess } from "node:child_process";
import { statSync } from "node:fs";
import { awaitFile, clientMemoryGb, CLIENT_START_MS, killClient, request, startClient, writeOptions } from "./capture-client.js";
import type { Manifest } from "./manifest.js";
import { GAME_MODELS, POSE_FIXTURE } from "./paths.js";
import { awaitFreeMemory, openSession } from "./session.js";

/** An entity to dump besides each type's default: `key` is what the viewer looks it up by. */
export interface ModelSpec {
  key: string;
  type: string;
  nbt: string;
  /** Made aggressive (a flag no NBT sets): a zombie's arms go up, a skeleton draws its bow. */
  aggressive?: boolean;
}

/** An item as it looks in some state: after `use` ticks of using it, or with other components than it comes with. */
export interface ItemStateSpec {
  key: string;
  item: string;
  components?: string;
  use?: number;
}

/** Every member of a registry of variants as `<type>#<member>`; `%s` in the NBT is the member's id. */
export interface VariantSpec {
  type: string;
  registry: string;
  nbt: string;
}

const VILLAGER_TYPES = ["desert", "jungle", "plains", "savanna", "snow", "swamp", "taiga"];
const PROFESSIONS = ["none", "armorer", "butcher", "cartographer", "cleric", "farmer", "fisherman", "fletcher", "leatherworker", "librarian", "mason", "nitwit", "shepherd", "toolsmith", "weaponsmith"];

/** The variants a type's own NBT names (the viewer builds the same keys from entity metadata: gameModels.js). */
export function modelSpecs(): ModelSpec[] {
  const specs: ModelSpec[] = [];
  const add = (key: string, type: string, nbt: string): void => {
    specs.push({ key, type: `minecraft:${type}`, nbt });
  };
  for (const type of ["item_frame", "glow_item_frame"]) {
    // Facing south, which is a yaw of 0: the viewer turns it by the entity's own yaw.
    add(type, type, "{Facing:3b}");
  }
  for (let colour = 0; colour < 16; colour++) {
    add(`sheep#c${colour}`, "sheep", `{Color:${colour}b}`);
    add(`sheep#c${colour}#baby`, "sheep", `{Color:${colour}b,Age:-24000}`);
  }
  add("sheep#sheared", "sheep", "{Sheared:1b}");
  add("sheep#sheared#baby", "sheep", "{Sheared:1b,Age:-24000}");
  for (const villagerType of VILLAGER_TYPES) {
    for (const profession of PROFESSIONS) {
      const data = `VillagerData:{profession:"minecraft:${profession}",level:1,type:"minecraft:${villagerType}"}`;
      add(`villager#${villagerType}#${profession}`, "villager", `{${data}}`);
      add(`zombie_villager#${villagerType}#${profession}`, "zombie_villager", `{${data}}`);
    }
  }
  for (let variant = 0; variant < 7; variant++) {
    add(`horse#${variant}`, "horse", `{Variant:${variant}}`);
  }
  for (let variant = 0; variant < 4; variant++) {
    add(`llama#${variant}`, "llama", `{Variant:${variant}}`);
    add(`trader_llama#${variant}`, "trader_llama", `{Variant:${variant}}`);
  }
  for (let variant = 0; variant < 5; variant++) {
    add(`parrot#${variant}`, "parrot", `{Variant:${variant}}`);
    add(`axolotl#${variant}`, "axolotl", `{Variant:${variant}}`);
  }
  for (const variant of [0, 1, 2, 3, 4, 5, 99]) {
    add(`rabbit#${variant}`, "rabbit", `{RabbitType:${variant}}`);
  }
  add("fox#snow", "fox", '{Type:"snow"}');
  add("mooshroom#brown", "mooshroom", '{Type:"brown"}');
  for (const size of [0, 1, 3]) {
    add(`slime#${size}`, "slime", `{Size:${size}}`);
    add(`magma_cube#${size}`, "magma_cube", `{Size:${size}}`);
  }
  for (const puff of [0, 1, 2]) {
    add(`pufferfish#${puff}`, "pufferfish", `{PuffState:${puff}}`);
  }
  for (let colour = 0; colour < 16; colour++) {
    add(`shulker#c${colour}`, "shulker", `{Color:${colour}b}`);
  }
  // A tropical fish's shape and pattern, in white: the viewer gives them the colours in the variant's upper bytes.
  for (const large of [0, 1]) {
    for (let pattern = 0; pattern < 6; pattern++) {
      add(`tropical_fish#${large}#${pattern}`, "tropical_fish", `{Variant:${large + (pattern << 8)}}`);
    }
  }
  // Saddled: the saddle is a layer of the wearer's own (SimpleEquipmentLayer), one picture for each kind of wearer.
  for (const type of ["pig", "strider", "horse", "donkey", "mule", "skeleton_horse", "zombie_horse", "camel", "camel_husk"]) {
    add(`${type}#saddled`, type, '{equipment:{saddle:{id:"minecraft:saddle",count:1}}}');
  }
  // A tamed wolf wears a collar (WolfCollarLayer), in its collar's colour: the viewer dyes it. Each variant has
  // its own tamed picture (wolf_variant's assets.tame).
  add("wolf#tame", "wolf", "{Owner:[I;1,2,3,4]}");
  for (const variant of ["pale", "ashen", "black", "chestnut", "rusty", "snowy", "spotted", "striped", "woods"]) {
    add(`wolf#${variant}#tame`, "wolf", `{Owner:[I;1,2,3,4],variant:"minecraft:${variant}"}`);
  }
  // What an animal wears on its body (horse armour, wolf armour, a llama's carpet, a happy ghast's harness): the
  // viewer takes the shape from these and the pictures from the item's equipment asset.
  for (const [type, item] of [["horse", "iron_horse_armor"], ["wolf", "wolf_armor"], ["llama", "white_carpet"], ["trader_llama", "white_carpet"], ["happy_ghast", "white_harness"]] as const) {
    add(`${type}#body`, type, `{equipment:{body:{id:"minecraft:${item}",count:1}}}`);
  }
  // Young zombies stretch their arms out only while their hands are empty (AnimationUtils.animateZombieArms).
  for (const type of ["zombie", "husk", "drowned", "zombie_villager", "zombified_piglin"]) {
    add(`${type}#armed#baby`, type, '{IsBaby:1b,equipment:{mainhand:{id:"minecraft:stick",count:1}}}');
  }
  // Armour stands: which parts show (the pose is the viewer's to apply, part by part).
  for (const [suffix, nbt] of [
    ["", ""],
    ["#arms", "ShowArms:1b"],
    ["#nobase", "NoBasePlate:1b"],
    ["#arms#nobase", "ShowArms:1b,NoBasePlate:1b"],
  ] as const) {
    add(`armor_stand${suffix}`, "armor_stand", `{${nbt}}`);
    add(`armor_stand${suffix}#small`, "armor_stand", `{Small:1b${nbt === "" ? "" : `,${nbt}`}}`);
  }
  // Mobs about to strike or shoot: their arms are posed by what they hold and whether they are angry.
  // (The weapon itself is left out of the entry: the viewer hangs the mob's own item in its hand.)
  const holding = (item: string): string => `{equipment:{mainhand:{id:"minecraft:${item}",count:1}}}`;
  for (const type of ["zombie", "husk", "drowned", "zombie_villager", "zombified_piglin", "skeleton", "stray", "bogged", "parched", "wither_skeleton", "vindicator", "illusioner"]) {
    specs.push({ key: `${type}#aggressive`, type: `minecraft:${type}`, nbt: "{}", aggressive: true });
  }
  for (const type of ["zombie", "husk", "drowned", "zombie_villager", "zombified_piglin"]) {
    specs.push({ key: `${type}#aggressive#baby`, type: `minecraft:${type}`, nbt: "{IsBaby:1b}", aggressive: true });
  }
  for (const type of ["skeleton", "stray", "bogged", "parched", "wither_skeleton", "illusioner"]) {
    specs.push({ key: `${type}#aggressive#bow`, type: `minecraft:${type}`, nbt: holding("bow"), aggressive: true });
  }
  specs.push({ key: "drowned#aggressive#trident", type: "minecraft:drowned", nbt: holding("trident"), aggressive: true });
  for (const type of ["piglin", "piglin_brute"]) {
    specs.push({ key: `${type}#aggressive#melee`, type: `minecraft:${type}`, nbt: holding("golden_sword"), aggressive: true });
  }
  add("piglin#charged", "piglin", '{equipment:{mainhand:{id:"minecraft:crossbow",count:1,components:{"minecraft:charged_projectiles":[{id:"minecraft:arrow",count:1}]}}}}');
  add("pillager#crossbow", "pillager", holding("crossbow"));
  return specs;
}

/** How items look in use (by the ticks at which their model changes: `assets/minecraft/items/bow.json` and the like) and loaded. */
export const ITEM_STATES: ItemStateSpec[] = [
  ...[0, 13, 18].map((use) => ({ key: `bow@${use}`, item: "bow", use })),
  ...[0, 15, 25].map((use) => ({ key: `crossbow@${use}`, item: "crossbow", use })),
  { key: "crossbow#arrow", item: "crossbow", components: '{"minecraft:charged_projectiles":[{id:"minecraft:arrow",count:1}]}' },
  { key: "crossbow#rocket", item: "crossbow", components: '{"minecraft:charged_projectiles":[{id:"minecraft:firework_rocket",count:1}]}' },
  ...["shield", "trident", "goat_horn", "spyglass", "brush"].map((item) => ({ key: `${item}@0`, item, use: 1 })),
  // (a shield with a base colour, on its patterned base: the viewer tints that and adds the patterns)
  { key: "shield#patterned", item: "shield", components: '{"minecraft:base_color":"white"}' },
  { key: "shield@0#patterned", item: "shield", components: '{"minecraft:base_color":"white"}', use: 1 },
];

/** The registries whose every member is a look of a type. */
export const VARIANT_SPECS: VariantSpec[] = [
  // (a painting's `facing` is the horizontal numbering, in which south is 0)
  { type: "minecraft:painting", registry: "minecraft:painting_variant", nbt: '{facing:0b,variant:"%s"}' },
  { type: "minecraft:cat", registry: "minecraft:cat_variant", nbt: '{variant:"%s"}' },
  { type: "minecraft:wolf", registry: "minecraft:wolf_variant", nbt: '{variant:"%s"}' },
  { type: "minecraft:cow", registry: "minecraft:cow_variant", nbt: '{variant:"%s"}' },
  { type: "minecraft:pig", registry: "minecraft:pig_variant", nbt: '{variant:"%s"}' },
  { type: "minecraft:chicken", registry: "minecraft:chicken_variant", nbt: '{variant:"%s"}' },
  { type: "minecraft:frog", registry: "minecraft:frog_variant", nbt: '{variant:"%s"}' },
];

/** What the client mod answers a dump with. */
interface Dumped {
  ok: boolean;
  error?: string;
  entities?: number;
  blockStates?: number;
  blockModels?: number;
  cubes?: number;
  problems?: string[];
}

/** Start a server and the client, and have the client write the models file. */
export async function dumpModels(manifest: Manifest): Promise<void> {
  writeOptions(manifest);
  const session = await openSession("vt-models", "scenes");
  let client: ChildProcess | null = null;
  try {
    await awaitFreeMemory(clientMemoryGb(), "the game client");
    client = startClient(session.gamePort);
    await awaitFile("ready.json", CLIENT_START_MS, client);
    request({ id: "models", dumpModels: GAME_MODELS, entities: modelSpecs(), allEntities: true, variants: VARIANT_SPECS, players: true, blocks: true, items: true, itemStates: ITEM_STATES, poses: POSE_FIXTURE });
    const done = await awaitFile<Dumped>("done.json", 300_000, client);
    if (!done.ok) {
      throw new Error(`the client could not dump the models: ${done.error ?? "?"}`);
    }
    for (const problem of done.problems ?? []) {
      console.log(`not dumped: ${problem}`);
    }
    console.log(`${GAME_MODELS}: ${done.entities} entities, ${done.blockStates} block states as ${done.blockModels} models, ${done.cubes} cubes, ${Math.round(statSync(GAME_MODELS).size / 1024)} KB`);
    request({ quit: true });
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 20_000);
      client?.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  } finally {
    if (client !== null) {
      killClient(client);
    }
    await session.close();
  }
}
