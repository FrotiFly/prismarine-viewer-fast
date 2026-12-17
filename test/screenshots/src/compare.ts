/**
 * The test itself: each of the viewer's pictures against the game's reference screenshot of the same
 * view, a pass or a fail per view under the committed thresholds, and summaries per tag and per scene.
 * Writes `results.json`, a difference picture per view and `index.html` (the views ranked by error,
 * each with the game's picture, the viewer's and their difference) into the run's directory.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { readPng, writePng } from "./images.js";
import { viewFile, type View } from "./manifest.js";
import { compare, heatmap, passes, type Known, type Metrics, type Thresholds } from "./metrics.js";
import { KNOWN_DIFFERENCES, REFERENCES, THRESHOLDS } from "./paths.js";

/** One view's outcome. */
export interface ViewResult {
  id: string;
  scene: string;
  tags: string[];
  metrics: Metrics | null;
  /** Whether it matches the game, within the limits. */
  pass: boolean;
  /** Set where it does not, but is no worse than it is known to be: not a pass, nor a reason for the run to fail. */
  known?: boolean;
  /** Why there is no comparison (a missing picture). */
  problem?: string;
}

/** How a group of views did. */
export interface GroupSummary {
  name: string;
  views: number;
  passed: number;
  meanDeltaE: number;
  badFraction: number;
  ssim: number;
}

/** A whole run. */
export interface RunResults {
  label: string;
  thresholds: Thresholds;
  views: ViewResult[];
  passed: number;
  /** Views that differ from the game as they are known to. */
  known: number;
  /** Views that differ more than that, or cannot be compared: what makes a run fail. */
  failed: number;
  total: number;
  tags: GroupSummary[];
  scenes: GroupSummary[];
}

/** The committed pass limits. */
export function loadThresholds(): Thresholds {
  if (!existsSync(THRESHOLDS)) {
    throw new Error(`no thresholds at ${THRESHOLDS}: run the calibrate command`);
  }
  return (JSON.parse(readFileSync(THRESHOLDS, "utf8")) as { thresholds: Thresholds }).thresholds;
}

/** Which of the viewer's two faces a run is of: each has differences from the game of its own. */
export type Face = "renderer" | "page";
type KnownDifferences = Record<Face, Record<string, Known>>;

/** The differences from the game that are known, by view. */
export function loadKnown(): KnownDifferences {
  const known = existsSync(KNOWN_DIFFERENCES) ? (JSON.parse(readFileSync(KNOWN_DIFFERENCES, "utf8")) as Partial<KnownDifferences>) : {};
  return { renderer: known.renderer ?? {}, page: known.page ?? {} };
}

/** Write down what a run's views differ by as known. Views the run did not have stay as they were. */
export function acceptRun(run: RunResults, face: Face): number {
  const known = loadKnown();
  const list = { ...known[face] };
  for (const { id, metrics } of run.views) {
    if (metrics === null) {
      continue;
    }
    Reflect.deleteProperty(list, id);
    if (!passes(metrics, run.thresholds)) {
      const round = (value: number): number => Math.round(value * 10000) / 10000;
      list[id] = { meanDeltaE: round(metrics.meanDeltaE), badFraction: round(metrics.badFraction), worstPatch: round(metrics.worstPatch), ssim: round(metrics.ssim) };
    }
  }
  known[face] = Object.fromEntries(Object.entries(list).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(KNOWN_DIFFERENCES, `${JSON.stringify({ about: "Views in which the viewer is known to differ from the game, and by how much (README.md, The comparison). They may be no worse. Written by `cli.ts accept`.", ...known }, null, 1)}\n`);
  return Object.keys(known[face]).length;
}

/** Summarise results by a key (each view may count under several). */
export function summarise(results: ViewResult[], keys: (result: ViewResult) => string[]): GroupSummary[] {
  const groups = new Map<string, ViewResult[]>();
  for (const result of results) {
    for (const key of keys(result)) {
      groups.set(key, [...(groups.get(key) ?? []), result]);
    }
  }
  const mean = (values: number[]): number => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);
  return [...groups.entries()]
    .map(([name, members]) => {
      const measured = members.flatMap((member) => (member.metrics === null ? [] : [member.metrics]));
      return {
        name,
        views: members.length,
        passed: members.filter((member) => member.pass).length,
        meanDeltaE: mean(measured.map((metrics) => metrics.meanDeltaE)),
        badFraction: mean(measured.map((metrics) => metrics.badFraction)),
        ssim: mean(measured.map((metrics) => metrics.ssim)),
      };
    })
    .sort((a, b) => b.meanDeltaE - a.meanDeltaE);
}

