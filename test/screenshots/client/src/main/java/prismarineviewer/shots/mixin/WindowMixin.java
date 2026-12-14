package prismarineviewer.shots.mixin;

import com.mojang.blaze3d.platform.Window;
import org.lwjgl.glfw.GLFW;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * With {@code -Dshots.gpu=true}: ask GLFW for an EGL context rather than the window system's own (the
 * game asks for the native one), after the game has set its window hints. On the null platform
 * ({@link GlxMixin}) EGL is the way to a GPU without an X server.
 */
@Mixin(Window.class)
public abstract class WindowMixin {
    @Inject(method = "createGlfwWindow", at = @At(value = "INVOKE", target = "Lorg/lwjgl/glfw/GLFW;glfwCreateWindow(IILjava/lang/CharSequence;JJ)J"), remap = false)
    private static void viewershots$eglContext(CallbackInfoReturnable<Long> info) {
        if (Boolean.getBoolean("shots.gpu")) {
            GLFW.glfwWindowHint(GLFW.GLFW_CONTEXT_CREATION_API, GLFW.GLFW_EGL_CONTEXT_API);
            // The game's own switch for buffers it keeps mapped (GlDevice.USE_GL_ARB_buffer_storage): off,
            // it allocates them the plain way. On this machine the GPU shares its memory with other
            // users' jobs and the driver refused the very first mapped buffer (GL_OUT_OF_MEMORY).
            try {
                java.lang.reflect.Field toggle = Class.forName("com.mojang.blaze3d.opengl.GlDevice").getDeclaredField("USE_GL_ARB_buffer_storage");
                toggle.setAccessible(true);
                toggle.setBoolean(null, false);
            } catch (ReflectiveOperationException problem) {
                System.err.println("[viewershots] could not switch mapped buffers off: " + problem);
            }
        }
    }
}
