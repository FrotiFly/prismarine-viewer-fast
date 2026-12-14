package prismarineviewer.shots.mixin;

import net.minecraft.client.renderer.texture.TextureManager;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Keeps animated textures (water, lava, fire, sea lanterns, ...) on their first frame. The game steps
 * them on client ticks counted from when the client started, so which frame a screenshot shows would
 * otherwise depend on when it was taken. {@code -Dshots.animateTextures=true} leaves them running.
 */
@Mixin(TextureManager.class)
public abstract class TextureManagerMixin {
    @Inject(method = "tick()V", at = @At("HEAD"), cancellable = true)
    private void viewershots$holdAnimations(CallbackInfo callback) {
        if (!Boolean.getBoolean("shots.animateTextures")) {
            callback.cancel();
        }
    }
}
