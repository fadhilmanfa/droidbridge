#!/usr/bin/env node
/**
 * Cross-platform wrapper for the Android Gradle wrapper.
 * Usage: node scripts/gradle.mjs <gradle-args...>
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = join(rootDir, 'apps', 'android');
const isWindows = process.platform === 'win32';
const wrapper = join(androidDir, isWindows ? 'gradlew.bat' : 'gradlew');

if (!existsSync(wrapper)) {
  console.error(`Gradle wrapper tidak ditemukan di ${wrapper}`);
  process.exit(1);
}

const env = { ...process.env };

// Android SDK lokal di dalam project (.cache/android-sdk, gitignored) dipakai otomatis.
const localSdk = join(rootDir, '.cache', 'android-sdk');
if (!env.ANDROID_HOME && existsSync(localSdk)) {
  env.ANDROID_HOME = localSdk;
  env.ANDROID_SDK_ROOT = localSdk;
}

let javaHome = process.env.DROIDBRIDGE_JAVA_HOME || process.env.JAVA_HOME;
if (!javaHome && isWindows) {
  // Cari JDK Temurin yang terpasang lewat winget bila JAVA_HOME belum diatur.
  // Proyek ini memakai toolchain 21 dan Gradle 8.14 belum mendukung JDK 25+.
  try {
    const base = 'C:\\Program Files\\Eclipse Adoptium';
    const jdks = readdirSync(base).filter((name) => name.startsWith('jdk-'));
    const major = (name) => Number(/^jdk-(\d+)/.exec(name)?.[1] ?? 0);
    const jdk =
      jdks.find((name) => major(name) === 21) ??
      jdks
        .filter((name) => {
          const v = major(name);
          return v >= 17 && v <= 24;
        })
        .sort((a, b) => major(b) - major(a))[0];
    if (jdk) javaHome = join(base, jdk);
  } catch {
    // abaikan; gradle akan melapor jika JAVA_HOME tidak ada
  }
}
if (javaHome) {
  env.JAVA_HOME = javaHome;
  env.Path = `${join(javaHome, 'bin')};${env.Path ?? ''}`;
  env.PATH = `${join(javaHome, 'bin')}:${env.PATH ?? ''}`;
}

const comspec = process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe';
const result = spawnSync(
  isWindows ? comspec : wrapper,
  isWindows ? ['/d', '/c', 'gradlew.bat', ...process.argv.slice(2)] : process.argv.slice(2),
  {
    cwd: androidDir,
    env,
    stdio: 'inherit',
    shell: false,
  },
);

if (result.error) {
  console.error(result.error.message);
}
process.exit(result.status ?? 1);
