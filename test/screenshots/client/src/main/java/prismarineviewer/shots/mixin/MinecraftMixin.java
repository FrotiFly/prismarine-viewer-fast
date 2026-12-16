package prismarineviewer.shots.mixin;

import prismarineviewer.shots.Hold;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Name tags go with the HUD, which screenshots are taken without: a view that is about them asks for them. */
@Mixin(Minecraft.class)
public abstract class MinecraftMixin {
    @Inject(method = "renderNames()Z", at = @At("HEAD"), cancellable = true)
    private static void viewershots$names(CallbackInfoReturnable<Boolean> info) {
        if (Hold.names()) {
            info.setReturnValue(true);
        }
    }
}
