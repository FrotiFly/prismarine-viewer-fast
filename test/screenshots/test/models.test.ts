import { describe, expect, it } from "vitest";
import { ARMOUR_MATERIALS, modelSpecs, VARIANT_SPECS } from "../src/models.js";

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

  it("dresses an armour stand in a full set of each material", () => {
    for (const material of ARMOUR_MATERIALS) {
      const spec = specs.find((entry) => entry.key === `armor#${material}`);
      expect(spec?.nbt).toContain(`minecraft:${material}_helmet`);
      expect(spec?.nbt).toContain(`minecraft:${material}_boots`);
    }
    expect(specs.find((entry) => entry.key === "armor#turtle")?.nbt).toContain("turtle_helmet");
  });

  it("asks for every member of a registry with the member's id in the NBT", () => {
    for (const spec of VARIANT_SPECS) {
      expect(spec.nbt).toContain("%s");
      expect(spec.registry).toMatch(/^minecraft:[a-z_]+$/);
    }
  });
});
