import { describe, expect, it } from "vitest";
import { thresholdsFrom } from "../src/calibrate.js";
import { checkDone } from "../src/capture-client.js";
import { summarise, type ViewResult } from "../src/compare.js";
import { selectViews, viewFile, type View } from "../src/manifest.js";
import { exhibitRows, lookAt, SceneBuilder, sceneOrigin, SCENE_SPACING, splitBox, type Scene } from "../src/scene.js";
import { buildManifest, SCENES } from "../src/scenes/index.js";
import { isCommandError } from "../src/session.js";
import { captureOrder, coordinate, gameCameraY } from "../src/stage.js";
import { spread } from "../src/bench.js";

const scene: Scene = { name: "t", tags: ["a"], build: () => undefined };

describe("lookAt", () => {
  it("gives the game's angles: yaw 0 south, 90 west, pitch positive down", () => {
    expect(lookAt([0, 0, 0], [0, 0, 5])).toEqual({ yaw: 0, pitch: 0 });
    expect(lookAt([0, 0, 0], [-5, 0, 0]).yaw).toBe(90);
    expect(lookAt([0, 0, 0], [5, 0, 0]).yaw).toBe(-90);
    expect(Math.abs(lookAt([0, 0, 0], [0, 0, -5]).yaw)).toBe(180);
    expect(lookAt([0, 5, 0], [0, 0, 5]).pitch).toBe(45);
    expect(lookAt([0, 0, 0], [0, 5, 5]).pitch).toBe(-45);
  });
});

describe("splitBox", () => {
  it("keeps a small box whole and orders its corners", () => {
    expect(splitBox([3, 2, 1], [0, 0, 0])).toEqual([[[0, 0, 0], [3, 2, 1]]]);
  });
  it("cuts a large box into slabs within the limit that cover it exactly", () => {
    const boxes = splitBox([0, 0, 0], [99, 9, 9], 1000);
    expect(boxes).toHaveLength(10);
    expect(boxes.every(([low, high]) => (high[0] - low[0] + 1) * 100 <= 1000)).toBe(true);
    expect(boxes[0]?.[0][0]).toBe(0);
    expect(boxes.at(-1)?.[1][0]).toBe(99);
  });
});

describe("sceneOrigin", () => {
  it("spaces scenes out of sight of each other on a grid", () => {
    const a = sceneOrigin(0);
    const b = sceneOrigin(1);
    const next = sceneOrigin(10);
    expect(b[0] - a[0]).toBe(SCENE_SPACING);
    expect(next[2] - a[2]).toBe(SCENE_SPACING);
    expect(next[0]).toBe(a[0]);
  });
});

describe("SceneBuilder", () => {
  it("turns relative positions into commands at the scene's origin", () => {
    const builder = new SceneBuilder(scene, [100, -60, 200]);
    builder.set([1, 0, 2], "stone");
    builder.fill([0, 0, 0], [1, 1, 1], "glass", "hollow");
    builder.summon("cow", [0.5, 0, 0.5], 90, "Age:0");
    expect(builder.commands[0]).toBe("setblock 101 -60 202 minecraft:stone");
    expect(builder.commands[1]).toBe("fill 100 -60 200 101 -59 201 minecraft:glass hollow");
    expect(builder.commands[2]).toContain("summon minecraft:cow 100.5 -60 200.5 {NoAI:1b");
    expect(builder.commands[2]).toContain("Rotation:[90f,0f],Age:0}");
  });
  it("records a view with the scene's tags, the defaults and its own options", () => {
    const builder = new SceneBuilder(scene, [100, -60, 200]);
    builder.view("v", [0, 2, -5], [0, 2, 0], { time: 18000, tags: ["night"], large: true });
    expect(builder.views[0]).toMatchObject({ id: "t/v", x: 100, y: -58, z: 195, yaw: 0, time: 18000, weather: "clear", smooth: true, width: 1280, height: 720, tags: ["a", "night", "large"] });
  });
  it("places ring views around the target at the asked height", () => {
    const builder = new SceneBuilder(scene, [0, 0, 0]);
    builder.ring("r", [0, 1, 0], 10, 2, 4);
    expect(builder.views).toHaveLength(4);
    for (const view of builder.views) {
      expect(Math.hypot(view.x, view.z)).toBeCloseTo(10, 1);
      expect(view.y).toBe(3);
    }
  });
  it("lays exhibits out in rows with their supports and takes the standard views", () => {
    const builder = new SceneBuilder(scene, [0, 0, 0]);
    const size = exhibitRows(builder, [{ block: "stone" }, { block: "wheat[age=7]", below: "farmland" }, { extra: [[[0, 1, 0], "glass"]] }], { perRow: 2 });
    expect(size).toEqual({ width: 2, depth: 3 });
    expect(builder.commands).toEqual(["setblock -1 0 0 minecraft:stone", "setblock 1 -1 0 minecraft:farmland", "setblock 1 0 0 minecraft:wheat[age=7]", "setblock -1 1 3 minecraft:glass"]);
    expect(builder.views.map((view) => view.id)).toEqual(["t/front", "t/behind", "t/above", "t/far", "t/oblique-left", "t/oblique-right", "t/near-1"]);
  });
});

