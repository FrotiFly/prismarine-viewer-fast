import {Bot} from "mineflayer";
import {ChildProcess, ForkOptions} from "child_process";

/** The game's own data the viewer draws by, as readGameData returns it (each part optional). */
export interface GameData {
    /** data/minecraft/timeline/day.json: sky, fog, light and clouds over the day */
    timeline?: unknown;
    /** data/minecraft/timeline/moon.json: the moon's phases */
    moon?: unknown;
    /** data/minecraft/dimension_type/<dimension>.json */
    dimension?: unknown;
    /** Every dimension type by name (overworld, the_nether, the_end): the viewer draws the one the bot is in */
    dimensions?: Record<string, unknown>;
    /** data/minecraft/worldgen/biome/*.json by name */
    biomes?: Record<string, unknown>;
    /** The path of the game's own entity, block entity and item models (models.json) */
    models?: string;
}

export function mineflayer(bot: Bot, settings: {
    /** How far to see, in chunks (6). `bot.viewer.setViewDistance(chunks)` changes it later. */
    viewDistance?: number;
    firstPerson?: boolean;
    port?: number;
    prefix?: string;
    /** The interface to listen on (all of them by default) */
    host?: string;
} & GameData);

/** Read a folder of the game's data (`npm run game-data` writes game-data/<version>) */
export function readGameData(dir: string, options?: { dimension?: string }): GameData;

export function standalone(options: {
    version: versions;
    world: (x: number, y: number, z: number) => 0 | 1;
    center?: Vec3;
    viewDistance?: number;
    port?: number;
    prefix?: string;
});

/**
 * Start lib/renderProcess.js (the headless renderer, see its header for the messages) as a process of its own,
 * with the settings that keep its memory small. The options are child_process.fork's.
 */
export function forkRenderer(options?: ForkOptions): ChildProcess;

export function headless(bot: Bot, settings: {
    viewDistance?: number;
    output?: string;
    frames?: number;
    width?: number;
    height?: number;
    logFFMPEG?: boolean;
    jpegOption: any;
});

export const viewer: {
    Viewer: any;
    WorldView: any;
    MapControls: any;
    Entitiy: any;
    getBufferFromStream: (stream: any) => Promise<Buffer>;
};

export const supportedVersions: versions[];
export type versions = '1.8.8' | '1.9.4' | '1.10.2' | '1.11.2' | '1.12.2' | '1.13.2' | '1.14.4' | '1.15.2' | '1.16.1' | '1.16.4' | '1.17.1' | '1.18.1';
