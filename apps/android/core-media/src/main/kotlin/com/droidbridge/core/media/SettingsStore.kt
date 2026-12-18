package com.droidbridge.core.media

import android.content.Context
import android.os.Build
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first
import java.util.UUID

private val Context.dataStore by preferencesDataStore(name = "droidbridge_settings")

/** Setelan aplikasi Android: ID perangkat, nama perangkat, preferensi server. */
class SettingsStore(private val context: Context) {
    private object Keys {
        val DEVICE_ID = stringPreferencesKey("device_id")
        val DEVICE_NAME = stringPreferencesKey("device_name")
        val SERVER_ENABLED = booleanPreferencesKey("server_enabled")
    }

    suspend fun getOrCreateDeviceId(): String {
        val prefs = context.dataStore.data.first()
        prefs[Keys.DEVICE_ID]?.let { return it }
        val id = UUID.randomUUID().toString()
        context.dataStore.edit { it[Keys.DEVICE_ID] = id }
        return id
    }

    suspend fun getDeviceName(): String {
        val prefs = context.dataStore.data.first()
        return prefs[Keys.DEVICE_NAME]?.takeIf { it.isNotBlank() }
            ?: "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}".trim()
    }

    suspend fun setDeviceName(name: String) {
        val clean = name.trim().take(60).ifEmpty { Build.MODEL }
        context.dataStore.edit { it[Keys.DEVICE_NAME] = clean }
    }

    suspend fun isServerEnabled(): Boolean = context.dataStore.data.first()[Keys.SERVER_ENABLED] ?: false

    suspend fun setServerEnabled(enabled: Boolean) {
        context.dataStore.edit { it[Keys.SERVER_ENABLED] = enabled }
    }
}
