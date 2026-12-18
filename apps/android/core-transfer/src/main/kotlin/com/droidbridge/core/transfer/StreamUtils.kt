package com.droidbridge.core.transfer

import java.io.InputStream
import java.io.OutputStream

object StreamUtils {
    /**
     * Salin byte dari InputStream ke OutputStream secara efisien (buffer besar 256 KB).
     * Jika start > 0, byte awal dilewati. Jika length != null, hanya menyalin sejumlah itu.
     */
    fun copyRange(input: InputStream, output: OutputStream, start: Long, length: Long?, bufferSize: Int = 256 * 1024) {
        var toSkip = start
        while (toSkip > 0) {
            val skipped = input.skip(toSkip)
            if (skipped <= 0) {
                // InputStream.skip bisa mengembalikan 0; fallback baca manual.
                if (input.read() < 0) return
                toSkip -= 1
            } else {
                toSkip -= skipped
            }
        }
        val buffer = ByteArray(bufferSize)
        var remaining = length ?: Long.MAX_VALUE
        while (remaining > 0) {
            val want = minOf(buffer.size.toLong(), remaining).toInt()
            val read = input.read(buffer, 0, want)
            if (read < 0) break
            output.write(buffer, 0, read)
            remaining -= read
        }
        output.flush()
    }
}
