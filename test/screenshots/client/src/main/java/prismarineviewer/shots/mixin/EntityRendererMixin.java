package prismarineviewer.shots.mixin;

import prismarineviewer.shots.Hold;
import net.minecraft.client.renderer.entity.EntityRenderer;
import net.minecraft.client.renderer.entity.state.EntityRenderState;
import net.minecraft.world.entity.Entity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Holds entities at the moment of their animations a view asks for ({@link Hold}), once their state is filled. */
@Mixin(EntityRenderer.class)
public abstract class EntityRendererMixin {
    @Inject(method = "createRenderState(Lnet/minecraft/world/entity/Entity;F)Lnet/minecraft/client/renderer/entity/state/EntityRenderState;", at = @At("RETURN"))
    private void viewershots$hold(Entity entity, float partialTicks, CallbackInfoReturnable<EntityRenderState> info) {
        Hold.entity(info.getReturnValue());
    }
}
