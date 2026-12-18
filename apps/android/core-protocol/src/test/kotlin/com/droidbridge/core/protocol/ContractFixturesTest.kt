package com.droidbridge.core.protocol

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ContractFixturesTest {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private fun fixture(name: String): String {
        val dir = System.getProperty("droidbridge.fixturesDir") ?: error("fixturesDir belum diatur")
        val file = File(dir, name)
        assertTrue("Fixture tidak ditemukan: ${file.absolutePath}", file.exists())
        return file.readText()
    }

    @Test
    fun pairRequestAndResponseRoundTrip() {
        val req = json.decodeFromString<PairRequest>(fixture("pair-request.json"))
        assertEquals("482913", req.code)
        assertEquals(req, json.decodeFromString<PairRequest>(json.encodeToString(req)))

        val res = json.decodeFromString<PairResponse>(fixture("pair-response.json"))
        val info = json.decodeFromString<DeviceInfo>(fixture("device-info.json"))
        assertEquals(info, res.device)
        assertEquals(1, res.device.protocolVersion)
    }

    @Test
    fun handshakeValid() {
        val hs = json.decodeFromString<HandshakeResponse>(fixture("handshake.json"))
        assertEquals("a3f8c1d2-4b5e-4f6a-9c7d-8e9f0a1b2c3d", hs.deviceId)
        assertEquals(1, hs.protocolVersion)
    }

    @Test
    fun mediaPageValidAndEmptyPage() {
        val page = json.decodeFromString<MediaPage>(fixture("media-page.json"))
        assertEquals(listOf(MediaKind.IMAGE, MediaKind.VIDEO, MediaKind.AUDIO), page.items.map { it.kind })
        assertNull(page.items[0].durationMs)
        assertEquals(15400L, page.items[1].durationMs)
        assertTrue(page.nextCursor != null)

        val empty = json.decodeFromString<MediaPage>(fixture("media-page-empty.json"))
        assertTrue(empty.items.isEmpty())
        assertNull(empty.nextCursor)
    }

    @Test
    fun fsAndErrorResponsesValid() {
        val roots = json.decodeFromString<FsRootsResponse>(fixture("fs-roots.json"))
        assertTrue(roots.roots.any { it.kind == FsRootKind.SAF })
        val entries = json.decodeFromString<FsEntriesResponse>(fixture("fs-entries.json"))
        assertTrue(entries.entries.any { it.isDirectory })
        val error = json.decodeFromString<ErrorResponse>(fixture("error-response.json"))
        assertEquals("INVALID_CODE", error.error.code)
    }
}
