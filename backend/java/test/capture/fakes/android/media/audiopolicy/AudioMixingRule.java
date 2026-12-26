package android.media.audiopolicy;

/** Test stand-in. */
public class AudioMixingRule {
    public static final int MIX_ROLE_PLAYERS = 0, RULE_MATCH_UID = 4;

    public static class Builder {
        public Builder setTargetMixRole(int role) { return this; }
        public Builder addMixRule(int rule, Object property) { return this; }
        public Builder voiceCommunicationCaptureAllowed(boolean allowed) { return this; }
        public AudioMixingRule build() { return new AudioMixingRule(); }
    }
}
