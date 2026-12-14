/**
 * The game's own entity and block entity models, written down by the dev client for the viewer: the
 * client mod (client/, ModelDumper) asks each of the game's renderers what it draws and saves the
 * answer as `game-data/<version>/models.json` at the repository root. Generated from the game, so not committed.
 */
import type { ChildProcess } from "node:child_process";
import { statSync } from "node:fs";
import { awaitFile, clientMemoryGb, CLIENT_START_MS, killClient, request, startClient, writeOptions } from "./capture-client.js";
import type { Manifest } from "./manifest.js";
import { GAME_MODELS } from "./paths.js";
import { awaitFreeMemory, openSession } from "./session.js";

/** An entity to dump besides each type's default: `key` is what the viewer looks it up by. */
export interface ModelSpec {
  key: string;
  type: string;
  nbt: string;
}

/** Every member of a registry of variants as `<type>#<member>`; `%s` in the NBT is the member's id. */
export interface VariantSpec {
  type: string;
  registry: string;
  nbt: string;
}

const VILLAGER_TYPES = ["desert", "jungle", "plains", "savanna", "snow", "swamp", "taiga"];
const PROFESSIONS = ["none", "armorer", "butcher", "cartographer", "cleric", "farmer", "fisherman", "fletcher", "leatherworker", "librarian", "mason", "nitwit", "shepherd", "toolsmith", "weaponsmith"];

/** The materials armour is made of, as the items are named (`<material>_helmet`). */
export const ARMOUR_MATERIALS = ["leather", "chainmail", "iron", "golden", "diamond", "netherite", "copper"];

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
  // Armour, as an armour stand wears a full set of each material (the viewer takes the layers of a slot
  // from here and puts them on whoever wears that piece). A turtle shell is a helmet alone.
  for (const material of ARMOUR_MATERIALS) {
    const piece = (slot: string, item: string): string => `${slot}:{id:"minecraft:${material}_${item}",count:1}`;
    add(`armor#${material}`, "armor_stand", `{equipment:{${piece("head", "helmet")},${piece("chest", "chestplate")},${piece("legs", "leggings")},${piece("feet", "boots")}}}`);
  }
  add("armor#turtle", "armor_stand", '{equipment:{head:{id:"minecraft:turtle_helmet",count:1}}}');
  return specs;
}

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
    request({ id: "models", dumpModels: GAME_MODELS, entities: modelSpecs(), allEntities: true, variants: VARIANT_SPECS, blocks: true, items: true });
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
