package com.droidbridge.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.droidbridge.core.protocol.FsRoot
import com.droidbridge.core.server.PairedClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { DroidBridgeTheme { DroidBridgeApp() } }
    }
}

private val DbColors = darkColorScheme(
    primary = Color(0xFF818CF8),
    onPrimary = Color.White,
    primaryContainer = Color(0xFF312E81),
    onPrimaryContainer = Color(0xFFE0E7FF),
    secondary = Color(0xFF38BDF8),
    onSecondary = Color(0xFF082F49),
    background = Color(0xFF080C16),
    onBackground = Color(0xFFE2E8F0),
    surface = Color(0xFF0F1626),
    onSurface = Color(0xFFE2E8F0),
    surfaceVariant = Color(0xFF172033),
    onSurfaceVariant = Color(0xFF94A3B8),
    outline = Color(0xFF334155),
    error = Color(0xFFFB7185),
)

@Composable
private fun DroidBridgeTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = DbColors, content = content)
}

private fun requiredPermissions(): Array<String> {
    val list = mutableListOf<String>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        list += Manifest.permission.READ_MEDIA_IMAGES
        list += Manifest.permission.READ_MEDIA_VIDEO
        list += Manifest.permission.READ_MEDIA_AUDIO
        list += Manifest.permission.POST_NOTIFICATIONS
    } else {
        list += Manifest.permission.READ_EXTERNAL_STORAGE
    }
    return list.toTypedArray()
}

private fun hasPermissions(context: Context): Boolean =
    requiredPermissions().all { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }

