import { describe, expect, it } from "vitest";
import { projectOf } from "../src/manifest.js";
import { loadNaturalViews, naturalView, viewsAt, yawTowards } from "../src/natural.js";
import { naturalTiles } from "../src/natural-world.js";

describe("views of generated terrain", () => {
  it("turns a horizontal direction into the game's yaw", () => {
    expect(yawTowards(0, 1)).toBe(0); // south
    expect(yawTowards(-1, 0)).toBe(90); // west
    expect(yawTowards(1, 0)).toBe(-90); // east
    expect(Math.abs(yawTowards(0, -1))).toBe(180); // north
  });

  it("marks a view as the natural world's, served by its own server", () => {
    const view = naturalView("x", [1.234, 70.5, -3.999], 10, 5, ["plains", "surface"]);
    expect(view.world).toBe("natural");
    expect(projectOf(view)).toBe("natural");
    expect([view.x, view.y, view.z]).toEqual([1.23, 70.5, -4]);
    expect(view.tags).toEqual(["natural", "plains", "surface"]);
    expect(projectOf({ ...view, world: undefined } as never)).toBe("scenes");
  });

  it("looks two ways and from above on land, and at dusk and at night at every fourth place", () => {
    const land = viewsAt(0, { x: 10, z: 20, y: 64, name: "grass_block", biome: "plains" }, null);
    expect(land.map((view) => view.id)).toEqual(["natural/p01-surface", "natural/p01-surface-back", "natural/p01-surface-dusk", "natural/p01-surface-night", "natural/p01-above"]);
    expect(land[0]?.y).toBeCloseTo(64 + 1 + 1.62);
    expect(Math.abs((land[0]?.yaw ?? 0) - (land[1]?.yaw ?? 0))).toBe(180);
    expect(viewsAt(1, { x: 10, z: 20, y: 64, name: "grass_block", biome: "plains" }, null).length).toBe(3);
  });

  it("looks over and under water where the place is water, and both ways along a cave", () => {
    const water = viewsAt(1, { x: 0, z: 0, y: 62, name: "water", biome: "river" }, { x: 4, y: 20, z: 6, dx: 1, dz: 0, light: 0 });
    expect(water.map((view) => view.id)).toEqual(["natural/p02-over-water", "natural/p02-over-water-back", "natural/p02-in-water", "natural/p02-above", "natural/p02-cave", "natural/p02-cave-back"]);
    expect(water[2]?.y).toBeLessThan(62);
    expect(water[2]?.tags).toContain("underwater");
    const cave = water[4];
    expect(cave?.yaw).toBe(-90);
    expect(cave?.tags).toContain("cave-dark");
    expect([cave?.x, cave?.y, cave?.z]).toEqual([4.5, 21.62, 6.5]);
    expect(viewsAt(2, { x: 0, z: 0, y: 62, name: "stone", biome: "plains" }, { x: 4, y: 20, z: 6, dx: 0, dz: 1, light: 7 })[3]?.tags).toContain("cave-lit");
  });

  it("has no views until the scout has written the file", () => {
    expect(loadNaturalViews("/nonexistent/natural-views.json")).toEqual([]);
  });
});

describe("naturalTiles", () => {
  it("covers every chunk within seven of each place with tiles of 15 chunks, each once", () => {
    const tiles = naturalTiles([[0, 0], [3, 2]]);
    // chunks -7..10 by -7..9: the tiles from -15 and 0 each way
    expect(tiles).toEqual([[-15, -15], [0, -15], [-15, 0], [0, 0]]);
    // chunks 0..14 fill one tile; 1..15 reach into the next tile each way
    expect(naturalTiles([[7, 7]])).toEqual([[0, 0]]);
    expect(naturalTiles([[8, 8]])).toEqual([[0, 0], [15, 0], [0, 15], [15, 15]]);
    expect(naturalTiles([[8, 8], [8, 8]])).toHaveLength(4);
  });
});
