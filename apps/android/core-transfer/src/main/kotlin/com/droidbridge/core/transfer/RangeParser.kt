package com.droidbridge.core.transfer

/** Hasil parsing header Range untuk satu range byte (single-range). */
sealed interface RangeResult {
    /** Tidak ada header Range → kirim 200 penuh. */
    data object Full : RangeResult

    /** Range valid → kirim 206 Partial Content. */
    data class Partial(val start: Long, val endInclusive: Long, val length: Long) : RangeResult

    /** Range tidak valid / tidak bisa dipenuhi → kirim 416. */
    data object Unsatisfiable : RangeResult
}

object RangeParser {
    fun parse(header: String?, size: Long): RangeResult {
        if (header.isNullOrBlank()) return RangeResult.Full
        if (size <= 0) return RangeResult.Unsatisfiable
        val trimmed = header.trim()
        if (!trimmed.startsWith("bytes=")) return RangeResult.Unsatisfiable
        val spec = trimmed.removePrefix("bytes=").trim()
        if (spec.contains(',')) return RangeResult.Unsatisfiable // hanya single-range di MVP
        val dash = spec.indexOf('-')
        if (dash < 0) return RangeResult.Unsatisfiable
        val startRaw = spec.substring(0, dash).trim()
        val endRaw = spec.substring(dash + 1).trim()
        if (startRaw.isEmpty() && endRaw.isEmpty()) return RangeResult.Unsatisfiable

        if (startRaw.isEmpty()) {
            val suffix = endRaw.toLongOrNull() ?: return RangeResult.Unsatisfiable
            if (suffix <= 0) return RangeResult.Unsatisfiable
            val start = maxOf(0L, size - suffix)
            val end = size - 1
            return RangeResult.Partial(start, end, end - start + 1)
        }

        val start = startRaw.toLongOrNull() ?: return RangeResult.Unsatisfiable
        if (start < 0 || start >= size) return RangeResult.Unsatisfiable
        val end = if (endRaw.isEmpty()) size - 1 else (endRaw.toLongOrNull() ?: return RangeResult.Unsatisfiable)
        if (end < start) return RangeResult.Unsatisfiable
        val clampedEnd = minOf(end, size - 1)
        return RangeResult.Partial(start, clampedEnd, clampedEnd - start + 1)
    }

    /** ETag kontrak v1: "<id>-<size>-<dateModified>" (dengan tanda kutip). */
    fun etag(id: String, sizeBytes: Long, dateModified: Long): String = "\"$id-$sizeBytes-$dateModified\""

    /** If-Range cocok? Jika header tidak ada dianggap cocok. */
    fun ifRangeMatches(ifRange: String?, etag: String): Boolean {
        if (ifRange.isNullOrBlank()) return true
        return ifRange.trim() == etag.trim()
    }
}
