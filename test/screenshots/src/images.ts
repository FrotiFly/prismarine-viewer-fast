/** Reading and writing PNG files as pixels, with the `canvas` package the viewer already depends on. */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Picture } from "./metrics.js";
import { VIEWER_DIR } from "./paths.js";

interface Canvas2D {
  drawImage(image: unknown, x: number, y: number): void;
  getImageData(x: number, y: number, width: number, height: number): { data: Uint8ClampedArray };
  createImageData(width: number, height: number): { data: Uint8ClampedArray };
  putImageData(data: unknown, x: number, y: number): void;
}
interface CanvasModule {
  createCanvas(width: number, height: number): { getContext(kind: "2d"): Canvas2D; toBuffer(type: "image/png"): Buffer };
  Image: new () => { src: Buffer; width: number; height: number };
}

const canvas = createRequire(join(VIEWER_DIR, "index.js"))("canvas") as CanvasModule;

/** Decode a PNG file. */
export function readPng(file: string): Picture {
  const image = new canvas.Image();
  image.src = readFileSync(file);
  const surface = canvas.createCanvas(image.width, image.height);
  const context = surface.getContext("2d");
  context.drawImage(image, 0, 0);
  return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
}

/** Encode a picture as a PNG file. */
export function writePng(file: string, picture: Picture): void {
  const surface = canvas.createCanvas(picture.width, picture.height);
  const context = surface.getContext("2d");
  const image = context.createImageData(picture.width, picture.height);
  image.data.set(picture.data);
  context.putImageData(image, 0, 0);
  writeFileSync(file, surface.toBuffer("image/png"));
}
