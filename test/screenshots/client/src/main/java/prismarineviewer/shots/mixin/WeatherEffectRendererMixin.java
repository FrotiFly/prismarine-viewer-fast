package prismarineviewer.shots.mixin;

import net.minecraft.client.renderer.WeatherEffectRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.ModifyVariable;

/**
 * Holds the rain and the snow still. The game scrolls them by a tick counter of its own that starts when
 * the client joins ({@code LevelRenderer.ticks}), so where the streaks are would otherwise depend on when
 * a screenshot was taken; with the counter at 0 a renderer given the same 0 can be compared streak for
 * streak. {@code -Dshots.animateTextures=true} leaves them falling.
 */
@Mixin(WeatherEffectRenderer.class)
public abstract class WeatherEffectRendererMixin {
    @ModifyVariable(method = "extractRenderState", at = @At("HEAD"), argsOnly = true, ordinal = 0)
    private int viewershots$stillTicks(int ticks) {
        return Boolean.getBoolean("shots.animateTextures") ? ticks : 0;
    }

    @ModifyVariable(method = "extractRenderState", at = @At("HEAD"), argsOnly = true, ordinal = 0)
    private float viewershots$stillPartialTicks(float partialTicks) {
        return Boolean.getBoolean("shots.animateTextures") ? partialTicks : 0.0F;
    }
}
