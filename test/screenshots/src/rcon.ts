/**
 * A Minecraft RCON client (the Source RCON protocol the server speaks on `rcon.port`): log in, send a
 * command, read its answer. One command at a time, answered in order.
 */
import { Socket } from "node:net";

const LOGIN = 3;
const COMMAND = 2;

/** One RCON packet: the request id it answers, its type and its text. */
export interface RconPacket {
  id: number;
  type: number;
  body: string;
}

/** A packet as bytes: length, id, type (each a little-endian int32), the body and two zero bytes. */
export function encodePacket(packet: RconPacket): Buffer {
  const body = Buffer.from(packet.body, "utf8");
  const out = Buffer.alloc(14 + body.length);
  out.writeInt32LE(10 + body.length, 0);
  out.writeInt32LE(packet.id, 4);
  out.writeInt32LE(packet.type, 8);
  body.copy(out, 12);
  return out;
}

/** The whole packets at the front of `buffer`, and what is left of it (a packet still arriving). */
export function decodePackets(buffer: Buffer): { packets: RconPacket[]; rest: Buffer } {
  const packets: RconPacket[] = [];
  let at = 0;
  while (buffer.length - at >= 4) {
    const length = buffer.readInt32LE(at);
    if (buffer.length - at - 4 < length) {
      break;
    }
    packets.push({ id: buffer.readInt32LE(at + 4), type: buffer.readInt32LE(at + 8), body: buffer.toString("utf8", at + 12, at + 4 + length - 2) });
    at += 4 + length;
  }
  return { packets, rest: buffer.subarray(at) };
}

/** Where a server's RCON listens and its password. */
export interface RconOptions {
  host: string;
  port: number;
  password: string;
  /** How long a command may take to be answered, by default. */
  timeoutMs?: number;
}

/** A connection to a server's RCON. */
export class RconClient {
  private socket: Socket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private nextId = 1;
  private readonly waiting = new Map<number, { resolve: (body: string) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  /** Commands queued behind the one being answered. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: RconOptions) {}

  /** Connect and log in; rejects when the server refuses the password or cannot be reached. */
  async connect(): Promise<void> {
    const socket = new Socket();
    this.socket = socket;
    socket.on("data", (data: Buffer) => {
      this.receive(data);
    });
    socket.on("error", (error) => {
      this.failAll(error);
    });
    socket.on("close", () => {
      this.failAll(new Error("RCON connection closed"));
    });
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.connect(this.options.port, this.options.host, () => {
        socket.off("error", reject);
        resolve();
      });
    });
    const id = this.nextId++;
    const answer = this.answerTo(id, this.options.timeoutMs ?? 20_000);
    socket.write(encodePacket({ id, type: LOGIN, body: this.options.password }));
    await answer;
  }

  /** Send a command and resolve with the server's answer (in order with the commands sent before it). */
  send(command: string, { timeoutMs }: { timeoutMs?: number } = {}): Promise<string> {
    const next = this.queue.then(() => {
      const socket = this.socket;
      if (socket === null) {
        throw new Error("RCON is not connected");
      }
      const id = this.nextId++;
      const answer = this.answerTo(id, timeoutMs ?? this.options.timeoutMs ?? 20_000);
      socket.write(encodePacket({ id, type: COMMAND, body: command }));
      return answer;
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Close the connection. */
  close(): void {
    this.socket?.destroy();
    this.socket = null;
  }

  private answerTo(id: number, timeoutMs: number): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`RCON: no answer within ${timeoutMs} ms`));
      }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
    });
  }

  private receive(data: Buffer): void {
    const { packets, rest } = decodePackets(Buffer.concat([this.buffer, data]));
    this.buffer = rest;
    for (const packet of packets) {
      // A refused login answers with id -1, for the (only) request waiting: the login
      const refused = packet.id === -1;
      const id = refused ? this.waiting.keys().next().value : packet.id;
      const entry = id === undefined ? undefined : this.waiting.get(id);
      if (id === undefined || entry === undefined) {
        continue;
      }
      clearTimeout(entry.timer);
      this.waiting.delete(id);
      if (refused) {
        entry.reject(new Error("RCON refused the password"));
      } else {
        entry.resolve(packet.body);
      }
    }
  }

  private failAll(error: Error): void {
    for (const [id, entry] of this.waiting) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.waiting.delete(id);
    }
  }
}
