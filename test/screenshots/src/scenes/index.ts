/** Every scene, where each stands, and the manifest they make. */
import { loadNaturalViews } from "../natural.js";
import { CLIENT_OPTIONS, ENTITY_RANGE, type Manifest, type View } from "../manifest.js";
import { DIMENSION_GROUND_Y, LARGE_SIZE, SceneBuilder, sceneOrigin, type Scene } from "../scene.js";
import { BLOCK_SCENES } from "./blocks.js";
import { DIMENSION_SCENES } from "./dimensions.js";
import { SEEN_SCENES } from "./seen.js";
import { actorsAt, WORLD_SCENES } from "./world.js";

/** The scenes in grid order. Append new ones: a scene's place in the list is its place in the world. */
export const SCENES: Scene[] = [...BLOCK_SCENES, ...WORLD_SCENES, ...DIMENSION_SCENES, ...SEEN_SCENES];

/** A calibration copy is turned by this much: about half a pixel at 640x360. */
const JITTER = { yaw: 0.08, pitch: 0.05 };
/** Every how-manyth view gets a calibration copy. */
const JITTER_EVERY = 9;

/** A scene built at its place in the grid. */
export function buildScene(index: number): SceneBuilder {
  const scene = SCENES[index];
  if (scene === undefined) {
    throw new Error(`no scene ${index}`);
  }
  const origin = sceneOrigin(index);
  const builder = new SceneBuilder(scene, scene.dimension === undefined ? origin : [origin[0], DIMENSION_GROUND_Y, origin[2]]);
  if (scene.biome !== undefined) {
    builder.biome(scene.biome);
  }
  scene.build(builder);
  return builder;
}

/** The first view of a scene again at the larger size. */
function largeCopy(view: View): View {
  return { ...view, id: `${view.id}-large`, ...LARGE_SIZE, tags: [...view.tags, "large"] };
}

/** A view turned by a fraction of a pixel, to measure what such a shift alone does to the metrics. */
function jitterCopy(view: View): View {
  return {
    ...view,
    id: `${view.id}~jitter`,
    yaw: Math.round((view.yaw + JITTER.yaw) * 100) / 100,
    pitch: Math.round((view.pitch + JITTER.pitch) * 100) / 100,
    tags: ["calibration"],
    jitterOf: view.id,
  };
}

/** The manifest of all scenes: their views, a larger copy of each scene's first view, and the calibration copies. */
export function buildManifest(): Manifest {
  const views: View[] = [];
  const actors: Manifest["actors"] = [];
  SCENES.forEach((scene, index) => {
    const builder = buildScene(index);
    const players = actorsAt(scene.name, builder.origin);
    const standing = players.map((actor): [number, number, number] => [actor.x, actor.y, actor.z]);
    for (const view of builder.views) {
      view.entities = [...builder.entities, ...standing].filter((at) => Math.hypot(at[0] - view.x, at[1] - view.y, at[2] - view.z) <= ENTITY_RANGE).length;
    }
    views.push(...builder.views);
    const first = builder.views[0];
    if (first !== undefined && !builder.views.some((view) => view.tags.includes("large"))) {
      views.push(largeCopy(first));
    }
    actors.push(...players);
  });
  // Views of generated terrain, found by `scout` (natural.ts); none until it has been run.
  views.push(...loadNaturalViews());
  const ids = new Set<string>();
  for (const view of views) {
    if (ids.has(view.id)) {
      throw new Error(`two views are called ${view.id}`);
    }
    ids.add(view.id);
  }
  // (views tagged `late` were added after the references were taken: they are left out of the count so
  // that the calibration copies, and their references, stay the ones they were)
  const plain = views.filter((view) => view.width !== LARGE_SIZE.width && !view.tags.includes("late"));
  const calibration = plain.filter((_, index) => index % JITTER_EVERY === 0).map(jitterCopy);
  return {
    version: 1,
    mcVersion: "26.1.2",
    clientOptions: CLIENT_OPTIONS,
    viewer: { viewDistance: 6, clouds: false, animationTicks: 0 },
    lobby: { x: 8.5, y: 120, z: 8.5 },
    actors,
    views: [...views, ...calibration],
  };
}
