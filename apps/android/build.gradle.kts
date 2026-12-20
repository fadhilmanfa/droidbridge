plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.compose.compiler) apply false
}

tasks.register<Exec>("run") {
    group = "application"
    description = "Build, install APK debug, lalu buka DroidBridge di HP/emulator Android."
    dependsOn(":app:installDebug")
    val adb = sequenceOf(
        System.getenv("DROIDBRIDGE_ADB_PATH"),
        rootProject.projectDir.resolve("../../apps/desktop/resources/platform-tools/adb.exe").absolutePath,
        rootProject.projectDir.resolve("../../apps/desktop/resources/platform-tools/adb").absolutePath,
    ).filterNotNull().firstOrNull { file(it).exists() } ?: "adb"
    commandLine(adb, "shell", "am", "start", "-n", "com.droidbridge.app/.MainActivity")
}
