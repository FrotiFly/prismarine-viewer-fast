package prismarineviewer.shots;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.Window;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import net.minecraft.client.Camera;
import net.minecraft.client.CloudStatus;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.phys.Vec3;
import org.lwjgl.glfw.GLFW;
import org.lwjgl.opengl.GL11;

/**
 * Takes screenshots on request. The harness (src/capture-client.ts) puts the player where a view
 * is taken from (over RCON) and writes {@code request.json} into the directory named by
 * {@code -Dshots.dir}; this waits until the game shows that view completely (the camera is where it
 * was asked to be, the chunks around it have arrived and are compiled, and nothing has changed for a
 * while), saves the main render target as a PNG and answers with {@code done.json}.
 *
 * <p>Files: {@code ready.json} once in a world; {@code request.json}
 * {@code { id, out, width, height, x, y, z, yaw, pitch, chunkRadius, smooth, entities }} (x, y, z: the
 * eye; yaw, pitch: the game's degrees; smooth: the smooth lighting option; entities: how many entities
 * the server has near the camera; hold: the moment animations are held at, {@link Hold}), or {@code { quit: true }}; {@code done.json}
 * {@code { id, ok, error?, camera, fov, width, height, frames, waitedMs }}.
 */
public final class ShotDriver {
    /** How close the camera must be to the requested eye position, in blocks, and angles, in degrees. */
    private static final double POSE_TOLERANCE = 0.002;
    /** Frames, and milliseconds, the view must have been complete and unchanged before it is saved. */
    private static final int SETTLE_FRAMES = 12;
    private static final long SETTLE_MS = 700;
    /** How long a view may take before the request is answered with an error. */
    private static final long TIMEOUT_MS = 90_000;

    /** Entities within this many blocks are counted against the request's {@code entities}; a little more than the harness's range. */
    private static final double ENTITY_RANGE = 58;

    private static final Gson GSON = new Gson();
    private static final Path DIR = Path.of(System.getProperty("shots.dir", "shots"));

    private static boolean announced;
    private static JsonObject request;
    private static long requestedAt;
    private static long unsettledAt;
    private static int settledFrames;
    private static int frames;
    private static boolean grabbing;
    private static String waitingFor = "";
    /** A reload of the textures under way (a change of mipmap levels), until it is done. */
    private static java.util.concurrent.CompletableFuture<Void> reloading;

    private ShotDriver() {
    }

    /** Called after every frame the game draws. */
    public static void afterFrame() {
        Minecraft minecraft = Minecraft.getInstance();
        if (minecraft.level == null || minecraft.player == null) {
            return;
        }
        try {
            if (!announced) {
                announced = true;
                minecraft.options.hideGui = true;
                Files.createDirectories(DIR);
                JsonObject ready = new JsonObject();
                ready.addProperty("player", minecraft.player.getName().getString());
                ready.addProperty("glRenderer", String.valueOf(GL11.glGetString(GL11.GL_RENDERER)));
                ready.addProperty("glVersion", String.valueOf(GL11.glGetString(GL11.GL_VERSION)));
                write("ready.json", ready);
            }
            if (request == null) {
                takeRequest(minecraft);
            } else if (!grabbing) {
                frames++;
                progress(minecraft);
            }
        } catch (IOException | RuntimeException problem) {
            fail(String.valueOf(problem));
        }
    }

    /** Pick up a request file if one has been written. */
    private static void takeRequest(Minecraft minecraft) throws IOException {
        Path file = DIR.resolve("request.json");
        if (!Files.exists(file)) {
            return;
        }
        JsonObject read = GSON.fromJson(Files.readString(file, StandardCharsets.UTF_8), JsonObject.class);
        Files.delete(file);
        if (read.has("quit")) {
            // Not Minecraft.stop(): with no sound device the game's own shutdown crashes in OpenAL.
            minecraft.options.save();
            Runtime.getRuntime().halt(0);
        }
        if (read.has("dumpModels")) {
            // Not a view: write down what the game's renderers draw (ModelDumper).
            request = read;
            JsonObject answer;
            try {
                answer = ModelDumper.dump(minecraft, read);
            } catch (IOException | RuntimeException problem) {
                fail(String.valueOf(problem));
                return;
            }
            answer.add("id", read.get("id"));
            finish(answer);
            return;
        }
        request = read;
        Hold.set(read);
        requestedAt = System.currentTimeMillis();
        unsettledAt = requestedAt;
        settledFrames = 0;
        frames = 0;
    }

