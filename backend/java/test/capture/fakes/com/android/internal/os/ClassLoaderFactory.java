package com.android.internal.os;

/** Test stand-in: system_server's classes are on this computer's class path already. */
public class ClassLoaderFactory {
    public static ClassLoader createClassLoader(String dexPath, String librarySearchPath, String libraryPermittedPath, ClassLoader parent,
            int targetSdkVersion, boolean isNamespaceShared, String classLoaderName) {
        return ClassLoaderFactory.class.getClassLoader();
    }
}
