// GENERATED — jangan edit manual. Jalankan: pnpm proto:gen
/* eslint-disable */
export interface paths {
    "/pair": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Tukar kode pairing 6 digit dengan token perangkat */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["PairRequest"];
                };
            };
            responses: {
                /** @description Pairing berhasil */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PairResponse"];
                    };
                };
                /** @description Request tidak valid atau kode kedaluwarsa */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Kode pairing salah */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                /** @description Terlalu banyak percobaan */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/handshake": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Identitas ringkas perangkat tanpa autentikasi (untuk discovery USB/mDNS) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Identitas perangkat */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HandshakeResponse"];
                    };
                };
                /** @description Permintaan tidak valid */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/info": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Informasi perangkat Android */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Info perangkat */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeviceInfo"];
                    };
                };
                401: components["responses"]["Unauthorized"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/media": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Daftar media terpaginasi (foto, video, audio) */
        get: {
            parameters: {
                query?: {
                    kind?: "all" | "image" | "video" | "audio";
                    cursor?: string;
                    limit?: number;
                    /** @description Epoch milliseconds; hanya kembalikan item dengan dateModified lebih besar dari nilai ini. */
                    updatedAfter?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Halaman media */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MediaPage"];
                    };
                };
                401: components["responses"]["Unauthorized"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/media/{id}/thumbnail": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Thumbnail media (dibuat di perangkat) */
        get: {
            parameters: {
                query?: {
                    size?: 128 | 256 | 512;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Byte thumbnail WebP atau JPEG */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "image/webp": string;
                        "image/jpeg": string;
                    };
                };
                401: components["responses"]["Unauthorized"];
                404: components["responses"]["NotFound"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/media/{id}/content": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Stream file penuh dengan dukungan Range dan If-Range */
        get: {
            parameters: {
                query?: never;
                header?: {
                    Range?: string;
                    "If-Range"?: string;
                };
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description File penuh */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": string;
                    };
                };
                /** @description Partial content */
                206: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": string;
                    };
                };
                401: components["responses"]["Unauthorized"];
                404: components["responses"]["NotFound"];
                416: components["responses"]["RangeNotSatisfiable"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/media/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Hapus media (foto, video, audio) dari perangkat */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["MediaDeleteRequest"];
                };
            };
            responses: {
                /** @description Hasil penghapusan per item */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeleteResult"];
                    };
                };
                /** @description Request tidak valid */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                401: components["responses"]["Unauthorized"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/fs/roots": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Daftar root folder yang bisa dijelajahi (folder SAF + root media virtual) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Daftar root */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["FsRootsResponse"];
                    };
                };
                401: components["responses"]["Unauthorized"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/fs/entries": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Daftar isi satu folder */
        get: {
            parameters: {
                query: {
                    rootId: string;
                    /** @description ID folder induk; kosong berarti root. */
                    parentId?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Daftar entri */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["FsEntriesResponse"];
                    };
                };
                401: components["responses"]["Unauthorized"];
                404: components["responses"]["NotFound"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/fs/content": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Stream file dari folder SAF atau root media virtual (dukung Range) */
        get: {
            parameters: {
                query: {
                    rootId: string;
                    docId: string;
                };
                header?: {
                    Range?: string;
                    "If-Range"?: string;
                };
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description File penuh */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": string;
                    };
                };
                /** @description Partial content */
                206: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": string;
                    };
                };
                401: components["responses"]["Unauthorized"];
                404: components["responses"]["NotFound"];
                416: components["responses"]["RangeNotSatisfiable"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/fs/upload": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Upload file dari desktop ke HP (post-MVP) */
        post: {
            parameters: {
                query: {
                    rootId: string;
                    parentId?: string;
                    name: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/octet-stream": string;
                };
            };
            responses: {
                /** @description File tersimpan */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["FsEntry"];
                    };
                };
                401: components["responses"]["Unauthorized"];
                /** @description Belum diimplementasikan pada MVP */
                501: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/fs/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Hapus file dari folder SAF atau root media virtual */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["FsDeleteRequest"];
                };
            };
            responses: {
                /** @description Hasil penghapusan per item */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeleteResult"];
                    };
                };
                /** @description Request tidak valid */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ErrorResponse"];
                    };
                };
                401: components["responses"]["Unauthorized"];
                404: components["responses"]["NotFound"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        ErrorDetail: {
            code: string;
            message: string;
        };
        ErrorResponse: {
            error: components["schemas"]["ErrorDetail"];
        };
        PairRequest: {
            clientId: string;
            clientName: string;
            code: string;
        };
        HandshakeResponse: {
            deviceId: string;
            deviceName: string;
            protocolVersion: number;
            appVersion: string;
        };
        DeviceInfo: {
            deviceId: string;
            deviceName: string;
            manufacturer: string;
            model: string;
            androidVersion: string;
            sdkInt: number;
            batteryLevel: number;
            isCharging: boolean;
            /** Format: int64 */
            storageTotalBytes: number;
            /** Format: int64 */
            storageFreeBytes: number;
            appVersion: string;
            protocolVersion: number;
        };
        PairResponse: {
            token: string;
            device: components["schemas"]["DeviceInfo"];
        };
        /** @enum {string} */
        MediaKind: "image" | "video" | "audio";
        MediaItem: {
            id: string;
            kind: components["schemas"]["MediaKind"];
            displayName: string;
            relativePath: string;
            bucketName: string;
            mimeType: string;
            /** Format: int64 */
            sizeBytes: number;
            /** Format: int64 */
            dateModified: number;
            /** Format: int64 */
            dateTaken: number | null;
            width: number | null;
            height: number | null;
            /** Format: int64 */
            durationMs: number | null;
        };
        MediaPage: {
            items: components["schemas"]["MediaItem"][];
            nextCursor: string | null;
        };
        /** @enum {string} */
        FsRootKind: "media" | "saf";
        FsRoot: {
            rootId: string;
            name: string;
            kind: components["schemas"]["FsRootKind"];
            description: string | null;
        };
        FsRootsResponse: {
            roots: components["schemas"]["FsRoot"][];
        };
        FsEntry: {
            docId: string;
            parentId: string;
            name: string;
            isDirectory: boolean;
            /** Format: int64 */
            sizeBytes: number;
            /** Format: int64 */
            lastModified: number;
            mimeType: string | null;
        };
        FsEntriesResponse: {
            entries: components["schemas"]["FsEntry"][];
        };
        DeleteFailure: {
            id: string;
            message: string;
        };
        DeleteResult: {
            deleted: string[];
            failed: components["schemas"]["DeleteFailure"][];
        };
        MediaDeleteRequest: {
            ids: string[];
        };
        FsDeleteRequest: {
            rootId: string;
            docIds: string[];
        };
    };
    responses: {
        /** @description Token tidak ada atau tidak valid */
        Unauthorized: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Resource tidak ditemukan */
        NotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Range tidak valid */
        RangeNotSatisfiable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
    };
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
