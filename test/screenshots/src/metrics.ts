/**
 * How two pictures of the same view are compared. Two renderers never agree to the bit (they place
 * samples and round differently), so the measures here forgive what a shift of a pixel does and expose
 * what a viewer of the picture would see: wrong colours, wrong light, missing or misplaced things.
 *
 *  - `meanDeltaE`: the mean colour difference per pixel in CIELAB (CIE76 delta E; about 2.3 is a just
 *    noticeable difference), where each pixel is compared with the closest-coloured pixel of the other
 *    picture's 3x3 neighbourhood, in both directions. A one-pixel offset of an edge costs nothing; a
 *    block of the wrong colour costs its full difference.
 *  - `badFraction`: the share of pixels whose difference so measured exceeds `BAD_DELTA_E`: how much
 *    of the picture is plainly wrong, however dark or bright the rest.
 *  - `worstPatch`: the same share within the worst small square of the picture (a twelfth of its height): one
 *    thing missing or wrong, which the measures of the whole picture hardly notice.
 *  - `ssim`: structural similarity of the luma at half resolution (8x8 windows): whether the shapes
 *    and textures are there, largely independent of overall brightness.
 */

/** An RGBA picture, 8 bits a channel, rows from the top. */
export interface Picture {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** The measures of one comparison. */
export interface Metrics {
  meanDeltaE: number;
  p95DeltaE: number;
  badFraction: number;
  worstPatch: number;
  ssim: number;
}

/** A colour difference above this is plainly visible (several just-noticeable differences). */
export const BAD_DELTA_E = 12;

const SRGB_TO_LINEAR = new Float64Array(256);
for (let value = 0; value < 256; value++) {
  const c = value / 255;
  SRGB_TO_LINEAR[value] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** The CIELAB function f(t). */
function labF(t: number): number {
  return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 / 116) * t + 16 / 116;
}

/** A picture's pixels in CIELAB (D65), three floats a pixel. */
export function toLab(picture: Picture): Float32Array {
  const count = picture.width * picture.height;
  const lab = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) {
    const r = SRGB_TO_LINEAR[picture.data[index * 4] ?? 0] ?? 0;
    const g = SRGB_TO_LINEAR[picture.data[index * 4 + 1] ?? 0] ?? 0;
    const b = SRGB_TO_LINEAR[picture.data[index * 4 + 2] ?? 0] ?? 0;
    const fx = labF((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
    const fy = labF(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
    const fz = labF((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
    lab[index * 3] = 116 * fy - 16;
    lab[index * 3 + 1] = 500 * (fx - fy);
    lab[index * 3 + 2] = 200 * (fy - fz);
  }
  return lab;
}

/** For each pixel of `a`, the smallest delta E to any pixel of `b` within one pixel of the same place. */
function nearestDeltaE(a: Float32Array, b: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const l = a[i] ?? 0;
      const aa = a[i + 1] ?? 0;
      const bb = a[i + 2] ?? 0;
      let best = Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) {
          continue;
        }
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) {
            continue;
          }
          const j = (yy * width + xx) * 3;
          const dl = l - (b[j] ?? 0);
          const da = aa - (b[j + 1] ?? 0);
          const db = bb - (b[j + 2] ?? 0);
          const distance = dl * dl + da * da + db * db;
          if (distance < best) {
            best = distance;
          }
        }
      }
      out[y * width + x] = Math.sqrt(best);
    }
  }
  return out;
}

/** The per-pixel difference of two pictures of one size: the larger of the two directions' nearest delta E. */
export function differenceMap(a: Picture, b: Picture): Float32Array {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`pictures differ in size: ${a.width}x${a.height} and ${b.width}x${b.height}`);
  }
  const labA = toLab(a);
  const labB = toLab(b);
  const forward = nearestDeltaE(labA, labB, a.width, a.height);
  const backward = nearestDeltaE(labB, labA, a.width, a.height);
  for (let index = 0; index < forward.length; index++) {
    forward[index] = Math.max(forward[index] ?? 0, backward[index] ?? 0);
  }
  return forward;
}

/** A picture's luma (Rec. 709 on the encoded values) at half resolution. */
function halfLuma(picture: Picture): { width: number; height: number; luma: Float32Array } {
  const width = Math.floor(picture.width / 2);
  const height = Math.floor(picture.height / 2);
  const luma = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const i = ((y * 2 + dy) * picture.width + x * 2 + dx) * 4;
        sum += 0.2126 * (picture.data[i] ?? 0) + 0.7152 * (picture.data[i + 1] ?? 0) + 0.0722 * (picture.data[i + 2] ?? 0);
      }
      luma[y * width + x] = sum / 4;
    }
  }
  return { width, height, luma };
}

