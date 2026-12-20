/**
 * How a scene is written: a scene is built by commands relative to its own origin on the flat world
 * (the first air block above the grass at its centre), and names the views taken of it. The scenes
 * stand far enough apart that none is in sight of another.
 */
import type { Hold, View, Weather } from "./manifest.js";

/** Blocks between scene origins: more than the view distance (6 chunks) plus what a scene spans. */
export const SCENE_SPACING = 192;
/** How far from its origin a scene may build, and how far its biome is set. */
export const SCENE_REACH = 40;
/** Scenes per row of the grid. */
const GRID_COLUMNS = 10;
/** The first scene's origin: away from the world spawn, whose chunks tick when the server starts. */
const GRID_START = 1024;
/** The y of the first air block above the flat world's grass. */
export const GROUND_Y = -60;
/** Commands change at most this many blocks at once (the `max_block_modifications` default). */
const FILL_LIMIT = 32768;

/** The camera's picture (640x360) and vertical field of view. */
export const CAMERA_SIZE = { width: 640, height: 360 };
export const LARGE_SIZE = { width: 1280, height: 720 };
export const FOV = 75;
export const NOON = 6000;

export type Point = readonly [number, number, number];

/** What a view may set besides where it is. */
export interface ViewOptions {
  time?: number;
  weather?: Weather;
  smooth?: boolean;
  tags?: string[];
  large?: boolean;
  /** The game's cloud layer on, flat or in boxes (`View.clouds`); off otherwise. */
  clouds?: "fast" | "fancy";
  /** The game's Mipmap Levels (`View.mipmaps`); none otherwise. */
  mipmaps?: number;
  /** The moment animations are held at (`View.hold`). */
  hold?: Hold;
  /** Effects the camera is under (`View.effects`). */
  effects?: CameraEffect[];
  /** Ticks the server runs once the camera is there (`View.tick`). */
  tick?: number;
}

/** An effect that changes what the camera sees, as the `effect` command names it. */
export type CameraEffect = "night_vision" | "blindness";

/** A scene: its name, the tags all its views carry, optionally a biome for its ground, and how to build it. */
export interface Scene {
  name: string;
  tags: string[];
  biome?: string;
  /**
   * Its commands draw from the server's random (`place feature` grows a different tree each time), so
   * every build of the world gives another scene: its references are retaken whenever the world is
   * built again (`staleReferences`).
   */
  unrepeatable?: boolean;
  /** The dimension it is built in: absent for the overworld. Its ground is then at `DIMENSION_GROUND_Y`. */
  dimension?: Dimension;
  build(builder: SceneBuilder): void;
}

/** A dimension other than the overworld, as a command names it after `minecraft:`. */
export type Dimension = "the_nether" | "the_end";

/** Where a scene's ground is in the nether or the end, whose worlds begin at y 0. */
export const DIMENSION_GROUND_Y = 64;

/** A command run in a dimension (the overworld when none is named). */
export function inDimension(dimension: Dimension | undefined, command: string): string {
  return `execute in minecraft:${dimension ?? "overworld"} run ${command}`;
}

/** The world origin of the scene at an index of the grid. */
export function sceneOrigin(index: number): Point {
  return [GRID_START + (index % GRID_COLUMNS) * SCENE_SPACING, GROUND_Y, GRID_START + Math.floor(index / GRID_COLUMNS) * SCENE_SPACING];
}

/**
 * An angle (degrees) the server can send exactly. It sends an entity's yaw and pitch in a byte (Mth.packDegrees:
 * steps of 360/256, rounded down) but now and then in full (ClientboundEntityPositionSyncPacket, every 400
 * updates or so): a client that has been watching longer would otherwise see the entity turned a little
 * differently from one that has just come, as the game's client and the viewer's bot do.
 */
export function byteAngle(degrees: number): number {
  return (Math.round((degrees * 256) / 360) * 360) / 256;
}

