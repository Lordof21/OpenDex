module.exports = {
  dependency: {
    platforms: {
      android: {
        // Autolinking would look for the class under the Gradle namespace, which has to differ from the app's.
        packageImportPath: 'import com.opendex.phone.OpenDexPackage;',
      },
    },
  },
};
