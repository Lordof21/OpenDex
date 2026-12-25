# iroh is called through JNA, which finds classes, methods and fields by their names at run time.
-keep class com.sun.jna.** { *; }
-keep class * implements com.sun.jna.** { *; }
-keep class computer.iroh.** { *; }
# JNA can also talk to desktop windows, which Android does not have.
-dontwarn java.awt.**
