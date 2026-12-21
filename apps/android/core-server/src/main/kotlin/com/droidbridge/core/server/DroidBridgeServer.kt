package com.droidbridge.core.server

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.os.StatFs
import android.util.Log
import com.droidbridge.core.media.MediaRepository
import com.droidbridge.core.media.SafRepository
import com.droidbridge.core.media.SettingsStore
import com.droidbridge.core.media.ThumbnailProvider
import com.droidbridge.core.protocol.API_PREFIX
import com.droidbridge.core.protocol.DeviceInfo
import com.droidbridge.core.protocol.EXTERNAL_PORT_FILE_NAME
import com.droidbridge.core.protocol.FsDeleteRequest
import com.droidbridge.core.protocol.FsEntriesResponse
import com.droidbridge.core.protocol.FsEntry
import com.droidbridge.core.protocol.FsRoot
import com.droidbridge.core.protocol.FsRootsResponse
import com.droidbridge.core.protocol.HandshakeResponse
import com.droidbridge.core.protocol.MediaDeleteRequest
import com.droidbridge.core.protocol.PROTOCOL_VERSION
import com.droidbridge.core.protocol.PairRequest
import com.droidbridge.core.protocol.PairResponse
import com.droidbridge.core.transfer.RangeParser
import com.droidbridge.core.transfer.RangeResult
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.install
import io.ktor.server.auth.Authentication
import io.ktor.server.auth.UserIdPrincipal
import io.ktor.server.auth.authenticate
import io.ktor.server.auth.bearer
import io.ktor.server.netty.Netty
import io.ktor.server.engine.EmbeddedServer
import io.ktor.server.engine.embeddedServer
import io.ktor.server.engine.sslConnector
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.plugins.statuspages.StatusPages
import io.ktor.server.request.receive
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.response.respondBytesWriter
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.ktor.utils.io.writeFully
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import java.io.File
import java.io.FileInputStream
import java.net.ServerSocket

data class ServerState(
    val running: Boolean = false,
    val port: Int? = null,
    val error: String? = null,
)

/**
 * Server lokal HTTPS (Ktor Netty) di 127.0.0.1 + port file untuk ADB (khusus USB).
 * Desktop terhubung lewat ADB forward (127.0.0.1) atau Wi-Fi (IP lokal).
 */
