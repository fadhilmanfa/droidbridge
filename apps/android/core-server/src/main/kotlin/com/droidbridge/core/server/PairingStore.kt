package com.droidbridge.core.server

import android.content.Context
import android.content.SharedPreferences
import com.droidbridge.core.protocol.PAIRING_CODE_LENGTH
import com.droidbridge.core.protocol.PAIRING_CODE_TTL_SECONDS
import com.droidbridge.core.protocol.PAIRING_MAX_ATTEMPTS
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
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

data class PairingUiState(
    val code: String? = null,
    val expiresAtMs: Long = 0L,
    val attemptsLeft: Int = 0,
)

sealed interface PairOutcome {
    data class Success(val token: String, val client: PairedClient) : PairOutcome
    data class Failure(val httpStatus: Int, val code: String, val message: String) : PairOutcome
}

/**
 * Menyimpan client yang sudah dipasangkan (hanya hash token) dan kode pairing sekali pakai.
 * Kode pairing berlaku 120 detik, maksimal 5 percobaan.
 */
class PairingStore(context: Context) {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences("droidbridge_pairing", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }
    private val random = SecureRandom()
    private val _uiState = MutableStateFlow(PairingUiState())
    val uiState: StateFlow<PairingUiState> = _uiState

    private var activeCode: String? = null
    private var expiresAtMs: Long = 0L
    private var attemptsLeft: Int = 0

    @Synchronized
    fun generatePairingCode(now: Long = System.currentTimeMillis()): PairingUiState {
        val code = buildString {
            repeat(PAIRING_CODE_LENGTH) { append(random.nextInt(10)) }
        }
        activeCode = code
        expiresAtMs = now + PAIRING_CODE_TTL_SECONDS * 1000L
        attemptsLeft = PAIRING_MAX_ATTEMPTS
        val state = PairingUiState(code, expiresAtMs, attemptsLeft)
        _uiState.value = state
        return state
    }

    @Synchronized
    fun currentUiState(now: Long = System.currentTimeMillis()): PairingUiState {
        if (activeCode != null && now >= expiresAtMs) clearCode()
        return _uiState.value
    }

    @Synchronized
    fun clearCode() {
        activeCode = null
        expiresAtMs = 0L
        attemptsLeft = 0
        _uiState.value = PairingUiState()
    }

    @Synchronized
    fun pair(code: String, clientId: String, clientName: String, now: Long = System.currentTimeMillis()): PairOutcome {
        val currentCode = activeCode
        if (currentCode == null) {
            return PairOutcome.Failure(400, "NO_ACTIVE_CODE", "Tidak ada sesi pairing aktif. Tekan \"Pairing Baru\" di HP terlebih dahulu.")
        }
        if (now >= expiresAtMs) {
            clearCode()
            return PairOutcome.Failure(400, "CODE_EXPIRED", "Kode pairing sudah kedaluwarsa. Buat kode baru di HP.")
        }
        if (attemptsLeft <= 0) {
            clearCode()
            return PairOutcome.Failure(429, "TOO_MANY_ATTEMPTS", "Terlalu banyak percobaan. Buat kode pairing baru di HP.")
        }
        if (code != currentCode) {
            attemptsLeft -= 1
            if (attemptsLeft <= 0) {
                clearCode()
                return PairOutcome.Failure(429, "TOO_MANY_ATTEMPTS", "Terlalu banyak percobaan. Buat kode pairing baru di HP.")
            }
            _uiState.value = _uiState.value.copy(attemptsLeft = attemptsLeft)
            return PairOutcome.Failure(401, "INVALID_CODE", "Kode pairing salah. Sisa percobaan: $attemptsLeft.")
        }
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
        clearCode()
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
