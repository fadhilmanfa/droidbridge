package com.droidbridge.core.media

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.droidbridge.core.protocol.DeleteFailure
import com.droidbridge.core.protocol.DeleteResult
import com.droidbridge.core.protocol.FsEntry
import com.droidbridge.core.protocol.FsRoot
import com.droidbridge.core.protocol.FsRootKind
import kotlinx.coroutines.flow.first
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.util.UUID

private val Context.safDataStore by preferencesDataStore(name = "droidbridge_saf")

@Serializable
data class SafRootRecord(val id: String, val uri: String, val name: String)

/** Folder yang dibagikan user via Storage Access Framework (izin persisten). */
class SafRepository(private val context: Context) {
    private val json = Json { ignoreUnknownKeys = true }
    private val key = stringPreferencesKey("saf_roots")

    private suspend fun loadRecords(): List<SafRootRecord> {
        val raw = context.safDataStore.data.first()[key] ?: return emptyList()
        return runCatching { json.decodeFromString<List<SafRootRecord>>(raw) }.getOrDefault(emptyList())
    }

    private suspend fun saveRecords(records: List<SafRootRecord>) {
        context.safDataStore.edit { it[key] = json.encodeToString(records) }
    }

    suspend fun listRoots(): List<FsRoot> = loadRecords().map {
        FsRoot(rootId = it.id, name = it.name, kind = FsRootKind.SAF, description = null)
    }

    suspend fun findRecord(rootId: String): SafRootRecord? = loadRecords().firstOrNull { it.id == rootId }

    suspend fun addRoot(treeUri: Uri): FsRoot? {
        try {
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            context.contentResolver.takePersistableUriPermission(treeUri, flags)
        } catch (_: Exception) {
            try {
                context.contentResolver.takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: Exception) {
                // sebagian provider tidak mendukung persistable; lanjut saja
            }
        }
        val name = queryTreeName(treeUri) ?: "Folder"
        val record = SafRootRecord(UUID.randomUUID().toString(), treeUri.toString(), name)
        val records = loadRecords().toMutableList()
        records += record
        saveRecords(records)
        return FsRoot(rootId = record.id, name = record.name, kind = FsRootKind.SAF, description = null)
    }

    suspend fun removeRoot(rootId: String) {
        val records = loadRecords()
        val removed = records.firstOrNull { it.id == rootId }
        saveRecords(records.filterNot { it.id == rootId })
        if (removed != null) {
            runCatching {
                context.contentResolver.releasePersistableUriPermission(
                    Uri.parse(removed.uri),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                )
            }
        }
    }

    private fun queryTreeName(treeUri: Uri): String? {
        return runCatching {
            val docId = DocumentsContract.getTreeDocumentId(treeUri)
            val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
            context.contentResolver.query(docUri, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0)?.takeIf { it.isNotBlank() } else null
            } ?: docId.substringAfterLast(':').takeIf { it.isNotBlank() }
        }.getOrNull()
    }

    private fun parentDocId(treeUri: Uri, parentId: String?): String {
        if (parentId.isNullOrBlank() || parentId == "root") return DocumentsContract.getTreeDocumentId(treeUri)
        return parentId
    }

    private fun treeUri(record: SafRootRecord): Uri = Uri.parse(record.uri)

    fun listEntries(record: SafRootRecord, parentId: String?): List<FsEntry> {
        val uri = treeUri(record)
        val treeDocId = DocumentsContract.getTreeDocumentId(uri)
        val resolvedParent = parentDocId(uri, parentId)
        val parentOut = parentId?.takeIf { it.isNotBlank() } ?: "root"
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(uri, resolvedParent)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        )
        val entries = mutableListOf<FsEntry>()
        context.contentResolver.query(childrenUri, projection, null, null, null)?.use { c ->
            val idIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val nameIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            val mimeIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE)
            val sizeIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_SIZE)
            val modifiedIdx = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
            while (c.moveToNext()) {
                val docId = c.getString(idIdx)
                if (docId == treeDocId && resolvedParent != treeDocId) continue
                val mime = c.getString(mimeIdx)
                val isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR
                entries += FsEntry(
                    docId = docId,
                    parentId = parentOut,
                    name = c.getString(nameIdx) ?: "file",
                    isDirectory = isDir,
                    sizeBytes = if (isDir || c.isNull(sizeIdx)) 0L else c.getLong(sizeIdx),
                    lastModified = if (c.isNull(modifiedIdx)) 0L else c.getLong(modifiedIdx),
                    mimeType = if (isDir) null else (mime ?: "application/octet-stream"),
                )
            }
        }
        return entries.sortedWith(compareBy({ !it.isDirectory }, { it.name.lowercase() }))
    }

    fun findEntry(record: SafRootRecord, docId: String): FsEntry? {
        val uri = treeUri(record)
        val docUri = DocumentsContract.buildDocumentUriUsingTree(uri, docId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        )
        return context.contentResolver.query(docUri, projection, null, null, null)?.use { c ->
            if (!c.moveToFirst()) return null
            val mime = c.getString(2)
            val isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR
            FsEntry(
                docId = c.getString(0),
                parentId = "root",
                name = c.getString(1) ?: "file",
                isDirectory = isDir,
                sizeBytes = if (c.isNull(3)) 0L else c.getLong(3),
                lastModified = if (c.isNull(4)) 0L else c.getLong(4),
                mimeType = if (isDir) null else (mime ?: "application/octet-stream"),
            )
        }
    }

    fun openPfd(record: SafRootRecord, docId: String): ParcelFileDescriptor? {
        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri(record), docId)
        return runCatching { context.contentResolver.openFileDescriptor(docUri, "r") }.getOrNull()
    }

    /** Hapus file/folder di dalam folder SAF. Dilaporkan per item. */
    fun deleteEntries(record: SafRootRecord, docIds: List<String>): DeleteResult {
        val deleted = mutableListOf<String>()
        val failed = mutableListOf<DeleteFailure>()
        val baseUri = treeUri(record)
        val treeDocId = runCatching { DocumentsContract.getTreeDocumentId(baseUri) }.getOrNull()
        for (docId in docIds) {
            if (docId == treeDocId) {
                failed += DeleteFailure(docId, "Folder utama tidak bisa dihapus.")
                continue
            }
            try {
                val docUri = DocumentsContract.buildDocumentUriUsingTree(baseUri, docId)
                if (DocumentsContract.deleteDocument(context.contentResolver, docUri)) {
                    deleted += docId
                } else {
                    failed += DeleteFailure(docId, "File tidak bisa dihapus.")
                }
            } catch (_: SecurityException) {
                failed += DeleteFailure(docId, "Folder SAF ini tidak memberi izin hapus (hanya-baca).")
            } catch (e: Exception) {
                failed += DeleteFailure(docId, e.message ?: "Gagal menghapus file.")
            }
        }
        return DeleteResult(deleted, failed)
    }
}
