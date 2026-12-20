package prismarineviewer.shots;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import java.io.IOException;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.model.Model;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.model.geom.builders.UVPair;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.OrderedSubmitNodeCollector;
import net.minecraft.client.renderer.SubmitNodeCollector;
import net.minecraft.client.renderer.block.MovingBlockRenderState;
import net.minecraft.client.renderer.block.dispatch.BlockStateModel;
import net.minecraft.client.renderer.block.dispatch.BlockStateModelPart;
import net.minecraft.client.renderer.blockentity.BlockEntityRenderer;
import net.minecraft.client.renderer.blockentity.state.BlockEntityRenderState;
import net.minecraft.client.renderer.entity.EntityRenderer;
import net.minecraft.client.renderer.entity.state.EntityRenderState;
import net.minecraft.client.renderer.entity.state.LivingEntityRenderState;
import net.minecraft.client.renderer.feature.ModelFeatureRenderer;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.rendertype.RenderType;
import net.minecraft.client.renderer.state.level.CameraRenderState;
import net.minecraft.client.renderer.texture.AbstractTexture;
import net.minecraft.client.renderer.texture.TextureAtlas;
import net.minecraft.client.renderer.texture.TextureAtlasSprite;
import net.minecraft.client.resources.model.geometry.BakedQuad;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.TagParser;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.util.FormattedCharSequence;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntitySpawnReason;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.item.ItemDisplayContext;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.EntityBlock;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.phys.Vec3;
import org.joml.Matrix3f;
import org.joml.Matrix4f;
import org.joml.Quaternionf;
import org.joml.Vector3f;
import org.joml.Vector3fc;
import org.jspecify.annotations.Nullable;

/**
 * Writes down what the game's own renderers draw for entities and block entities, for the viewer to
 * draw the same (prismarine-viewer's viewer/lib/gameModels.js reads the file).
 *
 * <p>Nothing here knows any model: an entity is made from its NBT, its renderer makes its render state
 * and is asked to {@code submit} it into a {@link SubmitNodeCollector} of ours, which records every
 * model (its tree of parts as {@code setupAnim} left it, each cube's polygons, the pose matrix, the
 * texture, the tint and the render type) and every loose quad (block models, item models, custom
 * geometry) instead of drawing them. So scale, layers (wool, clothes, saddles, eyes), babies and resting
 * poses are whatever the renderer does.
 *
 * <p>Living entities are submitted again with the head turned and at eight phases of a walk; the
 * difference in each part's rotation is written with the part ({@code ly}, {@code lp}: radians of
 * rotation per radian of head yaw and pitch; {@code w}: the rotation added at each phase at full speed).
 *
 * <p>Request: {@code { dumpModels: <file>, entities: [{ key, type, nbt }], allEntities, variants: [{ type,
 * registry, nbt }], blocks }}: named entities, every entity type (and its young as {@code type#baby}),
 * every member of a registry of variants (as {@code type#member}), every block entity, every item
 * ({@code items: { name: { layers | flat, ground?, fixed, hand } }}).
 * File: {@code { cubes: [[23 numbers a polygon: normal, then x y z u v for 4 vertices], ...],
 * entities: { key: { width, height, box, far, renderer, layers } }, blockModels: [layers...], blocks: { state: index } }}.
 * An entity also has {@code tag} (how high its name hangs) and, where its renderer has them,
 * {@code hands: { right, left }}, {@code hold}, {@code hat}, {@code skull} (the part an item or a head hangs on and the
 * pose under it: {@code { n, m, x? }}) and {@code armour: { head, chest, legs, feet, wings: [layers] }} (as it wears iron, and an
 * elytra; the textures of every other material are in {@code equipment}).
 * A layer is {@code { m: 16 numbers (column-major pose), rt, cull, tex, tint, ov?, iv?, root }} ({@code ov}: it reddens when the
 * entity is hurt; {@code iv}: it is drawn while the entity is invisible) with parts
 * {@code { n, p: [x y z xRot yRot zRot], s?, h?, sd?, c: [cube indices], k: [parts], ly?, lp?, w?, a?, b? }} ({@code a}: what a
 * swing of the arm adds to the pose at twenty-four moments of it; {@code b}: 1 or -1 for an arm that sways as
 * AnimationUtils.bobModelPart has it),
 * or {@code { rt, cull, quads: { texture: [48 numbers a quad: x y z u v nx ny nz r g b a for 4 vertices] } }}
 * with positions already in the entity's space.
 */
public final class ModelDumper {
    /** The head is turned by this much (degrees) to see which parts follow it. */
    private static final float LOOK_YAW = 45.0F;
    private static final float LOOK_PITCH = 30.0F;
    /** The walk cycle is sampled at this many phases; a cycle is 2 pi / 0.6662 of walk position (HumanoidModel, QuadrupedModel). */
    private static final int WALK_PHASES = 8;
    private static final float WALK_CYCLE = (float) (2 * Math.PI / 0.6662);

    /** What the file holds and how; raised when the viewer needs it dumped again (gameModels.js FORMAT). */
    private static final int FORMAT = 2;
    /** A swing is sampled at this many moments (attackTime 0, 1/12, ...). */
    private static final int ATTACK_PHASES = 24;
    /** The age (ticks) everything is drawn at unless said otherwise: what a still screenshot has (ShotDriver.hold). */
    private static final float REST_AGE = 1.0F;
    /** Another age, to see which arms sway with it. */
    private static final float SWAY_AGE = 21.0F;
    /** The texture the dumped players' cape is given, to tell its layer by. */
    private static final Identifier CAPE = Identifier.withDefaultNamespace("entity/player/cape_of_the_dump");
    /** Entries that are dressed: a type, its young, a slim player, a small stand (other variants are dressed as their type is). */
    private static final java.util.regex.Pattern DRESSED = java.util.regex.Pattern.compile("[a-z_]+(#baby|#slim|#small)?");

    private static final Gson GSON = new Gson();

    private final Minecraft minecraft;
    private final ClientLevel level;
    private final CameraRenderState camera = new CameraRenderState();
    private final IdentityHashMap<ModelPart.Cube, Integer> cubeIndex = new IdentityHashMap<>();
    private final JsonArray cubes = new JsonArray();
    private final List<String> problems = new ArrayList<>();
    /** Where each sprite met in a model lies in its atlas ({@code atlas}: [u0, v0, u1, v1]): the glint runs over these. */
    private final JsonObject atlas = new JsonObject();
    /** Whether submitEntity keeps the items an entity holds under their own pose (see Capture.rawItems). */
    private boolean rawItems;

    private ModelDumper(Minecraft minecraft) {
        this.minecraft = minecraft;
        this.level = minecraft.level;
        this.camera.pos = minecraft.player.position();
        this.camera.blockPos = minecraft.player.blockPosition();
        this.camera.initialized = true;
    }

