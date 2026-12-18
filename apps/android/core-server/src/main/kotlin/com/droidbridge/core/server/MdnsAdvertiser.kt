package com.droidbridge.core.server

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.util.Log
import com.droidbridge.core.protocol.MDNS_SERVICE_TYPE
import com.droidbridge.core.protocol.PROTOCOL_VERSION

/** Mengiklankan server lewat mDNS (_droidbridge._tcp) untuk fallback Wi-Fi. */
class MdnsAdvertiser(private val context: Context) {
    private var nsdManager: NsdManager? = null
    private var registrationListener: NsdManager.RegistrationListener? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var registered = false

    fun start(serviceName: String, port: Int, deviceId: String, deviceName: String) {
        stop()
        try {
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            multicastLock = wifi?.createMulticastLock("droidbridge-mdns")?.apply {
                setReferenceCounted(false)
                runCatching { acquire() }
            }
            val manager = context.applicationContext.getSystemService(Context.NSD_SERVICE) as NsdManager
            val info = NsdServiceInfo().apply {
                this.serviceName = "DroidBridge ${serviceName.take(30)}"
                this.serviceType = MDNS_SERVICE_TYPE
                this.port = port
                runCatching { setAttribute("proto", PROTOCOL_VERSION.toString()) }
                runCatching { setAttribute("id", deviceId) }
                runCatching { setAttribute("name", deviceName.take(60)) }
            }
            val listener = object : NsdManager.RegistrationListener {
                override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {
                    registered = true
                    Log.i(TAG, "mDNS terdaftar: ${serviceInfo.serviceName}")
                }

                override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                    registered = false
                    Log.w(TAG, "mDNS gagal terdaftar: $errorCode")
                }

                override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {
                    registered = false
                }

                override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = Unit
            }
            registrationListener = listener
            nsdManager = manager
            manager.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (t: Throwable) {
            Log.w(TAG, "mDNS tidak tersedia", t)
        }
    }

    fun stop() {
        val manager = nsdManager
        val listener = registrationListener
        if (manager != null && listener != null) {
            runCatching { manager.unregisterService(listener) }
        }
        nsdManager = null
        registrationListener = null
        registered = false
        runCatching { multicastLock?.release() }
        multicastLock = null
    }

    companion object {
        private const val TAG = "DroidBridgeMdns"
    }
}
