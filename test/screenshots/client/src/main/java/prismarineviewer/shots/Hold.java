package prismarineviewer.shots;

import com.google.gson.JsonObject;
import net.minecraft.client.renderer.blockentity.state.BellRenderState;
import net.minecraft.client.renderer.blockentity.state.BlockEntityRenderState;
import net.minecraft.client.renderer.blockentity.state.ChestRenderState;
import net.minecraft.client.renderer.blockentity.state.DecoratedPotRenderState;
import net.minecraft.client.renderer.blockentity.state.EnchantTableRenderState;
import net.minecraft.client.renderer.blockentity.state.ShulkerBoxRenderState;
import net.minecraft.client.renderer.entity.state.ArmedEntityRenderState;
import net.minecraft.client.renderer.entity.state.ArmorStandRenderState;
import net.minecraft.client.renderer.entity.state.EntityRenderState;
import net.minecraft.client.renderer.entity.state.LivingEntityRenderState;
import net.minecraft.client.renderer.entity.state.PhantomRenderState;
import net.minecraft.core.Direction;
import net.minecraft.world.entity.HumanoidArm;

/**
 * The moment of their animations everything is held at in a screenshot. The game's renderers draw from
 * render states that they fill from the entities each frame; what a request's {@code hold} names is
 * written over the filled state, so the picture is the game's own drawing of exactly that moment:
 * {@code age} (ticks: the sway of idle arms; 1 when not named), {@code attack} (attackTime of a swing)
 * with {@code attackArm}, {@code hurt}, {@code death} (ticks since), {@code walk: [position, speed]},
 * {@code lid} (0..1: chests and shulker boxes), {@code bell: [ticks, direction]}, {@code pot} (0..1),
 * {@code book: [time, flip, open, turn]}. {@code names}: draw name tags, with the rest of the HUD still hidden.
 */
public final class Hold {
    private static JsonObject held = new JsonObject();

    private Hold() {
    }

    /** Hold what a view's request names, and nothing that an earlier one did. */
    public static void set(JsonObject request) {
        held = request.has("hold") ? request.getAsJsonObject("hold") : new JsonObject();
    }

    public static boolean names() {
        return held.has("names") && held.get("names").getAsBoolean();
    }

    private static float number(String name) {
        return held.get(name).getAsFloat();
    }

    public static void entity(EntityRenderState state) {
        if (Boolean.getBoolean("shots.animateTextures") || !(state instanceof LivingEntityRenderState living)) {
            return;
        }
        living.ageInTicks = held.has("age") ? number("age") : 1.0F;
        // (a phantom's wings beat by a time of their own, its age offset by its id: held at the age alone, the
        // ids being those of whichever session the server is in, which the viewer's need not be)
        if (living instanceof PhantomRenderState phantom) {
            phantom.flapTime = living.ageInTicks;
        }
        if (held.has("hurt")) {
            living.hasRedOverlay = held.get("hurt").getAsBoolean();
        }
        if (held.has("death")) {
            living.deathTime = number("death");
            living.hasRedOverlay = true;
        }
        if (held.has("walk")) {
            living.walkAnimationPos = held.getAsJsonArray("walk").get(0).getAsFloat();
            living.walkAnimationSpeed = held.getAsJsonArray("walk").get(1).getAsFloat();
        }
        // (an armour stand never swings: forced to, its arms' pivots would move with a swing its poses then hide)
        if (held.has("attack") && living instanceof ArmedEntityRenderState armed && !(living instanceof ArmorStandRenderState)) {
            armed.attackTime = number("attack");
            armed.attackArm = held.has("attackArm") && held.get("attackArm").getAsString().equals("left") ? HumanoidArm.LEFT : HumanoidArm.RIGHT;
            // (and the kind of swing that arm's item makes, as ArmedEntityRenderState.extractArmedEntityRenderState
            // has it for a swing under way: it took it from the main arm's, there being none)
            armed.swingAnimationType = armed.getUseItemStackForArm(armed.attackArm).getSwingAnimation().type();
        }
    }

    public static void block(BlockEntityRenderState state) {
        if (held.has("lid") && state instanceof ChestRenderState chest) {
            chest.open = number("lid");
        } else if (held.has("lid") && state instanceof ShulkerBoxRenderState box) {
            box.progress = number("lid");
        } else if (held.has("bell") && state instanceof BellRenderState bell) {
            bell.ticks = held.getAsJsonArray("bell").get(0).getAsFloat();
            bell.shakeDirection = Direction.byName(held.getAsJsonArray("bell").get(1).getAsString());
        } else if (held.has("pot") && state instanceof DecoratedPotRenderState pot) {
            // (the style is left as the game's renderer leaves it: it never sets one)
            pot.wobbleProgress = number("pot");
        } else if (held.has("book") && state instanceof EnchantTableRenderState book) {
            book.time = held.getAsJsonArray("book").get(0).getAsFloat();
            book.flip = held.getAsJsonArray("book").get(1).getAsFloat();
            book.open = held.getAsJsonArray("book").get(2).getAsFloat();
            book.yRot = held.getAsJsonArray("book").get(3).getAsFloat();
        }
    }
}
