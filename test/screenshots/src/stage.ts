/**
 * Puts the world and a camera player into the conditions of a view. Both capture paths go through
 * this, so the server is asked for exactly the same things whichever renderer is looking.
 *
 * The server's ticks are frozen while pictures are taken (nothing grows, flows, burns or walks). The
 * rain level only moves while ticks run, so for a change of weather the camera is first sent to the
 * lobby, far from every scene, the ticks run for a few seconds there, and are frozen again.
 */
import { ENTITY_RANGE, type Actor, type Manifest, type View, type Weather } from "./manifest.js";
import { sleep, type Session } from "./session.js";
import { byteAngle, inDimension } from "./scene.js";

/** The height of a player's eyes above their feet (`Avatar.DEFAULT_EYE_HEIGHT`). */
export const EYE_HEIGHT = 1.62;
/**
 * The eye height the game's camera actually has: 1.62 as the 32-bit float it keeps it in, after the
 * player's scale has been applied (the references' `meta.json` shows cameras this far above the feet).
 */
const CAMERA_EYE_HEIGHT = 1.619999885559082;

/**
 * Where the game's camera is for a view, to the last bit: the feet go where the teleport command puts
 * them and the eyes are a float's worth of 1.62 above. It is about a ten-millionth of a block below the
 * manifest's eye height, which matters where the game takes the block the camera is in (the rain's
 * columns are cut ten blocks above and below it): a view from a whole-numbered height is in the block
 * below.
 */
export function gameCameraY(view: View): number {
  return Number(coordinate(view.y - EYE_HEIGHT)) + CAMERA_EYE_HEIGHT;
}
/** How long the ticks run for a change of weather: the rain level moves 0.01 a tick, so 100 ticks and a margin. */
const WEATHER_SETTLE_MS = 8000;

/** Where the camera waits while the weather changes in the natural world: high over its middle, away from every view. */
export const NATURAL_LOBBY = { x: 8.5, y: 250, z: 8.5 };

/** How long the count of entities near a natural view may take to stop changing. */
const ENTITY_SETTLE_MS = 8000;
/** How long the server is given to run the ticks a view asks for and send what changed. */
const TICK_STEP_SETTLE_MS = 500;

/** The gamerules that keep the world still; the scene world is saved with them. */
export const STILL_WORLD_RULES: [string, string][] = [
  ["advance_time", "false"],
  ["advance_weather", "false"],
  ["random_tick_speed", "0"],
  ["spawn_mobs", "false"],
  // (players live on while the ticks are frozen, and who stands in water would drown between two views)
  ["drowning_damage", "false"],
];

/** Order views so that the weather changes as seldom as possible, keeping the manifest's order otherwise. */
export function captureOrder(views: View[]): View[] {
  const rank: Record<Weather, number> = { clear: 0, rain: 1, thunder: 2 };
  return views.map((view, index) => ({ view, index })).sort((a, b) => rank[a.view.weather] - rank[b.view.weather] || a.index - b.index).map((entry) => entry.view);
}

/** The conditions of the world as a capture run sets them, for one camera player. */
export class Stage {
  private weather: Weather | null = null;
  /** The world's age in ticks, read while frozen: it picks the moon's phase and moves rain. */
  gameTime = 0;

  /** `lobby`: where the camera waits while the weather changes (the manifest's for the scene world). */
  constructor(
    private readonly session: Session,
    private readonly manifest: Manifest,
    private readonly camera: string,
    private readonly lobby: { x: number; y: number; z: number } = manifest.lobby,
  ) {}

  /** Freeze the world. Call before anyone joins: no chunk is loaded yet, so nothing has ticked. */
  async freeze(): Promise<void> {
    for (const [rule, value] of STILL_WORLD_RULES) {
      await this.session.command(`gamerule ${rule} ${value}`);
    }
    await this.session.command("tick freeze");
  }

  /** Make the camera player a spectator and start in clear weather. Call once it has joined. */
  async start(): Promise<void> {
    // (The server image sets the `gamemode` property itself, so new players are not spectators already.)
    await this.session.command(`gamemode spectator ${this.camera}`);
    await this.setWeather("clear");
  }

