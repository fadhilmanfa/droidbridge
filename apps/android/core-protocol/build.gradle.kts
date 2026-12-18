plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

kotlin {
    jvmToolchain(21)
}

dependencies {
    implementation(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
}

tasks.test {
    useJUnit()
    // Fixtures kontrak bersama ada di <root repo>/shared/protocol/fixtures.
    systemProperty("droidbridge.fixturesDir", rootProject.projectDir.resolve("../../shared/protocol/fixtures").canonicalPath)
}
