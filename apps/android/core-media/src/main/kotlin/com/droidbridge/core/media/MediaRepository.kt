package com.droidbridge.core.media

import android.content.ContentUris
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.util.Base64
import com.droidbridge.core.protocol.DeleteFailure
import com.droidbridge.core.protocol.DeleteResult
import com.droidbridge.core.protocol.FsEntry
import com.droidbridge.core.protocol.FsRoot
import com.droidbridge.core.protocol.FsRootKind
import com.droidbridge.core.protocol.MediaItem
import com.droidbridge.core.protocol.MediaKind
import com.droidbridge.core.protocol.MediaPage

/** Akses MediaStore: daftar media (cursor opaque), thumbnail, dan konten. */
class MediaRepository(private val context: Context) {
    private val resolver get() = context.contentResolver

    private data class CursorKey(val dateModified: Long, val id: Long)

    private fun encodeCursor(key: CursorKey): String {
        val raw = "${key.dateModified}|${key.id}"
        return Base64.encodeToString(raw.toByteArray(Charsets.UTF_8), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    private fun decodeCursor(cursor: String): CursorKey? {
        return try {
            val raw = String(Base64.decode(cursor, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING), Charsets.UTF_8)
            val parts = raw.split('|')
            if (parts.size != 2) return null
            val date = parts[0].toLongOrNull() ?: return null
            val id = parts[1].toLongOrNull() ?: return null
            CursorKey(date, id)
        } catch (_: Exception) {
            null
        }
    }

    private fun kindFromMediaType(type: Int): MediaKind? = when (type) {
        MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE -> MediaKind.IMAGE
        MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO -> MediaKind.VIDEO
        MediaStore.Files.FileColumns.MEDIA_TYPE_AUDIO -> MediaKind.AUDIO
        else -> null
    }

    private fun mediaTypeFor(kind: MediaKind): Int = when (kind) {
        MediaKind.IMAGE -> MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE
        MediaKind.VIDEO -> MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO
        MediaKind.AUDIO -> MediaStore.Files.FileColumns.MEDIA_TYPE_AUDIO
    }

    private fun relativePathFromData(data: String?): String {
        if (data.isNullOrBlank()) return ""
        val marker = "/storage/emulated/0/"
        val idx = data.indexOf(marker)
        val rel = if (idx >= 0) data.substring(idx + marker.length) else data.substringAfter("/0/", "")
        val slash = rel.lastIndexOf('/')
        return if (slash >= 0) rel.substring(0, slash + 1) else ""
    }

    private fun bucketFromRelative(relativePath: String): String {
        val parts = relativePath.trimEnd('/').split('/').filter { it.isNotEmpty() }
        return parts.lastOrNull() ?: "Internal storage"
    }

    fun listMedia(kindFilter: String?, cursor: String?, limit: Int, updatedAfter: Long?): MediaPage {
        val safeLimit = limit.coerceIn(1, 500)
        val collection = MediaStore.Files.getContentUri("external")
        val isLegacy = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q

        val columns = mutableListOf(
            MediaStore.Files.FileColumns._ID,
            MediaStore.Files.FileColumns.MEDIA_TYPE,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATE_MODIFIED,
            MediaStore.MediaColumns.DATE_TAKEN,
            MediaStore.MediaColumns.WIDTH,
            MediaStore.MediaColumns.HEIGHT,
        )
        if (isLegacy) {
            columns += MediaStore.MediaColumns.DATA
        } else {
            columns += MediaStore.MediaColumns.RELATIVE_PATH
            columns += MediaStore.MediaColumns.BUCKET_DISPLAY_NAME
            columns += "duration"
        }

        val selectionParts = mutableListOf<String>()
        val args = mutableListOf<String>()

        val kinds = when (kindFilter) {
            "image", "IMAGE" -> listOf(MediaKind.IMAGE)
            "video", "VIDEO" -> listOf(MediaKind.VIDEO)
            "audio", "AUDIO" -> listOf(MediaKind.AUDIO)
            else -> listOf(MediaKind.IMAGE, MediaKind.VIDEO, MediaKind.AUDIO)
        }
        selectionParts += MediaStore.Files.FileColumns.MEDIA_TYPE + " IN (${kinds.joinToString(",") { mediaTypeFor(it).toString() }})"

        if (updatedAfter != null) {
            selectionParts += "${MediaStore.MediaColumns.DATE_MODIFIED} > ?"
            args += updatedAfter.toString()
        }

        val decoded = cursor?.let { decodeCursor(it) }
        if (cursor != null) {
            if (decoded == null) return MediaPage(emptyList(), null)
            selectionParts += "(${MediaStore.MediaColumns.DATE_MODIFIED} < ? OR (${MediaStore.MediaColumns.DATE_MODIFIED} = ? AND ${MediaStore.Files.FileColumns._ID} < ?))"
            args += decoded.dateModified.toString()
            args += decoded.dateModified.toString()
            args += decoded.id.toString()
        }

        val sortOrder = "${MediaStore.MediaColumns.DATE_MODIFIED} DESC, ${MediaStore.Files.FileColumns._ID} DESC"
        val items = mutableListOf<MediaItem>()
        var hasMore = false
        var lastKey: CursorKey? = null

        resolver.query(
            collection,
            columns.toTypedArray(),
            selectionParts.joinToString(" AND "),
            args.toTypedArray(),
            sortOrder,
        )?.use { c ->
            val idIdx = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID)
            val typeIdx = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MEDIA_TYPE)
            val nameIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
            val mimeIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)
            val sizeIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
            val modifiedIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_MODIFIED)
            val takenIdx = c.getColumnIndex(MediaStore.MediaColumns.DATE_TAKEN)
            val widthIdx = c.getColumnIndex(MediaStore.MediaColumns.WIDTH)
            val heightIdx = c.getColumnIndex(MediaStore.MediaColumns.HEIGHT)
            val dataIdx = if (isLegacy) c.getColumnIndex(MediaStore.MediaColumns.DATA) else -1
            val relIdx = if (!isLegacy) c.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH) else -1
            val bucketIdx = if (!isLegacy) c.getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME) else -1
            val durationIdx = if (!isLegacy) c.getColumnIndex("duration") else -1

            while (c.moveToNext()) {
                if (items.size >= safeLimit) {
                    hasMore = true
                    break
                }
                val id = c.getLong(idIdx)
                val kind = kindFromMediaType(c.getInt(typeIdx)) ?: continue
                val dateModifiedSeconds = c.getLong(modifiedIdx)
                val dateModifiedMs = dateModifiedSeconds * 1000L
                val dateTakenRaw = if (takenIdx >= 0 && !c.isNull(takenIdx)) c.getLong(takenIdx) else 0L
                val dateTakenMs = if (dateTakenRaw > 0) (if (dateTakenRaw < 100_000_000_000L) dateTakenRaw * 1000L else dateTakenRaw) else null
                val relativePath = if (isLegacy) {
                    relativePathFromData(if (dataIdx >= 0 && !c.isNull(dataIdx)) c.getString(dataIdx) else null)
                } else {
                    (if (relIdx >= 0 && !c.isNull(relIdx)) c.getString(relIdx) else "").let { if (it.isEmpty() || it.endsWith("/")) it else "$it/" }
                }
                val bucket = if (!isLegacy && bucketIdx >= 0 && !c.isNull(bucketIdx)) {
                    c.getString(bucketIdx) ?: bucketFromRelative(relativePath)
                } else {
                    bucketFromRelative(relativePath)
                }
                val size = if (c.isNull(sizeIdx)) 0L else c.getLong(sizeIdx)
                val width = if (widthIdx >= 0 && !c.isNull(widthIdx)) c.getInt(widthIdx).takeIf { it > 0 } else null
                val height = if (heightIdx >= 0 && !c.isNull(heightIdx)) c.getInt(heightIdx).takeIf { it > 0 } else null
                val duration = if (durationIdx >= 0 && !c.isNull(durationIdx)) c.getLong(durationIdx).takeIf { it > 0 } else null
                items += MediaItem(
                    id = id.toString(),
                    kind = kind,
                    displayName = (if (nameIdx >= 0 && !c.isNull(nameIdx)) c.getString(nameIdx) else null) ?: "file-$id",
                    relativePath = relativePath,
                    bucketName = bucket,
                    mimeType = (if (mimeIdx >= 0 && !c.isNull(mimeIdx)) c.getString(mimeIdx) else null)
                        ?: when (kind) {
                            MediaKind.IMAGE -> "image/*"
                            MediaKind.VIDEO -> "video/*"
                            MediaKind.AUDIO -> "audio/*"
                        },
                    sizeBytes = size,
                    dateModified = dateModifiedMs,
                    dateTaken = dateTakenMs,
                    width = width,
                    height = height,
                    durationMs = duration,
                )
                // Cursor harus memakai satuan kolom DATE_MODIFIED (detik), bukan milidetik;
                // kalau tidak, halaman berikutnya selalu mengulang halaman pertama.
                lastKey = CursorKey(dateModifiedSeconds, id)
            }
        }

        val nextCursor = if (hasMore && lastKey != null) encodeCursor(lastKey) else null
        return MediaPage(items, nextCursor)
    }

    fun collectionUri(kind: MediaKind): Uri = when (kind) {
        MediaKind.IMAGE -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        MediaKind.VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        MediaKind.AUDIO -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
    }

    fun uriFor(item: MediaItem): Uri = ContentUris.withAppendedId(collectionUri(item.kind), item.id.toLongOrNull() ?: 0L)

    fun findById(id: String): MediaItem? {
        val numericId = id.toLongOrNull() ?: return null
        val collection = MediaStore.Files.getContentUri("external")
        val isLegacy = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
        val columns = mutableListOf(
            MediaStore.Files.FileColumns._ID,
            MediaStore.Files.FileColumns.MEDIA_TYPE,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATE_MODIFIED,
            MediaStore.MediaColumns.DATE_TAKEN,
            MediaStore.MediaColumns.WIDTH,
            MediaStore.MediaColumns.HEIGHT,
        )
        if (isLegacy) columns += MediaStore.MediaColumns.DATA else {
            columns += MediaStore.MediaColumns.RELATIVE_PATH
            columns += MediaStore.MediaColumns.BUCKET_DISPLAY_NAME
            columns += "duration"
        }
        resolver.query(
            collection,
            columns.toTypedArray(),
            "${MediaStore.Files.FileColumns._ID} = ? AND ${MediaStore.Files.FileColumns.MEDIA_TYPE} IN (1,2,3)",
            arrayOf(numericId.toString()),
            null,
        )?.use { c ->
            if (!c.moveToFirst()) return null
            val kind = kindFromMediaType(c.getInt(c.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MEDIA_TYPE))) ?: return null
            val name = c.getString(c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)) ?: "file-$numericId"
            val mime = c.getString(c.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)) ?: "application/octet-stream"
            val size = c.getLong(c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE))
            val modifiedMs = c.getLong(c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_MODIFIED)) * 1000L
            val takenIdx = c.getColumnIndex(MediaStore.MediaColumns.DATE_TAKEN)
            val takenRaw = if (takenIdx >= 0 && !c.isNull(takenIdx)) c.getLong(takenIdx) else 0L
            val takenMs = if (takenRaw > 0) (if (takenRaw < 100_000_000_000L) takenRaw * 1000L else takenRaw) else null
            val widthIdx = c.getColumnIndex(MediaStore.MediaColumns.WIDTH)
            val heightIdx = c.getColumnIndex(MediaStore.MediaColumns.HEIGHT)
            val relativePath: String
            val bucket: String
            if (isLegacy) {
                relativePath = relativePathFromData(c.getString(c.getColumnIndex(MediaStore.MediaColumns.DATA)))
                bucket = bucketFromRelative(relativePath)
            } else {
                val rel = c.getString(c.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)) ?: ""
                relativePath = if (rel.endsWith("/") || rel.isEmpty()) rel else "$rel/"
                bucket = c.getString(c.getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)) ?: bucketFromRelative(relativePath)
            }
            val durIdx = if (!isLegacy) c.getColumnIndex("duration") else -1
            val duration = if (durIdx >= 0 && !c.isNull(durIdx)) c.getLong(durIdx).takeIf { it > 0 } else null
            return MediaItem(
                id = numericId.toString(),
                kind = kind,
                displayName = name,
                relativePath = relativePath,
                bucketName = bucket,
                mimeType = mime,
                sizeBytes = size,
                dateModified = modifiedMs,
                dateTaken = takenMs,
                width = if (widthIdx >= 0 && !c.isNull(widthIdx)) c.getInt(widthIdx).takeIf { it > 0 } else null,
                height = if (heightIdx >= 0 && !c.isNull(heightIdx)) c.getInt(heightIdx).takeIf { it > 0 } else null,
                durationMs = duration,
            )
        }
        return null
    }

    fun openPfd(item: MediaItem): ParcelFileDescriptor? = runCatching {
        resolver.openFileDescriptor(uriFor(item), "r")
    }.getOrNull()

    /** Hapus media dari MediaStore. Item yang gagal (mis. butuh izin sistem) dilaporkan per item. */
    fun deleteMedia(ids: List<String>): DeleteResult {
        val deleted = mutableListOf<String>()
        val failed = mutableListOf<DeleteFailure>()
        for (id in ids) {
            val item = findById(id)
            if (item == null) {
                failed += DeleteFailure(id, "Media tidak ditemukan di HP.")
                continue
            }
            try {
                val rows = resolver.delete(uriFor(item), null, null)
                if (rows > 0) {
                    deleted += id
                } else {
                    failed += DeleteFailure(id, "File tidak ditemukan di penyimpanan.")
                }
            } catch (_: SecurityException) {
                failed += DeleteFailure(
                    id,
                    "Android menolak penghapusan. Aktifkan izin \"Akses semua file\" untuk DroidBridge di HP.",
                )
            } catch (e: Exception) {
                failed += DeleteFailure(id, e.message ?: "Gagal menghapus media.")
            }
        }
        return DeleteResult(deleted, failed)
    }

    /** Hapus file dari root media virtual (docId "mf:<mediaId>"). */
    fun deleteVirtualEntries(rootId: String, docIds: List<String>): DeleteResult? {
        if (virtualRootPrefix(rootId) == null) return null
        val deleted = mutableListOf<String>()
        val failed = mutableListOf<DeleteFailure>()
        for (docId in docIds) {
            val mediaId = mediaIdFromVirtualDocId(docId)
            if (mediaId == null) {
                failed += DeleteFailure(docId, "Hapus folder belum didukung dari layar File.")
                continue
            }
            val outcome = deleteMedia(listOf(mediaId))
            if (outcome.failed.isEmpty()) deleted += docId
            else failed += DeleteFailure(docId, outcome.failed.first().message)
        }
        return DeleteResult(deleted, failed)
    }

    // ---------------------------------------------------------------------
    // Virtual media folder tree untuk /fs/root & /fs/entries
    // ---------------------------------------------------------------------
    private val virtualRoots = listOf(
        Triple("media:dcim", "DCIM", "DCIM/"),
        Triple("media:pictures", "Pictures", "Pictures/"),
        Triple("media:movies", "Movies", "Movies/"),
        Triple("media:download", "Download", "Download/"),
    )

    fun virtualRootEntries(): List<FsRoot> = virtualRoots.map { (id, name, _) ->
        FsRoot(rootId = id, name = name, kind = FsRootKind.MEDIA, description = "Folder media perangkat")
    }

    fun virtualRootPrefix(rootId: String): String? = virtualRoots.firstOrNull { it.first == rootId }?.third

    fun mediaIdFromVirtualDocId(docId: String): String? =
        if (docId.startsWith("mf:")) docId.removePrefix("mf:") else null

    /**
     * Daftar isi folder virtual root media. parentDocId null/"root" = root.
     * docId folder = "md:<relative folder path with trailing slash>", file = "mf:<mediaId>".
     */
    fun listVirtualEntries(rootId: String, parentDocId: String?): List<FsEntry>? {
        val prefix = virtualRootPrefix(rootId) ?: return null
        val parentRel = when {
            parentDocId.isNullOrBlank() || parentDocId == "root" -> ""
            parentDocId.startsWith("md:") -> parentDocId.removePrefix("md:").let { if (it.endsWith("/")) it else "$it/" }
            else -> return emptyList()
        }
        val fullPrefix = prefix + parentRel
        val collection = MediaStore.Files.getContentUri("external")
        val isLegacy = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
        val columns = if (isLegacy) {
            arrayOf(
                MediaStore.Files.FileColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.DATA,
            )
        } else {
            arrayOf(
                MediaStore.Files.FileColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.RELATIVE_PATH,
            )
        }
        val selection = if (isLegacy) {
            "${MediaStore.Files.FileColumns.MEDIA_TYPE} IN (1,2,3) AND ${MediaStore.MediaColumns.DATA} LIKE ?"
        } else {
            "${MediaStore.Files.FileColumns.MEDIA_TYPE} IN (1,2,3) AND ${MediaStore.MediaColumns.RELATIVE_PATH} LIKE ?"
        }
        val likeArg = "%/${fullPrefix}%" // longgar; difilter lagi di bawah
        val dirs = LinkedHashMap<String, FsEntry>()
        val files = mutableListOf<FsEntry>()
        val parentIdOut = parentDocId?.takeIf { it.isNotBlank() } ?: "root"

        resolver.query(collection, columns, selection, arrayOf(likeArg), "${MediaStore.MediaColumns.DISPLAY_NAME} ASC")?.use { c ->
            val idIdx = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID)
            val nameIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
            val mimeIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)
            val sizeIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
            val modifiedIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_MODIFIED)
            val relIdx = if (isLegacy) c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATA) else c.getColumnIndexOrThrow(MediaStore.MediaColumns.RELATIVE_PATH)
            while (c.moveToNext()) {
                val relRaw = if (isLegacy) relativePathFromData(c.getString(relIdx)) else (c.getString(relIdx) ?: "")
                val relFull = if (relRaw.endsWith("/") || relRaw.isEmpty()) relRaw else "$relRaw/"
                if (!relFull.startsWith(fullPrefix)) continue
                val remainder = relFull.removePrefix(fullPrefix)
                val name = c.getString(nameIdx) ?: "file-${c.getLong(idIdx)}"
                if (remainder.isEmpty()) {
                    val mime = c.getString(mimeIdx)
                    files += FsEntry(
                        docId = "mf:${c.getLong(idIdx)}",
                        parentId = parentIdOut,
                        name = name,
                        isDirectory = false,
                        sizeBytes = if (c.isNull(sizeIdx)) 0L else c.getLong(sizeIdx),
                        lastModified = c.getLong(modifiedIdx) * 1000L,
                        mimeType = mime ?: "application/octet-stream",
                    )
                } else {
                    val dirName = remainder.substringBefore('/')
                    if (dirName.isNotEmpty()) {
                        val relDir = fullPrefix + dirName + "/"
                        val docId = "md:$relDir"
                        if (docId !in dirs) {
                            dirs[docId] = FsEntry(
                                docId = docId,
                                parentId = parentIdOut,
                                name = dirName,
                                isDirectory = true,
                                sizeBytes = 0L,
                                lastModified = 0L,
                                mimeType = null,
                            )
                        }
                    }
                }
            }
        }
        return dirs.values.sortedBy { it.name.lowercase() } + files.sortedBy { it.name.lowercase() }
    }
}
