/**
 * Views of generated terrain. The scenes are built on a superflat world, which says nothing of hills,
 * trees as the game grows them, shores or caves; these views are of a generated survival world
 * (`work/natural-world`, natural-world.ts).
 *
 * Where to look is found once, by `scout`: a spectator bot is sent to a grid of places, reads the land
 * there and writes `natural-views.json` (committed): on the surface looking two ways and from above, over
 * and under water where the place is water, and in the nearest cave below. The file holds only
 * coordinates; the world itself stays under work/.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { View } from "./manifest.js";
import { HERE } from "./paths.js";
import { CAMERA_SIZE, FOV, NOON } from "./scene.js";
import { EYE_HEIGHT } from "./stage.js";

/** The natural views, committed. */
export const NATURAL_VIEWS = resolve(HERE, "natural-views.json");

const DUSK = 12800;
const MIDNIGHT = 18000;

/** The committed natural views; none when the file has not been written. */
export function loadNaturalViews(file: string = NATURAL_VIEWS): View[] {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as View[]) : [];
}

/** The game's yaw (degrees, two decimals) that looks along a horizontal direction. */
export function yawTowards(dx: number, dz: number): number {
  return Math.round(((Math.atan2(-dx, dz) * 180) / Math.PI) * 100) / 100 + 0;
}

/** A natural view from an eye position. */
export function naturalView(name: string, eye: [number, number, number], yaw: number, pitch: number, tags: string[], time: number = NOON): View {
  const round = (value: number): number => Math.round(value * 100) / 100;
  return {
    id: `natural/${name}`,
    scene: "natural",
    x: round(eye[0]),
    y: round(eye[1]),
    z: round(eye[2]),
    yaw,
    pitch,
    fov: FOV,
    ...CAMERA_SIZE,
    time,
    weather: "clear",
    smooth: true,
    entities: 0,
    // (a biome the scout could not name is left out)
    tags: [...new Set(["natural", ...tags])].filter((tag) => tag !== ""),
    world: "natural",
  };
}

/** A scouted place: the top of a column that is ground or water, and the biome there. */
export interface Place {
  x: number;
  z: number;
  y: number;
  name: string;
  biome: string;
}

/** A place to stand in a cave, the way that is open ahead of it and the block light there. */
export interface Cave {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  light: number;
}

/** The views of one scouted place. */
export function viewsAt(index: number, place: Place, cave: Cave | null): View[] {
  const label = `p${String(index + 1).padStart(2, "0")}`;
  const views: View[] = [];
  const yaw = (index * 67) % 360 - 180;
  const turned = yaw + 180 > 180 ? yaw - 180 : yaw + 180;
  const tags = [place.biome];
  if (place.name === "water") {
    // Over the water, and from inside it looking along under the surface.
    views.push(naturalView(`${label}-over-water`, [place.x + 0.5, place.y + 1 + EYE_HEIGHT, place.z + 0.5], yaw, 10, [...tags, "surface", "water"]));
    views.push(naturalView(`${label}-over-water-back`, [place.x + 0.5, place.y + 1 + EYE_HEIGHT, place.z + 0.5], turned, 18, [...tags, "surface", "water"]));
    views.push(naturalView(`${label}-in-water`, [place.x + 0.5, place.y - 0.6, place.z + 0.5], yaw, 5, [...tags, "underwater"]));
  } else {
    const eye: [number, number, number] = [place.x + 0.5, place.y + 1 + EYE_HEIGHT, place.z + 0.5];
    views.push(naturalView(`${label}-surface`, eye, yaw, 5, [...tags, "surface"]));
    views.push(naturalView(`${label}-surface-back`, eye, turned, 14, [...tags, "surface"]));
    if (index % 4 === 0) {
      views.push(naturalView(`${label}-surface-dusk`, eye, yaw, 5, [...tags, "surface", "time"], DUSK));
      views.push(naturalView(`${label}-surface-night`, eye, yaw, 5, [...tags, "surface", "time", "midnight"], MIDNIGHT));
    }
  }
  views.push(naturalView(`${label}-above`, [place.x + 0.5, place.y + 15, place.z + 0.5], yaw, 28, [...tags, "overlook"]));
  if (cave !== null) {
    const eye: [number, number, number] = [cave.x + 0.5, cave.y + EYE_HEIGHT, cave.z + 0.5];
    const caveTags = [...tags, "cave", cave.light > 0 ? "cave-lit" : "cave-dark"];
    views.push(naturalView(`${label}-cave`, eye, yawTowards(cave.dx, cave.dz), 4, caveTags));
    views.push(naturalView(`${label}-cave-back`, eye, yawTowards(-cave.dx, -cave.dz), 10, caveTags));
  }
  return views;
}

