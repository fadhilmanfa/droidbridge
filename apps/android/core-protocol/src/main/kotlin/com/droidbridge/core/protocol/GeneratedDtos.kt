// // GENERATED — jangan edit manual. Jalankan: pnpm proto:gen
package com.droidbridge.core.protocol

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class ErrorDetail(
    val code: String,
    val message: String
)

@Serializable
data class ErrorResponse(
    val error: ErrorDetail
)

@Serializable
data class PairRequest(
    val clientId: String,
    val clientName: String,
    val code: String
)

@Serializable
data class HandshakeResponse(
    val deviceId: String,
    val deviceName: String,
    val protocolVersion: Int,
    val appVersion: String
)

@Serializable
data class DeviceInfo(
    val deviceId: String,
    val deviceName: String,
    val manufacturer: String,
    val model: String,
    val androidVersion: String,
    val sdkInt: Int,
    val batteryLevel: Int,
    val isCharging: Boolean,
    val storageTotalBytes: Long,
    val storageFreeBytes: Long,
    val appVersion: String,
    val protocolVersion: Int
)

@Serializable
data class PairResponse(
    val token: String,
    val device: DeviceInfo
)

@Serializable
enum class MediaKind {
    @SerialName("image") IMAGE,
    @SerialName("video") VIDEO,
    @SerialName("audio") AUDIO
}

@Serializable
data class MediaItem(
    val id: String,
    val kind: MediaKind,
    val displayName: String,
    val relativePath: String,
    val bucketName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val dateModified: Long,
    val dateTaken: Long? = null,
    val width: Int? = null,
    val height: Int? = null,
    val durationMs: Long? = null
)

@Serializable
data class MediaPage(
    val items: List<MediaItem>,
    val nextCursor: String? = null
)

@Serializable
enum class FsRootKind {
    @SerialName("media") MEDIA,
    @SerialName("saf") SAF
}

@Serializable
data class FsRoot(
    val rootId: String,
    val name: String,
    val kind: FsRootKind,
    val description: String? = null
)

@Serializable
data class FsRootsResponse(
    val roots: List<FsRoot>
)

@Serializable
data class FsEntry(
    val docId: String,
    val parentId: String,
    val name: String,
    val isDirectory: Boolean,
    val sizeBytes: Long,
    val lastModified: Long,
    val mimeType: String? = null
)

@Serializable
data class FsEntriesResponse(
    val entries: List<FsEntry>
)

@Serializable
data class DeleteFailure(
    val id: String,
    val message: String
)

@Serializable
data class DeleteResult(
    val deleted: List<String>,
    val failed: List<DeleteFailure>
)

@Serializable
data class MediaDeleteRequest(
    val ids: List<String>
)

@Serializable
data class FsDeleteRequest(
    val rootId: String,
    val docIds: List<String>
)
