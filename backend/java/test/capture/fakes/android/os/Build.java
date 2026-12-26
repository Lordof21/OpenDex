package android.os;

/** Test stand-in: Android 16. */
public class Build {
    public static final String MANUFACTURER = "samsung", BRAND = "samsung", MODEL = "SM-G990B";

    public static class VERSION {
        public static final int SDK_INT = Integer.getInteger("fake.sdk", 36);
        public static final String RELEASE = "16", CODENAME = "REL";
        public static final int RESOURCES_SDK_INT = SDK_INT;
    }

    public static class VERSION_CODES {}
}
