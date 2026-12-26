package dalvik.system;
/** Test stand-in: the few calls the framework's own Java classes make. */
public final class VMRuntime {
    private static final VMRuntime IT = new VMRuntime();
    public static VMRuntime getRuntime() { return IT; }
    public Object newUnpaddedArray(Class<?> type, int length) { return java.lang.reflect.Array.newInstance(type, length); }
    public Object newNonMovableArray(Class<?> type, int length) { return java.lang.reflect.Array.newInstance(type, length); }
    public boolean is64Bit() { return true; }
    public String vmInstructionSet() { return "arm64"; }
    public static boolean is64BitAbi(String abi) { return true; }
    public static String getCurrentInstructionSet() { return "arm64"; }
}
