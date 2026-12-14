import { describe, expect, it } from "vitest";
import { unrepeatableScenes } from "../src/build-world.js";
import { staleReferences, type ReferenceMeta } from "../src/capture-client.js";
import type { View } from "../src/manifest.js";

/** A view of a scene, everything else as any view has it. */
function view(id: string, scene: string, world?: "natural"): View {
  return { id, scene, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 75, width: 640, height: 360, time: 6000, weather: "clear", smooth: true, entities: 0, tags: [], ...(world === undefined ? {} : { world }) };
}

/** A record of references, each taken of the given build of the world (undefined: not recorded). */
function meta(taken: Record<string, string | undefined>): ReferenceMeta {
  const views: ReferenceMeta["views"] = {};
  for (const [id, world] of Object.entries(taken)) {
    views[id] = { id, ok: true, ...(world === undefined ? {} : { world }) };
  }
  return { mcVersion: "26.1.2", capturedAt: "", clientOptions: {}, graphics: [], views };
}

describe("staleReferences", () => {
  const trees = new Set(["forest-edge"]);
  const views = [view("forest-edge/edge", "forest-edge"), view("forest-edge/inside", "forest-edge"), view("yard/noon", "yard"), view("natural/p01-surface", "forest-edge", "natural")];

  it("names the views of an unrepeatable scene taken of another build, of an unknown one, or not taken at all", () => {
    const stale = staleReferences(views, meta({ "forest-edge/edge": "old", "yard/noon": "old" }), "new", trees);
    expect(stale.map((v) => v.id)).toEqual(["forest-edge/edge", "forest-edge/inside"]);
    expect(staleReferences(views, meta({ "forest-edge/edge": undefined, "forest-edge/inside": "new" }), "new", trees).map((v) => v.id)).toEqual(["forest-edge/edge"]);
  });

  it("leaves references of the current build, repeatable scenes and other worlds alone", () => {
    expect(staleReferences(views, meta({ "forest-edge/edge": "new", "forest-edge/inside": "new" }), "new", trees)).toEqual([]);
    expect(staleReferences(views, meta({}), "new", new Set())).toEqual([]);
  });
});

describe("unrepeatableScenes", () => {
  it("is the forest, whose trees are grown by place feature", () => {
    expect([...unrepeatableScenes()]).toEqual(["forest-edge"]);
  });
});
