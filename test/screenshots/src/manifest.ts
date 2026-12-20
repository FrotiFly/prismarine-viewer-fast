/**
 * The manifest: every view the screenshot tests take, with the conditions it is taken in. Both capture
 * paths (the real client, `capture-client.ts`, and the viewer, `capture-viewer.ts`) read it and nothing
 * else, so they are asked for exactly the same pictures. `cli.ts manifest` writes it from the scenes.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { MANIFEST } from "./paths.js";

/** The sky's state for a view. */
export type Weather = "clear" | "rain" | "thunder";

/**
 * The moment of their animations at which everything in a view is held, in both renderers. What is not
 * named is at rest: standing, arms as they are at an age of one tick, lids shut.
 */
export interface Hold {
  /** Ticks an entity has lived: where its idle arms have swayed to. */
  age?: number;
  /** 0..1 through a swing of the arm (the right one unless `attackArm` says). */
  attack?: number;
  attackArm?: "left" | "right";
  /** Red from being hurt. */
  hurt?: boolean;
  /** Ticks since it died: how far it has fallen over. */
  death?: number;
  /** The walk's position and speed (walkAnimationPos, walkAnimationSpeed). */
  walk?: [number, number];
  /** 0..1: how far chests and shulker boxes are open. */
  lid?: number;
  /** Ticks since a bell was rung, and the side it was rung from. */
  bell?: [number, string];
  /** 0..1 through a pot's wobble. */
  pot?: number;
  /** An enchanting table's book: its time, its page, how far it is open, and its turn (radians). */
  book?: [number, number, number, number];
  /** Name tags are drawn (they are not otherwise: the HUD is hidden). */
  names?: boolean;
}

/** One picture: where the eye is, where it looks and in what conditions. */
export interface View {
  /** `<scene>/<name>`; also the picture's file name (with `/` as `__`). */
  id: string;
  scene: string;
  /** The eye (not the feet), in world coordinates. */
  x: number;
  y: number;
  z: number;
  /** The game's angles in degrees: yaw 0 looks south (+z), 90 west (-x); pitch positive looks down. */
  yaw: number;
  pitch: number;
  /** Vertical field of view in degrees (the game's FOV setting; three.js's `fov`). */
  fov: number;
  width: number;
  height: number;
  /** Time of day in ticks (`time set`). */
  time: number;
  weather: Weather;
  /** The game's Smooth Lighting option, and the viewer's corresponding mode. */
  smooth: boolean;
  /**
   * How many entities (the scene's own, and players standing in it) are within `ENTITY_RANGE` blocks of
   * the eye. A server sends entities after their chunks, so a renderer has the whole view only once it
   * has this many.
   */
  entities: number;
  tags: string[];
  /** For a calibration view: the view it is a slightly turned copy of (see `calibrate.ts`). */
  jitterOf?: string;
  /**
   * The world the view is of: absent for the scene world, `"natural"` for the generated survival
   * world (`natural.ts`). In a natural view `entities` is counted on the server when the view is shown.
   */
  world?: "natural";
  /**
   * The game's cloud setting for this view (`renderClouds`: Fast, the flat layer, or Fancy, boxes); absent:
   * off, as `CLIENT_OPTIONS` has it for every other view.
   */
  clouds?: "fast" | "fancy";
  /** The game's Mipmap Levels for this view (1 to 4); absent: none, as `CLIENT_OPTIONS` has it. */
  mipmaps?: number;
  /** The moment animations are held at; absent: everything at rest. */
  hold?: Hold;
  /** The dimension the view is in: absent for the overworld. */
  dimension?: "the_nether" | "the_end";
  /** Effects the camera is under for the view (without end, and without their particles): none when absent. */
  effects?: ("night_vision" | "blindness")[];
  /**
   * Ticks the server runs once the camera is there, the world being frozen otherwise: for what the server works
   * out only as its entities tick, such as their being on fire (their shared flag). Only the chunks around the
   * camera tick, and the scenes are further apart than that.
   */
  tick?: number;
}

/** The world a view is of, and so which kind of server serves it (session.ts). */
export function projectOf(view: View): "scenes" | "natural" {
  return view.world === "natural" ? "natural" : "scenes";
}

/** A player who stands in a scene (a second connection, in both capture paths). */
export interface Actor {
  name: string;
  /** The scene they stand in. */
  scene: string;
  /** Feet position and the game's angles. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** Commands run once they stand there (what they are given to wear and hold). */
  commands?: string[];
  /** Whether they sneak, and the hand they use an item with, throughout. */
  sneak?: boolean;
  use?: "main" | "off";
}

