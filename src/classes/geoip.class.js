const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const https = require("https");
const zlib = require("zlib");
const { Transform } = require("stream");
const { pipeline } = require("stream/promises");

const DEFAULT_MAXMIND_URL = "https://download.maxmind.com/geoip/databases/GeoLite2-City/download?suffix=tar.gz";
const DEFAULT_DBIP_BASE_URL = "https://download.db-ip.com/free";
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_TOTAL_TIMEOUT_MS = 120 * 1000;
const DEFAULT_MAXMIND_TTL_MS = 7 * 86400 * 1000;
const DEFAULT_DBIP_TTL_MS = 30 * 86400 * 1000;
const DEFAULT_MAX_COMPRESSED_BYTES = 200 * 1024 * 1024;
const DEFAULT_MAX_DECOMPRESSED_BYTES = 512 * 1024 * 1024;
const DEFAULT_MAX_DATABASE_BYTES = 512 * 1024 * 1024;
const DEFAULT_MAXMIND_ALLOWED_HOSTS = [
    "download.maxmind.com",
    ".maxmind.com",
    "mm-prod-geoip-databases.a2649acb697e2c09b632799562c076f2.r2.cloudflarestorage.com"
];
const DEFAULT_DBIP_ALLOWED_HOSTS = [
    "download.db-ip.com",
    ".db-ip.com"
];
const MAX_REDIRECTS = 5;
const MAX_HEADER_PAYLOAD_BYTES = 64 * 1024;

function isAllowedHost(hostname, allowedHosts) {
    if (typeof hostname !== "string" || !hostname) return false;
    if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) return false;
    const host = hostname.toLowerCase();
    for (const rawEntry of allowedHosts) {
        if (typeof rawEntry !== "string" || !rawEntry.trim()) continue;
        const entry = rawEntry.trim().toLowerCase();
        if (entry.startsWith(".")) {
            const bare = entry.slice(1);
            if (host === bare || host.endsWith(entry)) return true;
        } else if (host === entry) {
            return true;
        }
    }
    return false;
}

function getDefaultSystemPaths() {
    switch (process.platform) {
        case "linux":
            return [
                "/usr/share/GeoIP/GeoLite2-City.mmdb",
                "/var/lib/GeoIP/GeoLite2-City.mmdb",
                "/usr/local/share/GeoIP/GeoLite2-City.mmdb",
                "/usr/share/GeoIP/dbip-city-lite.mmdb"
            ];
        case "darwin":
            return [
                "/opt/homebrew/var/GeoIP/GeoLite2-City.mmdb",
                "/usr/local/var/GeoIP/GeoLite2-City.mmdb"
            ];
        case "win32":
            return [
                "C:\\ProgramData\\MaxMind\\GeoIPUpdate\\GeoIP\\GeoLite2-City.mmdb"
            ];
        default:
            return [];
    }
}

function expandHome(filePath) {
    if (typeof filePath !== "string") return "";
    const trimmed = filePath.trim();
    if (!trimmed) return "";
    if (trimmed === "~") return os.homedir();
    if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
        return path.join(os.homedir(), trimmed.slice(2));
    }
    return trimmed;
}

function stripAuthHeaders(headers) {
    const cleaned = {};
    for (const [k, v] of Object.entries(headers || {})) {
        if (k.toLowerCase() !== "authorization") {
            cleaned[k] = v;
        }
    }
    return cleaned;
}

function parseTarSize(header) {
    const sizeField = header.subarray(124, 136);
    if ((sizeField[0] & 0x80) !== 0) {
        // GNU base-256 big-endian encoding
        if ((sizeField[0] & 0x40) !== 0) return -1; // negative size unsupported
        let val = 0n;
        val = BigInt(sizeField[0] & 0x7f);
        for (let i = 1; i < sizeField.length; i++) {
            val = (val << 8n) | BigInt(sizeField[i]);
        }
        if (val > BigInt(Number.MAX_SAFE_INTEGER)) return -1;
        return Number(val);
    }
    const str = sizeField.toString("ascii").replace(/\0.*$/, "").trim();
    if (!str) return 0;
    const parsed = parseInt(str, 8);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : -1;
}

function parseTarHeaderName(header) {
    const rawName = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const magic = header.subarray(257, 263).toString("ascii");
    if (magic.startsWith("ustar")) {
        const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
        if (prefix) return `${prefix}/${rawName}`;
    }
    return rawName;
}

