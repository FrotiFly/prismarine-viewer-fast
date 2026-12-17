/**
 * Where the pass thresholds come from. The manifest holds calibration views: copies of ordinary views
 * with the camera turned by about half a pixel. Comparing the game's screenshot of a view with the
 * game's screenshot of its turned copy measures what a sub-pixel difference in sampling alone does to
 * each metric, with the scene, the light and the renderer all the same: the floor below which a
 * difference between two renderers cannot be told from noise. The thresholds are that floor (the worst
 * calibration pair) times a margin.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readPng } from "./images.js";
import { viewFile, type Manifest } from "./manifest.js";
import { compare, type Metrics, type Thresholds } from "./metrics.js";
import { REFERENCES, THRESHOLDS } from "./paths.js";

/** How much worse than the worst calibration pair a view may be. */
export const MARGIN = 1.5;

/** The thresholds a set of calibration measurements gives. */
export function thresholdsFrom(pairs: Metrics[], margin: number = MARGIN): Thresholds {
  const worst = (pick: (metrics: Metrics) => number): number => Math.max(...pairs.map(pick));
  const round = (value: number, digits: number): number => Math.round(value * 10 ** digits) / 10 ** digits;
  return {
    meanDeltaE: round(worst((metrics) => metrics.meanDeltaE) * margin, 2),
    badFraction: round(worst((metrics) => metrics.badFraction) * margin, 4),
    worstPatch: round(worst((metrics) => metrics.worstPatch) * margin, 3),
    ssim: round(1 - worst((metrics) => 1 - metrics.ssim) * margin, 3),
  };
}

/**
 * Measure the calibration pairs among the reference screenshots and write the thresholds file. With
 * some pairs still missing (only part of the references taken so far) the file is left as it is:
 * `written` says which.
 */
export function calibrate(manifest: Manifest): { thresholds: Thresholds; pairs: { id: string; metrics: Metrics }[]; missing: number; written: boolean } {
  const pairs: { id: string; metrics: Metrics }[] = [];
  let missing = 0;
  for (const view of manifest.views) {
    if (view.jitterOf === undefined) {
      continue;
    }
    const turned = join(REFERENCES, viewFile(view.id));
    const original = join(REFERENCES, viewFile(view.jitterOf));
    if (existsSync(turned) && existsSync(original)) {
      pairs.push({ id: view.jitterOf, metrics: compare(readPng(original), readPng(turned)).metrics });
    } else {
      missing++;
    }
  }
  if (pairs.length === 0) {
    throw new Error("no calibration pairs among the reference screenshots");
  }
  const thresholds = thresholdsFrom(pairs.map((pair) => pair.metrics));
  const sorted = (pick: (metrics: Metrics) => number): number[] => pairs.map((pair) => pick(pair.metrics)).sort((a, b) => a - b);
  const median = (values: number[]): number => values[Math.floor(values.length / 2)] ?? 0;
  const floor = {
    pairs: pairs.length,
    meanDeltaE: { median: median(sorted((m) => m.meanDeltaE)), max: Math.max(...sorted((m) => m.meanDeltaE)) },
    badFraction: { median: median(sorted((m) => m.badFraction)), max: Math.max(...sorted((m) => m.badFraction)) },
    worstPatch: { median: median(sorted((m) => m.worstPatch)), max: Math.max(...sorted((m) => m.worstPatch)) },
    ssim: { median: median(sorted((m) => m.ssim)), min: Math.min(...sorted((m) => m.ssim)) },
  };
  if (missing > 0) {
    return { thresholds, pairs, missing, written: false };
  }
  writeFileSync(
    THRESHOLDS,
    `${JSON.stringify({ about: "Pass limits for the viewer's screenshot tests: the worst game-against-game calibration pair (a half-pixel turn of the camera) times the margin. Written by `cli.ts calibrate`.", margin: MARGIN, floor, thresholds }, null, 2)}\n`,
  );
  return { thresholds, pairs, missing, written: true };
}
