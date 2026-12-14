package prismarineviewer.shots.mixin;

import com.mojang.blaze3d.platform.GLX;
import org.lwjgl.glfw.GLFW;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * With {@code -Dshots.gpu=true}: start GLFW on its "null" platform (no window system at all) instead
 * of X11, so that the game's OpenGL context can come from the GPU's own EGL (see {@link WindowMixin})
 * on a machine whose only X server is one this user cannot open. Without the property nothing changes.
 */
@Mixin(GLX.class)
public abstract class GlxMixin {
    @Inject(method = "_initGlfw", at = @At(value = "INVOKE", target = "Lorg/lwjgl/glfw/GLFW;glfwInit()Z"), remap = false)
    private static void viewershots$nullPlatform(CallbackInfoReturnable<?> info) {
        if (Boolean.getBoolean("shots.gpu")) {
            GLFW.glfwInitHint(GLFW.GLFW_PLATFORM, GLFW.GLFW_PLATFORM_NULL);
        }
    }
}
