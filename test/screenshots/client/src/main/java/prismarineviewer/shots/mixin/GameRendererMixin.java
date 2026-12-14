package prismarineviewer.shots.mixin;

import prismarineviewer.shots.ShotDriver;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.renderer.GameRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Calls the screenshot driver once per drawn frame, after the frame is in the main render target. */
@Mixin(GameRenderer.class)
public abstract class GameRendererMixin {
    @Inject(method = "render(Lnet/minecraft/client/DeltaTracker;Z)V", at = @At("TAIL"))
    private void viewershots$afterFrame(DeltaTracker deltaTracker, boolean advanceGameTime, CallbackInfo callback) {
        ShotDriver.afterFrame();
    }
}
