package com.opendex.phone.link

import android.content.Context
import android.os.Looper
import android.util.Log
import computer.iroh.Connection
import computer.iroh.Endpoint
import computer.iroh.EndpointAddr
import computer.iroh.EndpointBuilder
import computer.iroh.EndpointId
import computer.iroh.Incoming
import computer.iroh.IrohAndroid
import computer.iroh.IrohErrorKind
import computer.iroh.IrohException
import computer.iroh.KeyExchange
import computer.iroh.RelayMode
import computer.iroh.SecretKey
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull

/**
 * iroh's suspending calls as ordinary methods that wait: this phone's end of the wireless line, without any decision
 * in it. Everything fails with a [Wire.Problem]; iroh's own texts may hold addresses and stay in here.
 */
class IrohWire private constructor(private val endpoint: Endpoint) {
    private val closed = AtomicBoolean()
    private val peers = SupervisorJob()   // the connections that still say goodbye
    private val hearing = SupervisorJob()

    /** The PC has called. iroh has proven who [id] is; `wanted`: it asks this app to come. On a thread of iroh's. */
    fun interface Caller {
        fun on(id: ByteArray, wanted: Boolean)
    }

    /** Waits for the PC's calls without any traffic of its own. The connection goes no further than the names. */
    private fun hear(caller: Caller) {
        aside.launch(hearing) {
            while (true) {
                val incoming = try {
                    endpoint.acceptNext() ?: break
                } catch (closed: IllegalStateException) {
                    break
                }
                quietly { withTimeoutOrNull(CALL) { incoming.use { answer(it, caller) } } }
            }
        }
    }

    private suspend fun answer(incoming: Incoming, caller: Caller) {
        incoming.accept().use { accepting ->
            accepting.connect().use { connection ->
                val id = connection.remoteId().use { it.toBytes() }
                val wanted = connection.alpn().contentEquals(Wire.WANTED_ALPN.toByteArray())
                withTimeoutOrNull(FAREWELL) { connection.closed() }   // the PC hangs up; before that it would not know that it was heard
                quietly { connection.close(0, ByteArray(0)) }
                caller.on(id, wanted)
            }
        }
    }

    /** Waits at most [ms]. [id] is the PC's 32 bytes; an address is `ip:port`. */
    @Throws(Wire.Problem::class)
    @JvmOverloads
    fun connect(id: ByteArray, addresses: List<String>, ms: Int, patient: Boolean = false): Peer = waiting(ms) {
        EndpointId.fromBytes(id).use { pc ->
            EndpointAddr(pc, null, addresses).use { Peer(endpoint.connect(it, Wire.ALPN.toByteArray()), peers, patient) }
        }
    }

    /** Another network, or the same one with another address: the connections find their way anew. */
    fun networkChanged() {
        aside.launch { quietly { endpoint.networkChange() } }
    }

    /** Returns at once; the connections end first. */
    fun close() {
        if (!closed.compareAndSet(false, true)) return
        hearing.cancel()
        aside.launch {
            peers.children.toList().joinAll()
            quietly { withTimeoutOrNull(FAREWELL) { endpoint.shutdown() } }
            endpoint.destroy()             // `Endpoint.close` is this too, and would drop the last words
        }
    }

    /**
     * A connection whose PC iroh has proven to be the one that was asked for. A [patient] one carries adb: there late is
     * better than lost, and files want more on their way than pictures do.
     */
    class Peer internal constructor(private val connection: Connection, wire: Job, private val patient: Boolean) {
        private val life = SupervisorJob()
        private val goodbye = Job(wire)
        private val closed = AtomicBoolean()
        private val streams = CopyOnWriteArrayList<Bi>()

        init {
            connection.setReceiveWindow(if (patient) WIDE_WINDOW else WINDOW)
        }

        /** The PC notices the stream only with the first bytes that are written to it. */
        @Throws(Wire.Problem::class)
        fun open(): Bi = waiting(OPEN_MS, life) { Bi(connection.openBi(), life, if (patient) PATIENT_WRITE_MS else WRITE_MS) }.also(streams::add)

        /** Never waits. A packet that does not fit now is dropped: the next one says it all again. */
        fun send(packet: ByteArray, length: Int) {
            try {
                val fits = connection.datagramSendBufferSpace() >= length.toULong()
                if (fits) connection.sendDatagram(packet.copyOf(length))
            } catch (dropped: IrohException) {
                dropped.destroy()          // the reader of the control stream notices that the line is gone
            } catch (gone: IllegalStateException) {
                Log.i(TAG, "a packet after the end")
            }
        }

        /** The next packet that the PC has sent on the chance that it arrives. */
        @Throws(Wire.Problem::class)
        fun receive(): ByteArray = waiting(0, life) { connection.readDatagram() }

        /** Returns at once. What has been written still arrives, or half a second passes. */
        fun close() {
            if (!closed.compareAndSet(false, true)) return
            life.cancel()
            aside.launch {
                withTimeoutOrNull(FAREWELL) { streams.forEach { it.farewell() } }
                quietly { connection.close(0, ByteArray(0)) }
                streams.forEach(Bi::destroy)
                connection.destroy()
                goodbye.complete()
            }
        }
    }

