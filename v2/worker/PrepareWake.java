import java.lang.reflect.Method;

/** Preload Termux's installed am client, then block on the worker's private pipe.
 * No network listener, input arguments, or ongoing CPU lock. One action only.
 */
public final class PrepareWake {
    public static void main(String[] ignored) throws Exception {
        Method main = Class.forName("com.termux.termuxam.Am").getMethod("main", String[].class);
        if (new java.io.FileInputStream(java.io.FileDescriptor.in).read() != 1) throw new IllegalStateException("Pipe closed");
        String[] action = {"startservice", "--user", "0",
            "-a", "com.termux.service_wake_lock",
            "com.termux/com.termux.app.TermuxService"};
        main.invoke(null, (Object) action);
    }
}
