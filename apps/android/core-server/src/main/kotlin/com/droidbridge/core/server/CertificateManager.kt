package com.droidbridge.core.server

import android.content.Context
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.asn1.x509.BasicConstraints
import org.bouncycastle.asn1.x509.ExtendedKeyUsage
import org.bouncycastle.asn1.x509.Extension
import org.bouncycastle.asn1.x509.KeyPurposeId
import org.bouncycastle.asn1.x509.KeyUsage
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.jce.provider.BouncyCastleProvider
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import java.io.File
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import java.util.Date

data class TlsIdentity(
    val keyStore: KeyStore,
    val keyAlias: String,
    val keyPassword: CharArray,
    val storePassword: CharArray,
    val certificate: X509Certificate,
    val certPem: String,
    val fingerprintSha256: String,
)

/** Membuat & memuat sertifikat TLS self-signed (ECDSA P-256) yang dipakai server lokal. */
class CertificateManager(private val context: Context, private val deviceIdProvider: suspend () -> String) {
    private val dir = File(context.filesDir, "tls")
    private val certFile = File(dir, "cert.pem")
    private val keyFile = File(dir, "key.pem")

    /**
     * Pakai instance BouncyCastle bawaan app secara langsung. Android punya provider "BC" sendiri
     * yang sudah dipangkas (tanpa EC KeyPairGenerator), jadi lookup lewat nama "BC" bisa gagal.
     */
    private val bc = BouncyCastleProvider()

    suspend fun loadOrCreate(): TlsIdentity {
        dir.mkdirs()
        val loaded = runCatching { loadExisting() }
            .onFailure { if (certFile.exists()) android.util.Log.w("CertificateManager", "Sertifikat lama tidak terbaca, membuat baru", it) }
            .getOrNull()
        // Sertifikat harus tetap sama antar-restart: desktop mem-pin sidiknya.
        return loaded ?: generateAndSave()
    }

    private fun loadExisting(): TlsIdentity {
        val certPem = certFile.readText()
        val keyPem = keyFile.readText()
        val cert = parseCert(certPem)
        val key = parsePrivateKey(keyPem)
        return buildIdentity(key, cert, certPem)
    }

    private fun generateAndSave(): TlsIdentity {
        val deviceId = kotlinx.coroutines.runBlocking { deviceIdProvider() }
        val keyGen = KeyPairGenerator.getInstance("EC", bc)
        keyGen.initialize(ECGenParameterSpec("secp256r1"), SecureRandom())
        val keyPair = keyGen.generateKeyPair()

        val now = System.currentTimeMillis()
        val notBefore = Date(now - 24L * 3600 * 1000)
        val notAfter = Date(now + 10L * 365 * 24 * 3600 * 1000)
        val subject = X500Name("CN=DroidBridge $deviceId")
        val serial = BigInteger(128, SecureRandom()).abs().add(BigInteger.ONE)
        val builder = JcaX509v3CertificateBuilder(subject, serial, notBefore, notAfter, subject, keyPair.public)
            .addExtension(Extension.basicConstraints, true, BasicConstraints(false))
            .addExtension(Extension.keyUsage, true, KeyUsage(KeyUsage.digitalSignature))
            .addExtension(Extension.extendedKeyUsage, false, ExtendedKeyUsage(KeyPurposeId.id_kp_serverAuth))
        val signer = JcaContentSignerBuilder("SHA256withECDSA")
            .setProvider(bc)
            .build(keyPair.private)
        val holder = builder.build(signer)
        val cert = JcaX509CertificateConverter()
            .setProvider(bc)
            .getCertificate(holder) as X509Certificate
        cert.verify(keyPair.public)

        val certPem = toPem("CERTIFICATE", cert.encoded)
        val keyPem = toPem("PRIVATE KEY", keyPair.private.encoded)
        certFile.writeText(certPem)
        keyFile.writeText(keyPem)
        return buildIdentity(keyPair.private, cert, certPem)
    }

    /** Ambil isi base64 di antara baris -----BEGIN/END-----; header tidak boleh ikut di-decode. */
    private fun pemBody(pem: String): ByteArray =
        Base64.getMimeDecoder().decode(
            pem.lineSequence().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("-----") }.joinToString(""),
        )

    private fun parseCert(pem: String): X509Certificate {
        val der = pemBody(pem)
        return CertificateFactory.getInstance("X.509").generateCertificate(der.inputStream()) as X509Certificate
    }

    private fun parsePrivateKey(pem: String): PrivateKey {
        val der = pemBody(pem)
        return KeyFactory.getInstance("EC", bc).generatePrivate(PKCS8EncodedKeySpec(der))
    }

    private fun buildIdentity(privateKey: PrivateKey, cert: X509Certificate, certPem: String): TlsIdentity {
        val alias = "droidbridge"
        val storePass = "droidbridge-local".toCharArray()
        val keyPass = storePass
        val keyStore = KeyStore.getInstance("PKCS12")
        keyStore.load(null, null)
        keyStore.setKeyEntry(alias, privateKey, keyPass, arrayOf(cert))
        val fingerprint = MessageDigest.getInstance("SHA-256").digest(cert.encoded)
            .joinToString("") { "%02x".format(it) }
        return TlsIdentity(keyStore, alias, keyPass, storePass, cert, certPem, fingerprint)
    }

    private fun toPem(type: String, der: ByteArray): String {
        val b64 = Base64.getMimeEncoder(64, "\n".toByteArray()).encodeToString(der)
        return "-----BEGIN $type-----\n$b64\n-----END $type-----\n"
    }
}
