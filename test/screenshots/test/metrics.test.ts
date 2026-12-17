import { describe, expect, it } from "vitest";
import { BAD_DELTA_E, compare, differenceMap, heatmap, passes, ssim, toLab, type Picture } from "../src/metrics.js";

/** A picture filled by a function of the pixel position. */
function picture(width: number, height: number, colour: (x: number, y: number) => [number, number, number]): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = colour(x, y);
      data.set([r, g, b, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

const checker = (size: number, shift = 0): Picture => picture(64, 64, (x, y) => ((Math.floor((x + shift) / size) + Math.floor(y / size)) % 2 === 0 ? [230, 230, 230] : [30, 30, 30]));

describe("toLab", () => {
  it("maps white, black and a primary to their known CIELAB values", () => {
    const lab = toLab(picture(3, 1, (x) => (x === 0 ? [255, 255, 255] : x === 1 ? [0, 0, 0] : [255, 0, 0])));
    expect(lab[0]).toBeCloseTo(100, 1);
    expect(lab[1]).toBeCloseTo(0, 1);
    expect(lab[3]).toBeCloseTo(0, 3);
    expect(lab[6]).toBeCloseTo(53.24, 1);
    expect(lab[7]).toBeCloseTo(80.09, 1);
    expect(lab[8]).toBeCloseTo(67.2, 1);
  });
});

describe("compare", () => {
  it("finds nothing between a picture and itself", () => {
    const { metrics } = compare(checker(8), checker(8));
    expect(metrics.meanDeltaE).toBe(0);
    expect(metrics.badFraction).toBe(0);
    expect(metrics.ssim).toBeCloseTo(1, 6);
  });

  it("forgives a shift of one pixel everywhere but at the picture's edge, where a column has no counterpart", () => {
    const { metrics, map } = compare(checker(8), checker(8, 1));
    expect(metrics.badFraction).toBeLessThan(1 / 64 + 0.001);
    expect(map[32 * 64 + 32]).toBe(0);
  });

  it("does not forgive a shift of half a tile", () => {
    const { metrics } = compare(checker(8), checker(8, 4));
    expect(metrics.badFraction).toBeGreaterThan(0.2);
    expect(metrics.ssim).toBeLessThan(0.5);
  });

  it("charges a flat colour difference in full", () => {
    const a = picture(16, 16, () => [100, 100, 100]);
    const b = picture(16, 16, () => [140, 100, 100]);
    const { metrics } = compare(a, b);
    expect(metrics.meanDeltaE).toBeGreaterThan(BAD_DELTA_E);
    expect(metrics.badFraction).toBe(1);
    expect(metrics.p95DeltaE).toBeCloseTo(metrics.meanDeltaE, 3);
  });

  it("refuses pictures of different sizes", () => {
    expect(() => differenceMap(picture(4, 4, () => [0, 0, 0]), picture(4, 5, () => [0, 0, 0]))).toThrow(/differ in size/);
  });
});

describe("ssim", () => {
  it("is low when the texture is gone though the mean is the same", () => {
    expect(ssim(checker(4), picture(64, 64, () => [130, 130, 130]))).toBeLessThan(0.2);
  });
});

describe("heatmap", () => {
  it("is black where nothing differs and bright where much does", () => {
    const map = heatmap(Float32Array.from([0, 40]), 2, 1);
    expect([...map.data.slice(0, 4)]).toEqual([0, 0, 0, 255]);
    expect([...map.data.slice(4, 8)]).toEqual([255, 255, 255, 255]);
  });
});

describe("passes", () => {
  const thresholds = { meanDeltaE: 2, badFraction: 0.02, worstPatch: 0.2, ssim: 0.9 };
  it("needs every measure within its limit", () => {
    expect(passes({ meanDeltaE: 1, p95DeltaE: 50, badFraction: 0.01, worstPatch: 0.1, ssim: 0.95 }, thresholds)).toBe(true);
    expect(passes({ meanDeltaE: 2.1, p95DeltaE: 0, badFraction: 0.01, worstPatch: 0.1, ssim: 0.95 }, thresholds)).toBe(false);
    expect(passes({ meanDeltaE: 1, p95DeltaE: 0, badFraction: 0.03, worstPatch: 0.1, ssim: 0.95 }, thresholds)).toBe(false);
    expect(passes({ meanDeltaE: 1, p95DeltaE: 0, badFraction: 0.01, worstPatch: 0.1, ssim: 0.89 }, thresholds)).toBe(false);
  });
  it("fails for one small thing wrong, unless it is known to be as wrong", () => {
    const metrics = { meanDeltaE: 0.1, p95DeltaE: 0, badFraction: 0.01, worstPatch: 0.6, ssim: 0.99 };
    expect(passes(metrics, thresholds)).toBe(false);
    expect(passes(metrics, thresholds, { ...metrics, worstPatch: 0.55 })).toBe(true);
    expect(passes(metrics, thresholds, { ...metrics, worstPatch: 0.3 })).toBe(false);
  });
});

describe("worstPatch", () => {
  it("is the share of wrong pixels where they are densest, which the whole picture's hides", () => {
    // legs gone from a picture: 20 by 20 pixels of 240 by 120
    const plain = picture(240, 120, () => [60, 90, 160]);
    const legs = picture(240, 120, (x, y) => (x >= 100 && x < 120 && y >= 60 && y < 80 ? [200, 200, 200] : [60, 90, 160]));
    const { metrics } = compare(plain, legs);
    expect(metrics.badFraction).toBeLessThan(0.02);
    expect(metrics.worstPatch).toBe(1);
    expect(compare(plain, plain).metrics.worstPatch).toBe(0);
  });
});
