package com.droidbridge.core.media

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.util.Log
import android.util.Size
import com.droidbridge.core.protocol.MediaItem
import com.droidbridge.core.protocol.MediaKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

data class ThumbnailResult(val bytes: ByteArray, val contentType: String)

/** Membuat thumbnail di perangkat (di-cache oleh desktop). */
class ThumbnailProvider(
    private val context: Context,
    private val mediaRepository: MediaRepository,
) {
    private companion object {
        const val TAG = "ThumbnailProvider"
    }

    suspend fun load(item: MediaItem, requestedSize: Int): ThumbnailResult? = withContext(Dispatchers.IO) {
        val size = requestedSize.coerceIn(64, 512)
        if (item.kind == MediaKind.AUDIO) return@withContext null
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    compress(context.contentResolver.loadThumbnail(mediaRepository.uriFor(item), Size(size, size), null))
                } catch (e: Exception) {
                    Log.w(TAG, "loadThumbnail gagal untuk ${item.id}, mencoba fallback", e)
                    loadLegacy(item, size)
                }
            } else {
                loadLegacy(item, size)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Thumbnail ${item.id} gagal", e)
            null
        }
    }

    private fun compress(bitmap: Bitmap): ThumbnailResult {
        val out = ByteArrayOutputStream()
        val useWebp = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
        val format = if (useWebp) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.JPEG
        bitmap.compress(format, 82, out)
        if (!bitmap.isRecycled) bitmap.recycle()
        return ThumbnailResult(out.toByteArray(), if (useWebp) "image/webp" else "image/jpeg")
    }

    @Suppress("DEPRECATION")
    private fun loadLegacy(item: MediaItem, size: Int): ThumbnailResult? {
        if (item.kind == MediaKind.IMAGE) {
            context.contentResolver.openInputStream(mediaRepository.uriFor(item))?.use { input ->
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeStream(input, null, bounds)
                input.close()
                val sample = maxOf(1, minOf(bounds.outWidth, bounds.outHeight) / (size * 2))
                val opts = BitmapFactory.Options().apply { inSampleSize = sample.coerceAtLeast(1) }
                val decoded = context.contentResolver.openInputStream(mediaRepository.uriFor(item))?.use { stream ->
                    BitmapFactory.decodeStream(stream, null, opts)
                } ?: return null
                val scaled = Bitmap.createScaledBitmap(decoded, size, size, true)
                return compress(scaled)
            }
        }
        return null
    }
}
