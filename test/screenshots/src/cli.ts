/**
 * The screenshot tests' commands (see README.md; `npm run shots -- <command>` runs them):
 *   manifest               write manifest.json from the scenes
 *   world [--rebuild]      build the scene world (when the scenes changed)
 *   natural-world [--rebuild]   generate the survival world the natural views are of
 *   models                 have the real client write the game's own models for the viewer
 *   scout                  find the natural views again (natural-views.json)
 *   references [--only W]  take the reference screenshots with the real client, then calibrate
 *   calibrate              recompute thresholds.json from the references
 *   test [--page] [--only W] [--label L] [--reuse]   draw the views with the viewer (--page: with the web viewer's page) and compare
 *   compare --label L      compare a run's pictures again without drawing
 *   accept [--page] --label L   write down what a run's views differ from the game by as known
 *   bench --label L [--against B]   time the viewer on the fixed benchmark views (bench.ts)
 *   bench-mesh              time the mesher alone on columns of both worlds, and hash what it makes
 *   bench-render --label L  time the renderer process alone on recorded columns, and hash its pictures
 * `--only` takes view ids, scenes or tags (repeatable).
 */
import { scout } from "./scout.js";
import { dumpModels } from "./models.js";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { existsSync, readFileSync } from "node:fs";
import { bench, BENCH_DIR, renderBench, type BenchResult } from "./bench.js";
import { benchMesh } from "./bench-mesh.js";
import { benchRender } from "./bench-render.js";
import { buildWorld, unrepeatableScenes, worldBuild, worldIsCurrent } from "./build-world.js";
import { calibrate } from "./calibrate.js";
import { captureReferences, readReferenceMeta, staleReferences } from "./capture-client.js";
import { openPageCamera } from "./capture-page.js";
import { captureViewer } from "./capture-viewer.js";
import { acceptRun, compareRun, loadKnown, loadThresholds, renderText, writeRun } from "./compare.js";
import { loadManifest, projectOf, saveManifest, selectViews, type Manifest, type View } from "./manifest.js";
import { buildNaturalWorld, naturalWorldReady } from "./natural-world.js";
import { RUNS } from "./paths.js";
import { buildManifest } from "./scenes/index.js";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { only: { type: "string", multiple: true, default: [] }, label: { type: "string", default: "latest" }, rebuild: { type: "boolean", default: false }, reuse: { type: "boolean", default: false }, page: { type: "boolean", default: false }, against: { type: "string" } },
});
const command = positionals[0] ?? "";

/**
 * Build the worlds some views are of when they are missing: the scene world when the committed scenes
 * changed since it was built, the natural world when it was never generated.
 */
async function requireWorlds(views: View[]): Promise<void> {
  if (views.some((view) => projectOf(view) === "scenes") && !worldIsCurrent()) {
    console.log("the scene world is missing or older than the scenes: building it");
    saveManifest(buildManifest());
    await buildWorld();
  }
  if (views.some((view) => projectOf(view) === "natural") && !naturalWorldReady()) {
    console.log("the natural world has not been generated: generating it (about half an hour)");
    await buildNaturalWorld();
  }
}

/** The manifest's views whose references are of another build of the world (staleReferences). */
function staleViews(manifest: Manifest): View[] {
  return staleReferences(manifest.views, readReferenceMeta(manifest.mcVersion), worldBuild(), unrepeatableScenes());
}

/** The scenes some views are of, for a message. */
function sceneNames(views: View[]): string {
  return [...new Set(views.map((view) => view.scene))].join(", ");
}