/** Mean structural similarity of two pictures' luma at half resolution, over 8x8 windows stepped by 4. */
export function ssim(a: Picture, b: Picture): number {
  const la = halfLuma(a);
  const lb = halfLuma(b);
  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  const size = 8;
  let total = 0;
  let windows = 0;
  for (let y = 0; y + size <= la.height; y += 4) {
    for (let x = 0; x + size <= la.width; x += 4) {
      let sumA = 0;
      let sumB = 0;
      let sumAA = 0;
      let sumBB = 0;
      let sumAB = 0;
      for (let dy = 0; dy < size; dy++) {
        for (let dx = 0; dx < size; dx++) {
          const i = (y + dy) * la.width + x + dx;
          const va = la.luma[i] ?? 0;
          const vb = lb.luma[i] ?? 0;
          sumA += va;
          sumB += vb;
          sumAA += va * va;
          sumBB += vb * vb;
          sumAB += va * vb;
        }
      }
      const n = size * size;
      const meanA = sumA / n;
      const meanB = sumB / n;
      const varA = sumAA / n - meanA * meanA;
      const varB = sumBB / n - meanB * meanB;
      const cov = sumAB / n - meanA * meanB;
      total += ((2 * meanA * meanB + c1) * (2 * cov + c2)) / ((meanA * meanA + meanB * meanB + c1) * (varA + varB + c2));
      windows++;
    }
  }
  return windows === 0 ? 1 : total / windows;
}

/** The patches of `worstPatch`: this many to the picture's height, each half over the next. */
const PATCHES = 12;

/** The largest share of plainly wrong pixels in any patch of a difference map. */
export function worstPatch(map: Float32Array, width: number, height: number): number {
  // (sums over everything above and left of a place: a patch is four of them)
  const row = width + 1;
  const sums = new Uint32Array(row * (height + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const bad = (map[y * width + x] ?? 0) > BAD_DELTA_E ? 1 : 0;
      sums[(y + 1) * row + x + 1] = bad + (sums[y * row + x + 1] ?? 0) + (sums[(y + 1) * row + x] ?? 0) - (sums[y * row + x] ?? 0);
    }
  }
  const size = Math.max(2, Math.round(height / PATCHES));
  let worst = 0;
  for (let y = 0; y + size <= height; y += size >> 1) {
    for (let x = 0; x + size <= width; x += size >> 1) {
      const bad = (sums[(y + size) * row + x + size] ?? 0) - (sums[y * row + x + size] ?? 0) - (sums[(y + size) * row + x] ?? 0) + (sums[y * row + x] ?? 0);
      worst = Math.max(worst, bad);
    }
  }
  return worst / (size * size);
}

/** Compare two pictures of one size. */
export function compare(a: Picture, b: Picture): { metrics: Metrics; map: Float32Array } {
  const map = differenceMap(a, b);
  let sum = 0;
  let bad = 0;
  for (const value of map) {
    sum += value;
    if (value > BAD_DELTA_E) {
      bad++;
    }
  }
  const sorted = Float32Array.from(map).sort();
  return {
    metrics: {
      meanDeltaE: sum / map.length,
      p95DeltaE: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
      badFraction: bad / map.length,
      worstPatch: worstPatch(map, a.width, a.height),
      ssim: ssim(a, b),
    },
    map,
  };
}

/** A difference map as a picture: black where the pictures agree, through red to yellow-white at 40 delta E and more. */
export function heatmap(map: Float32Array, width: number, height: number): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < map.length; index++) {
    const t = Math.min(1, (map[index] ?? 0) / 40);
    data[index * 4] = Math.round(255 * Math.min(1, t * 2));
    data[index * 4 + 1] = Math.round(255 * Math.max(0, t * 2 - 1));
    data[index * 4 + 2] = Math.round(255 * Math.max(0, t * 4 - 3));
    data[index * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** The pass limits, and whether a comparison is within them. */
export interface Thresholds {
  meanDeltaE: number;
  badFraction: number;
  worstPatch: number;
  ssim: number;
}

/** How wrong a view is known to be (known-differences.json). */
export type Known = Thresholds;

/** How much worse than it is known to be a view may come out. */
const KNOWN_MARGIN: Known = { meanDeltaE: 0.15, badFraction: 0.005, worstPatch: 0.1, ssim: 0.01 };

/** Whether a comparison passes: every measure within its limit, or, where the view is known to be off, no worse than it was. */
export function passes(metrics: Metrics, thresholds: Thresholds, known?: Known): boolean {
  const atMost = (measure: "meanDeltaE" | "badFraction" | "worstPatch"): boolean => metrics[measure] <= Math.max(thresholds[measure], known === undefined ? 0 : known[measure] + KNOWN_MARGIN[measure]);
  return atMost("meanDeltaE") && atMost("badFraction") && atMost("worstPatch") && metrics.ssim >= Math.min(thresholds.ssim, known === undefined ? 1 : known.ssim - KNOWN_MARGIN.ssim);
}
