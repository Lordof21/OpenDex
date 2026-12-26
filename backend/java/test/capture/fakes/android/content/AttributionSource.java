package android.content;

/** Test stand-in: who asks, without the native binder token. */
public final class AttributionSource {
    private final int uid;
    private final String packageName;

    AttributionSource(int uid, String packageName) {
        this.uid = uid;
        this.packageName = packageName;
    }

    public int getUid() { return uid; }
    public String getPackageName() { return packageName; }

    public static final class Builder {
        private final int uid;
        private String packageName;

        public Builder(int uid) { this.uid = uid; }
        public Builder setPackageName(String name) { packageName = name; return this; }
        public AttributionSource build() { return new AttributionSource(uid, packageName); }
    }
}
