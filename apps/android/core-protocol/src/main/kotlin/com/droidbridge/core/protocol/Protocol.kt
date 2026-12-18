package com.droidbridge.core.protocol

import kotlinx.serialization.Serializable

const val API_PREFIX = "/api/v1"
const val PROTOCOL_VERSION = 1
const val MDNS_SERVICE_TYPE = "_droidbridge._tcp."
const val PAIRING_CODE_LENGTH = 6
const val PAIRING_CODE_TTL_SECONDS = 120
const val PAIRING_MAX_ATTEMPTS = 5

/** Lokasi file port server; dibaca desktop lewat `adb shell cat`. */
const val EXTERNAL_PORT_FILE_NAME = "server_port"

@Serializable
data class ApiErrorEnvelope(val error: ErrorDetail)

fun apiError(code: String, message: String): ApiErrorEnvelope = ApiErrorEnvelope(ErrorDetail(code, message))

data class BackupPreset(
    val id: String,
    val label: String,
    val prefixes: List<String>,
)