    /** One frame of waiting for the requested view: save it once it has been complete for long enough. */
    private static void progress(Minecraft minecraft) {
        long now = System.currentTimeMillis();
        String missing = missing(minecraft);
        if (missing != null) {
            waitingFor = missing;
            settledFrames = 0;
            unsettledAt = now;
            if (now - requestedAt > TIMEOUT_MS) {
                fail("timed out waiting for " + missing);
            }
            return;
        }
        settledFrames++;
        if (settledFrames < SETTLE_FRAMES || now - unsettledAt < SETTLE_MS) {
            return;
        }
        grabbing = true;
        JsonObject answer = describe(minecraft);
        Path out = Path.of(request.get("out").getAsString());
        Screenshot.takeScreenshot(minecraft.getMainRenderTarget(), (image) -> {
            try (image) {
                Path part = out.resolveSibling(out.getFileName() + ".part");
                Files.createDirectories(out.getParent());
                image.writeToFile(part);
                Files.move(part, out, StandardCopyOption.REPLACE_EXISTING);
                answer.addProperty("ok", true);
                finish(answer);
            } catch (IOException | RuntimeException problem) {
                fail(String.valueOf(problem));
            }
        });
    }

    /** What the game does not yet show of the requested view, or null when it shows all of it. */
    private static String missing(Minecraft minecraft) {
        if (minecraft.screen != null) {
            minecraft.setScreen(null);
            return "a screen to close";
        }
        minecraft.options.hideGui = true;
        if (request.has("smooth") && minecraft.options.ambientOcclusion().get() != request.get("smooth").getAsBoolean()) {
            // Smooth lighting is baked into the section meshes: change it and compile them again.
            minecraft.options.ambientOcclusion().set(request.get("smooth").getAsBoolean());
            minecraft.levelRenderer.allChanged();
            return "smooth lighting to change";
        }
        // Mipmap levels: 0 (the suite's default, options.txt) unless the view asks for more; a change reloads
        // the textures (as the video settings screen does on closing), which is waited out
        // (and the loading screen it puts up to fade away)
        if ((reloading != null && !reloading.isDone()) || minecraft.getOverlay() != null) {
            return "the textures to reload";
        }
        int mipmaps = request.has("mipmaps") ? request.get("mipmaps").getAsInt() : 0;
        if (minecraft.options.mipmapLevels().get() != mipmaps) {
            minecraft.options.mipmapLevels().set(mipmaps);
            minecraft.updateMaxMipLevel(mipmaps);
            reloading = minecraft.delayTextureReload();
            return "the mipmap levels to become " + mipmaps;
        }
        // The cloud layer: "off" (the suite's default, options.txt), "fast" or "fancy" for a view that wants it
        CloudStatus clouds = request.has("clouds") ? cloudStatus(request.get("clouds").getAsString()) : CloudStatus.OFF;
        if (minecraft.options.cloudStatus().get() != clouds) {
            minecraft.options.cloudStatus().set(clouds);
            return "the clouds to become " + clouds;
        }
        Window window = minecraft.getWindow();
        int width = request.get("width").getAsInt();
        int height = request.get("height").getAsInt();
        if (window.getWidth() != width || window.getHeight() != height) {
            GLFW.glfwSetWindowSize(window.handle(), width, height);
            return "the window to become " + width + "x" + height + " (it is " + window.getWidth() + "x" + window.getHeight() + ")";
        }
        Camera camera = minecraft.gameRenderer.getMainCamera();
        Vec3 eye = camera.position();
        double x = request.get("x").getAsDouble();
        double y = request.get("y").getAsDouble();
        double z = request.get("z").getAsDouble();
        if (Math.abs(eye.x - x) > POSE_TOLERANCE || Math.abs(eye.y - y) > POSE_TOLERANCE || Math.abs(eye.z - z) > POSE_TOLERANCE) {
            return "the camera to reach " + x + " " + y + " " + z + " (it is at " + eye.x + " " + eye.y + " " + eye.z + ")";
        }
        double yawOff = Math.abs(wrapDegrees(camera.yRot() - request.get("yaw").getAsDouble()));
        double pitchOff = Math.abs(camera.xRot() - request.get("pitch").getAsDouble());
        if (yawOff > POSE_TOLERANCE || pitchOff > POSE_TOLERANCE) {
            return "the camera to turn to " + request.get("yaw") + " " + request.get("pitch") + " (it is at " + camera.yRot() + " " + camera.xRot() + ")";
        }
        int radius = request.has("chunkRadius") ? request.get("chunkRadius").getAsInt() : 4;
        int chunkX = (int) Math.floor(x / 16);
        int chunkZ = (int) Math.floor(z / 16);
        for (int dx = -radius; dx <= radius; dx++) {
            for (int dz = -radius; dz <= radius; dz++) {
                if (dx * dx + dz * dz <= radius * radius && !minecraft.level.getChunkSource().hasChunk(chunkX + dx, chunkZ + dz)) {
                    return "chunk " + (chunkX + dx) + " " + (chunkZ + dz);
                }
            }
        }
        // Entities are sent after their chunks: wait for as many as the server says are near.
        int expected = request.has("entities") ? request.get("entities").getAsInt() : 0;
        if (expected > 0) {
            int present = 0;
            for (Entity entity : minecraft.level.entitiesForRendering()) {
                if (entity != minecraft.player && entity.distanceToSqr(x, y, z) <= ENTITY_RANGE * ENTITY_RANGE) {
                    present++;
                }
            }
            if (present < expected) {
                return expected + " entities (" + present + " are here)";
            }
        }
        if (!minecraft.levelRenderer.hasRenderedAllSections()) {
            return "sections to compile";
        }
        return null;
    }