@Composable
private fun DroidBridgeApp() {
    val context = LocalContext.current
    val graph = remember { context.appGraph }
    val scope = rememberCoroutineScope()

    val serverState by graph.server.state.collectAsState()
    val pairingUi by graph.pairingStore.uiState.collectAsState()

    var tab by remember { mutableIntStateOf(0) }
    var deviceId by remember { mutableStateOf("") }
    var deviceName by remember { mutableStateOf("") }
    var deviceNameDraft by remember { mutableStateOf("") }
    var clients by remember { mutableStateOf<List<PairedClient>>(emptyList()) }
    var safRoots by remember { mutableStateOf<List<FsRoot>>(emptyList()) }
    var refreshTick by remember { mutableIntStateOf(0) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var permissionsOk by remember { mutableStateOf(hasPermissions(context)) }
    var message by remember { mutableStateOf<String?>(null) }

    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        permissionsOk = hasPermissions(context)
        refreshTick++
    }
    val folderPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri: Uri? ->
        if (uri != null) {
            scope.launch {
                runCatching { graph.safRepository.addRoot(uri) }
                    .onSuccess { refreshTick++; message = "Folder berhasil dibagikan." }
                    .onFailure { message = "Gagal menambahkan folder: ${it.message}" }
            }
        }
    }

    LaunchedEffect(refreshTick, serverState.running) {
        deviceId = graph.settingsStore.getOrCreateDeviceId()
        deviceName = graph.settingsStore.getDeviceName()
        if (deviceNameDraft.isBlank() || refreshTick == 0) deviceNameDraft = deviceName
        clients = graph.pairingStore.listClients()
        safRoots = graph.safRepository.listRoots()
        permissionsOk = hasPermissions(context)
    }

    LaunchedEffect(Unit) {
        // Lanjutkan server bila sebelumnya diaktifkan & Activity berada di foreground.
        val enabled = runCatching { graph.settingsStore.isServerEnabled() }.getOrDefault(false)
        if (enabled && !graph.server.state.value.running) ServerService.start(context)
        while (true) {
            delay(1000)
            now = System.currentTimeMillis()
            if (graph.pairingStore.uiState.value.code != null) {
                graph.pairingStore.currentUiState(now)
            }
        }
    }

    val remainingSeconds = ((pairingUi.expiresAtMs - now) / 1000).coerceAtLeast(0).toInt()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState())
            .statusBarsPadding()
            .padding(horizontal = 18.dp, vertical = 16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(42.dp)
                    .background(Color(0xFF6366F1), RoundedCornerShape(14.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Default.Lock, contentDescription = null, tint = Color.White)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("DroidBridge", fontSize = 21.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
                Text("Transfer Android ke PC lewat USB / Wi-Fi", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            StatusPill(online = serverState.running, label = if (serverState.running) "Aktif" else "Mati")
        }

        Spacer(Modifier.height(16.dp))

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            TabButton("Beranda", Icons.Default.Home, tab == 0, Modifier.weight(1f)) { tab = 0 }
            TabButton("Folder", Icons.Default.List, tab == 1, Modifier.weight(1f)) { tab = 1 }
            TabButton("Perangkat", Icons.Default.Lock, tab == 2, Modifier.weight(1f)) { tab = 2 }
            TabButton("Setelan", Icons.Default.Settings, tab == 3, Modifier.weight(1f)) { tab = 3 }
        }

        Spacer(Modifier.height(16.dp))

        if (!permissionsOk) {
            AppCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFFBBF24))
                    Spacer(Modifier.width(10.dp))
                    Text("Izin diperlukan", fontWeight = FontWeight.SemiBold, color = Color.White)
                }
                Spacer(Modifier.height(6.dp))
                Text(
                    "Berikan izin akses foto/video/audio dan notifikasi agar server serta galeri bisa berjalan.",
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(10.dp))
                Button(
                    onClick = { permissionLauncher.launch(requiredPermissions()) },
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
                ) { Text("Izinkan akses") }
            }
            Spacer(Modifier.height(12.dp))
        }

        when (tab) {
            0 -> HomeTab(
                context = context,
                graph = graph,
                serverState = serverState,
                pairingCode = pairingUi.code,
                remainingSeconds = remainingSeconds,
                attemptsLeft = pairingUi.attemptsLeft,
                clients = clients,
                permissionsOk = permissionsOk,
                onRequestPermissions = { permissionLauncher.launch(requiredPermissions()) },
                onStartServer = {
                    if (!permissionsOk) permissionLauncher.launch(requiredPermissions())
                    ServerService.start(context)
                },
                onStopServer = {
                    scope.launch {
                        graph.server.stop()
                        runCatching { graph.settingsStore.setServerEnabled(false) }
                        ServerService.stop(context)
                    }
                },
                onNewPairing = { graph.pairingStore.generatePairingCode() },
            )
            1 -> FolderTab(
                graph = graph,
                roots = safRoots,
                onAdd = { folderPicker.launch(null) },
                onRemove = { root ->
                    scope.launch {
                        graph.safRepository.removeRoot(root.rootId)
                        refreshTick++
                    }
                },
            )
            2 -> DevicesTab(
                clients = clients,
                onRefresh = { refreshTick++ },
                onRevoke = { client ->
                    graph.pairingStore.revoke(client.clientId)
                    refreshTick++
                },
            )
            else -> SettingsTab(
                graph = graph,
                deviceId = deviceId,
                deviceNameDraft = deviceNameDraft,
                onNameChange = { deviceNameDraft = it },
                onSaveName = {
                    scope.launch {
                        graph.settingsStore.setDeviceName(deviceNameDraft)
                        deviceName = graph.settingsStore.getDeviceName()
                        message = "Nama perangkat disimpan."
                        refreshTick++
                    }
                },
                onOpenBatterySettings = {
                    runCatching { context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
                },
            )
        }

        message?.let { text ->
            Spacer(Modifier.height(10.dp))
            Text(text, fontSize = 12.sp, color = Color(0xFFA5B4FC), textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun StatusPill(online: Boolean, label: String) {
    val bg = if (online) Color(0xFF10B981).copy(alpha = 0.16f) else Color(0xFFF59E0B).copy(alpha = 0.14f)
    val fg = if (online) Color(0xFF6EE7B7) else Color(0xFFFCD34D)
    Box(
        modifier = Modifier
            .background(bg, RoundedCornerShape(50))
            .padding(horizontal = 12.dp, vertical = 6.dp),
    ) {
        Text(label, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = fg)
    }
}

@Composable
private fun TabButton(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, active: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    if (active) {
        Button(
            onClick = onClick,
            modifier = modifier,
            contentPadding = PaddingValues(horizontal = 4.dp, vertical = 8.dp),
            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF4F46E5), contentColor = Color.White),
        ) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(4.dp))
            Text(label, fontSize = 11.sp, maxLines = 1)
        }
    } else {
        OutlinedButton(
            onClick = onClick,
            modifier = modifier,
            contentPadding = PaddingValues(horizontal = 4.dp, vertical = 8.dp),
        ) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(4.dp))
            Text(label, fontSize = 11.sp, maxLines = 1)
        }
    }
}

@Composable
private fun AppCard(content: @Composable () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Column(Modifier.padding(16.dp)) { content() }
    }
}