    /** One stream in both directions. Reading and writing may happen on two threads. */
    class Bi internal constructor(stream: computer.iroh.BiStream, peer: Job, private val writeMs: Int) {
        private val life = Job(peer)
        private val recv = stream.recv()
        private val send = stream.send().also { stream.destroy() }

        /** The next bytes, at most [most]; none at the end of the stream. With 0 as [ms] for as long as it takes. */
        @Throws(Wire.Problem::class)
        fun read(most: Int, ms: Int): ByteArray = waiting(ms, life) { recv.read(most.toUInt()) }

        @Throws(Wire.Problem::class)
        fun write(bytes: ByteArray) = waiting(writeMs, life) { send.writeAll(bytes) }

        /** Returns at once, and whoever still reads gets a [Wire.Problem]. */
        fun close() {
            if (life.isCancelled) return
            life.cancel()
            aside.launch { quietly { send.finish() } }
        }

        /** Until the PC has everything that was written. */
        internal suspend fun farewell() = quietly {
            quietly { send.finish() }      // or it is finished already
            send.stopped()
        }

        internal fun destroy() {
            recv.destroy()
            send.destroy()
        }
    }

    companion object {
        private const val TAG = "OpenDeXIroh"
        private const val OPEN_MS = 1_000
        private const val WRITE_MS = 1_000
        private const val PATIENT_WRITE_MS = 15_000
        /** Bytes that may be on their way to the phone: some frames. With more, a slow network would show the past. */
        private const val WINDOW = 196_608UL
        private const val WIDE_WINDOW = 2_097_152UL
        private val FAREWELL = 500.milliseconds
        private val CALL = 3_000.milliseconds
        private val aside = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private var installed = false

        /** [secret] is this phone's identity, 32 bytes; [caller] hears the PC's calls. Loads the library when it is the first call. */
        @JvmStatic
        @JvmOverloads
        @Throws(Wire.Problem::class)
        fun bind(app: Context, secret: ByteArray, caller: Caller? = null): IrohWire = waiting(0) {
            install(app)
            // One that the PC knows: it knocks there first, because its firewall lets only answers in.
            for (port in Wire.PHONE_UDP_PORTS) {
                try {
                    return@waiting bindTo("0.0.0.0:$port", secret, caller)
                } catch (taken: IrohException) {   // by this app's last line, or by its other edition
                    taken.destroy()
                }
            }
            bindTo(null, secret, caller)
        }

        private suspend fun bindTo(address: String?, secret: ByteArray, caller: Caller?): IrohWire =
            EndpointBuilder().use { builder ->
                builder.applyMinimal()
                RelayMode.disabled().use(builder::relayMode)
                // iroh would otherwise be content with a key exchange that a quantum computer breaks later.
                builder.keyExchange(KeyExchange.REQUIRE_POST_QUANTUM)
                builder.secretKey(secret)
                if (address != null) builder.bindAddr(address)
                if (caller != null) builder.alpns(listOf(Wire.ALPN.toByteArray(), Wire.WANTED_ALPN.toByteArray()))
                IrohWire(builder.bind()).also { if (caller != null) it.hear(caller) }
            }

        /** The 32 bytes by which the PC knows whoever holds [secret]. */
        @JvmStatic
        @Throws(Wire.Problem::class)
        fun idOf(app: Context, secret: ByteArray): ByteArray = waiting(0) {
            install(app)
            SecretKey.fromBytes(secret).use { key -> key.public().use { it.toBytes() } }
        }

        @Synchronized
        private fun install(app: Context) {
            if (installed) return
            IrohAndroid.installAndroidContext(app)
            IrohThreads.stayAttached()
            installed = true
        }

        /** [ms] 0 waits as long as [life] lasts. */
        private fun <T> waiting(ms: Int, life: Job? = null, work: suspend () -> T): T {
            check(!Looper.getMainLooper().isCurrentThread) { "this waits for the network" }
            try {
                return runBlocking(life ?: Job()) { if (ms == 0) work() else withTimeout(ms.toLong()) { work() } }
            } catch (failed: IrohException) {
                throw failed.use { Wire.Problem(codeOf(it.kind())) }
            } catch (late: TimeoutCancellationException) {
                throw Wire.Problem("timeout")
            } catch (closed: CancellationException) {
                throw Wire.Problem("lost")
            } catch (destroyed: IllegalStateException) {   // closed between two calls
                throw Wire.Problem("lost")
            } catch (stopped: InterruptedException) {
                Thread.currentThread().interrupt()
                throw Wire.Problem("lost")
            }
        }

        private fun codeOf(kind: IrohErrorKind): String = when (kind) {
            IrohErrorKind.CONNECT, IrohErrorKind.TIMEOUT -> "timeout"
            IrohErrorKind.BIND -> "no_network"
            IrohErrorKind.INVALID_INPUT, IrohErrorKind.KEY_PARSING -> "bad_message"
            else -> "lost"
        }

        /** For an end that has nobody to tell. */
        private suspend fun quietly(work: suspend () -> Unit) {
            try {
                work()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (alreadyOver: IrohException) {
                alreadyOver.destroy()
            } catch (destroyed: IllegalStateException) {
                Log.i(TAG, "closed twice")
            }
        }
    }
}