    /** The view as the game has it: where the camera is, its field of view and the picture's size. */
    private static JsonObject describe(Minecraft minecraft) {
        Camera camera = minecraft.gameRenderer.getMainCamera();
        JsonObject answer = new JsonObject();
        answer.add("id", request.get("id"));
        JsonObject pose = new JsonObject();
        pose.addProperty("x", camera.position().x);
        pose.addProperty("y", camera.position().y);
        pose.addProperty("z", camera.position().z);
        pose.addProperty("yaw", camera.yRot());
        pose.addProperty("pitch", camera.xRot());
        answer.add("camera", pose);
        answer.addProperty("fov", camera.getFov());
        answer.addProperty("width", minecraft.getWindow().getWidth());
        answer.addProperty("height", minecraft.getWindow().getHeight());
        answer.addProperty("frames", frames);
        answer.addProperty("waitedMs", System.currentTimeMillis() - requestedAt);
        answer.addProperty("sections", minecraft.levelRenderer.countRenderedSections());
        answer.addProperty("rain", minecraft.level.getRainLevel(1.0F));
        answer.addProperty("thunder", minecraft.level.getThunderLevel(1.0F));
        answer.addProperty("smooth", minecraft.options.ambientOcclusion().get());
        // (the clouds the game had: Options.getCloudStatus)
        answer.addProperty("clouds", minecraft.options.getCloudStatus().name().toLowerCase(java.util.Locale.ROOT));
        answer.addProperty("mipmaps", minecraft.options.mipmapLevels().get());
        answer.addProperty("cloudRange", minecraft.options.cloudRange().get());
        return answer;
    }

    /** The game's cloud setting by the name a request gives it ("off", "fast", "fancy"). */
    private static CloudStatus cloudStatus(String name) {
        return switch (name) {
            case "fast" -> CloudStatus.FAST;
            case "fancy" -> CloudStatus.FANCY;
            default -> CloudStatus.OFF;
        };
    }

    /** Answer the current request with an error. */
    private static void fail(String message) {
        JsonObject answer = new JsonObject();
        if (request != null) {
            answer.add("id", request.get("id"));
        }
        answer.addProperty("ok", false);
        answer.addProperty("error", message);
        answer.addProperty("waitingFor", waitingFor);
        finish(answer);
    }

    /** Write the answer and be ready for the next request. */
    private static void finish(JsonObject answer) {
        request = null;
        grabbing = false;
        try {
            write("done.json", answer);
        } catch (IOException problem) {
            System.err.println("[viewershots] could not write done.json: " + problem);
        }
    }

    /** Write a JSON file so that a reader never sees half of it. */
    private static void write(String name, JsonObject content) throws IOException {
        Path part = DIR.resolve(name + ".part");
        Files.writeString(part, GSON.toJson(content), StandardCharsets.UTF_8);
        Files.move(part, DIR.resolve(name), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    }

    /** An angle difference brought into -180..180. */
    private static double wrapDegrees(double degrees) {
        double wrapped = degrees % 360;
        if (wrapped >= 180) {
            wrapped -= 360;
        }
        if (wrapped < -180) {
            wrapped += 360;
        }
        return wrapped;
    }
}