@Composable
private fun HomeTab(
    context: Context,
    graph: AppGraph,
    serverState: com.droidbridge.core.server.ServerState,
    pairingCode: String?,
    remainingSeconds: Int,
    attemptsLeft: Int,
    clients: List<PairedClient>,
    permissionsOk: Boolean,
    onRequestPermissions: () -> Unit,
    onStartServer: () -> Unit,
    onStopServer: () -> Unit,
    onNewPairing: () -> Unit,
) {
    AppCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.CheckCircle, contentDescription = null, tint = if (serverState.running) Color(0xFF34D399) else Color(0xFF64748B))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(if (serverState.running) "Server lokal aktif" else "Server lokal mati", fontWeight = FontWeight.SemiBold, color = Color.White)
                Text(
                    if (serverState.running) "Siap dihubungkan lewat USB atau Wi-Fi" else "Nyalakan untuk mulai menerima koneksi desktop",
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        serverState.error?.let {
            Spacer(Modifier.height(8.dp))
            Text(it, fontSize = 12.sp, color = MaterialTheme.colorScheme.error)
        }
        if (serverState.running) {
            Spacer(Modifier.height(12.dp))
            InfoLine("Port server", serverState.port?.toString() ?: "—")
            InfoLine("IP Wi-Fi", serverState.ipAddress ?: "Tidak terdeteksi")
            InfoLine("Mode USB", "Aktif via ADB port-forward (otomatis)")
        }
        Spacer(Modifier.height(14.dp))
        if (serverState.running) {
            OutlinedButton(onClick = onStopServer, modifier = Modifier.fillMaxWidth()) { Text("Hentikan server") }
        } else {
            Button(onClick = onStartServer, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Default.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("Nyalakan Koneksi Desktop Aktif")
            }
        }
    }

    Spacer(Modifier.height(12.dp))

    AppCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.Lock, contentDescription = null, tint = Color(0xFFA5B4FC))
            Spacer(Modifier.width(8.dp))
            Text("Pairing desktop", fontWeight = FontWeight.SemiBold, color = Color.White)
        }
        Spacer(Modifier.height(8.dp))
        if (!serverState.running) {
            Text("Nyalakan server terlebih dahulu, lalu tekan Pairing Baru.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else if (pairingCode != null && remainingSeconds > 0) {
            Text("Masukkan kode ini di aplikasi desktop:", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(10.dp))
            Text(
                pairingCode.chunked(3).joinToString(" "),
                fontSize = 40.sp,
                fontWeight = FontWeight.Bold,
                fontFamily = FontFamily.Monospace,
                color = Color.White,
                modifier = Modifier.fillMaxWidth(),
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(6.dp))
            Text(
                "Berlaku $remainingSeconds detik · sisa percobaan $attemptsLeft",
                fontSize = 12.sp,
                color = Color(0xFFA5B4FC),
                modifier = Modifier.fillMaxWidth(),
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(12.dp))
            OutlinedButton(onClick = onNewPairing, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("Buat kode baru")
            }
        } else {
            Text("Belum ada kode pairing aktif.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(12.dp))
            Button(onClick = onNewPairing, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("Pairing Baru")
            }
        }
        Spacer(Modifier.height(12.dp))
        Text(
            "Desktop terpasang: ${clients.size} perangkat",
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }

    Spacer(Modifier.height(12.dp))

    AppCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.Info, contentDescription = null, tint = Color(0xFF7DD3FC))
            Spacer(Modifier.width(8.dp))
            Text("Supaya transfer USB maksimal", fontWeight = FontWeight.SemiBold, color = Color.White)
        }
        Spacer(Modifier.height(8.dp))
        Text(
            "1. Colok kabel data USB (bukan kabel charging saja).\n" +
                "2. Aktifkan Opsi Developer → USB Debugging satu kali, lalu setujui prompt \"Izinkan USB debugging\" di HP.\n" +
                "3. Jalankan server ini, lalu pairing dari desktop — perangkat akan muncul sebagai \"USB\".\n" +
                "4. Untuk kecepatan >100 MB/s gunakan kabel & port USB 3.x; USB 2.0 mentok sekitar 35–40 MB/s.\n" +
                "Tanpa kabel: desktop dan HP bisa terhubung lewat Wi-Fi yang sama (lebih lambat).",
            fontSize = 13.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            lineHeight = 19.sp,
        )
        if (!deviceIsAllowedForUsbHint()) {
            // tidak ada aksi; hanya penanda kompilasi
        }
    }
}

private fun deviceIsAllowedForUsbHint(): Boolean = true

