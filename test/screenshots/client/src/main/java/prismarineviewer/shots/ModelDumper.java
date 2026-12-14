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
 * A layer is {@code { m: 16 numbers (column-major pose), rt, cull, tex, tint, root }} with parts
 * {@code { n, p: [x y z xRot yRot zRot], s?, h?, sd?, c: [cube indices], k: [parts], ly?, lp?, w? }},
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

    private static final Gson GSON = new Gson();

    private final Minecraft minecraft;
    private final ClientLevel level;
    private final CameraRenderState camera = new CameraRenderState();
    private final IdentityHashMap<ModelPart.Cube, Integer> cubeIndex = new IdentityHashMap<>();
    private final JsonArray cubes = new JsonArray();
    private final List<String> problems = new ArrayList<>();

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
                    entities.add(key, dumper.entity(spec.get("type").getAsString(), spec.has("nbt") ? spec.get("nbt").getAsString() : "{}"));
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
                    entities.add(id.getPath(), dumper.entity(id.toString(), "{}"));
                } catch (Throwable problem) {
                    dumper.problems.add(id.getPath() + ": " + problem);
                    continue;
                }
                try {
                    JsonObject young = dumper.entity(id.toString(), "{IsBaby:1b,Age:-24000}");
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
                        entities.add(key, dumper.entity(type, spec.get("nbt").getAsString().replace("%s", member.toString())));
                    } catch (Throwable problem) {
                        dumper.problems.add(key + ": " + problem);
                    }
                }
            }
        }
        JsonArray blockModels = new JsonArray();
        JsonObject blocks = new JsonObject();
        if (request.has("blocks") && request.get("blocks").getAsBoolean()) {
            dumper.blocks(blockModels, blocks);
        }
        file.add("cubes", dumper.cubes);
        file.add("entities", entities);
        file.add("blockModels", blockModels);
        file.add("blocks", blocks);
        if (request.has("items") && request.get("items").getAsBoolean()) {
            file.add("items", dumper.items());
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
    private JsonObject entity(String type, String nbt) throws Exception {
        CompoundTag tag = TagParser.parseCompoundFully(nbt);
        tag.putString("id", type);
        Entity entity = EntityType.loadEntityRecursive(tag, this.level, EntitySpawnReason.LOAD, loaded -> loaded);
        if (entity == null) {
            throw new IllegalStateException("the game made no entity");
        }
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
        List<Layer> rest = this.submitEntity(renderer, state, 0, 0, 0, 0);
        if (state instanceof LivingEntityRenderState) {
            List<Layer> yaw = this.submitEntity(renderer, state, LOOK_YAW, 0, 0, 0);
            List<Layer> pitch = this.submitEntity(renderer, state, 0, LOOK_PITCH, 0, 0);
            List<List<Layer>> walk = new ArrayList<>();
            for (int phase = 0; phase < WALK_PHASES; phase++) {
                walk.add(this.submitEntity(renderer, state, 0, 0, WALK_CYCLE * phase / WALK_PHASES, 1.0F));
            }
            for (int index = 0; index < rest.size(); index++) {
                Part root = rest.get(index).root;
                if (root == null) {
                    continue;
                }
                if (same(rest, yaw, index)) {
                    root.follow(yaw.get(index).root, (part, delta) -> part.lookYaw = scaled(delta, (float) Math.toRadians(LOOK_YAW)));
                }
                if (same(rest, pitch, index)) {
                    root.follow(pitch.get(index).root, (part, delta) -> part.lookPitch = scaled(delta, (float) Math.toRadians(LOOK_PITCH)));
                }
                for (int phase = 0; phase < WALK_PHASES; phase++) {
                    if (same(rest, walk.get(phase), index)) {
                        int at2 = phase;
                        root.follow(walk.get(phase).get(index).root, (part, delta) -> {
                            if (part.walk == null) {
                                part.walk = new float[WALK_PHASES][];
                            }
                            part.walk[at2] = delta;
                        });
                    }
                }
            }
        }
        JsonObject out = new JsonObject();
        out.addProperty("width", entity.getBbWidth());
        out.addProperty("height", entity.getBbHeight());
        // (the box itself: a painting's is its variant's size, which its type's width and height do not say)
        JsonArray box = new JsonArray();
        box.add(round((float) entity.getBoundingBox().getXsize()));
        box.add(round((float) entity.getBoundingBox().getYsize()));
        box.add(round((float) entity.getBoundingBox().getZsize()));
        out.add("box", box);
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
        return out;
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

    /** Items whose model has more quads than this are sprites (item/generated): the viewer builds those from the picture. */
    private static final int MOST_ITEM_QUADS = 48;

    /**
     * Every item's model: its layers as they lie on the ground (ItemDisplayContext.GROUND), and the pose
     * of each layer in a frame (FIXED) and in a right hand seen from outside (THIRD_PERSON_RIGHT_HAND).
     * Of a sprite only the poses are written ({@code flat}).
     */
    private JsonObject items() {
        JsonObject items = new JsonObject();
        for (net.minecraft.world.item.Item item : BuiltInRegistries.ITEM) {
            String name = BuiltInRegistries.ITEM.getKey(item).getPath();
            try {
                List<Layer> ground = this.submitItem(item, ItemDisplayContext.GROUND);
                if (ground.isEmpty()) {
                    continue;
                }
                JsonObject out = new JsonObject();
                int quads = 0;
                for (Layer layer : ground) {
                    for (List<float[]> list : layer.quads.values()) {
                        quads += list.size();
                    }
                }
                if (quads > MOST_ITEM_QUADS) {
                    out.addProperty("flat", true);
                    out.add("ground", numbers(ground.get(0).matrix));
                } else {
                    JsonArray layers = new JsonArray();
                    ground.forEach(layer -> layers.add(layer.json(this)));
                    out.add("layers", layers);
                }
                for (Map.Entry<String, ItemDisplayContext> other : Map.of("fixed", ItemDisplayContext.FIXED, "hand", ItemDisplayContext.THIRD_PERSON_RIGHT_HAND).entrySet()) {
                    JsonArray poses = new JsonArray();
                    for (Layer layer : this.submitItem(item, other.getValue())) {
                        poses.add(numbers(layer.matrix));
                    }
                    out.add(other.getKey(), poses);
                }
                items.add(name, out);
            } catch (Throwable problem) {
                this.problems.add("item " + name + ": " + problem);
            }
        }
        return items;
    }

    private List<Layer> submitItem(net.minecraft.world.item.Item item, ItemDisplayContext context) {
        ItemStackRenderState state = new ItemStackRenderState();
        this.minecraft.getItemModelResolver().updateForTopItem(state, new net.minecraft.world.item.ItemStack(item), context, this.level, null, 0);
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
        @Nullable Part root;
        final Map<String, List<float[]>> quads = new TreeMap<>();

        JsonObject json(ModelDumper dumper) {
            JsonObject out = new JsonObject();
            out.addProperty("rt", this.renderType);
            out.addProperty("cull", this.cull);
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

        private void model(ModelPart root, PoseStack poseStack, RenderType renderType, @Nullable TextureAtlasSprite sprite, int tint) {
            Layer layer = this.layer(renderType);
            layer.matrix = poseStack.last().pose().get(new float[16]);
            Identifier texture = this.texture(renderType);
            layer.texture = sprite != null ? spriteTexture(sprite) : String.valueOf(texture);
            layer.tint = tint;
            layer.root = Part.of("root", root);
        }

        @Override
        @SuppressWarnings("unchecked")
        public <S> void submitModel(Model<? super S> model, S state, PoseStack poseStack, RenderType renderType, int lightCoords, int overlayCoords, int tintedColor,
                @Nullable TextureAtlasSprite sprite, int outlineColor, ModelFeatureRenderer.@Nullable CrumblingOverlay crumblingOverlay) {
            ((Model<Object>) model).setupAnim(state);
            this.model(model.root(), poseStack, renderType, sprite, tintedColor);
        }

        @Override
        public void submitModelPart(ModelPart modelPart, PoseStack poseStack, RenderType renderType, int lightCoords, int overlayCoords, @Nullable TextureAtlasSprite sprite,
                boolean sheeted, boolean hasFoil, int tintedColor, ModelFeatureRenderer.@Nullable CrumblingOverlay crumblingOverlay, int outlineColor) {
            this.model(modelPart, poseStack, renderType, sprite, tintedColor);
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
            }
        }

        @Override
        public void submitBlockModel(PoseStack poseStack, RenderType renderType, List<BlockStateModelPart> parts, int[] tintLayers, int lightCoords, int overlayCoords,
                int outlineColor) {
            Layer layer = this.layer(renderType);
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