/** Compare a directory of the viewer's pictures with the references. */
export function compareRun(label: string, views: View[], viewerDir: string, thresholds: Thresholds, writeDiffs = true, known: Record<string, Known> = {}): RunResults {
  const diffs = join(viewerDir, "diff");
  if (writeDiffs) {
    mkdirSync(diffs, { recursive: true });
  }
  const results: ViewResult[] = views.map((view) => {
    const file = viewFile(view.id);
    const base = { id: view.id, scene: view.scene, tags: view.tags };
    if (!existsSync(join(REFERENCES, file))) {
      return { ...base, metrics: null, pass: false, problem: "no reference screenshot" };
    }
    if (!existsSync(join(viewerDir, file))) {
      return { ...base, metrics: null, pass: false, problem: "no viewer picture" };
    }
    const reference = readPng(join(REFERENCES, file));
    const { metrics, map } = compare(reference, readPng(join(viewerDir, file)));
    if (writeDiffs) {
      writePng(join(diffs, file), heatmap(map, reference.width, reference.height));
    }
    const pass = passes(metrics, thresholds);
    return { ...base, metrics, pass, ...(!pass && passes(metrics, thresholds, known[view.id]) ? { known: true } : {}) };
  });
  return {
    label,
    thresholds,
    views: results,
    passed: results.filter((result) => result.pass).length,
    known: results.filter((result) => result.known === true).length,
    failed: results.filter((result) => !result.pass && result.known !== true).length,
    total: results.length,
    tags: summarise(results, (result) => result.tags),
    scenes: summarise(results, (result) => [result.scene]),
  };
}

const fixed = (value: number, digits: number): string => value.toFixed(digits);

/** The run as text: totals, the tags and the worst views. */
export function renderText(run: RunResults, worst = 25): string {
  const lines: string[] = [];
  lines.push(`${run.label}: of ${run.total} views ${run.passed} match the game, ${run.known} differ as they are known to, ${run.failed} fail (limits: mean dE <= ${run.thresholds.meanDeltaE}, bad fraction <= ${run.thresholds.badFraction}, worst patch <= ${run.thresholds.worstPatch}, SSIM >= ${run.thresholds.ssim})`);
  const line = (view: ViewResult): string =>
    `  ${view.id.padEnd(44)} dE ${fixed(view.metrics?.meanDeltaE ?? 0, 2).padStart(6)}  bad ${fixed((view.metrics?.badFraction ?? 0) * 100, 1).padStart(5)}%  worst patch ${fixed((view.metrics?.worstPatch ?? 0) * 100, 0).padStart(3)}%  SSIM ${fixed(view.metrics?.ssim ?? 0, 3)}`;
  const failed = run.views.filter((view) => view.metrics !== null && !view.pass && view.known !== true);
  if (failed.length > 0) {
    lines.push("", `${failed.length} views fail:`, ...failed.map(line));
  }
  lines.push("", "tag                      views  pass  mean dE  bad %   SSIM");
  for (const tag of run.tags) {
    lines.push(`${tag.name.padEnd(24)} ${String(tag.views).padStart(5)} ${String(tag.passed).padStart(5)} ${fixed(tag.meanDeltaE, 2).padStart(8)} ${fixed(tag.badFraction * 100, 1).padStart(6)} ${fixed(tag.ssim, 3).padStart(6)}`);
  }
  lines.push("", `worst ${worst} views by mean dE:`);
  const ranked = run.views.filter((view) => view.metrics !== null).sort((a, b) => (b.metrics?.meanDeltaE ?? 0) - (a.metrics?.meanDeltaE ?? 0));
  for (const view of ranked.slice(0, worst)) {
    lines.push(line(view));
  }
  const missing = run.views.filter((view) => view.metrics === null);
  if (missing.length > 0) {
    lines.push("", `${missing.length} views without a comparison:`, ...missing.map((view) => `  ${view.id}: ${view.problem}`));
  }
  return lines.join("\n");
}

