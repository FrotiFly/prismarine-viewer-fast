package prismarineviewer.shots.mixin;

import prismarineviewer.shots.Hold;
import net.minecraft.client.renderer.blockentity.BlockEntityRenderDispatcher;
import net.minecraft.client.renderer.blockentity.state.BlockEntityRenderState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Holds block entities (chest lids, bells, pots, books) at the moment a view asks for ({@link Hold}). */
@Mixin(BlockEntityRenderDispatcher.class)
public abstract class BlockEntityRenderDispatcherMixin {
    @Inject(method = "tryExtractRenderState", at = @At("RETURN"))
    private void viewershots$hold(CallbackInfoReturnable<BlockEntityRenderState> info) {
        if (info.getReturnValue() != null) {
            Hold.block(info.getReturnValue());
        }
    }
}