/** The game's yaw and pitch (degrees, two decimals) that look from one point at another. */
export function lookAt(eye: Point, target: Point): { yaw: number; pitch: number } {
  const dx = target[0] - eye[0];
  const dy = target[1] - eye[1];
  const dz = target[2] - eye[2];
  const yaw = (Math.atan2(-dx, dz) * 180) / Math.PI;
  const pitch = (-Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
  // (+ 0 turns a negative zero into zero)
  return { yaw: Math.round(yaw * 100) / 100 + 0, pitch: Math.round(pitch * 100) / 100 + 0 };
}

/** Split a box into boxes of at most `limit` blocks, cutting along x. */
export function splitBox(from: Point, to: Point, limit: number = FILL_LIMIT): [Point, Point][] {
  const low: Point = [Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.min(from[2], to[2])];
  const high: Point = [Math.max(from[0], to[0]), Math.max(from[1], to[1]), Math.max(from[2], to[2])];
  const slab = (high[1] - low[1] + 1) * (high[2] - low[2] + 1);
  const columns = Math.max(1, Math.floor(limit / slab));
  const boxes: [Point, Point][] = [];
  for (let x = low[0]; x <= high[0]; x += columns) {
    boxes.push([
      [x, low[1], low[2]],
      [Math.min(high[0], x + columns - 1), high[1], high[2]],
    ]);
  }
  return boxes;
}

/** Collects one scene's commands and views. Coordinates are relative to the scene's origin. */
export class SceneBuilder {
  readonly commands: string[] = [];
  readonly views: View[] = [];
  /** Where every entity the scene summons stands (world coordinates). */
  readonly entities: Point[] = [];

  constructor(
    readonly scene: Scene,
    readonly origin: Point,
  ) {}

  /** A relative point in world coordinates. */
  at(point: Point): Point {
    return [this.origin[0] + point[0], this.origin[1] + point[1], this.origin[2] + point[2]];
  }

  private coords(point: Point): string {
    return this.at(point).join(" ");
  }

  /** Run a command as written (world coordinates). */
  raw(command: string): void {
    this.commands.push(command);
  }

  /** Place one block (a block id with an optional state and NBT, without `minecraft:`). */
  set(point: Point, block: string): void {
    this.commands.push(`setblock ${this.coords(point)} minecraft:${block}`);
  }

  /** Fill a box with a block; `mode` is the fill command's (`hollow`, `outline`, `replace <block>`, ...). */
  fill(from: Point, to: Point, block: string, mode = ""): void {
    for (const [low, high] of splitBox(this.at(from), this.at(to))) {
      this.commands.push(`fill ${low.join(" ")} ${high.join(" ")} minecraft:${block}${mode === "" ? "" : ` ${mode}`}`);
    }
  }

  /** Set the biome of the scene's whole reach. */
  /** Fill the scene's ground and the air above it (up to `top`) with a biome. */
  biome(biome: string, top = 27): void {
    const reach = SCENE_REACH;
    for (const [low, high] of splitBox(this.at([-reach, -4, -reach]), this.at([reach, top, reach]))) {
      this.commands.push(`fillbiome ${low.join(" ")} ${high.join(" ")} minecraft:${biome}`);
    }
  }

  /**
   * Summon an entity facing a yaw (the game's degrees). It is given no AI and never despawns; passing
   * any NBT also keeps the game from randomising it (baby zombies, armour).
   */
  summon(type: string, point: Point, yaw: number, nbt = ""): void {
    const p = this.at(point);
    this.entities.push(p);
    const extra = nbt === "" ? "" : `,${nbt}`;
    this.commands.push(`summon minecraft:${type} ${p[0]} ${p[1]} ${p[2]} {NoAI:1b,Silent:1b,PersistenceRequired:1b,NoGravity:1b,Rotation:[${byteAngle(yaw)}f,0f]${extra}}`);
  }

  /** Summon something that is not a mob (an item, a frame, a stand): just its own NBT. */
  summonRaw(type: string, point: Point, nbt: string): void {
    const p = this.at(point);
    this.entities.push(p);
    this.commands.push(`summon minecraft:${type} ${p[0]} ${p[1]} ${p[2]} ${nbt}`);
  }

  /** A view from an eye position looking at a target. */
  view(name: string, eye: Point, target: Point, options: ViewOptions = {}): void {
    const position = this.at(eye);
    const size = options.large === true ? LARGE_SIZE : CAMERA_SIZE;
    const tags = [...this.scene.tags, ...(options.tags ?? []), ...(options.large === true ? ["large"] : [])];
    this.views.push({
      id: `${this.scene.name}/${name}`,
      scene: this.scene.name,
      x: position[0],
      y: position[1],
      z: position[2],
      ...lookAt(eye, target),
      fov: FOV,
      ...size,
      time: options.time ?? NOON,
      weather: options.weather ?? "clear",
      smooth: options.smooth ?? true,
      entities: 0,
      tags: [...new Set(tags)],
      ...(options.clouds === undefined ? {} : { clouds: options.clouds }),
      ...(options.mipmaps === undefined ? {} : { mipmaps: options.mipmaps }),
      ...(options.hold === undefined ? {} : { hold: options.hold }),
      ...(this.scene.dimension === undefined ? {} : { dimension: this.scene.dimension }),
      ...(options.effects === undefined ? {} : { effects: options.effects }),
      ...(options.tick === undefined ? {} : { tick: options.tick }),
    });
  }

  /** Views from points on a circle around a target, all looking at it. */
  ring(prefix: string, target: Point, radius: number, height: number, count: number, options: ViewOptions = {}): void {
    for (let index = 0; index < count; index++) {
      const angle = (index / count) * 2 * Math.PI + 0.35;
      const eye: Point = [
        Math.round((target[0] + Math.sin(angle) * radius) * 100) / 100,
        target[1] + height,
        Math.round((target[2] + Math.cos(angle) * radius) * 100) / 100,
      ];
      this.view(`${prefix}${index + 1}`, eye, target, options);
    }
  }
}

/** One thing shown in a row of things: a block, with what it needs around it. */
export interface Exhibit {
  /** The block, placed at the exhibit's spot (omit for an exhibit made only of `extra`). */
  block?: string;
  /** The block under it (default: the grass that is there). */
  below?: string;
  /** More blocks, relative to the exhibit's spot. */
  extra?: [Point, string][];
}

/** How a row of exhibits is laid out and viewed. */
export interface RowOptions {
  /** Blocks between exhibits along x (default 2) and between rows along z (default 3). */
  spacing?: number;
  rowSpacing?: number;
  perRow?: number;
  /** Views to take besides the standard ones. */
  viewOptions?: ViewOptions;
  /** Skip the standard views (the scene adds its own). */
  noViews?: boolean;
}

/**
 * Lay exhibits out in rows along x (rows going back along z) and take the standard views of them: from
 * the front, from behind, from above, from afar, along the rows from both front corners, and close
 * looks all along the rows. Returns the size of the layout.
 */
export function exhibitRows(builder: SceneBuilder, exhibits: Exhibit[], options: RowOptions = {}): { width: number; depth: number } {
  const spacing = options.spacing ?? 2;
  const rowSpacing = options.rowSpacing ?? 3;
  const perRow = options.perRow ?? 10;
  const rows = Math.ceil(exhibits.length / perRow);
  const width = (Math.min(perRow, exhibits.length) - 1) * spacing;
  const depth = (rows - 1) * rowSpacing;
  const x0 = -Math.floor(width / 2);
  exhibits.forEach((exhibit, index) => {
    const spot: Point = [x0 + (index % perRow) * spacing, 0, Math.floor(index / perRow) * rowSpacing];
    if (exhibit.below !== undefined) {
      builder.set([spot[0], -1, spot[2]], exhibit.below);
    }
    for (const [offset, block] of exhibit.extra ?? []) {
      builder.set([spot[0] + offset[0], offset[1], spot[2] + offset[2]], block);
    }
    if (exhibit.block !== undefined) {
      builder.set(spot, exhibit.block);
    }
  });
  if (options.noViews === true) {
    return { width, depth };
  }
  const centre: Point = [x0 + width / 2 + 0.5, 0.5, depth / 2 + 0.5];
  // The horizontal field of view at 16:9 and 75 degrees vertical is about 107 degrees.
  const back = Math.max(4, (width / 2 + 1.5) / 1.3);
  const view = options.viewOptions ?? {};
  builder.view("front", [centre[0], 2.6, -back], centre, view);
  builder.view("behind", [centre[0], 3.1, depth + 1 + back * 0.8], centre, view);
  builder.view("above", [centre[0], Math.max(7, back * 1.1), centre[2] - 0.6], centre, view);
  builder.view("far", [centre[0] + 3, 6, -back * 2.4], centre, view);
  // Along the rows from each front corner, so that the side faces show.
  builder.view("oblique-left", [x0 - 2.2, 2.2, -2.4], [x0 + Math.min(width, 9), 0.5, depth / 2 + 0.5], view);
  builder.view("oblique-right", [x0 + width + 3.2, 2.2, -2.4], [x0 + width - Math.min(width, 9) + 1, 0.5, depth / 2 + 0.5], view);
  // Close looks, one for every stretch of the rows a picture takes in from 3.5 blocks away.
  const stretch = 8;
  const stretches = Math.max(1, Math.ceil((width + 2) / stretch));
  for (let index = 0; index < stretches; index++) {
    const x = x0 + ((index + 0.5) * (width + 1)) / stretches;
    builder.view(`near-${index + 1}`, [x, 1.9, -3.5], [x, 0.5, depth / 2 + 0.5], view);
    if (rows >= 3) {
      // The back rows are far from the front: look at them from behind as well.
      builder.view(`near-back-${index + 1}`, [x, 1.9, depth + 4.5], [x, 0.5, depth / 2 + 0.5], view);
    }
  }
  return { width, depth };
}