/** Everything both capture paths need. */
export interface Manifest {
  version: 1;
  mcVersion: string;
  /** The client's options.txt entries, all of them that bear on the picture. */
  clientOptions: Record<string, string>;
  /** How the viewer is set up to match. */
  viewer: { viewDistance: number; clouds: boolean; animationTicks: number };
  /** Where the camera waits while the weather changes (away from every scene). */
  lobby: { x: number; y: number; z: number };
  actors: Actor[];
  views: View[];
}

/**
 * The client settings the reference screenshots are taken with. The Fast preset
 * (`net.minecraft.client.GraphicsPreset.apply`, case FAST) is the starting point; where a line differs
 * from it the comment says why. `ao` is switched per view (`View.smooth`).
 */
export const CLIENT_OPTIONS: Record<string, string> = {
  // --- the camera ---
  fov: "0.125", // stored as (degrees - 70) / 40: 75 degrees, the viewer's field of view
  fovEffectScale: "0.0", // no widening from speed or flying
  bobView: "false",
  screenEffectScale: "0.0",
  damageTiltStrength: "0.0",
  // --- light ---
  gamma: "0.5", // Brightness 50%, the default; the viewer's lightmap port has the same BrightnessFactor
  ao: "true",
  // --- Fast preset values ---
  graphicsPreset: '"custom"',
  entityShadows: "false",
  improvedTransparency: "false",
  textureFiltering: "0", // none
  maxAnisotropyBit: "1",
  particles: "2", // minimal (Fast has "decreased"); the viewer draws no particles
  // --- differences from Fast, to match what the viewer draws ---
  renderDistance: "6", // a headless camera's usual view distance (Fast: 8)
  simulationDistance: "5",
  renderClouds: '"false"', // clouds drift with world age and add noise (the `clouds` views turn them on)
  cloudRange: "32",
  mipmapLevels: "0", // the viewer samples the atlas without mipmaps (Fast: 2)
  biomeBlendRadius: "0", // the viewer tints by the block's own biome (Fast: 1, a 3x3 blend)
  cutoutLeaves: "true", // the viewer draws leaves with holes, as Fancy does (Fast: opaque leaves)
  weatherRadius: "10", // the viewer's rain reaches 10 blocks (Fast: 5)
  entityDistanceScaling: "1.0", // Fast: 0.75, which hides distant entities sooner
  chunkSectionFadeInTime: "0.0", // new sections appear at once instead of fading in
  vignette: "false",
  glintSpeed: "0.0", // the glint of enchanted things held still (the viewer holds it for a still picture)
  glintStrength: "0.75", // the default
  // --- running unattended ---
  enableVsync: "false",
  maxFps: "60",
  inactivityFpsLimit: '"minimized"',
  pauseOnLostFocus: "false",
  onboardAccessibility: "false",
  skipMultiplayerWarning: "true",
  joinedFirstServer: "true",
  tutorialStep: "none",
  realmsNotifications: "false",
  narrator: "0",
  guiScale: "1",
};

/** Read the committed manifest. */
export function loadManifest(file: string = MANIFEST): Manifest {
  return JSON.parse(readFileSync(file, "utf8")) as Manifest;
}

/** Write the manifest, one view per line so that a change to the scenes reads well in a diff. */
export function saveManifest(manifest: Manifest, file: string = MANIFEST): void {
  const { views, ...rest } = manifest;
  const head = JSON.stringify(rest, null, 2).replace(/\n}$/, "");
  const lines = views.map((view) => `    ${JSON.stringify(view)}`).join(",\n");
  writeFileSync(file, `${head},\n  "views": [\n${lines}\n  ]\n}\n`);
}

/**
 * Entities within this many blocks of the eye are counted in `View.entities`. Every entity type is sent
 * to a client at least 64 blocks away (`EntityType.clientTrackingRange`, at a view distance of 6 chunks).
 */
export const ENTITY_RANGE = 56;

/** The file name of a view's picture. */
export function viewFile(id: string): string {
  return `${id.replaceAll("/", "__")}.png`;
}

/**
 * The views picked by `--only` words: each word matches an id prefix, a scene or a tag, or is
 * `weather=<clear|rain|thunder>` (which also picks the calibration copies taken in that weather). All
 * when none are given.
 */
export function selectViews(views: View[], only: string[]): View[] {
  if (only.length === 0) {
    return views;
  }
  return views.filter((view) => only.some((word) => view.id === word || view.id.startsWith(`${word}/`) || view.scene === word || view.tags.includes(word) || word === `weather=${view.weather}`));
}
