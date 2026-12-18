package com.droidbridge.app

import android.app.Application
import android.content.Context
import com.droidbridge.core.media.MediaRepository
import com.droidbridge.core.media.SafRepository
import com.droidbridge.core.media.SettingsStore
import com.droidbridge.core.media.ThumbnailProvider
import com.droidbridge.core.server.CertificateManager
import com.droidbridge.core.server.DroidBridgeServer
import com.droidbridge.core.server.PairingStore

class AppGraph(context: Context) {
    private val appContext = context.applicationContext
    val settingsStore = SettingsStore(appContext)
    val mediaRepository = MediaRepository(appContext)
    val thumbnailProvider = ThumbnailProvider(appContext, mediaRepository)
    val safRepository = SafRepository(appContext)
    val pairingStore = PairingStore(appContext)
    val certificateManager = CertificateManager(appContext) { settingsStore.getOrCreateDeviceId() }
    val appVersion: String = runCatching {
        appContext.packageManager.getPackageInfo(appContext.packageName, 0).versionName
    }.getOrNull() ?: "0.1.0"
    val server = DroidBridgeServer(
        context = appContext,
        settingsStore = settingsStore,
        mediaRepository = mediaRepository,
        thumbnailProvider = thumbnailProvider,
        safRepository = safRepository,
        pairingStore = pairingStore,
        certificateManager = certificateManager,
        appVersion = appVersion,
    )
}

class DroidBridgeApplication : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = AppGraph(this)
    }
}

val Context.appGraph: AppGraph
    get() = (applicationContext as DroidBridgeApplication).graph
