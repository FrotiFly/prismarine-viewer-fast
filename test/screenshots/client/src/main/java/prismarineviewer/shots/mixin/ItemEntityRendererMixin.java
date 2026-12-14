package prismarineviewer.shots.mixin;

import net.minecraft.client.renderer.entity.ItemEntityRenderer;
import net.minecraft.client.renderer.entity.state.ItemEntityRenderState;
import net.minecraft.world.entity.item.ItemEntity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Holds dropped items still. An item on the ground spins and bobs from an offset that each client draws
 * at random when the entity is made ({@code ItemEntity.bobOffs}) and from its age, so which way it is
 * turned in a screenshot would be chance; with both at 0 it is drawn as a renderer given the same 0 draws
 * it. {@code -Dshots.animateTextures=true} leaves them spinning.
 */
@Mixin(ItemEntityRenderer.class)
public abstract class ItemEntityRendererMixin {
    @Inject(method = "extractRenderState(Lnet/minecraft/world/entity/item/ItemEntity;Lnet/minecraft/client/renderer/entity/state/ItemEntityRenderState;F)V", at = @At("TAIL"))
    private void viewershots$still(ItemEntity entity, ItemEntityRenderState state, float partialTicks, CallbackInfo info) {
        if (!Boolean.getBoolean("shots.animateTextures")) {
            state.bobOffset = 0.0F;
            state.ageInTicks = 0.0F;
        }
    }
}
