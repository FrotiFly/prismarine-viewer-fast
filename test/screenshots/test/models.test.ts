import { describe, expect, it } from "vitest";
import { ITEM_STATES, modelSpecs, VARIANT_SPECS } from "../src/models.js";

describe("what the client is asked to dump besides each entity type's default", () => {
  const specs = modelSpecs();

  it("names every entry once, by the key the viewer looks it up with", () => {
    const keys = specs.map((spec) => spec.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("sheep#c14");
    expect(keys).toContain("sheep#sheared#baby");
    expect(keys).toContain("villager#plains#farmer");
    expect(keys).toContain("zombie_villager#swamp#none");
    expect(keys).toContain("armor_stand#arms#nobase");
    expect(keys).toContain("armor_stand#small");
  });

  it("gives every entry a namespaced type and NBT in braces", () => {
    for (const spec of specs) {
      expect(spec.type).toMatch(/^minecraft:[a-z_]+$/);
      expect(spec.nbt.startsWith("{") && spec.nbt.endsWith("}")).toBe(true);
    }
  });

  it("hangs frames facing south, which is a yaw of 0", () => {
    expect(specs.find((spec) => spec.key === "item_frame")?.nbt).toBe("{Facing:3b}");
    expect(VARIANT_SPECS.find((spec) => spec.type === "minecraft:painting")?.nbt).toContain("facing:0b");
  });

  it("arms the mobs whose arms depend on their weapon or their anger, which no NBT sets", () => {
    const bow = specs.find((spec) => spec.key === "skeleton#aggressive#bow");
    expect(bow?.aggressive).toBe(true);
    expect(bow?.nbt).toContain("minecraft:bow");
    expect(specs.find((spec) => spec.key === "pillager#crossbow")?.nbt).toContain("minecraft:crossbow");
    expect(specs.find((spec) => spec.key === "zombie#aggressive#baby")?.nbt).toContain("IsBaby:1b");
  });

  it("asks for items in use from the first tick on, by the tick their model changes at", () => {
    for (const { key, item, use } of ITEM_STATES) {
      expect(key.startsWith(`${item}@`) || key.startsWith(`${item}#`)).toBe(true);
      expect(key.includes("@")).toBe(use !== undefined);
    }
    for (const item of ["bow", "crossbow", "shield"]) {
      expect(ITEM_STATES.some(({ key }) => key === `${item}@0`)).toBe(true);
    }
  });

  it("asks for every member of a registry with the member's id in the NBT", () => {
    for (const spec of VARIANT_SPECS) {
      expect(spec.nbt).toContain("%s");
      expect(spec.registry).toMatch(/^minecraft:[a-z_]+$/);
    }
  });
});
