package com.droidbridge.core.server

import android.content.Context
import android.content.SharedPreferences
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

@Serializable
data class PairedClient(
    val clientId: String,
    val clientName: String,
    val tokenHash: String,
    val createdAt: Long,
)

sealed interface PairOutcome {
    data class Success(val token: String, val client: PairedClient) : PairOutcome
    data class Failure(val httpStatus: Int, val code: String, val message: String) : PairOutcome
}

/**
 * Menyimpan komputer yang sudah terhubung (hanya hash token).
 * Koneksi hanya lewat USB: server cuma mendengarkan di 127.0.0.1 (dijangkau lewat `adb forward`),
 * dan komputer itu sudah diizinkan lewat prompt "Izinkan USB debugging" di HP, jadi tidak perlu kode.
 */
class PairingStore(context: Context) {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences("droidbridge_pairing", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }
    private val random = SecureRandom()

    @Synchronized
    fun pairTrusted(clientId: String, clientName: String, now: Long = System.currentTimeMillis()): PairOutcome {
        if (clientId.isBlank() || clientName.isBlank()) {
            return PairOutcome.Failure(400, "INVALID_REQUEST", "clientId dan clientName wajib diisi.")
        }
        val token = generateToken()
        val client = PairedClient(
            clientId = clientId.take(128),
            clientName = clientName.trim().take(120),
            tokenHash = sha256Hex(token),
            createdAt = now,
        )
        val clients = loadClients().filterNot { it.clientId == client.clientId } + client
        saveClients(clients)
        return PairOutcome.Success(token, client)
    }

    @Synchronized
    fun isValidToken(token: String): Boolean {
        if (token.isBlank()) return false
        val hash = sha256Hex(token)
        return loadClients().any { constantTimeEquals(it.tokenHash, hash) }
    }

    @Synchronized
    fun listClients(): List<PairedClient> = loadClients().sortedBy { it.createdAt }

    @Synchronized
    fun revoke(clientId: String) {
        saveClients(loadClients().filterNot { it.clientId == clientId })
    }

    private fun loadClients(): List<PairedClient> {
        val raw = prefs.getString(KEY_CLIENTS, null) ?: return emptyList()
        return runCatching { json.decodeFromString<List<PairedClient>>(raw) }.getOrDefault(emptyList())
    }

    private fun saveClients(clients: List<PairedClient>) {
        prefs.edit().putString(KEY_CLIENTS, json.encodeToString(clients)).apply()
    }

    private fun generateToken(): String {
        val bytes = ByteArray(32)
        random.nextBytes(bytes)
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }

    private fun sha256Hex(value: String): String =
        MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    private fun constantTimeEquals(a: String, b: String): Boolean {
        if (a.length != b.length) return false
        var diff = 0
        for (i in a.indices) diff = diff or (a[i].code xor b[i].code)
        return diff == 0
    }

    companion object {
        private const val KEY_CLIENTS = "paired_clients"
    }
}
