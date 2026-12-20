/**
 * The caller's side of the renderer process: the renderer (three.js, meshing results, relighting, texture
 * loads) runs in a process of its own so that none of it can hold up the caller's loop. This module is
 * the plain bookkeeping for talking to it: forwarding world events, and matching frame replies to
 * requests. No bot and no child process here, so it can be tested.
 */
import { EventEmitter } from "node:events";

/** What is sent to the renderer process. */
export type RendererRequest =
  | { type: "init"; version: string; width: number; height: number; viewDistance: number; timeline: unknown; dimension: unknown; dimensions?: Record<string, unknown>; biomes?: Record<string, unknown> | undefined; models?: string | undefined }
  | { type: "events"; events: WorldEvent[]; at: number }
  | {
      type: "frame";
      id: number;
      camera: { x: number; y: number; z: number; yaw: number; pitch: number };
      environment: Record<string, unknown>;
      marks: { id: number; kind: string; x: number; y: number }[];
      /** Finish meshing what has been sent before taking the picture: `true`, or at most this many ms. */
      waitForChunks?: boolean | number;
    };

/** What comes back from it. */
export type RendererReply =
  | { type: "ready" }
  | { type: "error"; message: string }
  | { type: "frame"; id: number; jpeg?: Uint8Array; annotated?: Uint8Array; renderMs?: number; pending?: number; behindMs?: number; queued?: number; error?: string };

/** One thing a WorldView reported, as plain data. */
export interface WorldEvent {
  name: string;
  data: unknown;
}

/** A rendered frame as the renderer returns it. */
export interface RenderedFrame {
  jpeg: Buffer;
  annotated: Buffer;
  /** How long the renderer took. */
  renderMs: number;
  /** Sections still being re-meshed when the picture was taken. */
  pending: number;
  /** How long the oldest world event the picture does not yet show had been waiting (0: it shows all). */
  behindMs: number;
}

/** The world events a viewer needs; everything else a WorldView emits stays on the caller's side. */
export const FORWARDED_EVENTS: ReadonlySet<string> = new Set(["loadChunk", "unloadChunk", "blockUpdate", "entity", "lightPacket", "primitive", "blockAction", "biomeSeed", "seaLevel", "blockEntityData", "tickingState"]);

/** What identifies the thing an event is about, when a later event of the same kind replaces an earlier one. */
export function replacementKey(event: WorldEvent): string | null {
  const data = (event.data ?? {}) as { pos?: { x: number; y: number; z: number }; id?: number };
  if (event.name === "blockUpdate" && data.pos !== undefined) {
    return `b:${Math.floor(data.pos.x)},${Math.floor(data.pos.y)},${Math.floor(data.pos.z)}`;
  }
  // An entity's position or heading and nothing else: only where it is now matters.
  if (event.name === "entity" && data.id !== undefined && Object.keys(data).every((key) => key === "id" || key === "pos" || key === "yaw" || key === "pitch")) {
    return `e:${data.id}`;
  }
  return null;
}

/**
 * Collects world events and sends them on in batches, so that thousands of small events a second (a
 * forest fire, a crowd of mobs moving) cost a handful of messages. Within a batch a later change to the
 * same block, or a later move of the same entity, replaces the earlier one.
 */
export class EventBatcher {
  private events: WorldEvent[] = [];
  private readonly index = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly send: (request: RendererRequest) => void,
    private readonly intervalMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Add an event; it is sent with the next batch. */
  add(event: WorldEvent): void {
    const key = replacementKey(event);
    const earlier = key === null ? undefined : this.index.get(key);
    if (earlier !== undefined) {
      this.events[earlier] = event;
    } else {
      if (key !== null) {
        this.index.set(key, this.events.length);
      }
      this.events.push(event);
    }
    this.timer ??= setTimeout(() => {
      this.flush();
    }, this.intervalMs);
  }

  /** Send what has been collected now (before asking for a picture, so that it shows it). */
  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.events.length === 0) {
      return;
    }
    const events = this.events;
    this.events = [];
    this.index.clear();
    this.send({ type: "events", events, at: this.now() });
  }

  /** Drop what has been collected and stop. */
  close(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.events = [];
    this.index.clear();
  }
}

/**
 * An emitter to hand a WorldView in place of a viewer: whatever the WorldView emits for a viewer is
 * passed to `forward` as plain data; listeners (the WorldView's own) still work as on any emitter.
 */
export function forwardingEmitter(forward: (event: WorldEvent) => void): EventEmitter {
  const emitter = new EventEmitter();
  const emit = emitter.emit.bind(emitter);
  emitter.emit = (name: string | symbol, ...args: unknown[]): boolean => {
    if (typeof name === "string" && FORWARDED_EVENTS.has(name)) {
      forward({ name, data: args[0] });
    }
    return emit(name, ...args);
  };
  return emitter;
}

/** Frame requests awaiting their reply, each with a time limit. */
export class FrameRequests {
  private nextId = 1;
  private readonly waiting = new Map<number, { resolve: (frame: RenderedFrame) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();

  constructor(private readonly timeoutMs: number) {}

  /** Register a request; the promise settles when its reply arrives, the limit passes, or all fail. */
  open(timeoutMs: number = this.timeoutMs): { id: number; frame: Promise<RenderedFrame> } {
    const id = this.nextId++;
    const frame = new Promise<RenderedFrame>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`the renderer did not return frame ${id} within ${timeoutMs} ms`));
      }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
    });
    return { id, frame };
  }

  /** Settle the request a reply belongs to; replies to requests that have timed out are dropped. */
  settle(reply: Extract<RendererReply, { type: "frame" }>): void {
    const request = this.waiting.get(reply.id);
    if (request === undefined) {
      return;
    }
    this.waiting.delete(reply.id);
    clearTimeout(request.timer);
    if (reply.error !== undefined || reply.jpeg === undefined) {
      request.reject(new Error(`the renderer failed: ${reply.error ?? "no picture"}`));
      return;
    }
    const jpeg = Buffer.from(reply.jpeg);
    request.resolve({
      jpeg,
      annotated: reply.annotated === undefined ? jpeg : Buffer.from(reply.annotated),
      renderMs: reply.renderMs ?? 0,
      pending: reply.pending ?? 0,
      behindMs: reply.behindMs ?? 0,
    });
  }

  /** Fail every waiting request (the renderer has gone). */
  failAll(reason: string): void {
    for (const [id, request] of this.waiting) {
      clearTimeout(request.timer);
      request.reject(new Error(reason));
      this.waiting.delete(id);
    }
  }

  /** How many requests are waiting. */
  get size(): number {
    return this.waiting.size;
  }
}