  /** Stand the scene's players where they belong (they have joined as spectators: make them visible). */
  async placeActors(actors: Actor[]): Promise<void> {
    for (const actor of actors) {
      await this.session.command(`gamemode survival ${actor.name}`);
      await this.session.command(`tp ${actor.name} ${coordinate(actor.x)} ${coordinate(actor.y)} ${coordinate(actor.z)} ${byteAngle(actor.yaw)} ${byteAngle(actor.pitch)}`);
      for (const command of actor.commands ?? []) {
        await this.session.command(command);
      }
    }
  }

  /**
   * Put the world and the camera where a view needs them. Returns the view as it is to be captured: a
   * scene's as it is, a natural view with the entities the server has near it.
   */
  async show(view: View): Promise<View> {
    if (this.weather !== view.weather) {
      await this.setWeather(view.weather);
    }
    await this.session.command(`time set ${view.time}`);
    // ("No effect was removed" is no error: the camera was under none)
    await this.session.rcon.send(`effect clear ${this.camera}`);
    for (const effect of view.effects ?? []) {
      await this.session.command(`effect give ${this.camera} minecraft:${effect} infinite 0 true`);
    }
    await this.session.command(inDimension(view.dimension, `tp ${this.camera} ${coordinate(view.x)} ${coordinate(view.y - EYE_HEIGHT)} ${coordinate(view.z)} ${view.yaw} ${view.pitch}`));
    if (view.tick !== undefined) {
      // (once the entities there are loaded, which they are a moment after the camera comes: it is theirs to tick)
      await this.entitiesNear(view);
      await this.session.command(`tick step ${view.tick}`);
      await sleep(TICK_STEP_SETTLE_MS);
    }
    return view.world === "natural" ? { ...view, entities: await this.entitiesNear(view) } : view;
  }

  /**
   * How many entities other than players the server has within `ENTITY_RANGE` of a view's eye, once the
   * number has stopped changing: a world's own animals are loaded with their chunks, some time after
   * the camera arrives. (The ticks are frozen, so none comes or goes afterwards.)
   */
  private async entitiesNear(view: View): Promise<number> {
    const command = `execute positioned ${coordinate(view.x)} ${coordinate(view.y)} ${coordinate(view.z)} if entity @e[type=!minecraft:player,distance=..${ENTITY_RANGE}]`;
    let last = -1;
    let same = 0;
    const until = Date.now() + ENTITY_SETTLE_MS;
    while (Date.now() < until) {
      // ("Test failed" is the command's way of saying none: not an error here)
      const answer = await this.session.rcon.send(command);
      const count = Number(/count:\s*(\d+)/i.exec(answer)?.[1] ?? 0);
      same = count === last ? same + 1 : 0;
      last = count;
      if (same >= 3) {
        break;
      }
      await sleep(300);
    }
    return Math.max(0, last);
  }

  private async setWeather(weather: Weather): Promise<void> {
    const lobby = this.lobby;
    await this.session.command(inDimension(undefined, `tp ${this.camera} ${coordinate(lobby.x)} ${coordinate(lobby.y)} ${coordinate(lobby.z)} 0 0`));
    await this.session.command("tick unfreeze");
    await this.session.command(`weather ${weather}`);
    await sleep(WEATHER_SETTLE_MS);
    await this.session.command("tick freeze");
    this.weather = weather;
    this.gameTime = await this.queryGameTime();
  }

  /** The world's age in ticks now, as the server has it. */
  async queryGameTime(): Promise<number> {
    const answer = await this.session.command("time query gametime");
    // ("The game time is 167 tick(s)")
    return Number(/(\d+)/.exec(answer)?.[1] ?? 0);
  }
}

/**
 * A coordinate as a command takes it exactly: at most six decimals, and always with a decimal point (a
 * whole number without one means the middle of the block for x and z: `tp ... 5` goes to 5.5).
 */
export function coordinate(value: number): string {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Number.isInteger(rounded) ? `${rounded}.0` : String(rounded);
}