function parsePaxPath(payload) {
    if (!Buffer.isBuffer(payload)) return null;
    let byteOffset = 0;
    let foundPath = null;
    while (byteOffset < payload.length) {
        const spaceIdx = payload.indexOf(0x20, byteOffset);
        if (spaceIdx === -1) break;
        const lenStr = payload.subarray(byteOffset, spaceIdx).toString("ascii");
        const recLen = parseInt(lenStr, 10);
        if (!Number.isFinite(recLen) || recLen <= 0 || byteOffset + recLen > payload.length) break;
        const recEnd = byteOffset + recLen;
        if (spaceIdx >= recEnd) break;
        const recordStr = payload.subarray(spaceIdx + 1, recEnd).toString("utf8").replace(/\n$/, "");
        const eqIdx = recordStr.indexOf("=");
        if (eqIdx !== -1 && recordStr.slice(0, eqIdx) === "path") {
            foundPath = recordStr.slice(eqIdx + 1);
        }
        byteOffset = recEnd;
    }
    return foundPath;
}

class GeoIPManager {
    constructor(options = {}) {
        if (!options.cacheDir) {
            throw new Error("GeoIPManager requires cacheDir");
        }
        this.cacheDir = options.cacheDir;
        this.settings = options.settings || {};
        this.logger = typeof options.logger === "function" ? options.logger : () => {};
        this._maxmind = options.maxmind || null;
        this.systemPaths = Array.isArray(options.systemPaths) ? options.systemPaths : getDefaultSystemPaths();
        this.maxmindUrl = options.maxmindUrl || DEFAULT_MAXMIND_URL;
        this.dbipBaseUrl = (options.dbipBaseUrl || DEFAULT_DBIP_BASE_URL).replace(/\/+$/, "");
        this.timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
        this.totalTimeoutMs = Number.isFinite(options.totalTimeoutMs) && options.totalTimeoutMs > 0
            ? options.totalTimeoutMs
            : DEFAULT_TOTAL_TIMEOUT_MS;
        this.maxmindTtlMs = Number.isFinite(options.maxmindTtlMs) ? options.maxmindTtlMs : DEFAULT_MAXMIND_TTL_MS;
        this.dbipTtlMs = Number.isFinite(options.dbipTtlMs) ? options.dbipTtlMs : DEFAULT_DBIP_TTL_MS;
        this.maxCompressedBytes = Number.isFinite(options.maxCompressedBytes) && options.maxCompressedBytes > 0
            ? options.maxCompressedBytes
            : DEFAULT_MAX_COMPRESSED_BYTES;
        this.maxDecompressedBytes = Number.isFinite(options.maxDecompressedBytes) && options.maxDecompressedBytes > 0
            ? options.maxDecompressedBytes
            : DEFAULT_MAX_DECOMPRESSED_BYTES;
        this.maxDatabaseBytes = Number.isFinite(options.maxDatabaseBytes) && options.maxDatabaseBytes > 0
            ? options.maxDatabaseBytes
            : DEFAULT_MAX_DATABASE_BYTES;

        if (Array.isArray(options.maxmindAllowedHosts)) {
            this.maxmindAllowedHosts = options.maxmindAllowedHosts;
        } else if (options.maxmindUrl) {
            try {
                this.maxmindAllowedHosts = [new URL(options.maxmindUrl).hostname];
            } catch {
                this.maxmindAllowedHosts = [];
            }
        } else {
            this.maxmindAllowedHosts = DEFAULT_MAXMIND_ALLOWED_HOSTS;
        }

        if (Array.isArray(options.dbipAllowedHosts)) {
            this.dbipAllowedHosts = options.dbipAllowedHosts;
        } else if (options.dbipBaseUrl) {
            try {
                this.dbipAllowedHosts = [new URL(options.dbipBaseUrl).hostname];
            } catch {
                this.dbipAllowedHosts = [];
            }
        } else {
            this.dbipAllowedHosts = DEFAULT_DBIP_ALLOWED_HOSTS;
        }

        this.requireHttps = typeof options.requireHttps === "boolean"
            ? options.requireHttps
            : !(options.maxmindUrl && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(options.maxmindUrl))
                && !(options.dbipBaseUrl && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(options.dbipBaseUrl));
        this.now = typeof options.now === "function" ? options.now : () => Date.now();
        this.signal = options.signal || null;
        this.isOffline = typeof options.isOffline === "function"
            ? options.isOffline
            : () => Boolean(this.settings && this.settings.offlineMode === true);
        this.resolveLocalAddress = typeof options.resolveLocalAddress === "function"
            ? options.resolveLocalAddress
            : null;
        this.metaPath = path.join(this.cacheDir, "geoip-meta.json");
        this._bgRefreshing = false;
    }

    _makeAbortError(code = "GEOIP_ABORTED", message = "GeoIP download aborted") {
        const err = new Error(message);
        err.code = code;
        err.nonRetryable = true;
        return err;
    }

    _checkCanFetch(deadline) {
        if (this.signal && this.signal.aborted) {
            const reason = this.signal.reason;
            if (reason instanceof Error) {
                reason.nonRetryable = true;
                throw reason;
            }
            throw this._makeAbortError("GEOIP_ABORTED", "GeoIP download aborted");
        }
        if (this.isOffline()) {
            throw this._makeAbortError("GEOIP_OFFLINE", "Offline mode enabled");
        }
        if (Number.isFinite(deadline) && Date.now() >= deadline) {
            throw this._makeAbortError("GEOIP_TIMEOUT", "GeoIP download timed out");
        }
    }