/** The run as a page: summaries, then every view ranked by error with its three pictures. */
export function renderHtml(run: RunResults, viewerDir: string): string {
  const reference = relative(viewerDir, REFERENCES);
  const row = (group: GroupSummary): string =>
    `<tr><td>${group.name}</td><td>${group.views}</td><td>${group.passed}</td><td>${fixed(group.meanDeltaE, 2)}</td><td>${fixed(group.badFraction * 100, 1)}</td><td>${fixed(group.ssim, 3)}</td></tr>`;
  const table = (title: string, groups: GroupSummary[]): string =>
    `<h2>${title}</h2><table><tr><th>${title}</th><th>views</th><th>pass</th><th>mean dE</th><th>bad %</th><th>SSIM</th></tr>${groups.map(row).join("")}</table>`;
  const rank = (view: ViewResult): number => (view.pass ? 2 : view.known === true ? 1 : 0);
  const ranked = [...run.views].sort((a, b) => rank(a) - rank(b) || (b.metrics?.worstPatch ?? Infinity) - (a.metrics?.worstPatch ?? Infinity));
  const cards = ranked
    .map((view) => {
      const file = viewFile(view.id);
      const metrics = view.metrics === null ? view.problem ?? "" : `dE ${fixed(view.metrics.meanDeltaE, 2)} (p95 ${fixed(view.metrics.p95DeltaE, 1)}), bad ${fixed(view.metrics.badFraction * 100, 1)}%, worst patch ${fixed(view.metrics.worstPatch * 100, 0)}%, SSIM ${fixed(view.metrics.ssim, 3)}`;
      return `<div class="view ${view.pass ? "pass" : view.known === true ? "known" : "fail"}"><h3>${view.known === true ? "KNOWN" : view.pass ? "PASS" : "FAIL"} ${view.id}</h3><p>${metrics} &middot; ${view.tags.join(", ")}</p><div class="shots"><figure><img loading="lazy" src="${reference}/${file}"><figcaption>game</figcaption></figure><figure><img loading="lazy" src="${file}"><figcaption>viewer</figcaption></figure><figure><img loading="lazy" src="diff/${file}"><figcaption>difference</figcaption></figure></div></div>`;
    })
    .join("\n");
  return `<!doctype html><meta charset="utf-8"><title>Viewer screenshot tests: ${run.label}</title>
<style>body{font:14px system-ui,sans-serif;margin:16px;background:#111;color:#ddd}table{border-collapse:collapse;margin-bottom:16px}td,th{border:1px solid #444;padding:2px 8px;text-align:right}td:first-child,th:first-child{text-align:left}
.shots{display:flex;gap:6px;flex-wrap:wrap}figure{margin:0}img{width:420px;image-rendering:pixelated;display:block}figcaption{color:#999;font-size:12px}.view{border-left:4px solid #a33;padding-left:8px;margin:14px 0}.view.pass{border-color:#3a3}.view.known{border-color:#b80}h3{margin:4px 0}p{margin:2px 0 6px}</style>
<h1>${run.label}: of ${run.total} views ${run.passed} match the game, ${run.known} differ as known, ${run.failed} fail</h1>
<p>Thresholds: mean dE &le; ${run.thresholds.meanDeltaE}, bad fraction &le; ${run.thresholds.badFraction}, worst patch &le; ${run.thresholds.worstPatch}, SSIM &ge; ${run.thresholds.ssim}.</p>
${table("tag", run.tags)}${table("scene", run.scenes)}
<h2>Views, worst first</h2>
${cards}
`;
}

/** Write a run's results beside its pictures. */
export function writeRun(run: RunResults, viewerDir: string): void {
  writeFileSync(join(viewerDir, "results.json"), `${JSON.stringify(run, null, 1)}\n`);
  writeFileSync(join(viewerDir, "index.html"), renderHtml(run, viewerDir));
  writeFileSync(join(viewerDir, "summary.txt"), `${renderText(run, 60)}\n`);
}