class DroidBridgeServer(
    private val context: Context,
    private val settingsStore: SettingsStore,
    private val mediaRepository: MediaRepository,
    private val thumbnailProvider: ThumbnailProvider,
    private val safRepository: SafRepository,
    private val pairingStore: PairingStore,
    private val certificateManager: CertificateManager,
    private val appVersion: String,
) {
    private val _state = MutableStateFlow(ServerState())
    val state: StateFlow<ServerState> = _state

    private var engine: EmbeddedServer<*, *>? = null
    private var portFile: File? = null
    private val streamLimiter = Semaphore(8)
    private val thumbnailLimiter = Semaphore(4)

    suspend fun start(): ServerState {
        if (_state.value.running) return _state.value
        return try {
            val identity = certificateManager.loadOrCreate()
            val port = ServerSocket(0).use { it.localPort }
            val server = embeddedServer(
                factory = Netty,
                configure = {
                    // Desktop (Node https) hanya bicara HTTP/1.1 tanpa ALPN; dengan HTTP/2 aktif
                    // Netty memutus koneksi seperti itu ("socket hang up").
                    enableHttp2 = false
                    sslConnector(
                        keyStore = identity.keyStore,
                        keyAlias = identity.keyAlias,
                        keyStorePassword = { identity.storePassword },
                        privateKeyPassword = { identity.keyPassword },
                    ) {
                        // Hanya USB: tidak terjangkau dari Wi-Fi/jaringan, cuma lewat adb forward.
                        host = "127.0.0.1"
                        this.port = port
                    }
                },
            ) {
                droidBridgeModule()
            }
            server.start(wait = false)
            engine = server

            val externalDir = context.getExternalFilesDir(null) ?: context.filesDir
            val file = File(externalDir, EXTERNAL_PORT_FILE_NAME)
            file.writeText(port.toString())
            portFile = file

            val state = ServerState(running = true, port = port, error = null)
            _state.value = state
            state
        } catch (t: Throwable) {
            Log.e(TAG, "Gagal memulai server", t)
            stop()
            val state = ServerState(running = false, error = t.message ?: "Gagal memulai server")
            _state.value = state
            state
        }
    }

    fun stop() {
        runCatching { engine?.stop(300, 800) }
        engine = null
        runCatching { portFile?.delete() }
        portFile = null
        _state.value = ServerState(running = false)
    }

    // ---------------------------------------------------------------------
    // Ktor module
    // ---------------------------------------------------------------------
    private fun Application.droidBridgeModule() {
        install(ContentNegotiation) {
            json(Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = true })
        }
        install(Authentication) {
            bearer("device") {
                authenticate { credential ->
                    if (pairingStore.isValidToken(credential.token)) UserIdPrincipal("desktop") else null
                }
            }
        }
        install(StatusPages) {
            exception<Throwable> { call, cause ->
                if (cause is CancellationException) throw cause
                Log.w(TAG, "Request error: ${call.request.local.uri}", cause)
                call.respond(
                    HttpStatusCode.InternalServerError,
                    com.droidbridge.core.protocol.apiError("INTERNAL_ERROR", cause.message ?: "Kesalahan internal server"),
                )
            }
        }

        routing {
            route(API_PREFIX) {
                get("/handshake") {
                    val deviceId = settingsStore.getOrCreateDeviceId()
                    val deviceName = settingsStore.getDeviceName()
                    call.respond(HandshakeResponse(deviceId, deviceName, PROTOCOL_VERSION, appVersion))
                }

                post("/pair") {
                    val req = runCatching { call.receive<PairRequest>() }.getOrNull()
                    // Hanya lewat USB (adb forward → loopback); komputer sudah diizinkan via USB debugging.
                    if (req == null || !isLoopback(call.request.local.remoteAddress)) {
                        call.respond(
                            HttpStatusCode.Forbidden,
                            com.droidbridge.core.protocol.apiError("USB_ONLY", "Hubungkan HP lewat kabel USB."),
                        )
                        return@post
                    }
                    when (val outcome = pairingStore.pairTrusted(req.clientId, req.clientName)) {
                        is PairOutcome.Success -> call.respond(PairResponse(outcome.token, buildDeviceInfo()))
                        is PairOutcome.Failure -> call.respond(
                            statusOf(outcome.httpStatus),
                            com.droidbridge.core.protocol.apiError(outcome.code, outcome.message),
                        )
                    }
                }

                authenticate("device") {
                    get("/info") {
                        call.respond(buildDeviceInfo())
                    }

                    get("/media") {
                        val kind = call.request.queryParameters["kind"]
                        val cursor = call.request.queryParameters["cursor"]
                        val limit = call.request.queryParameters["limit"]?.toIntOrNull() ?: 200
                        val updatedAfter = call.request.queryParameters["updatedAfter"]?.toLongOrNull()
                        call.respond(mediaRepository.listMedia(kind, cursor, limit, updatedAfter))
                    }

                    get("/media/{id}/thumbnail") {
                        val id = call.parameters["id"] ?: return@get call.notFound("Media tidak ditemukan.")
                        val size = call.request.queryParameters["size"]?.toIntOrNull() ?: 256
                        thumbnailLimiter.withPermit {
                            val item = mediaRepository.findById(id)
                            val thumb = item?.let { thumbnailProvider.load(it, size) }
                            if (thumb == null) {
                                call.respond(HttpStatusCode.NotFound, com.droidbridge.core.protocol.apiError("NOT_FOUND", "Thumbnail tidak tersedia."))
                            } else {
                                call.respondBytes(thumb.bytes, ContentType.parse(thumb.contentType), HttpStatusCode.OK)
                            }
                        }
                    }

                    get("/media/{id}/content") {
                        val id = call.parameters["id"] ?: return@get call.notFound("Media tidak ditemukan.")
                        val item = mediaRepository.findById(id) ?: return@get call.notFound("Media tidak ditemukan.")
                        val pfd = mediaRepository.openPfd(item) ?: return@get call.notFound("File tidak bisa dibuka.")
                        val etag = RangeParser.etag(item.id, item.sizeBytes, item.dateModified)
                        streamLimiter.withPermit {
                            call.respondPfdStream(pfd, item.sizeBytes, item.mimeType, etag)
                        }
                    }

                    post("/media/delete") {
                        val req = runCatching { call.receive<MediaDeleteRequest>() }.getOrNull()
                        if (req == null) {
                            call.respond(
                                HttpStatusCode.BadRequest,
                                com.droidbridge.core.protocol.apiError("INVALID_INPUT", "Permintaan hapus tidak valid."),
                            )
                            return@post
                        }
                        call.respond(mediaRepository.deleteMedia(req.ids))
                    }

                    get("/fs/roots") {
                        val roots = mediaRepository.virtualRootEntries() + safRepository.listRoots()
                        call.respond(FsRootsResponse(roots))
                    }

                    get("/fs/entries") {
                        val rootId = call.request.queryParameters["rootId"] ?: return@get call.notFound("rootId wajib diisi.")
                        val parentId = call.request.queryParameters["parentId"]
                        val entries: List<FsEntry>? = if (rootId.startsWith("media:")) {
                            mediaRepository.listVirtualEntries(rootId, parentId)
                        } else {
                            val record = safRepository.findRecord(rootId) ?: return@get call.notFound("Folder tidak ditemukan.")
                            safRepository.listEntries(record, parentId)
                        }
                        if (entries == null) call.notFound("Folder tidak ditemukan.") else call.respond(FsEntriesResponse(entries))
                    }

                    get("/fs/content") {
                        val rootId = call.request.queryParameters["rootId"] ?: return@get call.notFound("rootId wajib diisi.")
                        val docId = call.request.queryParameters["docId"] ?: return@get call.notFound("docId wajib diisi.")
                        if (rootId.startsWith("media:")) {
                            val mediaId = mediaRepository.mediaIdFromVirtualDocId(docId) ?: return@get call.notFound("File tidak ditemukan.")
                            val item = mediaRepository.findById(mediaId) ?: return@get call.notFound("File tidak ditemukan.")
                            val pfd = mediaRepository.openPfd(item) ?: return@get call.notFound("File tidak bisa dibuka.")
                            val etag = RangeParser.etag(item.id, item.sizeBytes, item.dateModified)
                            streamLimiter.withPermit { call.respondPfdStream(pfd, item.sizeBytes, item.mimeType, etag) }
                        } else {
                            val record = safRepository.findRecord(rootId) ?: return@get call.notFound("Folder tidak ditemukan.")
                            val entry = safRepository.findEntry(record, docId) ?: return@get call.notFound("File tidak ditemukan.")
                            if (entry.isDirectory) return@get call.notFound("Bukan file.")
                            val pfd = safRepository.openPfd(record, docId) ?: return@get call.notFound("File tidak bisa dibuka.")
                            val statSize = pfd.statSize
                            val total = if (statSize >= 0) statSize else entry.sizeBytes
                            val mime = entry.mimeType ?: "application/octet-stream"
                            val etag = RangeParser.etag(entry.docId, total, entry.lastModified)
                            streamLimiter.withPermit { call.respondPfdStream(pfd, total, mime, etag) }
                        }
                    }

                    post("/fs/delete") {
                        val req = runCatching { call.receive<FsDeleteRequest>() }.getOrNull()
                        if (req == null) {
                            call.respond(
                                HttpStatusCode.BadRequest,
                                com.droidbridge.core.protocol.apiError("INVALID_INPUT", "Permintaan hapus tidak valid."),
                            )
                            return@post
                        }
                        if (req.rootId.startsWith("media:")) {
                            val result = mediaRepository.deleteVirtualEntries(req.rootId, req.docIds)
                            if (result == null) call.notFound("Folder tidak ditemukan.") else call.respond(result)
                        } else {
                            val record = safRepository.findRecord(req.rootId)
                                ?: return@post call.notFound("Folder tidak ditemukan.")
                            call.respond(safRepository.deleteEntries(record, req.docIds))
                        }
                    }

                    post("/fs/upload") {
                        call.respond(
                            HttpStatusCode.NotImplemented,
                            com.droidbridge.core.protocol.apiError("NOT_IMPLEMENTED", "Upload PC → HP belum tersedia di MVP."),
                        )
                    }
                }
            }
        }
    }

    private suspend fun ApplicationCall.notFound(message: String) {
        respond(HttpStatusCode.NotFound, com.droidbridge.core.protocol.apiError("NOT_FOUND", message))
    }

    private fun isLoopback(address: String): Boolean {
        val clean = address.trim().removePrefix("/").removePrefix("::ffff:")
        return clean == "::1" || clean == "0:0:0:0:0:0:0:1" || clean.startsWith("127.")
    }

    private fun statusOf(code: Int): HttpStatusCode = when (code) {
        400 -> HttpStatusCode.BadRequest
        401 -> HttpStatusCode.Unauthorized
        403 -> HttpStatusCode.Forbidden
        404 -> HttpStatusCode.NotFound
        429 -> HttpStatusCode.TooManyRequests
        else -> HttpStatusCode.BadRequest
    }

    /**
     * Streaming file langsung dari ParcelFileDescriptor ke ByteWriteChannel (256 KB buffer)
     * dengan Content-Length tetap, dukungan Range/If-Range, dan penutupan PFD yang aman.
     */
    private suspend fun ApplicationCall.respondPfdStream(pfd: ParcelFileDescriptor, totalSize: Long, mimeType: String, etag: String) {
        try {
            response.headers.append(HttpHeaders.AcceptRanges, "bytes")
            response.headers.append(HttpHeaders.ETag, etag)
            val rangeHeader = request.headers[HttpHeaders.Range]
            val ifRange = request.headers[HttpHeaders.IfRange]
            val rangeResult = if (RangeParser.ifRangeMatches(ifRange, etag)) {
                RangeParser.parse(rangeHeader, totalSize)
            } else {
                RangeResult.Full
            }
            if (rangeResult is RangeResult.Unsatisfiable) {
                response.headers.append(HttpHeaders.ContentRange, "bytes */$totalSize")
                respond(
                    HttpStatusCode.RequestedRangeNotSatisfiable,
                    com.droidbridge.core.protocol.apiError("RANGE_NOT_SATISFIABLE", "Range tidak valid."),
                )
                return
            }
            val start: Long
            val length: Long
            val status: HttpStatusCode
            when (rangeResult) {
                RangeResult.Full -> {
                    start = 0L
                    length = totalSize
                    status = HttpStatusCode.OK
                }
                is RangeResult.Partial -> {
                    start = rangeResult.start
                    length = rangeResult.length
                    status = HttpStatusCode.PartialContent
                    response.headers.append(HttpHeaders.ContentRange, "bytes ${rangeResult.start}-${rangeResult.endInclusive}/$totalSize")
                }
            }
            val contentType = runCatching { ContentType.parse(mimeType) }.getOrElse { ContentType.Application.OctetStream }
            respondBytesWriter(contentLength = length, contentType = contentType, status = status) {
                withContext(Dispatchers.IO) {
                    val buffer = ByteArray(256 * 1024)
                    FileInputStream(pfd.fileDescriptor).use { input ->
                        var toSkip = start
                        while (toSkip > 0) {
                            val skipped = input.skip(toSkip)
                            if (skipped <= 0) {
                                if (input.read() < 0) break
                                toSkip -= 1
                            } else {
                                toSkip -= skipped
                            }
                        }
                        var remaining = length
                        while (remaining > 0) {
                            val want = minOf(buffer.size.toLong(), remaining).toInt()
                            val read = input.read(buffer, 0, want)
                            if (read < 0) break
                            writeFully(buffer, 0, read)
                            remaining -= read
                        }
                    }
                    flush()
                }
            }
        } finally {
            runCatching { pfd.close() }
        }
    }

    private suspend fun buildDeviceInfo(): DeviceInfo {
        val deviceId = settingsStore.getOrCreateDeviceId()
        val deviceName = settingsStore.getDeviceName()
        val batteryIntent = runCatching {
            context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        }.getOrNull()
        val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val batteryPercent = if (level >= 0 && scale > 0) (level * 100 / scale) else 0
        val status = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        val stat = runCatching { StatFs(Environment.getExternalStorageDirectory().absolutePath) }.getOrNull()
        val total = stat?.totalBytes ?: 0L
        val free = stat?.availableBytes ?: 0L
        return DeviceInfo(
            deviceId = deviceId,
            deviceName = deviceName,
            manufacturer = Build.MANUFACTURER ?: "Android",
            model = Build.MODEL ?: "Android",
            androidVersion = Build.VERSION.RELEASE ?: "?",
            sdkInt = Build.VERSION.SDK_INT,
            batteryLevel = batteryPercent,
            isCharging = charging,
            storageTotalBytes = total,
            storageFreeBytes = free,
            appVersion = appVersion,
            protocolVersion = PROTOCOL_VERSION,
        )
    }

    companion object {
        private const val TAG = "DroidBridgeServer"
    }
}