    _isAbortedOrOffline() {
        return Boolean((this.signal && this.signal.aborted) || this.isOffline());
    }

    _getMaxmind() {
        if (!this._maxmind) {
            this._maxmind = require("maxmind");
        }
        return this._maxmind;
    }

    _log(level, message) {
        try {
            this.logger(level, message);
        } catch {
            // Never let logger failures break GeoIP initialization
        }
    }

    _ensureCacheDir() {
        try {
            fs.mkdirSync(this.cacheDir, { recursive: true });
            const cutoff = this.now() - 3600 * 1000;
            for (const entry of fs.readdirSync(this.cacheDir)) {
                if (!entry.endsWith(".tmp")) continue;
                const fullPath = path.join(this.cacheDir, entry);
                try {
                    const stat = fs.statSync(fullPath);
                    if (stat.isFile() && stat.mtimeMs < cutoff) {
                        fs.unlinkSync(fullPath);
                    }
                } catch {
                    // Ignore per-file cleanup errors
                }
            }
        } catch {
            // Ignore directory creation errors; later file checks will degrade gracefully
        }
    }

    _readMeta() {
        try {
            if (!fs.existsSync(this.metaPath)) return null;
            const raw = fs.readFileSync(this.metaPath, "utf8");
            const meta = JSON.parse(raw);
            if (!meta || typeof meta !== "object") return null;
            return {
                provider: typeof meta.provider === "string" ? meta.provider : "",
                file: typeof meta.file === "string" ? meta.file : "",
                updatedAt: typeof meta.updatedAt === "number" ? meta.updatedAt : 0
            };
        } catch {
            return null;
        }
    }

    _writeMeta(provider, fileName) {
        const tmpMeta = `${this.metaPath}.${process.pid}.${this.now()}.tmp`;
        try {
            this._ensureCacheDir();
            // Store non-secret metadata only; never persist Account ID or License Key
            fs.writeFileSync(
                tmpMeta,
                JSON.stringify({ provider, file: fileName, updatedAt: this.now() }, null, 2),
                "utf8"
            );
            fs.renameSync(tmpMeta, this.metaPath);
        } catch {
            try { fs.unlinkSync(tmpMeta); } catch {}
        }
    }