    /** Dump what the request asks for into its file; returns what to answer. */
    public static JsonObject dump(Minecraft minecraft, JsonObject request) throws IOException {
        ModelDumper dumper = new ModelDumper(minecraft);
        JsonObject file = new JsonObject();
        JsonObject entities = new JsonObject();
        if (request.has("entities")) {
            for (JsonElement element : request.getAsJsonArray("entities")) {
                JsonObject spec = element.getAsJsonObject();
                String key = spec.get("key").getAsString();
                try {
                    entities.add(key, dumper.entity(key, spec.get("type").getAsString(), spec.has("nbt") ? spec.get("nbt").getAsString() : "{}", spec.has("aggressive")));
                } catch (Throwable problem) {
                    dumper.problems.add(key + ": " + problem);
                }
            }
        }
        if (request.has("allEntities") && request.get("allEntities").getAsBoolean()) {
            // Every entity type as the game makes it, and its young where it has one.
            for (EntityType<?> type : BuiltInRegistries.ENTITY_TYPE) {
                Identifier id = BuiltInRegistries.ENTITY_TYPE.getKey(type);
                if (entities.has(id.getPath())) {
                    continue;
                }
                try {
                    entities.add(id.getPath(), dumper.entity(id.getPath(), id.toString(), "{}", false));
                } catch (Throwable problem) {
                    dumper.problems.add(id.getPath() + ": " + problem);
                    continue;
                }
                try {
                    JsonObject young = dumper.entity(id.getPath() + "#baby", id.toString(), "{IsBaby:1b,Age:-24000}", false);
                    if (young.get("height").getAsFloat() < entities.getAsJsonObject(id.getPath()).get("height").getAsFloat()) {
                        entities.add(id.getPath() + "#baby", young);
                    }
                } catch (Throwable problem) {
                    dumper.problems.add(id.getPath() + "#baby: " + problem);
                }
            }
        }
        if (request.has("variants")) {
            // One entry for every member of a registry of variants: { type, registry, nbt with %s for the member's id }.
            for (JsonElement element : request.getAsJsonArray("variants")) {
                JsonObject spec = element.getAsJsonObject();
                String type = spec.get("type").getAsString();
                var registry = minecraft.level.registryAccess().lookupOrThrow(net.minecraft.resources.ResourceKey.createRegistryKey(Identifier.parse(spec.get("registry").getAsString())));
                for (Identifier member : registry.keySet()) {
                    String key = Identifier.parse(type).getPath() + "#" + member.getPath();
                    try {
                        entities.add(key, dumper.entity(key, type, spec.get("nbt").getAsString().replace("%s", member.toString()), false));
                    } catch (Throwable problem) {
                        dumper.problems.add(key + ": " + problem);
                    }
                }
            }
        }
        if (request.has("players") && request.get("players").getAsBoolean()) {
            for (boolean slim : new boolean[] {false, true}) {
                String key = slim ? "player#slim" : "player";
                try {
                    entities.add(key, dumper.entity(key, new DumpPlayer(minecraft.level, slim)));
                } catch (Throwable problem) {
                    dumper.problems.add(key + ": " + problem);
                }
            }
            file.add("skulls", dumper.skulls());
            file.add("equipment", dumper.equipment());
            file.add("equippable", dumper.equippable());
            file.add("trims", dumper.trims());
            file.add("swings", dumper.swings());
            file.add("kinetic", dumper.kinetic());
            file.add("consumables", dumper.consumables());
            file.add("font", dumper.font());
            file.add("particleSprites", dumper.particleSprites());
        }
        JsonArray blockModels = new JsonArray();
        JsonObject blocks = new JsonObject();
        if (request.has("blocks") && request.get("blocks").getAsBoolean()) {
            dumper.blocks(blockModels, blocks);
            file.add("signTexts", dumper.signTexts);
            file.add("signs", dumper.signs);
            file.add("textColours", textColours());
            file.add("dyeColours", dyeColours());
            file.add("bannerPatterns", dumper.bannerPatterns());
        }
        file.add("cubes", dumper.cubes);
        file.add("entities", entities);
        file.add("blockModels", blockModels);
        file.add("blocks", blocks);
        if (request.has("items") && request.get("items").getAsBoolean()) {
            file.add("items", dumper.items(request.has("itemStates") ? request.getAsJsonArray("itemStates") : new JsonArray()));
            file.add("foil", foil());
            file.add("atlas", dumper.atlas);
        }
        file.addProperty("format", FORMAT);
        if (request.has("poses")) {
            // (the numbers a player's model has in many states, to hold the viewer's own posing against)
            Files.writeString(Path.of(request.get("poses").getAsString()), dumper.poses(), StandardCharsets.UTF_8);
        }
        Path out = Path.of(request.get("dumpModels").getAsString());
        Files.createDirectories(out.getParent());
        Path part = out.resolveSibling(out.getFileName() + ".part");
        Files.writeString(part, GSON.toJson(file), StandardCharsets.UTF_8);
        Files.move(part, out, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        JsonObject answer = new JsonObject();
        answer.addProperty("ok", true);
        answer.addProperty("entities", entities.size());
        answer.addProperty("blockStates", blocks.size());
        answer.addProperty("blockModels", blockModels.size());
        answer.addProperty("cubes", dumper.cubes.size());
        JsonArray said = new JsonArray();
        dumper.problems.forEach(said::add);
        answer.add("problems", said);
        return answer;
    }

    /** One entity: what its renderer submits at rest, and how its parts follow the head and a walk. */
    @SuppressWarnings({"unchecked", "rawtypes"})
    private JsonObject entity(String key, String type, String nbt, boolean aggressive) throws Exception {
        CompoundTag tag = TagParser.parseCompoundFully(nbt);
        tag.putString("id", type);
        Entity entity = EntityType.loadEntityRecursive(tag, this.level, EntitySpawnReason.LOAD, loaded -> loaded);
        if (entity == null) {
            throw new IllegalStateException("the game made no entity");
        }
        if (aggressive && entity instanceof net.minecraft.world.entity.Mob mob) {
            mob.setAggressive(true);
        }
        return this.entity(key, entity);
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private JsonObject entity(String key, Entity entity) throws Exception {
        Vec3 at = this.minecraft.player.position();
        entity.setPos(at.x, at.y, at.z);
        entity.xo = at.x;
        entity.yo = at.y;
        entity.zo = at.z;
        entity.xOld = at.x;
        entity.yOld = at.y;
        entity.zOld = at.z;
        entity.setYRot(0);
        entity.setXRot(0);
        entity.yRotO = 0;
        entity.xRotO = 0;
        if (entity instanceof LivingEntity living) {
            living.yBodyRot = 0;
            living.yBodyRotO = 0;
            living.yHeadRot = 0;
            living.yHeadRotO = 0;
        }
        EntityRenderer renderer = this.minecraft.getEntityRenderDispatcher().getRenderer(entity);
        EntityRenderState state = renderer.createRenderState(entity, 1.0F);
        List<Layer> rest = this.drawn(renderer, state);
        // What it holds is drawn apart, from the items' own entries (an entry that needs an item in hand to
        // take its pose, such as a skeleton drawing a bow, is dumped without the item).
        rest.removeIf(layer -> layer.item && (entity instanceof LivingEntity living && !living.getMainHandItem().isEmpty()));
        List<Layer> cape = new ArrayList<>(rest.stream().filter(layer -> String.valueOf(layer.texture).contains(CAPE.getPath())).toList());
        rest.removeAll(cape);
        JsonObject out = new JsonObject();
        out.addProperty("width", entity.getBbWidth());
        out.addProperty("height", entity.getBbHeight());
        // (the box itself: a painting's is its variant's size, which its type's width and height do not say)
        JsonArray box = new JsonArray();
        box.add(round((float) entity.getBoundingBox().getXsize()));
        box.add(round((float) entity.getBoundingBox().getYsize()));
        box.add(round((float) entity.getBoundingBox().getZsize()));
        out.add("box", box);
        // (where a lead is tied to it, turned with its body, and where it holds one, from its feet: Leashable.getLeashOffset,
        // Entity.getRopeHoldPosition; and its eyes' height, which the light at either end of a lead is taken at)
        out.addProperty("eye", round(entity.getEyeHeight()));
        if (entity instanceof net.minecraft.world.entity.Leashable leashable) {
            net.minecraft.world.phys.Vec3 offset = leashable.getLeashOffset();
            JsonArray leash = new JsonArray();
            leash.add(round((float) offset.x));
            leash.add(round((float) offset.y));
            leash.add(round((float) offset.z));
            out.add("leash", leash);
        }
        // where a passenger sits on it, from its feet, facing south (Entity.getPassengerAttachmentPoint, as for the
        // one passenger it carries), and where on it sits on a vehicle (getVehicleAttachmentPoint)
        JsonArray seat = this.passengerSeat(entity);
        if (seat != null) {
            out.add("seat", seat);
        }
        net.minecraft.world.phys.Vec3 mount = entity.getVehicleAttachmentPoint(this.riderStandIn());
        JsonArray mounted = new JsonArray();
        mounted.add(round((float) mount.x));
        mounted.add(round((float) mount.y));
        mounted.add(round((float) mount.z));
        out.add("mount", mounted);
        net.minecraft.world.phys.Vec3 hold = entity.getRopeHoldPosition(1.0F).subtract(entity.position());
        JsonArray rope = new JsonArray();
        rope.add(round((float) hold.x));
        rope.add(round((float) hold.y));
        rope.add(round((float) hold.z));
        out.add("rope", rope);
        // How far off the game still draws it (Entity.shouldRenderAtSqrDistance, which types override), in
        // blocks at a view scale of 1: found by asking, so no type's own rule is written here.
        double near = 0;
        double far = 4096;
        if (entity.shouldRenderAtSqrDistance(far * far)) {
            near = far;
        } else {
            for (int step = 0; step < 24; step++) {
                double middle = (near + far) / 2;
                if (entity.shouldRenderAtSqrDistance(middle * middle)) {
                    near = middle;
                } else {
                    far = middle;
                }
            }
        }
        out.addProperty("far", Math.round(near / Entity.getViewScale() * 100.0) / 100.0);
        // (which renderer drew it: the viewer turns what ThrownItemRenderer and ExperienceOrbRenderer draw to the camera, as they do)
        out.addProperty("renderer", renderer.getClass().getSimpleName());
        JsonArray layers = new JsonArray();
        rest.forEach(layer -> layers.add(layer.json(this)));
        out.add("layers", layers);
        if (!cape.isEmpty()) {
            out.add("cape", cape.get(0).json(this));
        }
        Vec3 tag = entity.getAttachments().getNullable(net.minecraft.world.entity.EntityAttachment.NAME_TAG, 0, 0);
        if (tag != null) {
            out.addProperty("tag", round((float) tag.y));
        }
        if (state instanceof LivingEntityRenderState living) {
            this.attachments(out, renderer, living);
            if (state instanceof net.minecraft.client.renderer.entity.state.HumanoidRenderState humanoid && DRESSED.matcher(key).matches()) {
                this.dress(out, renderer, humanoid);
            }
        }
        return out;
    }

    /** What a renderer submits for a state at rest, each part with how it follows the head, a walk, a swing and the age. */
    @SuppressWarnings("rawtypes")
    /**
     * Keep a mob from shivering while it is written down (LivingEntityRenderer.setupRotations turns the whole
     * of one that is turning into another, or freezing, or a strider out of lava): the client's own mobs here have
     * their AI and stand in the overworld, where a piglin or a hoglin is always turning, and the turn would be part
     * of the model. The viewer shivers a mob itself, when the game would.
     */
    private static void unshaken(LivingEntityRenderState living) {
        living.isFullyFrozen = false;
        if (living instanceof net.minecraft.client.renderer.entity.state.SkeletonRenderState skeleton) {
            skeleton.isShaking = false;
        }
        if (living instanceof net.minecraft.client.renderer.entity.state.ZombieRenderState zombie) {
            zombie.isConverting = false;
        }
        if (living instanceof net.minecraft.client.renderer.entity.state.HoglinRenderState hoglin) {
            hoglin.isConverting = false;
        }
        if (living instanceof net.minecraft.client.renderer.entity.state.PiglinRenderState piglin) {
            piglin.isConverting = false;
        }
        if (living instanceof net.minecraft.client.renderer.entity.state.StriderRenderState strider) {
            strider.isSuffocating = false;
        }
    }

    /** Set a render state to sitting or not, where it has a way to sit; false where it has none. */
    private static boolean setSitting(EntityRenderState state, boolean sitting) {
        if (state instanceof net.minecraft.client.renderer.entity.state.ParrotRenderState parrot) {
            parrot.pose = sitting ? net.minecraft.client.model.animal.parrot.ParrotModel.Pose.SITTING : net.minecraft.client.model.animal.parrot.ParrotModel.Pose.STANDING;
            return true;
        }
        try {
            java.lang.reflect.Field field = state.getClass().getField("isSitting");
            field.setBoolean(state, sitting);
            return true;
        } catch (ReflectiveOperationException err) {
            return false;
        }
    }

    private net.minecraft.world.entity.@Nullable Entity riderStandIn;

    /** A zombie to sit on things and things to sit on, for their attachment points. */
    private net.minecraft.world.entity.Entity riderStandIn() {
        if (this.riderStandIn == null) {
            this.riderStandIn = net.minecraft.world.entity.EntityType.ZOMBIE.create(this.level, net.minecraft.world.entity.EntitySpawnReason.COMMAND);
        }
        return this.riderStandIn;
    }

    /** Entity.getPassengerAttachmentPoint (protected) of an entity, for the stand-in rider, or null when it cannot be had. */
    private @Nullable JsonArray passengerSeat(net.minecraft.world.entity.Entity entity) {
        try {
            java.lang.reflect.Method method = net.minecraft.world.entity.Entity.class.getDeclaredMethod("getPassengerAttachmentPoint", net.minecraft.world.entity.Entity.class, net.minecraft.world.entity.EntityDimensions.class, float.class);
            method.setAccessible(true);
            net.minecraft.world.phys.Vec3 point = (net.minecraft.world.phys.Vec3) method.invoke(entity, this.riderStandIn(), entity.getDimensions(entity.getPose()), 1.0F);
            JsonArray seat = new JsonArray();
            seat.add(round((float) point.x));
            seat.add(round((float) point.y));
            seat.add(round((float) point.z));
            return seat;
        } catch (ReflectiveOperationException | RuntimeException err) {
            return null;
        }
    }

    private List<Layer> drawn(EntityRenderer renderer, EntityRenderState state) {
        if (state instanceof LivingEntityRenderState living) {
            living.ageInTicks = REST_AGE;
            living.hasRedOverlay = true;
            unshaken(living);
        }
        List<Layer> rest = this.submitEntity(renderer, state, 0, 0, 0, 0);
        if (state instanceof LivingEntityRenderState living) {
            // which layers the renderer draws still when the entity is invisible (to the camera too: drawn when
            // it is not, as to a spectator, the body is see-through)
            living.isInvisible = true;
            living.isInvisibleToPlayer = true;
            List<Layer> unseen = this.submitEntity(renderer, state, 0, 0, 0, 0);
            living.isInvisible = false;
            living.isInvisibleToPlayer = false;
            boolean[] taken = new boolean[rest.size()];
            for (Layer still : unseen) {
                for (int index = 0; index < rest.size(); index++) {
                    Layer layer = rest.get(index);
                    if (!taken[index] && java.util.Objects.equals(layer.renderType, still.renderType) && java.util.Objects.equals(layer.texture, still.texture) && (layer.root == null) == (still.root == null)) {
                        taken[index] = true;
                        layer.shownInvisible = true;
                        break;
                    }
                }
            }
        }
        if (state instanceof LivingEntityRenderState living) {
            follow(rest, this.submitEntity(renderer, state, LOOK_YAW, 0, 0, 0), (part, delta) -> part.lookYaw = scaled(delta, (float) Math.toRadians(LOOK_YAW)));
            follow(rest, this.submitEntity(renderer, state, 0, LOOK_PITCH, 0, 0), (part, delta) -> part.lookPitch = scaled(delta, (float) Math.toRadians(LOOK_PITCH)));
            for (int phase = 0; phase < WALK_PHASES; phase++) {
                int at = phase;
                follow(rest, this.submitEntity(renderer, state, 0, 0, WALK_CYCLE * phase / WALK_PHASES, 1.0F), (part, delta) -> {
                    if (part.walk == null) {
                        part.walk = new float[WALK_PHASES][];
                    }
                    part.walk[at] = delta;
                });
            }
            living.ageInTicks = SWAY_AGE;
            float swayZ = (float) (Math.cos(SWAY_AGE * 0.09) - Math.cos(REST_AGE * 0.09)) * 0.05F;
            float swayX = (float) (Math.sin(SWAY_AGE * 0.067) - Math.sin(REST_AGE * 0.067)) * 0.05F;
            follow(rest, this.submitEntity(renderer, state, 0, 0, 0, 0), (part, delta) -> {
                for (int sign : new int[] {1, -1}) {
                    if (Math.abs(delta[0] - sign * swayX) < 1e-3 && Math.abs(delta[1]) < 1e-3 && Math.abs(delta[2] - sign * swayZ) < 1e-3) {
                        part.sway = sign;
                    }
                }
            });
            living.ageInTicks = REST_AGE;
        }
        if (state instanceof net.minecraft.client.renderer.entity.state.ArmedEntityRenderState armed) {
            for (int phase = 1; phase < ATTACK_PHASES; phase++) {
                int at = phase;
                armed.attackTime = (float) phase / ATTACK_PHASES;
                List<Layer> swung = this.submitEntity(renderer, state, 0, 0, 0, 0);
                for (int index = 0; index < rest.size(); index++) {
                    if (rest.get(index).root != null && same(rest, swung, index)) {
                        rest.get(index).root.swing(swung.get(index).root, at);
                    }
                }
            }
            armed.attackTime = 0;
        }
        // the pose it sits in, told to (the state's isSitting: cats, wolves, foxes, pandas; a parrot's SITTING pose)
        if (setSitting(state, true)) {
            List<Layer> sitting = this.submitEntity(renderer, state, 0, 0, 0, 0);
            setSitting(state, false);
            for (int index = 0; index < rest.size(); index++) {
                if (rest.get(index).root != null && same(rest, sitting, index)) {
                    rest.get(index).root.sit(sitting.get(index).root);
                }
            }
        }
        if (state instanceof net.minecraft.client.renderer.entity.state.HumanoidRenderState humanoid) {
            // the pose it rides in (HumanoidModel, by the state's isPassenger: no other model has one)
            humanoid.isPassenger = true;
            List<Layer> riding = this.submitEntity(renderer, state, 0, 0, 0, 0);
            humanoid.isPassenger = false;
            for (int index = 0; index < rest.size(); index++) {
                if (rest.get(index).root != null && same(rest, riding, index)) {
                    rest.get(index).root.ride(riding.get(index).root);
                }
            }
        }
        return rest;
    }

    private static void follow(List<Layer> rest, List<Layer> other, Part.Differ differ) {
        for (int index = 0; index < rest.size(); index++) {
            if (rest.get(index).root != null && same(rest, other, index)) {
                rest.get(index).root.follow(other.get(index).root, differ);
            }
        }
    }

    /** The slots armour is worn in, and the piece worn to see where it goes. */
    private static final Map<String, net.minecraft.world.item.Item> PIECES = Map.of("head", net.minecraft.world.item.Items.IRON_HELMET, "chest", net.minecraft.world.item.Items.IRON_CHESTPLATE,
            "legs", net.minecraft.world.item.Items.IRON_LEGGINGS, "feet", net.minecraft.world.item.Items.IRON_BOOTS, "wings", net.minecraft.world.item.Items.ELYTRA);

    /** The layers each piece of armour adds to a wearer: its own armour model, whatever the wearer's size and age. */
    @SuppressWarnings("rawtypes")
    private void dress(JsonObject out, EntityRenderer renderer, net.minecraft.client.renderer.entity.state.HumanoidRenderState state) {
        JsonObject armour = new JsonObject();
        // (ElytraAnimationState's rest, which an entity that has not ticked is not at yet)
        state.elytraRotX = (float) (Math.PI / 12);
        state.elytraRotZ = (float) (-Math.PI / 12);
        for (String slot : List.of("head", "chest", "legs", "feet", "wings")) {
            net.minecraft.world.item.ItemStack piece = new net.minecraft.world.item.ItemStack(PIECES.get(slot));
            state.headEquipment = slot.equals("head") ? piece : net.minecraft.world.item.ItemStack.EMPTY;
            state.chestEquipment = slot.equals("chest") || slot.equals("wings") ? piece : net.minecraft.world.item.ItemStack.EMPTY;
            state.legsEquipment = slot.equals("legs") ? piece : net.minecraft.world.item.ItemStack.EMPTY;
            state.feetEquipment = slot.equals("feet") ? piece : net.minecraft.world.item.ItemStack.EMPTY;
            JsonArray layers = new JsonArray();
            // (the wings take a cape's texture when there is one: their layer is told by its parts)
            this.drawn(renderer, state).stream().filter(layer -> layer.renderType.startsWith("armor") && layer.root != null).forEach(layer -> layers.add(layer.json(this)));
            if (!layers.isEmpty()) {
                armour.add(slot, layers);
            }
        }
        state.headEquipment = state.chestEquipment = state.legsEquipment = state.feetEquipment = net.minecraft.world.item.ItemStack.EMPTY;
        if (armour.size() > 0) {
            out.add("armour", armour);
        }
    }

    /** Where the things an entity holds, or has on its head, hang: the part they follow and the pose under that part. */
    @SuppressWarnings("rawtypes")
    private void attachments(JsonObject out, EntityRenderer renderer, LivingEntityRenderState state) {
        if (state instanceof net.minecraft.client.renderer.entity.state.ArmedEntityRenderState armed) {
            JsonObject hands = new JsonObject();
            this.attachment(hands, "right", renderer, state, armed.rightHandItemState, ItemDisplayContext.THIRD_PERSON_RIGHT_HAND);
            this.attachment(hands, "left", renderer, state, armed.leftHandItemState, ItemDisplayContext.THIRD_PERSON_LEFT_HAND);
            if (hands.size() > 0) {
                out.add("hands", hands);
            }
        }
        if (state instanceof net.minecraft.client.renderer.entity.state.HoldingEntityRenderState holding) {
            this.attachment(out, "hold", renderer, state, holding.heldItem, ItemDisplayContext.GROUND);
        }
        this.attachment(out, "hat", renderer, state, state.headItem, ItemDisplayContext.HEAD);
        net.minecraft.world.level.block.SkullBlock.Type worn = state.wornHeadType;
        state.wornHeadType = net.minecraft.world.level.block.SkullBlock.Types.SKELETON;
        JsonObject skull = this.hung(renderer, state, layer -> layer.skull, new Matrix4f(), "head");
        state.wornHeadType = worn;
        if (skull != null) {
            out.add("skull", skull);
        }
    }

    @SuppressWarnings("rawtypes")
    private void attachment(JsonObject out, String name, EntityRenderer renderer, LivingEntityRenderState state, ItemStackRenderState slot, ItemDisplayContext context) {
        // (a stone as the marker: one layer of loose quads, whose own pose for the display is taken off again)
        net.minecraft.world.item.ItemStack marker = new net.minecraft.world.item.ItemStack(net.minecraft.world.item.Items.STONE);
        Matrix4f display = new Matrix4f().set(this.submitItem(marker, context, null).get(0).matrix);
        this.minecraft.getItemModelResolver().updateForTopItem(slot, marker, context, this.level, null, 0);
        JsonObject hung = this.hung(renderer, state, layer -> layer.item && layer.quads.keySet().stream().anyMatch(texture -> texture.endsWith("block/stone.png")), display,
                name.equals("right") ? "right_arm" : name.equals("left") ? "left_arm" : "head");
        slot.clear();
        if (hung != null) {
            out.add(name, hung);
        }
    }

    /**
     * Where a layer hangs: drawn in two poses, the part under which its place is the same in both. Of
     * several that move alike (both arms of a zombie, all of an armour stand) the one it is expected on.
     * Some models shift the arm sideways to place an item and not to draw it (SkeletonModel and a slim
     * PlayerModel, translateToHand): the shift is found too and written as {@code x} (sixteenths).
     */
    @SuppressWarnings("rawtypes")
    private @Nullable JsonObject hung(EntityRenderer renderer, LivingEntityRenderState state, java.util.function.Predicate<Layer> which, Matrix4f own, String expected) {
        this.rawItems = true;
        List<Layer> one = this.submitEntity(renderer, state, 0, 0, 0, 0);
        List<Layer> other = this.submitEntity(renderer, state, LOOK_YAW, LOOK_PITCH, WALK_CYCLE / 12, 1.0F);
        this.rawItems = false;
        Layer marker = one.stream().filter(which).findFirst().orElse(null);
        Layer moved = other.stream().filter(which).findFirst().orElse(null);
        if (marker == null || moved == null || one.get(0).root == null || other.get(0).root == null) {
            return null;
        }
        Matrix4f undo = new Matrix4f(own).invert();
        for (float shift : new float[] {0, 0.5F, -0.5F, 1, -1}) {
            Map<String, Matrix4f> here = new LinkedHashMap<>();
            Map<String, Matrix4f> there = new LinkedHashMap<>();
            one.get(0).root.places(new Matrix4f().set(one.get(0).matrix), here, shift);
            other.get(0).root.places(new Matrix4f().set(other.get(0).matrix), there, shift);
            List<String> names = new ArrayList<>(List.of(expected));
            if (shift == 0) {
                here.keySet().stream().filter(name -> !names.contains(name)).forEach(names::add);
            }
            for (String name : names) {
                if (!here.containsKey(name) || !there.containsKey(name)) {
                    continue;
                }
                Matrix4f first = new Matrix4f(here.get(name)).invert().mul(new Matrix4f().set(marker.matrix)).mul(undo);
                Matrix4f second = new Matrix4f(there.get(name)).invert().mul(new Matrix4f().set(moved.matrix)).mul(undo);
                if (first.equals(second, 4e-3F)) {
                    JsonObject out = new JsonObject();
                    out.addProperty("n", name);
                    out.add("m", numbers(first.get(new float[16])));
                    if (shift != 0) {
                        out.addProperty("x", shift);
                    }
                    return out;
                }
            }
        }
        return null;
    }

    /** The heads a player can wear (by their item's name), each as a layer under the `skull` pose of its wearer. */
    private JsonObject skulls() {
        JsonObject skulls = new JsonObject();
        DumpPlayer player = new DumpPlayer(this.level, false);
        EntityRenderer renderer = this.minecraft.getEntityRenderDispatcher().getRenderer(player);
        LivingEntityRenderState state = (LivingEntityRenderState) renderer.createRenderState(player, 1.0F);
        for (net.minecraft.world.level.block.SkullBlock.Types type : net.minecraft.world.level.block.SkullBlock.Types.values()) {
            state.wornHeadType = type;
            for (Layer layer : this.submitEntity(renderer, state, 0, 0, 0, 0)) {
                if (layer.skull) {
                    layer.matrix = new Matrix4f().get(new float[16]);
                    String name = type.getSerializedName();
                    skulls.add(name + (name.contains("skeleton") ? "_skull" : "_head"), layer.json(this));
                }
            }
        }
        return skulls;
    }

    /** What each equipment asset is drawn with: {@code { iron: { humanoid: [{ tex, dye?, player? }] } }} (dye: the colour undyed, 0 for not drawn). */
    private JsonObject equipment() {
        JsonObject out = new JsonObject();
        Object manager = field(this.minecraft.getEntityRenderDispatcher(), net.minecraft.client.renderer.entity.EntityRenderDispatcher.class, "equipmentAssets");
        Map<net.minecraft.resources.ResourceKey<?>, net.minecraft.client.resources.model.EquipmentClientInfo> assets =
                (Map<net.minecraft.resources.ResourceKey<?>, net.minecraft.client.resources.model.EquipmentClientInfo>) field(manager, manager.getClass(), "equipmentAssets");
        new TreeMap<>(assets.entrySet().stream().collect(java.util.stream.Collectors.toMap(entry -> entry.getKey().identifier().getPath(), Map.Entry::getValue))).forEach((name, info) -> {
            JsonObject types = new JsonObject();
            info.layers().forEach((type, list) -> {
                JsonArray layers = new JsonArray();
                for (net.minecraft.client.resources.model.EquipmentClientInfo.Layer layer : list) {
                    JsonObject one = new JsonObject();
                    one.addProperty("tex", layer.getTextureLocation(type).toString());
                    layer.dyeable().ifPresent(dye -> one.addProperty("dye", dye.colorWhenUndyed().map(colour -> colour & 0xFFFFFF).orElse(0)));
                    if (layer.usePlayerTexture()) {
                        one.addProperty("player", true);
                    }
                    layers.add(one);
                }
                types.add(type.getSerializedName(), layers);
            });
            out.add(name, types);
        });
        return out;
    }

    /** Where each item that can be worn goes and as which equipment asset: {@code { iron_helmet: ["head", "iron"] }}. */
    private JsonObject equippable() {
        JsonObject out = new JsonObject();
        for (net.minecraft.world.item.Item item : BuiltInRegistries.ITEM) {
            net.minecraft.world.item.equipment.Equippable equippable = new net.minecraft.world.item.ItemStack(item).get(net.minecraft.core.component.DataComponents.EQUIPPABLE);
            if (equippable != null && equippable.assetId().isPresent()) {
                JsonArray worn = new JsonArray();
                worn.add(equippable.slot().getSerializedName());
                worn.add(equippable.assetId().get().identifier().getPath());
                out.add(BuiltInRegistries.ITEM.getKey(item).getPath(), worn);
            }
        }
        return out;
    }

    /**
     * The armour trims, in the order of their registries' names (which the server numbers them in):
     * {@code { patterns: [texture name, ...], materials: [{ palette, darker: { equipment asset: palette } }, ...] }}.
     */
    private JsonObject trims() {
        JsonArray patterns = new JsonArray();
        var patternRegistry = this.level.registryAccess().lookupOrThrow(net.minecraft.core.registries.Registries.TRIM_PATTERN);
        patternRegistry.keySet().stream().sorted().forEach(id -> patterns.add(patternRegistry.getValue(id).assetId().getPath()));
        JsonArray materials = new JsonArray();
        var materialRegistry = this.level.registryAccess().lookupOrThrow(net.minecraft.core.registries.Registries.TRIM_MATERIAL);
        materialRegistry.keySet().stream().sorted().forEach(id -> {
            var assets = materialRegistry.getValue(id).assets();
            JsonObject material = new JsonObject();
            material.addProperty("palette", assets.base().suffix());
            JsonObject darker = new JsonObject();
            assets.overrides().forEach((asset, info) -> darker.addProperty(asset.identifier().getPath(), info.suffix()));
            material.add("darker", darker);
            materials.add(material);
        });
        JsonObject out = new JsonObject();
        out.add("patterns", patterns);
        out.add("materials", materials);
        return out;
    }

    /** The items that are not swung as a bare hand is: {@code { iron_spear: [type, ticks, how far it is thrust] }}. */
    private JsonObject swings() {
        JsonObject out = new JsonObject();
        for (net.minecraft.world.item.Item item : BuiltInRegistries.ITEM) {
            net.minecraft.world.item.ItemStack stack = new net.minecraft.world.item.ItemStack(item);
            var swing = stack.getSwingAnimation();
            if (!swing.equals(net.minecraft.world.item.component.SwingAnimation.DEFAULT)) {
                var kinetic = stack.get(net.minecraft.core.component.DataComponents.KINETIC_WEAPON);
                JsonArray one = new JsonArray();
                one.add(swing.type().name());
                one.add(swing.duration());
                one.add(kinetic == null ? 0 : round(kinetic.forwardMovement()));
                out.add(BuiltInRegistries.ITEM.getKey(item).getPath(), one);
            }
        }
        return out;
    }

    /**
     * How the items that charge (the spears) time it, as SpearAnimations.UseParams reads them:
     * {@code { iron_spear: [delay ticks, dismount, knockback, damage (each the most ticks its condition lasts, 0 for
     * none), forward movement] }}.
     */
    private JsonObject kinetic() {
        JsonObject out = new JsonObject();
        for (net.minecraft.world.item.Item item : BuiltInRegistries.ITEM) {
            JsonArray one = kineticOf(new net.minecraft.world.item.ItemStack(item));
            if (one != null) {
                out.add(BuiltInRegistries.ITEM.getKey(item).getPath(), one);
            }
        }
        return out;
    }

    /**
     * How the items that are eaten or drunk are (the CONSUMABLE component): {@code { bread: [ticks it takes, animation
     * ("eat", "drink"...), whether bits of it fly off] }}, by which a viewer throws out the bits of what is eaten.
     */
    private JsonObject consumables() {
        JsonObject out = new JsonObject();
        for (net.minecraft.world.item.Item item : BuiltInRegistries.ITEM) {
            var consumable = new net.minecraft.world.item.ItemStack(item).get(net.minecraft.core.component.DataComponents.CONSUMABLE);
            if (consumable == null) {
                continue;
            }
            JsonArray one = new JsonArray();
            one.add(consumable.consumeTicks());
            one.add(consumable.animation().getSerializedName());
            one.add(consumable.hasConsumeParticles());
            out.add(BuiltInRegistries.ITEM.getKey(item).getPath(), one);
        }
        return out;
    }

    private static JsonArray kineticOf(net.minecraft.world.item.ItemStack stack) {
        var kinetic = stack.get(net.minecraft.core.component.DataComponents.KINETIC_WEAPON);
        if (kinetic == null) {
            return null;
        }
        JsonArray one = new JsonArray();
        one.add(kinetic.delayTicks());
        one.add(kinetic.dismountConditions().map(net.minecraft.world.item.component.KineticWeapon.Condition::maxDurationTicks).orElse(0));
        one.add(kinetic.knockbackConditions().map(net.minecraft.world.item.component.KineticWeapon.Condition::maxDurationTicks).orElse(0));
        one.add(kinetic.damageConditions().map(net.minecraft.world.item.component.KineticWeapon.Condition::maxDurationTicks).orElse(0));
        one.add(round(kinetic.forwardMovement()));
        return one;
    }

    /**
     * The pictures each kind of particle is drawn with, in order (assets/minecraft/particles/*.json, as
     * ParticleResources reads them into sprite sets): {@code { flame: ["flame"], smoke: ["generic_7", ...] }},
     * each a picture under textures/particle/.
     */
    private JsonObject particleSprites() throws IOException {
        JsonObject out = new JsonObject();
        var found = this.minecraft.getResourceManager().listResources("particles", path -> path.getPath().endsWith(".json"));
        for (var entry : new java.util.TreeMap<>(found).entrySet()) {
            String name = entry.getKey().getPath().substring("particles/".length(), entry.getKey().getPath().length() - ".json".length());
            try (java.io.Reader reader = entry.getValue().openAsReader()) {
                JsonObject definition = GSON.fromJson(reader, JsonObject.class);
                JsonArray sprites = new JsonArray();
                if (definition.has("textures")) {
                    for (var texture : definition.getAsJsonArray("textures")) {
                        String id = texture.getAsString();
                        sprites.add(id.contains(":") ? id.substring(id.indexOf(':') + 1) : id);
                    }
                }
                out.add(name, sprites);
            }
        }
        return out;
    }

    /** The pictures of the default font and which character is where on each (assets/minecraft/font/include/default.json), and the spaces. */
    private JsonObject font() throws IOException {
        JsonObject out = new JsonObject();
        for (String name : List.of("default", "space")) {
            try (java.io.Reader reader = this.minecraft.getResourceManager().openAsReader(Identifier.withDefaultNamespace("font/include/" + name + ".json"))) {
                out.add(name, GSON.fromJson(reader, JsonObject.class).get("providers"));
            }
        }
        return out;
    }

    /** A player as the client has other players, with a skin of either width and a cape. */
    private static final class DumpPlayer extends net.minecraft.client.player.RemotePlayer {
        private final net.minecraft.world.entity.player.PlayerSkin skin;

        DumpPlayer(ClientLevel level, boolean slim) {
            super(level, new com.mojang.authlib.GameProfile(new java.util.UUID(0, slim ? 0 : 9), "Dump"));
            this.skin = net.minecraft.world.entity.player.PlayerSkin.insecure(
                    new net.minecraft.core.ClientAsset.ResourceTexture(Identifier.withDefaultNamespace("entity/player/" + (slim ? "slim" : "wide") + "/steve")),
                    new net.minecraft.core.ClientAsset.ResourceTexture(CAPE), null,
                    slim ? net.minecraft.world.entity.player.PlayerModelType.SLIM : net.minecraft.world.entity.player.PlayerModelType.WIDE);
            // (every second layer shown: which of them a player shows is in its metadata)
            this.entityData.set(DATA_PLAYER_MODE_CUSTOMISATION, (byte) 127);
        }

        @Override
        public net.minecraft.world.entity.player.PlayerSkin getSkin() {
            return this.skin;
        }

        /** Use the item in a hand, as it is after so many ticks of it (as the client's item models ask). */
        void use(net.minecraft.world.item.ItemStack stack, int ticks) {
            this.setItemInHand(net.minecraft.world.InteractionHand.MAIN_HAND, stack);
            this.useItem = stack;
            this.useItemRemaining = stack.getUseDuration(this) - ticks;
            this.setLivingEntityFlag(1, true);
        }
    }

    /** One arm, leg, body and head pose for every state of a grid: what HumanoidModel.setupAnim makes of it. */
    private String poses() {
        List<String> lines = new ArrayList<>();
        var armPoses = net.minecraft.client.model.HumanoidModel.ArmPose.values();
        java.util.Random random = new java.util.Random(26012);
        // (and 100 more, swimming and gliding, from a random of their own: the first 400 stay as they were; and 100
        // more again, charging a spear, from another)
        java.util.Random swimming = new java.util.Random(26013);
        java.util.Random charging = new java.util.Random(26014);
        String[] spears = {"wooden_spear", "stone_spear", "copper_spear", "iron_spear", "golden_spear", "diamond_spear", "netherite_spear"};
        for (int index = 0; index < 600; index++) {
            if (index == 400) {
                random = swimming;
            }
            if (index == 500) {
                random = charging;
            }
            boolean slim = index % 4 == 3;
            DumpPlayer player = new DumpPlayer(this.level, slim);
            var renderer = this.minecraft.getEntityRenderDispatcher().getRenderer(player);
            var state = (net.minecraft.client.renderer.entity.state.AvatarRenderState) ((EntityRenderer) renderer).createRenderState(player, 1.0F);
            JsonObject given = new JsonObject();
            // (a quarter of the states have one thing only, the rest are mixed)
            boolean mixed = index >= 100;
            int only = index % 10;
            state.ageInTicks = mixed || only == 0 ? random.nextInt(2000) / 4.0F : 0;
            float yaw = mixed || only == 1 ? random.nextInt(100) - 50 : 0;
            float pitch = mixed || only == 2 ? random.nextInt(180) - 90 : 0;
            float walkPos = mixed || only == 3 ? random.nextInt(4000) / 50.0F : 0;
            float walkSpeed = walkPos == 0 ? 0 : random.nextInt(21) / 20.0F;
            state.attackTime = (mixed && random.nextBoolean()) || only == 4 || only == 5 ? random.nextInt(100) / 100.0F : 0;
            state.attackArm = only == 5 ? net.minecraft.world.entity.HumanoidArm.LEFT : net.minecraft.world.entity.HumanoidArm.RIGHT;
            state.isCrouching = only == 6 || (mixed && random.nextInt(4) == 0);
            state.isPassenger = only == 7 || (mixed && random.nextInt(6) == 0);
            // (all the arm poses but the spear's, whose use has an animation of its own)
            state.rightArmPose = only == 8 || (mixed && random.nextBoolean()) ? armPoses[random.nextInt(10)] : armPoses[0];
            state.leftArmPose = only == 9 || (mixed && random.nextInt(3) == 0) ? armPoses[random.nextInt(10)] : armPoses[0];
            state.isUsingItem = mixed && random.nextInt(3) == 0;
            state.useItemHand = random.nextInt(4) == 0 ? net.minecraft.world.InteractionHand.OFF_HAND : net.minecraft.world.InteractionHand.MAIN_HAND;
            state.mainArm = mixed && random.nextInt(5) == 0 ? net.minecraft.world.entity.HumanoidArm.LEFT : net.minecraft.world.entity.HumanoidArm.RIGHT;
            state.ticksUsingItem = state.isUsingItem ? random.nextInt(30) : 0;
            state.maxCrossbowChargeDuration = 25;
            if (index >= 500) {
                // (a spear in one hand or both, held ready, the one in use charging for up to 300 ticks: its arm
                // goes up, sways and comes down with the spear's own timing)
                String right = spears[random.nextInt(spears.length)];
                String left = random.nextInt(3) == 0 ? spears[random.nextInt(spears.length)] : null;
                state.rightHandItemStack = new net.minecraft.world.item.ItemStack(BuiltInRegistries.ITEM.getValue(Identifier.withDefaultNamespace(right)));
                state.leftHandItemStack = left == null ? net.minecraft.world.item.ItemStack.EMPTY : new net.minecraft.world.item.ItemStack(BuiltInRegistries.ITEM.getValue(Identifier.withDefaultNamespace(left)));
                state.rightArmPose = net.minecraft.client.model.HumanoidModel.ArmPose.SPEAR;
                state.leftArmPose = left == null ? armPoses[0] : net.minecraft.client.model.HumanoidModel.ArmPose.SPEAR;
                state.isUsingItem = random.nextInt(5) != 0;
                state.ticksUsingItem = state.isUsingItem || random.nextInt(2) == 0 ? random.nextInt(3000) / 10.0F : 0;
                state.swimAmount = random.nextInt(6) == 0 ? 1.0F : 0.0F;
                state.isFallFlying = random.nextInt(8) == 0;
                given.addProperty("rightItem", right);
                given.add("rightKinetic", kineticOf(state.rightHandItemStack));
                if (left != null) {
                    given.addProperty("leftItem", left);
                    given.add("leftKinetic", kineticOf(state.leftHandItemStack));
                }
                given.addProperty("swimAmount", state.swimAmount);
                given.addProperty("fallFlying", state.isFallFlying);
            } else if (index >= 400) {
                // (swimming part way or wholly, gliding at times, at a speed that slows the walk)
                state.swimAmount = random.nextInt(3) == 0 ? 1.0F : random.nextInt(101) / 100.0F;
                state.isFallFlying = random.nextInt(4) == 0;
                state.speedValue = state.isFallFlying ? 1.0F + random.nextInt(40) / 10.0F : 1.0F;
                given.addProperty("swimAmount", state.swimAmount);
                given.addProperty("fallFlying", state.isFallFlying);
                given.addProperty("speedValue", state.speedValue);
            }
            given.addProperty("slim", slim);
            given.addProperty("age", state.ageInTicks);
            given.addProperty("yaw", yaw);
            given.addProperty("pitch", pitch);
            given.addProperty("walkPos", walkPos);
            given.addProperty("walkSpeed", walkSpeed);
            given.addProperty("attackTime", state.attackTime);
            given.addProperty("attackArm", state.attackArm.getSerializedName());
            given.addProperty("crouching", state.isCrouching);
            given.addProperty("riding", state.isPassenger);
            given.addProperty("rightPose", state.rightArmPose.name());
            given.addProperty("leftPose", state.leftArmPose.name());
            given.addProperty("using", state.isUsingItem);
            given.addProperty("useHand", state.useItemHand == net.minecraft.world.InteractionHand.MAIN_HAND ? "main" : "off");
            given.addProperty("mainArm", state.mainArm.getSerializedName());
            given.addProperty("useTicks", state.ticksUsingItem);
            Layer body = this.submitEntity(renderer, state, yaw, pitch, walkPos, walkSpeed).get(0);
            JsonObject parts = new JsonObject();
            for (Part part : body.root.children) {
                parts.add(part.name, numbers(part.pose));
            }
            JsonObject line = new JsonObject();
            line.add("state", given);
            line.add("parts", parts);
            lines.add(GSON.toJson(line));
        }
        return "[\n" + String.join(",\n", lines) + "\n]\n";
    }

    private static boolean same(List<Layer> rest, List<Layer> other, int index) {
        return other.size() == rest.size() && other.get(index).root != null;
    }

    private static float[] scaled(float[] delta, float by) {
        return new float[] {delta[0] / by, delta[1] / by, delta[2] / by};
    }

    /** Submit the entity's state with its head and its walk set, and collect what was submitted. */
    @SuppressWarnings({"unchecked", "rawtypes"})
    private List<Layer> submitEntity(EntityRenderer renderer, EntityRenderState state, float yaw, float pitch, float walkPos, float walkSpeed) {
        if (state instanceof LivingEntityRenderState living) {
            living.bodyRot = 0;
            living.yRot = yaw;
            living.xRot = pitch;
            living.walkAnimationPos = walkPos;
            living.walkAnimationSpeed = walkSpeed;
        }
        Capture capture = new Capture();
        capture.rawItems = this.rawItems;
        PoseStack poseStack = new PoseStack();
        Vec3 offset = renderer.getRenderOffset(state);
        poseStack.translate(offset.x(), offset.y(), offset.z());
        renderer.submit(state, poseStack, capture, this.camera);
        return capture.layers;
    }

    /** Every state of every block whose block entity has a renderer; states that draw alike share a model. */
    @SuppressWarnings({"unchecked", "rawtypes"})
    private void blocks(JsonArray models, JsonObject states) {
        Map<String, Integer> known = new HashMap<>();
        BlockPos pos = this.minecraft.player.blockPosition();
        for (Block block : BuiltInRegistries.BLOCK) {
            if (!(block instanceof EntityBlock entityBlock)) {
                continue;
            }
            String id = BuiltInRegistries.BLOCK.getKey(block).toString();
            for (BlockState state : block.getStateDefinition().getPossibleStates()) {
                try {
                    BlockEntity blockEntity = entityBlock.newBlockEntity(pos, state);
                    if (blockEntity == null) {
                        continue;
                    }
                    blockEntity.setLevel(this.level);
                    BlockEntityRenderer renderer = this.minecraft.getBlockEntityRenderDispatcher().getRenderer(blockEntity);
                    if (renderer == null) {
                        continue;
                    }
                    BlockEntityRenderState renderState = renderer.createRenderState();
                    renderer.extractRenderState(blockEntity, renderState, 1.0F, this.camera.pos, null);
                    if (renderState instanceof net.minecraft.client.renderer.blockentity.state.SignRenderState sign) {
                        this.signText(stateKey(id, state), sign);
                    }
                    Capture capture = new Capture();
                    renderer.submit(renderState, new PoseStack(), capture, this.camera);
                    JsonArray layers = new JsonArray();
                    capture.layers.forEach(layer -> layers.add(layer.json(this)));
                    if (layers.isEmpty()) {
                        continue;
                    }
                    String content = GSON.toJson(layers);
                    Integer index = known.get(content);
                    if (index == null) {
                        index = models.size();
                        known.put(content, index);
                        models.add(layers);
                    }
                    states.addProperty(stateKey(id, state), index);
                } catch (Throwable problem) {
                    this.problems.add(stateKey(id, state) + ": " + problem);
                    break;
                }
            }
        }
    }

    /** Where signs write their text: each distinct placing once ({@code signTexts}), and each sign state's ({@code signs}). */
    final JsonArray signTexts = new JsonArray();
    final JsonObject signs = new JsonObject();
    private final Map<String, Integer> knownSignTexts = new HashMap<>();

    /**
     * Where a sign's text goes (AbstractSignRenderer.submitSignText): the front's and the back's pose (column-major,
     * in the block's own space), the height of a line and the greatest width of one, as {@code [front[16], back[16], lineHeight, maxWidth]}.
     */
    private void signText(String key, net.minecraft.client.renderer.blockentity.state.SignRenderState sign) {
        JsonArray out = new JsonArray();
        out.add(numbers(new org.joml.Matrix4f(sign.transformations.frontText().getMatrix()).get(new float[16])));
        out.add(numbers(new org.joml.Matrix4f(sign.transformations.backText().getMatrix()).get(new float[16])));
        out.add(sign.textLineHeight);
        out.add(sign.maxTextLineWidth);
        String content = GSON.toJson(out);
        Integer index = this.knownSignTexts.get(content);
        if (index == null) {
            index = this.signTexts.size();
            this.knownSignTexts.put(content, index);
            this.signTexts.add(out);
        }
        this.signs.addProperty(key, index);
    }

    /** The colour each dye writes in (DyeColor.getTextColor), by its name. */
    private static JsonObject textColours() {
        JsonObject out = new JsonObject();
        for (net.minecraft.world.item.DyeColor dye : net.minecraft.world.item.DyeColor.values()) {
            out.addProperty(dye.getSerializedName(), dye.getTextColor() & 0xFFFFFF);
        }
        return out;
    }

    /** The items that glint as they are, unenchanted (ItemStack.hasFoil of each one's own stack: an enchanted book, a nether star). */
    private static JsonArray foil() {
        JsonArray out = new JsonArray();
        for (net.minecraft.world.item.Item item : BuiltInRegistries.ITEM) {
            if (new net.minecraft.world.item.ItemStack(item).hasFoil()) {
                out.add(BuiltInRegistries.ITEM.getKey(item).getPath());
            }
        }
        return out;
    }

    /** The colour each dye tints a picture with (DyeColor.getTextureDiffuseColor: banner patterns), by its name. */
    private static JsonObject dyeColours() {
        JsonObject out = new JsonObject();
        for (net.minecraft.world.item.DyeColor dye : net.minecraft.world.item.DyeColor.values()) {
            out.addProperty(dye.getSerializedName(), dye.getTextureDiffuseColor() & 0xFFFFFF);
        }
        return out;
    }

    /** Each banner pattern's picture (Sheets.getBannerSprite: entity/banner/ and its asset), by its id: {@code { "minecraft:stripe_top": "stripe_top" }}. */
    private JsonObject bannerPatterns() {
        JsonObject out = new JsonObject();
        var registry = this.level.registryAccess().lookupOrThrow(net.minecraft.core.registries.Registries.BANNER_PATTERN);
        registry.keySet().stream().sorted().forEach(id -> out.addProperty(id.toString(), registry.getValue(id).assetId().getPath()));
        return out;
    }

    /** Items whose model has more quads than this are sprites (item/generated): the viewer builds those from the picture. */
    private static final int MOST_ITEM_QUADS = 48;

    /** The displays items are written in besides the ground's, by the name the viewer asks for them by. */
    private static final Map<String, ItemDisplayContext> DISPLAYS = new TreeMap<>(Map.of("fixed", ItemDisplayContext.FIXED, "hand", ItemDisplayContext.THIRD_PERSON_RIGHT_HAND,
            "lefthand", ItemDisplayContext.THIRD_PERSON_LEFT_HAND, "head", ItemDisplayContext.HEAD));

    /**
     * Every item's model: what it is on the ground (ItemDisplayContext.GROUND), and for each other display
     * the pose of each layer, or, where the game shows another model there (a trident or a spear in the
     * hand), that model whole. Of a sprite only its pictures and poses are written ({@code flat, sprites}).
     * {@code states}: items as they look in use, {@code { key, item, components?, use? }} (use: for how many ticks).
     */
    private JsonObject items(JsonArray states) {
        JsonObject items = new JsonObject();
        for (net.minecraft.world.item.Item item : BuiltInRegistries.ITEM) {
            String name = BuiltInRegistries.ITEM.getKey(item).getPath();
            try {
                JsonObject out = this.item(new net.minecraft.world.item.ItemStack(item), null);
                if (out != null) {
                    items.add(name, out);
                }
            } catch (Throwable problem) {
                this.problems.add("item " + name + ": " + problem);
            }
        }
        for (JsonElement element : states) {
            JsonObject spec = element.getAsJsonObject();
            String key = spec.get("key").getAsString();
            try {
                CompoundTag tag = TagParser.parseCompoundFully("{id:\"minecraft:" + spec.get("item").getAsString() + "\",count:1" + (spec.has("components") ? ",components:" + spec.get("components").getAsString() : "") + "}");
                net.minecraft.world.item.ItemStack stack = net.minecraft.world.item.ItemStack.CODEC
                        .parse(this.level.registryAccess().createSerializationContext(net.minecraft.nbt.NbtOps.INSTANCE), tag).getOrThrow();
                DumpPlayer user = new DumpPlayer(this.level, false);
                if (spec.has("use")) {
                    user.use(stack, spec.get("use").getAsInt());
                }
                items.add(key, this.item(stack, user));
            } catch (Throwable problem) {
                this.problems.add("item " + key + ": " + problem);
            }
        }
        return items;
    }

    private @Nullable JsonObject item(net.minecraft.world.item.ItemStack stack, @Nullable LivingEntity owner) {
        List<Layer> ground = this.submitItem(stack, ItemDisplayContext.GROUND, owner);
        if (ground.isEmpty()) {
            return null;
        }
        JsonObject out = this.display(ground);
        String content = this.content(ground);
        for (Map.Entry<String, ItemDisplayContext> other : DISPLAYS.entrySet()) {
            List<Layer> layers = this.submitItem(stack, other.getValue(), owner);
            if (this.content(layers).equals(content)) {
                JsonArray poses = new JsonArray();
                layers.forEach(layer -> poses.add(numbers(layer.matrix)));
                out.add(other.getKey(), poses);
            } else if (!layers.isEmpty()) {
                out.add(other.getKey(), this.display(layers));
            }
        }
        return out;
    }

    /** An item's layers whole, or of a sprite {@code { flat, ground: its pose, sprites: [[texture, tint?], ...] }}. */
    private JsonObject display(List<Layer> layers) {
        JsonObject out = new JsonObject();
        int quads = 0;
        for (Layer layer : layers) {
            for (List<float[]> list : layer.quads.values()) {
                quads += list.size();
            }
        }
        if (quads > MOST_ITEM_QUADS) {
            out.addProperty("flat", true);
            out.add("ground", numbers(layers.get(0).matrix));
            JsonArray sprites = new JsonArray();
            for (Layer layer : layers) {
                layer.quads.forEach((texture, list) -> {
                    JsonArray sprite = new JsonArray();
                    sprite.add(texture);
                    float[] quad = list.get(0);
                    int tint = Math.round(quad[8] * 255) << 16 | Math.round(quad[9] * 255) << 8 | Math.round(quad[10] * 255);
                    if (tint != 0xFFFFFF) {
                        sprite.add(tint);
                    }
                    sprites.add(sprite);
                });
            }
            out.add("sprites", sprites);
        } else {
            JsonArray all = new JsonArray();
            layers.forEach(layer -> all.add(layer.json(this)));
            out.add("layers", all);
        }
        return out;
    }

    /** What layers show, whatever pose they are under. */
    private String content(List<Layer> layers) {
        JsonArray all = new JsonArray();
        for (Layer layer : layers) {
            JsonObject one = layer.json(this);
            one.remove("m");
            all.add(one);
        }
        return GSON.toJson(all);
    }

    private List<Layer> submitItem(net.minecraft.world.item.ItemStack stack, ItemDisplayContext context, @Nullable LivingEntity owner) {
        ItemStackRenderState state = new ItemStackRenderState();
        this.minecraft.getItemModelResolver().updateForTopItem(state, stack, context, this.level, owner, 0);
        Capture capture = new Capture();
        capture.rawItems = true;
        state.submit(new PoseStack(), capture, 15728880, net.minecraft.client.renderer.texture.OverlayTexture.NO_OVERLAY, 0);
        return capture.layers;
    }

    /** A block state as {@code id[name=value,...]} with the property names in order. */
    private static String stateKey(String id, BlockState state) {
        TreeMap<String, String> values = new TreeMap<>();
        for (Property<?> property : state.getProperties()) {
            values.put(property.getName(), valueName(state, property));
        }
        StringBuilder key = new StringBuilder(id).append('[');
        boolean first = true;
        for (Map.Entry<String, String> entry : values.entrySet()) {
            if (!first) {
                key.append(',');
            }
            first = false;
            key.append(entry.getKey()).append('=').append(entry.getValue());
        }
        return key.append(']').toString();
    }

    private static <T extends Comparable<T>> String valueName(BlockState state, Property<T> property) {
        return property.getName(state.getValue(property));
    }

    /** The index of a cube in the file's table, adding it the first time it is seen. */
    private int cube(ModelPart.Cube cube) {
        Integer index = this.cubeIndex.get(cube);
        if (index != null) {
            return index;
        }
        JsonArray polygons = new JsonArray();
        for (ModelPart.Polygon polygon : cube.polygons) {
            Vector3fc normal = polygon.normal();
            polygons.add(round(normal.x()));
            polygons.add(round(normal.y()));
            polygons.add(round(normal.z()));
            for (ModelPart.Vertex vertex : polygon.vertices()) {
                polygons.add(round(vertex.x()));
                polygons.add(round(vertex.y()));
                polygons.add(round(vertex.z()));
                polygons.add(round(vertex.u()));
                polygons.add(round(vertex.v()));
            }
        }
        this.cubes.add(polygons);
        this.cubeIndex.put(cube, this.cubes.size() - 1);
        return this.cubes.size() - 1;
    }

    private static double round(float value) {
        return Math.round(value * 100000.0) / 100000.0;
    }

    private static Object field(Object owner, Class<?> type, String name) {
        try {
            Field field = type.getDeclaredField(name);
            field.setAccessible(true);
            return field.get(owner);
        } catch (ReflectiveOperationException problem) {
            throw new IllegalStateException(type.getSimpleName() + "." + name + ": " + problem);
        }
    }

    /** A model part as it stood when it was submitted. */
    private static final class Part {
        String name;
        float[] pose;
        float[] scale;
        boolean visible;
        boolean skipDraw;
        List<ModelPart.Cube> cubes;
        final List<Part> children = new ArrayList<>();
        float @Nullable [] lookYaw;
        float @Nullable [] lookPitch;
        float @Nullable [][] walk;
        float @Nullable [][] attack;
        /** What riding adds to its pose (place and rotation), as {@code r}. */
        float @Nullable [] ride;
        /** What sitting adds to its pose (a pet told to sit), as {@code st} ({@code s} is a part's scale). */
        float @Nullable [] sit;
        int sway;

        @SuppressWarnings("unchecked")
        static Part of(String name, ModelPart part) {
            Part snap = new Part();
            snap.name = name;
            snap.pose = new float[] {part.x, part.y, part.z, part.xRot, part.yRot, part.zRot};
            snap.scale = new float[] {part.xScale, part.yScale, part.zScale};
            snap.visible = part.visible;
            snap.skipDraw = part.skipDraw;
            snap.cubes = (List<ModelPart.Cube>) field(part, ModelPart.class, "cubes");
            Map<String, ModelPart> children = (Map<String, ModelPart>) field(part, ModelPart.class, "children");
            new TreeMap<>(children).forEach((childName, child) -> snap.children.add(of(childName, child)));
            return snap;
        }

        interface Differ {
            void accept(Part part, float[] rotationDelta);
        }

        /** Walk this tree and the same tree in another pose together, reporting each part whose rotation differs. */
        void follow(Part other, Differ differ) {
            float[] delta = {other.pose[3] - this.pose[3], other.pose[4] - this.pose[4], other.pose[5] - this.pose[5]};
            if (Math.abs(delta[0]) > 1e-5 || Math.abs(delta[1]) > 1e-5 || Math.abs(delta[2]) > 1e-5) {
                differ.accept(this, delta);
            }
            for (int index = 0; index < this.children.size() && index < other.children.size(); index++) {
                this.children.get(index).follow(other.children.get(index), differ);
            }
        }

        /** Note what a moment of a swing adds to each part's place and rotation. */
        void sit(Part other) {
            float[] delta = new float[6];
            boolean moves = false;
            for (int index = 0; index < 6; index++) {
                delta[index] = other.pose[index] - this.pose[index];
                moves |= Math.abs(delta[index]) > 1e-5;
            }
            if (moves) {
                this.sit = delta;
            }
            for (int index = 0; index < this.children.size() && index < other.children.size(); index++) {
                this.children.get(index).sit(other.children.get(index));
            }
        }

        void ride(Part other) {
            float[] delta = new float[6];
            boolean moves = false;
            for (int index = 0; index < 6; index++) {
                delta[index] = other.pose[index] - this.pose[index];
                moves |= Math.abs(delta[index]) > 1e-5;
            }
            if (moves) {
                this.ride = delta;
            }
            for (int index = 0; index < this.children.size() && index < other.children.size(); index++) {
                this.children.get(index).ride(other.children.get(index));
            }
        }

        void swing(Part other, int phase) {
            float[] delta = new float[6];
            boolean moves = false;
            for (int index = 0; index < 6; index++) {
                delta[index] = other.pose[index] - this.pose[index];
                moves |= Math.abs(delta[index]) > 1e-5;
            }
            if (moves) {
                if (this.attack == null) {
                    this.attack = new float[ATTACK_PHASES][];
                }
                this.attack[phase] = delta;
            }
            for (int index = 0; index < this.children.size() && index < other.children.size(); index++) {
                this.children.get(index).swing(other.children.get(index), phase);
            }
        }

        /** Where each part under this one is (by name, the first of a name), under a pose. */
        void places(Matrix4f parent, Map<String, Matrix4f> into, float shift) {
            Matrix4f here = new Matrix4f(parent).translate((this.pose[0] + (this.name.endsWith("_arm") ? shift : 0)) / 16, this.pose[1] / 16, this.pose[2] / 16)
                    .rotate(new Quaternionf().rotationZYX(this.pose[5], this.pose[4], this.pose[3])).scale(this.scale[0], this.scale[1], this.scale[2]);
            into.putIfAbsent(this.name, here);
            this.children.forEach(child -> child.places(here, into, shift));
        }

        JsonObject json(ModelDumper dumper) {
            JsonObject out = new JsonObject();
            out.addProperty("n", this.name);
            out.add("p", numbers(this.pose));
            if (this.scale[0] != 1 || this.scale[1] != 1 || this.scale[2] != 1) {
                out.add("s", numbers(this.scale));
            }
            if (!this.visible) {
                out.addProperty("h", 1);
            }
            if (this.skipDraw) {
                out.addProperty("sd", 1);
            }
            if (!this.cubes.isEmpty()) {
                JsonArray indices = new JsonArray();
                this.cubes.forEach(cube -> indices.add(dumper.cube(cube)));
                out.add("c", indices);
            }
            if (!this.children.isEmpty()) {
                JsonArray kids = new JsonArray();
                this.children.forEach(child -> kids.add(child.json(dumper)));
                out.add("k", kids);
            }
            if (this.lookYaw != null) {
                out.add("ly", numbers(this.lookYaw));
            }
            if (this.lookPitch != null) {
                out.add("lp", numbers(this.lookPitch));
            }
            if (this.walk != null) {
                JsonArray phases = new JsonArray();
                for (float[] phase : this.walk) {
                    phases.add(numbers(phase == null ? new float[3] : phase));
                }
                out.add("w", phases);
            }
            if (this.attack != null) {
                JsonArray phases = new JsonArray();
                for (float[] phase : this.attack) {
                    phases.add(numbers(phase == null ? new float[6] : phase));
                }
                out.add("a", phases);
            }
            if (this.ride != null) {
                out.add("r", numbers(this.ride));
            }
            if (this.sit != null) {
                out.add("st", numbers(this.sit));
            }
            if (this.sway != 0) {
                out.addProperty("b", this.sway);
            }
            return out;
        }
    }

    private static JsonArray numbers(float[] values) {
        JsonArray out = new JsonArray();
        for (float value : values) {
            out.add(round(value));
        }
        return out;
    }

    /** One thing submitted: a model with its pose, or loose quads by texture. */
    private static final class Layer {
        String renderType;
        boolean cull;
        float @Nullable [] matrix;
        @Nullable String texture;
        int tint = -1;
        /** It reddens when the entity is hurt (it was submitted with the red overlay of the state it was asked under). */
        boolean overlay;
        /** It is drawn while the entity is invisible (most of what an entity has on, its eyes): `iv`. */
        boolean shownInvisible;
        /** An item's quads; a head worn on a head. */
        boolean item;
        boolean skull;
        @Nullable Part root;
        /** (in the order they were submitted: a sprite's second picture lies over its first) */
        final Map<String, List<float[]>> quads = new LinkedHashMap<>();

        JsonObject json(ModelDumper dumper) {
            JsonObject out = new JsonObject();
            out.addProperty("rt", this.renderType);
            out.addProperty("cull", this.cull);
            if (this.overlay) {
                out.addProperty("ov", 1);
            }
            if (this.shownInvisible) {
                out.addProperty("iv", 1);
            }
            if (this.root != null) {
                out.add("m", numbers(this.matrix));
                out.addProperty("tex", this.texture);
                if (this.tint != -1) {
                    out.addProperty("tint", this.tint);
                }
                out.add("root", this.root.json(dumper));
            } else {
                JsonObject byTexture = new JsonObject();
                this.quads.forEach((texture, list) -> {
                    JsonArray all = new JsonArray();
                    for (float[] quad : list) {
                        for (float value : quad) {
                            all.add(round(value));
                        }
                    }
                    byTexture.add(texture, all);
                });
                out.add("quads", byTexture);
                if (this.matrix != null) {
                    out.add("m", numbers(this.matrix));
                }
            }
            return out;
        }
    }

    /** The texture file of a sprite: {@code minecraft:block/stone} is {@code minecraft:textures/block/stone.png}. */
    private static String spriteTexture(TextureAtlasSprite sprite) {
        Identifier name = sprite.contents().name();
        // (the paintings atlas names its sprites without their folder: assets/minecraft/atlases/paintings.json)
        String folder = sprite.atlasLocation().getPath().contains("paintings") ? "painting/" : "";
        return name.getNamespace() + ":textures/" + folder + name.getPath() + ".png";
    }

    /** The collector the renderers submit into: it records and draws nothing. */
    private final class Capture implements SubmitNodeCollector {
        final List<Layer> layers = new ArrayList<>();
        /** Item quads are kept as the model has them, with the pose they were submitted under beside them. */
        boolean rawItems;

        private Layer layer(RenderType renderType) {
            Layer layer = new Layer();
            Object setup = field(renderType, RenderType.class, "state");
            layer.renderType = (String) field(renderType, RenderType.class, "name");
            Object pipeline = field(setup, setup.getClass(), "pipeline");
            layer.cull = ((com.mojang.blaze3d.pipeline.RenderPipeline) pipeline).isCull();
            this.layers.add(layer);
            return layer;
        }

        /** The first texture a render type binds, or null. */
        private @Nullable Identifier texture(RenderType renderType) {
            Object setup = field(renderType, RenderType.class, "state");
            Map<String, ?> textures = (Map<String, ?>) field(setup, setup.getClass(), "textures");
            Object binding = textures.get("Sampler0");
            if (binding == null) {
                return null;
            }
            return (Identifier) field(binding, binding.getClass(), "location");
        }

        private void model(ModelPart root, PoseStack poseStack, RenderType renderType, @Nullable TextureAtlasSprite sprite, int tint, int overlayCoords) {
            Layer layer = this.layer(renderType);
            layer.overlay = red(overlayCoords);
            layer.matrix = poseStack.last().pose().get(new float[16]);
            Identifier texture = this.texture(renderType);
            layer.texture = sprite != null ? spriteTexture(sprite) : String.valueOf(texture);
            layer.tint = tint;
            layer.root = Part.of("root", root);
            // (a model drawn from a sprite has its UVs in the sprite's atlas: so has its glint, a shield's)
            if (sprite != null && !ModelDumper.this.atlas.has(spriteTexture(sprite))) {
                ModelDumper.this.atlas.add(spriteTexture(sprite), numbers(new float[]{sprite.getU0(), sprite.getV0(), sprite.getU1(), sprite.getV1()}));
            }
        }

        @Override
        @SuppressWarnings("unchecked")
        public <S> void submitModel(Model<? super S> model, S state, PoseStack poseStack, RenderType renderType, int lightCoords, int overlayCoords, int tintedColor,
                @Nullable TextureAtlasSprite sprite, int outlineColor, ModelFeatureRenderer.@Nullable CrumblingOverlay crumblingOverlay) {
            ((Model<Object>) model).setupAnim(state);
            this.model(model.root(), poseStack, renderType, sprite, tintedColor, overlayCoords);
            this.layers.get(this.layers.size() - 1).skull = model instanceof net.minecraft.client.model.object.skull.SkullModelBase;
        }

        private static boolean red(int overlayCoords) {
            return overlayCoords >> 16 == net.minecraft.client.renderer.texture.OverlayTexture.RED_OVERLAY_V;
        }

        @Override
        public void submitModelPart(ModelPart modelPart, PoseStack poseStack, RenderType renderType, int lightCoords, int overlayCoords, @Nullable TextureAtlasSprite sprite,
                boolean sheeted, boolean hasFoil, int tintedColor, ModelFeatureRenderer.@Nullable CrumblingOverlay crumblingOverlay, int outlineColor) {
            this.model(modelPart, poseStack, renderType, sprite, tintedColor, overlayCoords);
        }

        private void bakedQuads(Layer layer, PoseStack poseStack, List<BakedQuad> quads, int[] tintLayers) {
            Matrix4f pose = poseStack.last().pose();
            Matrix3f normalMatrix = poseStack.last().normal();
            for (BakedQuad quad : quads) {
                TextureAtlasSprite sprite = quad.materialInfo().sprite();
                int tint = -1;
                int tintIndex = quad.materialInfo().tintIndex();
                if (quad.materialInfo().isTinted() && tintIndex >= 0 && tintIndex < tintLayers.length) {
                    tint = tintLayers[tintIndex];
                }
                Vector3f normal = normalMatrix.transform(quad.direction().getUnitVec3f(), new Vector3f()).normalize();
                float[] out = new float[48];
                for (int vertex = 0; vertex < 4; vertex++) {
                    Vector3f position = pose.transformPosition(quad.position(vertex), new Vector3f());
                    long uv = quad.packedUV(vertex);
                    int at = vertex * 12;
                    out[at] = position.x;
                    out[at + 1] = position.y;
                    out[at + 2] = position.z;
                    out[at + 3] = (UVPair.unpackU(uv) - sprite.getU0()) / (sprite.getU1() - sprite.getU0());
                    out[at + 4] = (UVPair.unpackV(uv) - sprite.getV0()) / (sprite.getV1() - sprite.getV0());
                    out[at + 5] = normal.x;
                    out[at + 6] = normal.y;
                    out[at + 7] = normal.z;
                    out[at + 8] = (tint >> 16 & 255) / 255.0F;
                    out[at + 9] = (tint >> 8 & 255) / 255.0F;
                    out[at + 10] = (tint & 255) / 255.0F;
                    out[at + 11] = 1.0F;
                }
                layer.quads.computeIfAbsent(spriteTexture(sprite), key -> new ArrayList<>()).add(out);
                if (!ModelDumper.this.atlas.has(spriteTexture(sprite))) {
                    ModelDumper.this.atlas.add(spriteTexture(sprite), numbers(new float[]{sprite.getU0(), sprite.getV0(), sprite.getU1(), sprite.getV1()}));
                }
            }
        }

        @Override
        public void submitBlockModel(PoseStack poseStack, RenderType renderType, List<BlockStateModelPart> parts, int[] tintLayers, int lightCoords, int overlayCoords,
                int outlineColor) {
            Layer layer = this.layer(renderType);
            layer.overlay = red(overlayCoords);
            for (BlockStateModelPart part : parts) {
                for (Direction direction : Direction.values()) {
                    this.bakedQuads(layer, poseStack, part.getQuads(direction), tintLayers);
                }
                this.bakedQuads(layer, poseStack, part.getQuads(null), tintLayers);
            }
        }

        @Override
        public void submitItem(PoseStack poseStack, ItemDisplayContext displayContext, int lightCoords, int overlayCoords, int outlineColor, int[] tintLayers,
                List<BakedQuad> quads, ItemStackRenderState.FoilType foilType) {
            if (quads.isEmpty()) {
                return;
            }
            Layer layer = this.layer(quads.get(0).materialInfo().itemRenderType());
            layer.item = true;
            if (this.rawItems) {
                layer.matrix = poseStack.last().pose().get(new float[16]);
                this.bakedQuads(layer, new PoseStack(), quads, tintLayers);
            } else {
                this.bakedQuads(layer, poseStack, quads, tintLayers);
            }
        }

        @Override
        public void submitCustomGeometry(PoseStack poseStack, RenderType renderType, SubmitNodeCollector.CustomGeometryRenderer customGeometryRenderer) {
            Identifier texture = this.texture(renderType);
            if (texture == null) {
                return;
            }
            Vertices vertices = new Vertices();
            customGeometryRenderer.render(poseStack.last(), vertices);
            vertices.end();
            if (vertices.all.size() % 4 != 0 || vertices.all.isEmpty()) {
                return;
            }
            AbstractTexture bound = ModelDumper.this.minecraft.getTextureManager().getTexture(texture);
            Map<Identifier, TextureAtlasSprite> sprites = null;
            if (bound instanceof TextureAtlas atlas) {
                sprites = (Map<Identifier, TextureAtlasSprite>) field(atlas, TextureAtlas.class, "texturesByName");
            }
            Layer layer = this.layer(renderType);
            for (int first = 0; first < vertices.all.size(); first += 4) {
                float[] out = new float[48];
                float u = 0;
                float v = 0;
                for (int vertex = 0; vertex < 4; vertex++) {
                    System.arraycopy(vertices.all.get(first + vertex), 0, out, vertex * 12, 12);
                    u += out[vertex * 12 + 3] / 4;
                    v += out[vertex * 12 + 4] / 4;
                }
                String name = texture.toString();
                if (sprites != null) {
                    for (TextureAtlasSprite sprite : sprites.values()) {
                        if (u >= sprite.getU0() && u <= sprite.getU1() && v >= sprite.getV0() && v <= sprite.getV1()) {
                            name = spriteTexture(sprite);
                            for (int vertex = 0; vertex < 4; vertex++) {
                                out[vertex * 12 + 3] = (out[vertex * 12 + 3] - sprite.getU0()) / (sprite.getU1() - sprite.getU0());
                                out[vertex * 12 + 4] = (out[vertex * 12 + 4] - sprite.getV0()) / (sprite.getV1() - sprite.getV0());
                            }
                            break;
                        }
                    }
                }
                layer.quads.computeIfAbsent(name, key -> new ArrayList<>()).add(out);
            }
        }

        @Override
        public OrderedSubmitNodeCollector order(int order) {
            return this;
        }

        @Override
        public void submitShadow(PoseStack poseStack, float radius, List<EntityRenderState.ShadowPiece> pieces) {
        }

        @Override
        public void submitNameTag(PoseStack poseStack, @Nullable Vec3 nameTagAttachment, int offset, Component name, boolean seeThrough, int lightCoords,
                double distanceToCameraSq, CameraRenderState camera) {
        }

        @Override
        public void submitText(PoseStack poseStack, float x, float y, FormattedCharSequence string, boolean dropShadow, Font.DisplayMode displayMode, int lightCoords,
                int color, int backgroundColor, int outlineColor) {
        }

        @Override
        public void submitFlame(PoseStack poseStack, EntityRenderState renderState, Quaternionf rotation) {
        }

        @Override
        public void submitLeash(PoseStack poseStack, EntityRenderState.LeashState leashState) {
        }

        @Override
        public void submitMovingBlock(PoseStack poseStack, MovingBlockRenderState movingBlockRenderState) {
        }

        @Override
        public void submitBreakingBlockModel(PoseStack poseStack, BlockStateModel model, long seed, int progress) {
        }

        @Override
        public void submitParticleGroup(SubmitNodeCollector.ParticleGroupRenderer particleGroupRenderer) {
        }
    }

    /** A vertex consumer that keeps what it is given: x y z u v nx ny nz r g b a per vertex. */
    private static final class Vertices implements VertexConsumer {
        final List<float[]> all = new ArrayList<>();
        private float @Nullable [] current;

        void end() {
            if (this.current != null) {
                this.all.add(this.current);
                this.current = null;
            }
        }

        @Override
        public VertexConsumer addVertex(float x, float y, float z) {
            this.end();
            this.current = new float[] {x, y, z, 0, 0, 0, 1, 0, 1, 1, 1, 1};
            return this;
        }

        @Override
        public VertexConsumer setColor(int r, int g, int b, int a) {
            this.current[8] = r / 255.0F;
            this.current[9] = g / 255.0F;
            this.current[10] = b / 255.0F;
            this.current[11] = a / 255.0F;
            return this;
        }

        @Override
        public VertexConsumer setColor(int color) {
            return this.setColor(color >> 16 & 255, color >> 8 & 255, color & 255, color >>> 24);
        }

        @Override
        public VertexConsumer setUv(float u, float v) {
            this.current[3] = u;
            this.current[4] = v;
            return this;
        }

        @Override
        public VertexConsumer setUv1(int u, int v) {
            return this;
        }

        @Override
        public VertexConsumer setUv2(int u, int v) {
            return this;
        }

        @Override
        public VertexConsumer setNormal(float x, float y, float z) {
            this.current[5] = x;
            this.current[6] = y;
            this.current[7] = z;
            return this;
        }

        @Override
        public VertexConsumer setLineWidth(float width) {
            return this;
        }
    }
}