async function main(): Promise<number> {
  if (command === "manifest") {
    const manifest = buildManifest();
    saveManifest(manifest);
    console.log(`manifest: ${manifest.views.length} views`);
    return 0;
  }
  if (command === "scout") {
    const found = await scout();
    saveManifest(buildManifest());
    console.log(`natural views: ${found.length} (written to natural-views.json and the manifest)`);
    return 0;
  }
  if (command === "world") {
    if (worldIsCurrent() && !values.rebuild) {
      console.log("the scene world is current (--rebuild to build it again)");
      return 0;
    }
    saveManifest(buildManifest());
    await buildWorld();
    return 0;
  }
  if (command === "natural-world") {
    if (naturalWorldReady() && !values.rebuild) {
      console.log("the natural world is generated (--rebuild to generate it again)");
      return 0;
    }
    await buildNaturalWorld();
    return 0;
  }
  const manifest = loadManifest();
  if (command === "references") {
    const asked = selectViews(manifest.views, values.only);
    await requireWorlds(asked);
    const stale = staleViews(manifest).filter((view) => !asked.includes(view));
    if (stale.length > 0) {
      console.log(`also retaking the ${stale.length} views of ${sceneNames(stale)}: their scene comes out different from each build of the world, and this one is newer than their references`);
    }
    await captureReferences(manifest, [...asked, ...stale]);
    if (process.env.SHOTS_REFERENCES !== undefined) {
      // Another set of references (taken with the GPU, say), for comparing: the thresholds stay those of the kept set.
      console.log(`references written to ${process.env.SHOTS_REFERENCES}; thresholds left as they are`);
      return 0;
    }
    const { thresholds, pairs, missing, written } = calibrate(manifest);
    console.log(written ? `thresholds from ${pairs.length} calibration pairs: ${JSON.stringify(thresholds)}` : `thresholds.json left as it is: ${missing} calibration pairs have no references yet`);
    return 0;
  }
  if (command === "models") {
    await requireWorlds(manifest.views.filter((view) => projectOf(view) === "scenes"));
    await dumpModels(manifest);
    return 0;
  }
  if (command === "calibrate") {
    const { thresholds, pairs, missing, written } = calibrate(manifest);
    console.log(written ? `thresholds from ${pairs.length} calibration pairs: ${JSON.stringify(thresholds)}` : `thresholds.json left as it is: ${missing} calibration pairs have no references yet`);
    return 0;
  }
  if (command === "test" || command === "compare" || command === "accept") {
    const views = selectViews(manifest.views, values.only).filter((view) => view.jitterOf === undefined);
    const out = join(RUNS, values.label);
    if (command === "test" && !values.reuse) {
      await requireWorlds(views);
      const stale = staleViews(manifest).filter((view) => views.includes(view));
      if (stale.length > 0) {
        console.warn(`warning: the references of ${stale.length} views of ${sceneNames(stale)} are of an earlier build of the world (their scene comes out different from each build): run references to retake them`);
      }
      await captureViewer(manifest, views, out, `vt-view-${values.label}`, values.page ? openPageCamera : undefined);
    }
    const face = values.page ? "page" : "renderer";
    const run = compareRun(values.label, views, out, loadThresholds(), true, command === "accept" ? {} : loadKnown()[face]);
    if (command === "accept") {
      console.log(`known-differences.json: ${acceptRun(run, face)} views of the ${face}`);
      return 0;
    }
    writeRun(run, out);
    console.log(renderText(run));
    console.log(`\nreport: ${join(out, "index.html")}`);
    return run.passed === run.total ? 0 : 1;
  }
  if (command === "bench-render") {
    await benchRender(manifest, values.label);
    return 0;
  }
  if (command === "bench-mesh") {
    await benchMesh(manifest);
    return 0;
  }
  if (command === "bench") {
    await requireWorlds(manifest.views.filter((view) => projectOf(view) === "scenes"));
    const result = values.reuse ? (JSON.parse(readFileSync(join(BENCH_DIR, `${values.label}.json`), "utf8")) as BenchResult) : await bench(manifest, values.label);
    const baselineFile = values.against === undefined ? "" : join(BENCH_DIR, `${values.against}.json`);
    const baseline = baselineFile !== "" && existsSync(baselineFile) ? (JSON.parse(readFileSync(baselineFile, "utf8")) as BenchResult) : undefined;
    console.log(renderBench(result, baseline));
    return 0;
  }
  console.error("usage: cli.ts manifest | world [--rebuild] | natural-world [--rebuild] | models | scout | references [--only W] | calibrate | test [--page] [--only W] [--label L] | compare [--page] --label L | accept [--page] --label L | bench --label L [--against B] | bench-mesh | bench-render --label L");
  return 2;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  },
);