describe("the manifest", () => {
  const manifest = buildManifest();
  it("has hundreds of distinct views, all with a known scene", () => {
    expect(manifest.views.length).toBeGreaterThan(400);
    expect(new Set(manifest.views.map((view) => view.id)).size).toBe(manifest.views.length);
    const names = new Set(SCENES.map((entry) => entry.name));
    // (views of generated terrain belong to the natural world, not to a built scene)
    expect(manifest.views.every((view) => names.has(view.scene) || (view.scene === "natural" && view.world === "natural"))).toBe(true);
    expect(manifest.views.filter((view) => view.world === "natural").every((view) => view.id.startsWith("natural/"))).toBe(true);
  });
  it("pairs every calibration view with an ordinary view of the same size", () => {
    const byId = new Map(manifest.views.map((view) => [view.id, view]));
    const calibration = manifest.views.filter((view) => view.jitterOf !== undefined);
    expect(calibration.length).toBeGreaterThan(30);
    for (const view of calibration) {
      const original = byId.get(view.jitterOf ?? "");
      expect(original).toBeDefined();
      expect(original?.width).toBe(view.width);
      expect(Math.abs(view.yaw - (original?.yaw ?? 0))).toBeLessThan(0.2);
    }
  });
  it("counts the entities near each view: a mob scene's own mobs, the players of the players scene, none on an empty plain", () => {
    const entities = (id: string): number => manifest.views.find((view) => view.id === id)?.entities ?? -1;
    expect(entities("mobs-farm/front")).toBe(8);
    expect(entities("players/front")).toBe(4);
    expect(entities("sky/noon-up")).toBe(0);
    expect(entities("objects/front")).toBeGreaterThan(20);
  });
  it("covers both lighting modes, every weather and the larger size, and stands the actors in the players scene", () => {
    expect(manifest.views.some((view) => !view.smooth)).toBe(true);
    expect(new Set(manifest.views.map((view) => view.weather))).toEqual(new Set(["clear", "rain", "thunder"]));
    expect(manifest.views.some((view) => view.width === 1280)).toBe(true);
    // (three in the water and one in the dim room, four in the players scene, eight dressed ones, four with names to read)
    expect(manifest.actors).toHaveLength(20);
    expect(new Set(manifest.actors.map((actor) => actor.name)).size).toBe(20);
    expect(manifest.actors.filter((actor) => actor.sneak === true)).toHaveLength(2);
    expect(manifest.actors.find((actor) => actor.name === "Ena")?.commands).toContain("item replace entity Ena weapon.mainhand with minecraft:diamond_sword");
  });

  it("holds the same moment for both renderers: every view that names one is in the manifest with it", () => {
    const held = buildManifest().views.filter((view) => view.hold !== undefined);
    for (const name of ["attack", "hurt", "death", "age", "walk", "lid", "bell", "pot", "book", "names"] as const) {
      expect(held.some((view) => view.hold?.[name] !== undefined)).toBe(true);
    }
  });
});

describe("selectViews and viewFile", () => {
  const views = [{ id: "a/x", scene: "a", tags: ["t1"] }, { id: "b/y", scene: "b", tags: ["t2"] }] as View[];
  it("selects by scene, tag or id, and everything when nothing is asked for", () => {
    expect(selectViews(views, [])).toHaveLength(2);
    expect(selectViews(views, ["a"]).map((view) => view.id)).toEqual(["a/x"]);
    expect(selectViews(views, ["t2"]).map((view) => view.id)).toEqual(["b/y"]);
    expect(selectViews(views, ["b/y", "t1"])).toHaveLength(2);
    const weathers = [{ id: "c/z", scene: "c", tags: [], weather: "rain" }, { id: "c/z~jitter", scene: "c", tags: ["calibration"], weather: "rain" }, { id: "d/w", scene: "d", tags: [], weather: "clear" }] as unknown as View[];
    expect(selectViews(weathers, ["weather=rain"]).map((view) => view.id)).toEqual(["c/z", "c/z~jitter"]);
  });
  it("names a view's file without a path separator", () => {
    expect(viewFile("a/x~jitter")).toBe("a__x~jitter.png");
  });
});