    async _openValidated(filePath) {
        if (!filePath || !fs.existsSync(filePath)) {
            throw new Error("Database file missing");
        }
        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size <= 0) {
            throw new Error("Database file empty");
        }
        if (stat.size > this.maxDatabaseBytes) {
            throw new Error("Database file exceeds size limit");
        }
        const reader = await this._getMaxmind().open(filePath);
        if (!reader || typeof reader.get !== "function") {
            throw new Error("Invalid database reader");
        }
        return {
            get: ip => {
                try {
                    return reader.get(ip);
                } catch {
                    return null;
                }
            }
        };
    }

    async _tryOpen(filePath) {
        try {
            return await this._openValidated(filePath);
        } catch {
            return null;
        }
    }

    async _validateAndInstall(tmpPath, finalPath) {
        let installed = false;
        try {
            const lookup = await this._openValidated(tmpPath);
            fs.renameSync(tmpPath, finalPath);
            installed = true;
            return lookup;
        } finally {
            if (!installed) {
                try { fs.unlinkSync(tmpPath); } catch {}
            }
        }
    }

    _makeTempPath(finalPath) {
        return `${finalPath}.${process.pid}.${this.now()}.tmp`;
    }

    _wrapWithDownloadGuards(readableStream, deadline, req = null) {
        const maxCompressed = this.maxCompressedBytes;
        let receivedBytes = 0;
        let upstreamDestroyed = false;

        const destroyUpstream = err => {
            if (upstreamDestroyed) return;
            upstreamDestroyed = true;
            try {
                if (typeof readableStream.unpipe === "function") {
                    readableStream.unpipe(limiter);
                }
            } catch {}
            try {
                if (!readableStream.destroyed && typeof readableStream.destroy === "function") {
                    readableStream.destroy(err);
                }
            } catch {}
            try {
                if (req && !req.destroyed && typeof req.destroy === "function") {
                    req.destroy(err);
                }
            } catch {}
        };

        const limiter = new Transform({
            transform(chunk, enc, cb) {
                receivedBytes += chunk.length;
                if (receivedBytes > maxCompressed) {
                    const err = new Error("Compressed GeoIP download exceeds size limit");
                    destroyUpstream(err);
                    cb(err);
                    return;
                }
                cb(null, chunk);
            }
        });
        const remainingMs = Math.max(1, deadline - Date.now());
        const timer = setTimeout(() => {
            const err = this._makeAbortError("GEOIP_TIMEOUT", "GeoIP download timed out");
            destroyUpstream(err);
            limiter.destroy(err);
        }, remainingMs);
        if (typeof timer.unref === "function") timer.unref();

        let onAbort = null;
        if (this.signal && typeof this.signal.addEventListener === "function") {
            onAbort = () => {
                const err = (this.signal.reason instanceof Error)
                    ? this.signal.reason
                    : this._makeAbortError("GEOIP_ABORTED", "GeoIP download aborted");
                err.nonRetryable = true;
                destroyUpstream(err);
                limiter.destroy(err);
            };
            if (this.signal.aborted) {
                onAbort();
            } else {
                this.signal.addEventListener("abort", onAbort, { once: true });
            }
        }

        const cleanupGuards = () => {
            clearTimeout(timer);
            if (onAbort && this.signal && typeof this.signal.removeEventListener === "function") {
                this.signal.removeEventListener("abort", onAbort);
                onAbort = null;
            }
        };
        limiter.once("error", err => {
            cleanupGuards();
            destroyUpstream(err);
        });
        limiter.once("close", () => {
            cleanupGuards();
            if (!limiter.writableEnded) {
                destroyUpstream();
            }
        });
        limiter.once("end", cleanupGuards);
        readableStream.on("error", err => {
            destroyUpstream(err);
            if (!limiter.destroyed) limiter.destroy(err);
        });
        readableStream.pipe(limiter);
        return limiter;
    }

    _requestStream(urlStr, headers = {}, redirectsLeft = MAX_REDIRECTS, reqCtx = {}) {
        return new Promise((resolve, reject) => {
            const requireHttps = reqCtx.requireHttps !== undefined ? Boolean(reqCtx.requireHttps) : this.requireHttps;
            const allowedHosts = reqCtx.allowedHosts;
            const deadline = Number.isFinite(reqCtx.deadline) ? reqCtx.deadline : (Date.now() + this.totalTimeoutMs);

            try {
                this._checkCanFetch(deadline);
            } catch (err) {
                reject(err);
                return;
            }

            let localAddress;
            if (this.resolveLocalAddress) {
                const bind = this.resolveLocalAddress();
                if (bind && bind.blocked) {
                    reject(this._makeAbortError("GEOIP_IFACE_BLOCKED", bind.error || "Configured network interface is unavailable"));
                    return;
                }
                if (bind && typeof bind.localAddress === "string" && bind.localAddress) {
                    localAddress = bind.localAddress;
                }
            }

            const remainingMs = deadline - Date.now();
            if (remainingMs <= 0) {
                reject(this._makeAbortError("GEOIP_TIMEOUT", "GeoIP download timed out"));
                return;
            }

            let currentUrl;
            try {
                currentUrl = new URL(urlStr);
            } catch {
                reject(new Error("Invalid URL"));
                return;
            }
            if (requireHttps) {
                if (currentUrl.protocol !== "https:") {
                    reject(new Error("GeoIP downloads require HTTPS"));
                    return;
                }
            } else if (currentUrl.protocol !== "https:" && currentUrl.protocol !== "http:") {
                reject(new Error("Unsupported protocol"));
                return;
            }
            if (Array.isArray(allowedHosts) && !isAllowedHost(currentUrl.hostname, allowedHosts)) {
                reject(new Error("Disallowed GeoIP download host"));
                return;
            }

            const client = currentUrl.protocol === "https:" ? https : http;
            const reqHeaders = Object.assign({ "User-Agent": "eDEX-UI GeoIPManager" }, headers);
            const reqOpts = { headers: reqHeaders };
            if (localAddress) {
                reqOpts.localAddress = localAddress;
                reqOpts.family = 4;
            }
            const maxCompressed = this.maxCompressedBytes;
            let settled = false;
            let req = null;
            let deadlineTimer = null;
            let onAbort = null;

            const cleanupListeners = () => {
                if (deadlineTimer) {
                    clearTimeout(deadlineTimer);
                    deadlineTimer = null;
                }
                if (onAbort && this.signal && typeof this.signal.removeEventListener === "function") {
                    this.signal.removeEventListener("abort", onAbort);
                    onAbort = null;
                }
            };

            const fail = err => {
                if (settled) return;
                settled = true;
                cleanupListeners();
                reject(err);
            };

            req = client.get(currentUrl, reqOpts, res => {
                const status = res.statusCode || 0;
                if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
                    res.resume();
                    cleanupListeners();
                    try {
                        this._checkCanFetch(deadline);
                    } catch (err) {
                        fail(err);
                        return;
                    }
                    if (redirectsLeft <= 0) {
                        fail(new Error("Too many redirects"));
                        return;
                    }
                    let nextUrl;
                    try {
                        nextUrl = new URL(res.headers.location, currentUrl);
                    } catch {
                        fail(new Error("Invalid redirect location"));
                        return;
                    }
                    if (nextUrl.protocol !== "https:" && nextUrl.protocol !== "http:") {
                        fail(new Error("Unsupported redirect protocol"));
                        return;
                    }
                    if (currentUrl.protocol === "https:" && nextUrl.protocol !== "https:") {
                        fail(new Error("Refused HTTPS to HTTP redirect downgrade"));
                        return;
                    }
                    if (requireHttps && nextUrl.protocol !== "https:") {
                        fail(new Error("GeoIP downloads require HTTPS"));
                        return;
                    }
                    if (Array.isArray(allowedHosts) && !isAllowedHost(nextUrl.hostname, allowedHosts)) {
                        fail(new Error("Disallowed GeoIP download host"));
                        return;
                    }
                    const nextHeaders = (nextUrl.origin !== currentUrl.origin || nextUrl.hostname !== currentUrl.hostname)
                        ? stripAuthHeaders(headers)
                        : Object.assign({}, headers);
                    this._requestStream(nextUrl.toString(), nextHeaders, redirectsLeft - 1, {
                        requireHttps,
                        allowedHosts,
                        deadline
                    }).then(
                        stream => {
                            if (!settled) {
                                settled = true;
                                resolve(stream);
                            } else {
                                stream.destroy();
                            }
                        },
                        fail
                    );
                    return;
                }

                if (status !== 200) {
                    res.resume();
                    fail(new Error(`HTTP ${status}`));
                    return;
                }

                const contentLenRaw = res.headers && res.headers["content-length"];
                if (contentLenRaw !== undefined) {
                    const contentLen = Number(contentLenRaw);
                    if (Number.isFinite(contentLen) && contentLen > maxCompressed) {
                        res.resume();
                        req.destroy();
                        fail(new Error("Compressed GeoIP download exceeds size limit"));
                        return;
                    }
                }

                try {
                    this._checkCanFetch(deadline);
                } catch (err) {
                    res.resume();
                    req.destroy();
                    fail(err);
                    return;
                }

                settled = true;
                cleanupListeners();
                res.on("close", () => {
                    if (!req.destroyed) req.destroy();
                });
                resolve(this._wrapWithDownloadGuards(res, deadline, req));
            });

            if (settled) return;

            deadlineTimer = setTimeout(() => {
                const err = this._makeAbortError("GEOIP_TIMEOUT", "GeoIP download timed out");
                try { req.destroy(err); } catch {}
                fail(err);
            }, Math.max(1, deadline - Date.now()));
            if (typeof deadlineTimer.unref === "function") deadlineTimer.unref();

            if (this.signal && typeof this.signal.addEventListener === "function") {
                onAbort = () => {
                    const err = (this.signal.reason instanceof Error)
                        ? this.signal.reason
                        : this._makeAbortError("GEOIP_ABORTED", "GeoIP download aborted");
                    err.nonRetryable = true;
                    try { req.destroy(err); } catch {}
                    fail(err);
                };
                if (this.signal.aborted) {
                    onAbort();
                    return;
                }
                this.signal.addEventListener("abort", onAbort, { once: true });
            }

            if (typeof req.setTimeout === "function") {
                req.setTimeout(Math.max(1, Math.min(this.timeoutMs, remainingMs)), () => {
                    try { req.destroy(); } catch {}
                    fail(new Error("Request timeout"));
                });
            }

            if (typeof req.on === "function") {
                req.on("error", err => {
                    if (err && err.nonRetryable) {
                        fail(err);
                        return;
                    }
                    fail(new Error(err && err.code ? `Network error (${err.code})` : "Network error"));
                });
            }
        });
    }

    async _extractMmdbFromGz(readableStream, destTmpPath) {
        const gunzip = zlib.createGunzip();
        const out = fs.createWriteStream(destTmpPath);
        const maxBytes = this.maxDecompressedBytes;
        let written = 0;
        const limiter = new Transform({
            transform(chunk, enc, cb) {
                written += chunk.length;
                if (written > maxBytes) {
                    cb(new Error("Decompressed GeoIP database exceeds size limit"));
                    return;
                }
                cb(null, chunk);
            }
        });
        try {
            await pipeline(readableStream, gunzip, limiter, out);
        } catch (err) {
            try { gunzip.destroy(); } catch {}
            try { readableStream.destroy(); } catch {}
            try { fs.unlinkSync(destTmpPath); } catch {}
            throw err;
        }
    }

    _extractMmdbFromTarGz(readableStream, destTmpPath) {
        return new Promise((resolve, reject) => {
            const gunzip = zlib.createGunzip();
            const maxBytes = this.maxDecompressedBytes;
            let totalDecompressed = 0;
            let state = "header"; // header | skip | extract | longname | pax | done
            let remaining = 0;
            let padding = 0;
            let buffer = Buffer.alloc(0);
            let metaChunks = [];
            let metaBytes = 0;
            let pendingLongName = null;
            let pendingPaxPath = null;
            let writeStream = null;
            let settled = false;
            let waitingDrain = false;

            const cleanupFail = err => {
                if (settled) return;
                settled = true;
                if (writeStream) {
                    const ws = writeStream;
                    writeStream = null;
                    ws.destroy();
                }
                try { gunzip.destroy(); } catch {}
                try { readableStream.destroy(); } catch {}
                try { fs.unlinkSync(destTmpPath); } catch {}
                reject(err);
            };

            const finishSuccess = () => {
                if (settled) return;
                settled = true;
                state = "done";
                try { gunzip.destroy(); } catch {}
                try { readableStream.destroy(); } catch {}
                resolve();
            };

            const processBuffer = () => {
                while (!settled && !waitingDrain && state !== "done") {
                    if (state === "header") {
                        if (buffer.length < 512) return;
                        const header = buffer.subarray(0, 512);
                        buffer = buffer.subarray(512);

                        // All-zero block signals end of tar archive
                        let allZero = true;
                        for (let i = 0; i < 512; i++) {
                            if (header[i] !== 0) {
                                allZero = false;
                                break;
                            }
                        }
                        if (allZero) {
                            cleanupFail(new Error("Archive does not contain an .mmdb file"));
                            return;
                        }

                        const size = parseTarSize(header);
                        if (size < 0) {
                            cleanupFail(new Error("Invalid tar entry size"));
                            return;
                        }
                        if (size > maxBytes) {
                            cleanupFail(new Error("Decompressed GeoIP archive exceeds size limit"));
                            return;
                        }

                        const typeflag = header[156];
                        const pad = (512 - (size % 512)) % 512;
                        const entryName = pendingLongName || pendingPaxPath || parseTarHeaderName(header);
                        pendingLongName = null;
                        pendingPaxPath = null;

                        if (typeflag === 76) { // GNU LongName ('L')
                            if (size > MAX_HEADER_PAYLOAD_BYTES) {
                                cleanupFail(new Error("Tar longname entry too large"));
                                return;
                            }
                            state = "longname";
                            remaining = size;
                            padding = pad;
                            metaChunks = [];
                            metaBytes = 0;
                        } else if (typeflag === 120) { // PAX extended header ('x')
                            if (size > MAX_HEADER_PAYLOAD_BYTES) {
                                cleanupFail(new Error("Tar PAX header too large"));
                                return;
                            }
                            state = "pax";
                            remaining = size;
                            padding = pad;
                            metaChunks = [];
                            metaBytes = 0;
                        } else if ((typeflag === 0 || typeflag === 48) && entryName.toLowerCase().endsWith(".mmdb")) {
                            if (size === 0) {
                                cleanupFail(new Error("Empty .mmdb file in archive"));
                                return;
                            }
                            state = "extract";
                            remaining = size;
                            padding = pad;
                            writeStream = fs.createWriteStream(destTmpPath);
                            writeStream.on("error", cleanupFail);
                        } else {
                            state = "skip";
                            remaining = size + pad;
                            if (remaining === 0) state = "header";
                        }
                    } else if (state === "skip") {
                        if (buffer.length === 0) return;
                        const take = Math.min(remaining, buffer.length);
                        buffer = buffer.subarray(take);
                        remaining -= take;
                        if (remaining === 0) state = "header";
                    } else if (state === "longname" || state === "pax") {
                        if (remaining > 0) {
                            if (buffer.length === 0) return;
                            const take = Math.min(remaining, buffer.length);
                            metaChunks.push(buffer.subarray(0, take));
                            metaBytes += take;
                            buffer = buffer.subarray(take);
                            remaining -= take;
                        }
                        if (remaining === 0) {
                            const payload = Buffer.concat(metaChunks, metaBytes);
                            metaChunks = [];
                            metaBytes = 0;
                            if (state === "longname") {
                                pendingLongName = payload.toString("utf8").replace(/\0.*$/, "");
                            } else {
                                const paxPath = parsePaxPath(payload);
                                if (paxPath) pendingPaxPath = paxPath;
                            }
                            if (padding > 0) {
                                state = "skip";
                                remaining = padding;
                                padding = 0;
                            } else {
                                state = "header";
                            }
                        }
                    } else if (state === "extract") {
                        if (buffer.length === 0) return;
                        const take = Math.min(remaining, buffer.length);
                        const slice = buffer.subarray(0, take);
                        buffer = buffer.subarray(take);
                        remaining -= take;

                        const ok = writeStream.write(slice);
                        if (remaining === 0) {
                            const ws = writeStream;
                            writeStream = null;
                            waitingDrain = true;
                            gunzip.pause();
                            ws.end(() => {
                                waitingDrain = false;
                                finishSuccess();
                            });
                            return;
                        }
                        if (!ok) {
                            waitingDrain = true;
                            gunzip.pause();
                            writeStream.once("drain", () => {
                                waitingDrain = false;
                                if (!settled && state !== "done") {
                                    gunzip.resume();
                                    processBuffer();
                                }
                            });
                            return;
                        }
                    }
                }
            };

            gunzip.on("data", chunk => {
                if (settled || state === "done") return;
                totalDecompressed += chunk.length;
                if (totalDecompressed > maxBytes) {
                    cleanupFail(new Error("Decompressed GeoIP archive exceeds size limit"));
                    return;
                }
                buffer = buffer.length > 0 ? Buffer.concat([buffer, chunk]) : chunk;
                processBuffer();
            });

            gunzip.on("end", () => {
                if (!settled && state !== "done") {
                    cleanupFail(new Error("Archive does not contain an .mmdb file"));
                }
            });

            gunzip.on("error", err => {
                if (!settled && state !== "done") cleanupFail(err);
            });

            readableStream.on("error", err => {
                if (!settled && state !== "done") cleanupFail(err);
            });

            readableStream.pipe(gunzip);
        });
    }

    async _downloadMaxmind(accountId, licenseKey) {
        const finalPath = path.join(this.cacheDir, "GeoLite2-City.mmdb");
        const tmpPath = this._makeTempPath(finalPath);
        const token = Buffer.from(`${accountId}:${licenseKey}`, "utf8").toString("base64");
        const deadline = Date.now() + this.totalTimeoutMs;
        const stream = await this._requestStream(
            this.maxmindUrl,
            { Authorization: `Basic ${token}` },
            MAX_REDIRECTS,
            {
                requireHttps: this.requireHttps,
                allowedHosts: this.maxmindAllowedHosts,
                deadline
            }
        );
        await this._extractMmdbFromTarGz(stream, tmpPath);
        try {
            this._checkCanFetch(deadline);
        } catch (err) {
            try { fs.unlinkSync(tmpPath); } catch {}
            throw err;
        }
        const lookup = await this._validateAndInstall(tmpPath, finalPath);
        this._writeMeta("maxmind", "GeoLite2-City.mmdb");
        return { lookup, provider: "maxmind", dbPath: finalPath };
    }

    async _downloadDbip() {
        const finalPath = path.join(this.cacheDir, "dbip-city-lite.mmdb");
        const baseDate = new Date(this.now());
        const deadline = Date.now() + this.totalTimeoutMs;
        let lastErr = new Error("DB-IP unavailable");

        for (let offset = 0; offset < 3; offset++) {
            try {
                this._checkCanFetch(deadline);
            } catch (err) {
                lastErr = err;
                break;
            }
            const d = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth() - offset, 1));
            const yyyy = String(d.getUTCFullYear());
            const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
            const url = `${this.dbipBaseUrl}/dbip-city-lite-${yyyy}-${mm}.mmdb.gz`;
            const tmpPath = this._makeTempPath(finalPath);
            try {
                const stream = await this._requestStream(url, {}, MAX_REDIRECTS, {
                    requireHttps: this.requireHttps,
                    allowedHosts: this.dbipAllowedHosts,
                    deadline
                });
                await this._extractMmdbFromGz(stream, tmpPath);
                this._checkCanFetch(deadline);
                const lookup = await this._validateAndInstall(tmpPath, finalPath);
                this._writeMeta("db-ip", "dbip-city-lite.mmdb");
                return { lookup, provider: "db-ip", dbPath: finalPath };
            } catch (err) {
                try { fs.unlinkSync(tmpPath); } catch {}
                lastErr = err;
                if ((err && err.nonRetryable) || this._isAbortedOrOffline() || Date.now() >= deadline) {
                    break;
                }
            }
        }
        throw lastErr;
    }

    _scheduleBackgroundRefresh(taskFn, onUpdate, label) {
        if (this._bgRefreshing || this._isAbortedOrOffline()) return;
        this._bgRefreshing = true;
        Promise.resolve()
            .then(() => {
                if (this._isAbortedOrOffline()) {
                    throw this._makeAbortError("GEOIP_ABORTED", "GeoIP refresh cancelled");
                }
                return taskFn();
            })
            .then(res => {
                if (this._isAbortedOrOffline()) return;
                if (typeof onUpdate === "function") {
                    try { onUpdate(res); } catch {}
                }
            })
            .catch(err => {
                if (err && err.nonRetryable) return;
                this._log("note", `NetStat: Background GeoIP refresh failed for ${label} (${err.message || err})`);
            })
            .finally(() => {
                this._bgRefreshing = false;
            });
    }

    async _findAnyCachedMmdb() {
        try {
            if (!fs.existsSync(this.cacheDir)) return null;
            const entries = fs.readdirSync(this.cacheDir)
                .filter(name => name.toLowerCase().endsWith(".mmdb"))
                .sort((a, b) => {
                    if (a === "GeoLite2-City.mmdb") return -1;
                    if (b === "GeoLite2-City.mmdb") return 1;
                    return a.localeCompare(b);
                });
            for (const name of entries) {
                const candidate = path.join(this.cacheDir, name);
                const lookup = await this._tryOpen(candidate);
                if (lookup) {
                    return { lookup, provider: "cache", dbPath: candidate };
                }
            }
        } catch {
            // Fall through to Tier 4
        }
        return null;
    }

    async init(onUpdate) {
        this._ensureCacheDir();
        const meta = this._readMeta();
        const isOfflineMode = Boolean(this.settings && this.settings.offlineMode === true);

        // Tier 1: MaxMind GeoLite2-City via user-supplied Account ID + License Key
        const accountId = typeof this.settings.maxmindAccountId === "string"
            ? this.settings.maxmindAccountId.trim()
            : "";
        const licenseKey = typeof this.settings.maxmindLicenseKey === "string"
            ? this.settings.maxmindLicenseKey.trim()
            : "";

        if (accountId && licenseKey) {
            const maxmindPath = path.join(this.cacheDir, "GeoLite2-City.mmdb");
            if (meta && meta.provider === "maxmind") {
                const cached = await this._tryOpen(maxmindPath);
                if (cached) {
                    if (!isOfflineMode && (this.now() - meta.updatedAt > this.maxmindTtlMs)) {
                        this._scheduleBackgroundRefresh(
                            () => this._downloadMaxmind(accountId, licenseKey),
                            onUpdate,
                            "maxmind"
                        );
                    }
                    return { lookup: cached, provider: "maxmind", dbPath: maxmindPath };
                }
            }
            if (!isOfflineMode) {
                try {
                    return await this._downloadMaxmind(accountId, licenseKey);
                } catch (err) {
                    this._log("note", `NetStat: MaxMind GeoLite2 download failed (${err.message || "error"}), falling back`);
                }
            }
        }

        // Tier 2: Custom user path or system .mmdb paths
        const customPath = expandHome(this.settings.geoipDbPath || "");
        if (customPath) {
            const customLookup = await this._tryOpen(customPath);
            if (customLookup) {
                return { lookup: customLookup, provider: "local", dbPath: customPath };
            }
            this._log("note", "NetStat: Configured local GeoIP database is unavailable, checking system paths");
        }

        for (const sysPath of this.systemPaths) {
            const sysLookup = await this._tryOpen(sysPath);
            if (sysLookup) {
                return { lookup: sysLookup, provider: "local", dbPath: sysPath };
            }
        }

        // Tier 3: Keyless DB-IP City Lite automatic fallback (reuse any valid local cache immediately first)
        const dbipPath = path.join(this.cacheDir, "dbip-city-lite.mmdb");
        const existingDbip = await this._tryOpen(dbipPath);
        if (existingDbip) {
            if (!isOfflineMode && (!meta || meta.provider !== "db-ip" || (this.now() - meta.updatedAt > this.dbipTtlMs))) {
                this._scheduleBackgroundRefresh(() => this._downloadDbip(), onUpdate, "db-ip");
            }
            return { lookup: existingDbip, provider: "db-ip", dbPath: dbipPath };
        }

        // Pre-existing cache fallback (e.g., legacy cached GeoLite2-City.mmdb) for instant startup
        const anyCached = await this._findAnyCachedMmdb();
        if (anyCached) {
            if (!isOfflineMode) {
                try {
                    const stat = fs.statSync(anyCached.dbPath);
                    if (this.now() - stat.mtimeMs > this.dbipTtlMs) {
                        this._scheduleBackgroundRefresh(() => this._downloadDbip(), onUpdate, "db-ip");
                    }
                } catch {
                    // Skip background refresh if stat fails
                }
            }
            return anyCached;
        }

        if (!isOfflineMode && !this._isAbortedOrOffline()) {
            try {
                return await this._downloadDbip();
            } catch (err) {
                this._log("note", `NetStat: DB-IP fallback download failed (${err.message || "error"})`);
            }
        }

        // Tier 4: Graceful no-DB fallback
        this._log("note", "NetStat: GeoIP database unavailable; running without geolocation pins");
        return {
            lookup: { get: () => null },
            provider: "none",
            dbPath: null
        };
    }
}

module.exports = {
    GeoIPManager,
    DEFAULT_MAXMIND_URL,
    DEFAULT_MAXMIND_ALLOWED_HOSTS,
    DEFAULT_DBIP_BASE_URL,
    DEFAULT_TOTAL_TIMEOUT_MS,
    DEFAULT_MAX_COMPRESSED_BYTES,
    DEFAULT_MAX_DECOMPRESSED_BYTES,
    DEFAULT_MAX_DATABASE_BYTES,
    DEFAULT_MAXMIND_ALLOWED_HOSTS,
    DEFAULT_DBIP_ALLOWED_HOSTS,
    isAllowedHost,
    parsePaxPath,
    expandHome,
    getDefaultSystemPaths
};
