package com.vernu.sms.helpers

import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Test

class BatteryRecheckTest {
    private val waits = mutableListOf<Long>()
    private var late = 0

    // The values are read in order, and the last one repeats
    private fun run(vararg values: Boolean?) = runBlocking {
        waits.clear()
        late = 0
        var reads = 0
        BatteryRecheck.run({ values[minOf(reads++, values.lastIndex)] }, { late++ }, { waits += it })
    }

    private fun check(waited: List<Long>, lateCalls: Int) {
        assertEquals(waited, waits)
        assertEquals(lateCalls, late)
    }

    @Test
    fun itReadsAgainAfter300Ms1sAnd3s() {
        assertEquals(listOf(300L, 1_000L, 3_000L), BatteryRecheck.WAITS_MS.runningReduce { sum, ms -> sum + ms })
        run(false)
        check(BatteryRecheck.WAITS_MS, 0)
    }

    @Test
    fun itStopsOnceTheSettingIsUnrestricted() {
        run(false, true)
        check(listOf(300L), 1)
        run(false, false, true)
        check(listOf(300L, 700L), 1)
        run(false, null, false, true)
        check(listOf(300L, 700L, 2_000L), 1)
    }

    @Test
    fun itDoesNothingWhenTheFirstReadIsNotRestricted() {
        for (first in listOf(true, null)) {
            run(first, true)
            check(emptyList(), 0)
        }
    }

    @Test
    fun aPauseStopsIt() = runBlocking {
        var reads = 0
        val job = launch { BatteryRecheck.run({ reads++ > 0 }, { late++ }, { awaitCancellation() }) }
        yield()
        job.cancel()
        job.join()
        assertEquals(1, reads)
        assertEquals(0, late)
    }
}
