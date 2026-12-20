plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.compose.compiler)
}

val appVersionName = rootProject.file("../../VERSION").takeIf { it.exists() }?.readText()?.trim()?.ifEmpty { null } ?: "0.1.0"

android {
    namespace = "com.droidbridge.app"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.droidbridge.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = appVersionName
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
    packaging {
        resources.excludes += setOf(
            "META-INF/AL2.0",
            "META-INF/LGPL2.1",
            "META-INF/INDEX.LIST",
            "META-INF/LICENSE*",
            "META-INF/NOTICE*",
            "META-INF/DEPENDENCIES",
            "META-INF/io.netty.versions.properties",
            "META-INF/license/**",
            "META-INF/native-image/**",
            "META-INF/versions/9/previous-compilation-data.bin",
        )
    }
}

dependencies {
    implementation(project(":core-protocol"))
    implementation(project(":core-media"))
    implementation(project(":core-transfer"))
    implementation(project(":core-server"))
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.graphics)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons.core)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.kotlinx.coroutines.android)
    debugImplementation(libs.compose.ui.tooling)
}
