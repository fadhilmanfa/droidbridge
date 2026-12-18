package com.droidbridge.core.transfer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RangeParserTest {
    @Test
    fun fullWhenNoHeader() {
        assertEquals(RangeResult.Full, RangeParser.parse(null, 1000))
        assertEquals(RangeResult.Full, RangeParser.parse("", 1000))
    }

    @Test
    fun parsesValidRanges() {
        assertEquals(RangeResult.Partial(0, 99, 100), RangeParser.parse("bytes=0-99", 1000))
        assertEquals(RangeResult.Partial(900, 999, 100), RangeParser.parse("bytes=900-", 1000))
        assertEquals(RangeResult.Partial(900, 999, 100), RangeParser.parse("bytes=-100", 1000))
        assertEquals(RangeResult.Partial(500, 999, 500), RangeParser.parse("bytes=500-5000", 1000))
    }

    @Test
    fun rejectsInvalidRanges() {
        assertEquals(RangeResult.Unsatisfiable, RangeParser.parse("bytes=1000-", 1000))
        assertEquals(RangeResult.Unsatisfiable, RangeParser.parse("bytes=abc-def", 1000))
        assertEquals(RangeResult.Unsatisfiable, RangeParser.parse("bytes=0-10, 20-30", 1000))
        assertEquals(RangeResult.Unsatisfiable, RangeParser.parse("items=0-5", 1000))
        assertEquals(RangeResult.Unsatisfiable, RangeParser.parse("bytes=10-5", 1000))
        assertEquals(RangeResult.Unsatisfiable, RangeParser.parse("bytes=0-10", 0))
    }

    @Test
    fun etagAndIfRange() {
        val etag = RangeParser.etag("1042", 4312000, 1797578100000)
        assertEquals("\"1042-4312000-1797578100000\"", etag)
        assertTrue(RangeParser.ifRangeMatches(null, etag))
        assertTrue(RangeParser.ifRangeMatches(etag, etag))
        assertFalse(RangeParser.ifRangeMatches("\"other\"", etag))
    }
}