describe("stage helpers", () => {
  it("always writes a coordinate with a decimal point", () => {
    expect(coordinate(5)).toBe("5.0");
    expect(coordinate(-60)).toBe("-60.0");
    expect(coordinate(2.5)).toBe("2.5");
    expect(coordinate(-58.379999999999995)).toBe("-58.38");
  });
  it("puts the game's camera a hair under a whole-numbered eye height, in the block below", () => {
    const y = gameCameraY({ y: -57 } as View);
    expect(y).toBeLessThan(-57);
    expect(y).toBeGreaterThan(-57.000001);
    expect(Math.floor(y)).toBe(-58);
    expect(Math.floor(gameCameraY({ y: -57.38 } as View))).toBe(-58);
  });
  it("puts clear-weather views first and keeps the order within a weather", () => {
    const views = [{ id: "1", weather: "thunder" }, { id: "2", weather: "clear" }, { id: "3", weather: "rain" }, { id: "4", weather: "clear" }] as View[];
    expect(captureOrder(views).map((view) => view.id)).toEqual(["2", "4", "3", "1"]);
  });
});

describe("isCommandError", () => {
  it("tells refusals from ordinary answers", () => {
    expect(isCommandError("Changed the block at 1, 2, 3")).toBe(false);
    expect(isCommandError("Could not set the block")).toBe(false);
    expect(isCommandError("Unknown block type 'minecraft:nope'")).toBe(true);
    expect(isCommandError("That position is not loaded")).toBe(true);
    expect(isCommandError("...stone[foo=1]<--[HERE]")).toBe(true);
  });
});

describe("checkDone", () => {
  const view = { id: "v", fov: 75, width: 640, height: 360, smooth: true, weather: "rain" } as View;
  const done = { id: "v", ok: true, fov: 75, width: 640, height: 360, smooth: true, rain: 1, thunder: 0 };
  it("accepts the view that was asked for", () => {
    expect(checkDone(view, done)).toBeNull();
  });
  it("names what differs", () => {
    expect(checkDone(view, { ...done, fov: 82.5 })).toMatch(/field of view/);
    expect(checkDone(view, { ...done, width: 854 })).toMatch(/854x360/);
    expect(checkDone(view, { ...done, smooth: false })).toMatch(/smooth/);
    expect(checkDone(view, { ...done, rain: 0.4 })).toMatch(/weather/);
    expect(checkDone(view, { id: "v", ok: false, error: "timed out", waitingFor: "chunks" })).toMatch(/timed out/);
  });
});

describe("thresholdsFrom", () => {
  it("takes the worst pair times the margin", () => {
    const pairs = [
      { meanDeltaE: 1, p95DeltaE: 0, badFraction: 0.01, worstPatch: 0.1, ssim: 0.96 },
      { meanDeltaE: 2, p95DeltaE: 0, badFraction: 0.004, worstPatch: 0.02, ssim: 0.9 },
    ];
    expect(thresholdsFrom(pairs, 1.5)).toEqual({ meanDeltaE: 3, badFraction: 0.015, worstPatch: 0.15, ssim: 0.85 });
  });
});

describe("summarise", () => {
  it("groups by key, counts passes and ranks the worst group first", () => {
    const result = (id: string, tags: string[], meanDeltaE: number, pass: boolean): ViewResult => ({ id, scene: "s", tags, pass, metrics: { meanDeltaE, p95DeltaE: 0, badFraction: 0, worstPatch: 0, ssim: 1 } });
    const groups = summarise([result("1", ["a", "b"], 2, true), result("2", ["a"], 4, false), { id: "3", scene: "s", tags: ["b"], pass: false, metrics: null }], (entry) => entry.tags);
    expect(groups.map((group) => group.name)).toEqual(["a", "b"]);
    expect(groups[0]).toMatchObject({ views: 2, passed: 1, meanDeltaE: 3 });
    expect(groups[1]).toMatchObject({ views: 2, passed: 1, meanDeltaE: 2 });
  });
});

describe("spread", () => {
  it("gives the median and the 95th percentile", () => {
    expect(spread(Array.from({ length: 100 }, (_, index) => index + 1))).toEqual({ median: 51, p95: 96 });
    expect(spread([])).toEqual({ median: 0, p95: 0 });
  });
});