@Composable
private fun InfoLine(label: String, value: String) {
    Row(modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = Color(0xFFE2E8F0))
    }
}

@Composable
private fun FolderTab(graph: AppGraph, roots: List<FsRoot>, onAdd: () -> Unit, onRemove: (FsRoot) -> Unit) {
    AppCard {
        Text("Folder dibagikan (SAF)", fontWeight = FontWeight.SemiBold, color = Color.White)
        Spacer(Modifier.height(4.dp))
        Text(
            "Tambahkan folder dari penyimpanan HP agar bisa dijelajahi dan diunduh dari desktop. Folder media umum (DCIM, Pictures, Movies, Download) sudah otomatis tersedia di Galeri.",
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            lineHeight = 18.sp,
        )
        Spacer(Modifier.height(12.dp))
        Button(onClick = onAdd, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text("Tambah folder")
        }
    }
    Spacer(Modifier.height(12.dp))
    if (roots.isEmpty()) {
        AppCard {
            Text("Belum ada folder tambahan.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    } else {
        roots.forEach { root ->
            AppCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.List, contentDescription = null, tint = Color(0xFFFCD34D))
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(root.name, fontWeight = FontWeight.Medium, color = Color.White)
                        Text("Folder SAF · dapat diakses desktop", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    OutlinedButton(onClick = { onRemove(root) }) { Text("Hapus", fontSize = 11.sp) }
                }
            }
            Spacer(Modifier.height(8.dp))
        }
    }
    AppCard {
        Text("Root media virtual", fontWeight = FontWeight.SemiBold, color = Color.White)
        Spacer(Modifier.height(6.dp))
        Text("DCIM · Pictures · Movies · Download — tersedia otomatis dari MediaStore untuk Galeri dan File.", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun DevicesTab(clients: List<PairedClient>, onRefresh: () -> Unit, onRevoke: (PairedClient) -> Unit) {
    AppCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Perangkat terpasang", fontWeight = FontWeight.SemiBold, color = Color.White, modifier = Modifier.weight(1f))
            OutlinedButton(onClick = onRefresh) {
                Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
            }
        }
        Spacer(Modifier.height(6.dp))
        if (clients.isEmpty()) {
            Text("Belum ada desktop yang dipasangkan.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            clients.forEach { client ->
                Row(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(client.clientName, fontWeight = FontWeight.Medium, color = Color.White)
                        Text("Client ID: ${client.clientId.take(8)}…", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    OutlinedButton(onClick = { onRevoke(client) }) { Text("Cabut", fontSize = 11.sp) }
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Text("Mencabut perangkat akan membatalkan token; desktop harus pairing ulang.", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun SettingsTab(
    graph: AppGraph,
    deviceId: String,
    deviceNameDraft: String,
    onNameChange: (String) -> Unit,
    onSaveName: () -> Unit,
    onOpenBatterySettings: () -> Unit,
) {
    AppCard {
        Text("Nama perangkat", fontWeight = FontWeight.SemiBold, color = Color.White)
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = deviceNameDraft,
            onValueChange = onNameChange,
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Nama yang tampil di desktop") },
        )
        Spacer(Modifier.height(10.dp))
        Button(onClick = onSaveName, modifier = Modifier.fillMaxWidth()) { Text("Simpan nama") }
    }
    Spacer(Modifier.height(12.dp))
    AppCard {
        Text("Optimasi baterai", fontWeight = FontWeight.SemiBold, color = Color.White)
        Spacer(Modifier.height(6.dp))
        Text(
            "Beberapa merek HP (Xiaomi, OPPO, vivo) mematikan server di background. Kecualikan DroidBridge dari optimasi baterai agar transfer panjang tidak terputus.",
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            lineHeight = 18.sp,
        )
        Spacer(Modifier.height(10.dp))
        OutlinedButton(onClick = onOpenBatterySettings, modifier = Modifier.fillMaxWidth()) { Text("Buka pengaturan baterai") }
    }
    Spacer(Modifier.height(12.dp))
    AppCard {
        Text("Tentang", fontWeight = FontWeight.SemiBold, color = Color.White)
        Spacer(Modifier.height(8.dp))
        InfoLine("Versi aplikasi", graph.appVersion)
        InfoLine("Protokol", "v1")
        InfoLine("ID perangkat", deviceId)
        Spacer(Modifier.height(6.dp))
        Text("Tidak ada data yang dikirim ke internet. Semua transfer hanya lewat USB atau jaringan lokal yang kamu pasangkan.", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
