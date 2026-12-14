package prismarineviewer.shots.mixin;

import net.minecraft.client.player.LocalPlayer;
import net.minecraft.tags.FluidTags;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * Under water the game lets the eyes adapt: the fog recedes and brightens over the first 30 seconds
 * ({@code LocalPlayer.getWaterVision}, from {@code waterVisionTime}). A screenshot would otherwise
 * depend on how long the camera had been in the water, so the fully adapted state is held: what a
 * player sees after 30 seconds under water.
 */
@Mixin(LocalPlayer.class)
public abstract class LocalPlayerMixin {
    @Inject(method = "getWaterVision()F", at = @At("HEAD"), cancellable = true)
    private void viewershots$adaptedEyes(CallbackInfoReturnable<Float> callback) {
        if (((LocalPlayer) (Object) this).isEyeInFluid(FluidTags.WATER)) {
            callback.setReturnValue(1.0F);
        }
    }
}
