const fs = require("fs");
const path = require("path");
const net = require("net");
const crypto = require("crypto");
const Color = require("color");

const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PDF_FILE_BYTES = 100 * 1024 * 1024;
const ALLOWED_PING_PORTS = new Set([80, 443]);
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const READ_CHUNK_BYTES = 64 * 1024;

const ALLOWED_KB_ESCAPED_DIRECTIVES = new Set([
    "ESCAPED|-- CAPSLCK: ON",
    "ESCAPED|-- CAPSLCK: OFF",
    "ESCAPED|-- FN: ON",
    "ESCAPED|-- FN: OFF",
    "ESCAPED|-- SHIFT: LEFT",
    "ESCAPED|-- SHIFT: RIGHT",
    "ESCAPED|-- CTRL: LEFT",
    "ESCAPED|-- CTRL: RIGHT",
    "ESCAPED|-- ALT: RIGHT",
    "ESCAPED|-- CIRCUM",
    "ESCAPED|-- TREMA",
    "ESCAPED|-- ACUTE",
    "ESCAPED|-- GRAVE",
    "ESCAPED|-- CARON",
    "ESCAPED|-- BAR",
    "ESCAPED|-- BREVE",
    "ESCAPED|-- TILDE",
    "ESCAPED|-- MACRON",
    "ESCAPED|-- CEDILLA",
    "ESCAPED|-- OVERRING",
    "ESCAPED|-- GREEK",
    "ESCAPED|-- IOTASUB"
]);

const SAFE_VT_SEQUENCES = new Set([
    "\r", "\n", "\t", "\b", "\x7f", "\x1b",
    "\x1bOA", "\x1bOB", "\x1bOC", "\x1bOD",
    "\x1bOP", "\x1bOQ", "\x1bOR", "\x1bOS",
    "\x1b[3~", "\x1b[15~", "\x1b[17~", "\x1b[18~", "\x1b[19~",
    "\x1b[20~", "\x1b[21~", "\x1b[22~", "\x1b[23~", "\x1b[24~",
    "\x1b[H", "\x1b[F"
]);

const PING_HOSTNAME_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

const ALLOWED_LOG_LEVELS = new Set([
    "info",
    "note",
    "warn",
    "error",
    "debug",
    "success",
    "complete",
    "pending",
    "watch",
    "start",
    "fatal"
]);

const SI_ALLOWED_METHODS = new Set([
    "cpu",
    "currentLoad",
    "cpuTemperature",
    "processes",
    "mem",
    "battery",
    "system",
    "chassis",
    "networkInterfaces",
    "networkStats",
    "networkConnections",
    "fsSize",
    "blockDevices"
]);

const ZERO_ARG_COLOR_FUNCS = new Set(["negate", "grayscale"]);
const ONE_ARG_COLOR_FUNCS = new Set([
    "lighten",
    "darken",
    "saturate",
    "desaturate",
    "whiten",
    "blacken",
    "fade",
    "opaquer",
    "rotate",
    "mix"
]);

const ANSI_BASE_HEX = {
    black: "#2e3436",
    red: "#cc0000",
    green: "#4e9a06",
    yellow: "#c4a000",
    blue: "#3465a4",
    magenta: "#75507b",
    cyan: "#06989a",
    white: "#d3d7cf",
    brightBlack: "#555753",
    brightRed: "#ef2929",
    brightGreen: "#8ae234",
    brightYellow: "#fce94f",
    brightBlue: "#729fcf",
    brightMagenta: "#ad7fa8",
    brightCyan: "#34e2e2",
    brightWhite: "#eeeeec"
};

function isSafeExternalUrl(rawUrl) {
    if (typeof rawUrl !== "string") return false;
    const trimmed = rawUrl.trim();
    if (!trimmed) return false;
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
        return false;
    }
}

function isSafeAssetName(name) {
    if (typeof name !== "string") return false;
    if (name.length === 0 || name.length > 128) return false;
    if (name === "." || name === "..") return false;
    if (/[\/\\\0]/.test(name)) return false;
    if (name.includes("..")) return false;
    return true;
}

function parseShellArgs(raw) {
    if (Array.isArray(raw)) {
        return raw.map(v => String(v)).filter(s => s.length > 0);
    }
    if (typeof raw !== "string") return [];
    const input = raw.trim();
    if (!input) return [];

    const args = [];
    let current = "";
    let inSingle = false;
    let inDouble = false;
    let tokenStarted = false;

    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (inSingle) {
            if (ch === "'") {
                inSingle = false;
            } else {
                current += ch;
            }
            continue;
        }
        if (inDouble) {
            if (ch === '"') {
                inDouble = false;
            } else if (ch === "\\" && i + 1 < input.length && (input[i + 1] === '"' || input[i + 1] === "\\" || input[i + 1] === "$" || input[i + 1] === "`")) {
                current += input[++i];
            } else {
                current += ch;
            }
            continue;
        }
        if (ch === "'") {
            inSingle = true;
            tokenStarted = true;
        } else if (ch === '"') {
            inDouble = true;
            tokenStarted = true;
        } else if (ch === "\\" && i + 1 < input.length) {
            current += input[++i];
            tokenStarted = true;
        } else if (/\s/.test(ch)) {
            if (tokenStarted) {
                args.push(current);
                current = "";
                tokenStarted = false;
            }
        } else {
            current += ch;
            tokenStarted = true;
        }
    }

    if (tokenStarted) {
        args.push(current);
    }
    return args;
}

function stripDangerousKeys(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
    const clean = {};
    for (const key of Object.keys(obj)) {
        if (DANGEROUS_KEYS.has(key)) continue;
        clean[key] = obj[key];
    }
    return clean;
}

function isPathInsideDir(targetPath, baseDir) {
    if (typeof targetPath !== "string" || typeof baseDir !== "string") return false;
    try {
        const realBase = fs.realpathSync(baseDir);
        const realTarget = fs.realpathSync(targetPath);
        return realTarget === realBase || realTarget.startsWith(realBase + path.sep);
    } catch {
        return false;
    }
}

function isSameRealPath(pathA, pathB) {
    if (typeof pathA !== "string" || typeof pathB !== "string") return false;
    try {
        return fs.realpathSync(pathA) === fs.realpathSync(pathB);
    } catch {
        return path.resolve(pathA) === path.resolve(pathB);
    }
}

function isSameFileIdentity(statA, statB) {
    if (!statA || !statB) return false;
    const inoA = Number(statA.ino);
    const inoB = Number(statB.ino);
    if (!Number.isFinite(inoA) || !Number.isFinite(inoB) || inoA <= 0 || inoB <= 0) {
        return false;
    }
    return Number(statA.dev) === Number(statB.dev) && inoA === inoB;
}

function isProtectedConfigPath(targetPath, protectedFile) {
    if (typeof targetPath !== "string" || typeof protectedFile !== "string") return false;
    if (!targetPath.trim() || !protectedFile.trim()) return false;
    if (isSameRealPath(targetPath, protectedFile)) return true;
    try {
        const statTarget = fs.statSync(targetPath);
        const statProtected = fs.statSync(protectedFile);
        if (isSameFileIdentity(statTarget, statProtected)) {
            return true;
        }
    } catch {
        // Fall through to parent-dir check for missing paths
    }
    try {
        const resolvedTarget = path.resolve(targetPath);
        const resolvedProtected = path.resolve(protectedFile);
        const targetParent = fs.realpathSync(path.dirname(resolvedTarget));
        const normalizedTarget = path.join(targetParent, path.basename(resolvedTarget));
        let normalizedProtected;
        try {
            normalizedProtected = fs.realpathSync(resolvedProtected);
        } catch {
            const protParent = fs.realpathSync(path.dirname(resolvedProtected));
            normalizedProtected = path.join(protParent, path.basename(resolvedProtected));
        }
        return normalizedTarget === normalizedProtected;
    } catch {
        return false;
    }
}

function sha256Buffer(buf) {
    return crypto.createHash("sha256").update(buf).digest("hex");
}

const activeFileWrites = new Map();

function serializeFileWrite(resolvedPath, taskFn) {
    const prior = activeFileWrites.get(resolvedPath) || Promise.resolve();
    const next = prior.catch(() => {}).then(taskFn);
    const tracked = next.catch(() => {}).finally(() => {
        if (activeFileWrites.get(resolvedPath) === tracked) {
            activeFileWrites.delete(resolvedPath);
        }
    });
    activeFileWrites.set(resolvedPath, tracked);
    return next;
}

async function readFileBounded(filePath, maxBytes, opts = {}) {
    if (typeof filePath !== "string" || !filePath.trim()) {
        return { ok: false, error: "Invalid file path" };
    }
    const resolved = path.resolve(filePath);
    const protectedPaths = Array.isArray(opts.protectedPaths) ? opts.protectedPaths : [];
    let fh;
    let isSymlink = false;
    try {
        const lstat = await fs.promises.lstat(resolved);
        isSymlink = Boolean(lstat.isSymbolicLink());
        fh = await fs.promises.open(resolved, "r");
        const stat = await fh.stat();
        if (!stat.isFile()) {
            return { ok: false, error: "Target is not a regular file" };
        }
        for (const protectedPath of protectedPaths) {
            if (isProtectedConfigPath(resolved, protectedPath)) {
                return {
                    ok: false,
                    error: "Protected configuration file cannot be accessed through the generic file reader."
                };
            }
            try {
                const protStat = await fs.promises.stat(protectedPath);
                if (isSameFileIdentity(stat, protStat)) {
                    return {
                        ok: false,
                        error: "Protected configuration file cannot be accessed through the generic file reader."
                    };
                }
            } catch {
                // Ignore missing protected path
            }
        }
        if (stat.size > maxBytes) {
            return {
                ok: false,
                tooLarge: true,
                size: stat.size,
                maxBytes,
                error: `File exceeds limit (${Math.round(maxBytes / (1024 * 1024))} MB).`
            };
        }

        const chunks = [];
        let totalBytes = 0;
        const scratch = Buffer.allocUnsafe(READ_CHUNK_BYTES);

        while (true) {
            const remaining = maxBytes - totalBytes;
            const toRead = Math.min(READ_CHUNK_BYTES, remaining + 1);
            const { bytesRead } = await fh.read(scratch, 0, toRead, null);
            if (bytesRead === 0) break;
            totalBytes += bytesRead;
            if (totalBytes > maxBytes) {
                return {
                    ok: false,
                    tooLarge: true,
                    size: totalBytes,
                    maxBytes,
                    error: `File exceeds limit (${Math.round(maxBytes / (1024 * 1024))} MB).`
                };
            }
            chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
        }

        const buffer = Buffer.concat(chunks, totalBytes);
        return {
            ok: true,
            buffer,
            size: totalBytes,
            meta: {
                dev: Number(stat.dev),
                ino: Number(stat.ino),
                mtimeMs: stat.mtimeMs,
                size: stat.size,
                sha256: sha256Buffer(buffer),
                isSymlink
            }
        };
    } catch (err) {
        return { ok: false, error: err && err.message ? err.message : String(err) };
    } finally {
        if (fh) {
            try { await fh.close(); } catch {}
        }
    }
}

async function writeTextFileChecked(filePath, content, expectedMeta, opts = {}) {
    if (typeof filePath !== "string" || !filePath.trim() || typeof content !== "string") {
        return { ok: false, error: "Invalid write arguments" };
    }
    const resolved = path.resolve(filePath);
    const protectedPaths = Array.isArray(opts.protectedPaths) ? opts.protectedPaths : [];
    for (const protectedPath of protectedPaths) {
        if (isProtectedConfigPath(resolved, protectedPath)) {
            return {
                ok: false,
                error: "Protected configuration file cannot be modified through the generic file editor."
            };
        }
    }

    const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0
        ? opts.maxBytes
        : MAX_TEXT_FILE_BYTES;
    const buf = Buffer.from(content, "utf8");
    if (buf.length > maxBytes) {
        return {
            ok: false,
            tooLarge: true,
            size: buf.length,
            maxBytes,
            error: `File exceeds built-in editor limit (${Math.round(maxBytes / (1024 * 1024))} MB).`
        };
    }

    const requireMeta = opts.requireMeta !== false;
    const hasValidMeta = Boolean(
        expectedMeta &&
        typeof expectedMeta === "object" &&
        Number.isFinite(Number(expectedMeta.dev)) &&
        Number.isFinite(Number(expectedMeta.ino)) &&
        Number.isFinite(Number(expectedMeta.mtimeMs)) &&
        Number.isFinite(Number(expectedMeta.size))
    );
    if (requireMeta && !hasValidMeta) {
        return { ok: false, conflict: true, error: "Missing file identity metadata; reopen file before saving." };
    }

    return serializeFileWrite(resolved, async () => {
        let fh;
        let writeStarted = false;
        let originalBuf = null;
        try {
            const lstat = await fs.promises.lstat(resolved);
            if (lstat.isSymbolicLink()) {
                return { ok: false, error: "Refused to overwrite symbolic link." };
            }
            if (!lstat.isFile()) {
                return { ok: false, error: "Target is not a regular file." };
            }

            const flags = fs.constants.O_RDWR | (
                process.platform !== "win32" && typeof fs.constants.O_NOFOLLOW === "number"
                    ? fs.constants.O_NOFOLLOW
                    : 0
            );
            fh = await fs.promises.open(resolved, flags);
            const fstat = await fh.stat();
            if (!fstat.isFile()) {
                return { ok: false, error: "Target is not a regular file." };
            }
            for (const protectedPath of protectedPaths) {
                try {
                    const protStat = await fs.promises.stat(protectedPath);
                    if (isSameFileIdentity(fstat, protStat)) {
                        return {
                            ok: false,
                            error: "Protected configuration file cannot be modified through the generic file editor."
                        };
                    }
                } catch {
                    // Ignore missing protected path
                }
            }
            if (fstat.size > maxBytes) {
                return {
                    ok: false,
                    tooLarge: true,
                    size: fstat.size,
                    maxBytes,
                    error: `File exceeds built-in editor limit (${Math.round(maxBytes / (1024 * 1024))} MB).`
                };
            }

            if (fstat.size === 0) {
                originalBuf = Buffer.alloc(0);
            } else {
                const snapshot = Buffer.allocUnsafe(fstat.size);
                let readPos = 0;
                while (readPos < fstat.size) {
                    const { bytesRead } = await fh.read(snapshot, readPos, fstat.size - readPos, readPos);
                    if (bytesRead <= 0) break;
                    readPos += bytesRead;
                }
                originalBuf = readPos < fstat.size ? snapshot.subarray(0, readPos) : snapshot;
            }

            if (hasValidMeta) {
                const sameIdentity = (
                    Number(fstat.dev) === Number(expectedMeta.dev) &&
                    Number(fstat.ino) === Number(expectedMeta.ino)
                );
                const expectedHash = (typeof expectedMeta.sha256 === "string" && /^[a-f0-9]{64}$/.test(expectedMeta.sha256))
                    ? expectedMeta.sha256
                    : null;
                const sameRevision = expectedHash
                    ? (fstat.size === Number(expectedMeta.size) && sha256Buffer(originalBuf) === expectedHash)
                    : (Math.abs(fstat.mtimeMs - Number(expectedMeta.mtimeMs)) < 1 && fstat.size === Number(expectedMeta.size));
                if (!sameIdentity || !sameRevision) {
                    return {
                        ok: false,
                        conflict: true,
                        error: "File was moved, replaced, or modified externally since it was opened. Save aborted."
                    };
                }
            }

            writeStarted = true;
            let offset = 0;
            while (offset < buf.length) {
                const { bytesWritten } = await fh.write(buf, offset, buf.length - offset, offset);
                if (bytesWritten <= 0) {
                    throw new Error("Short write while saving file");
                }
                offset += bytesWritten;
            }
            if (buf.length < fstat.size) {
                await fh.truncate(buf.length);
            }
            await fh.sync();

            const newStat = await fh.stat();
            return {
                ok: true,
                meta: {
                    dev: Number(newStat.dev),
                    ino: Number(newStat.ino),
                    mtimeMs: newStat.mtimeMs,
                    size: newStat.size,
                    sha256: sha256Buffer(buf),
                    isSymlink: false
                }
            };
        } catch (err) {
            if (writeStarted && fh && originalBuf !== null) {
                try {
                    let restoreOffset = 0;
                    while (restoreOffset < originalBuf.length) {
                        const { bytesWritten } = await fh.write(
                            originalBuf,
                            restoreOffset,
                            originalBuf.length - restoreOffset,
                            restoreOffset
                        );
                        if (bytesWritten <= 0) break;
                        restoreOffset += bytesWritten;
                    }
                    await fh.truncate(originalBuf.length);
                    await fh.sync();
                } catch {
                    // Best-effort rollback only; surface original write/sync error below
                }
            }
            if (err && err.code === "ELOOP") {
                return { ok: false, error: "Refused to overwrite symbolic link." };
            }
            return { ok: false, error: err && err.message ? err.message : String(err) };
        } finally {
            if (fh) {
                try { await fh.close(); } catch {}
            }
        }
    });
}

function isValidPingTarget(target) {
    if (typeof target !== "string") return false;
    if (target.length === 0 || target.length > 253) return false;
    if (/[\s\x00-\x1f\x7f]/.test(target)) return false;
    if (net.isIP(target) !== 0) return true;
    return PING_HOSTNAME_RE.test(target);
}

function sha256Text(text) {
    return crypto.createHash("sha256").update(String(text === undefined || text === null ? "" : text), "utf8").digest("hex");
}

function isSafeKeyboardCmd(val) {
    if (typeof val !== "string") return true;
    if (val.length === 0) return true;
    if (Array.from(val).length <= 1) return true;
    if (ALLOWED_KB_ESCAPED_DIRECTIVES.has(val)) return true;
    if (SAFE_VT_SEQUENCES.has(val)) return true;
    if (/^~~~CTRLSEQ(?:[1-9]|1\d|2[01])~~~$/.test(val)) return true;
    if (val.startsWith("~~~CTRLSEQ1~~~")) {
        const rest = val.slice("~~~CTRLSEQ1~~~".length);
        if (/^(?:O[A-DP-S]|\[(?:3|15|17|18|19|20|21|22|23|24)~|\[[HF])$/.test(rest)) return true;
        if (Array.from(rest).length === 1 && !/[\x00-\x1f\x7f]/.test(rest)) return true;
        return false;
    }
    if (val.startsWith("\x1b")) {
        const rest = val.slice(1);
        if (Array.from(rest).length === 1 && !/[\x00-\x1f\x7f\[]/.test(rest)) return true;
        return false;
    }
    return false;
}

function analyzeExternalKeyboard(layout) {
    const samples = [];
    let macroCount = 0;
    if (!layout || typeof layout !== "object") {
        return { hasExternalMacros: false, macroCount: 0, samples };
    }
    for (const rowKeys of Object.values(layout)) {
        if (!Array.isArray(rowKeys)) continue;
        for (const keyObj of rowKeys) {
            if (!keyObj || typeof keyObj !== "object") continue;
            for (const [prop, val] of Object.entries(keyObj)) {
                if (!prop.endsWith("cmd") || typeof val !== "string") continue;
                if (!isSafeKeyboardCmd(val)) {
                    macroCount++;
                    if (samples.length < 5) {
                        const snippet = val.length > 32 ? val.slice(0, 32) + "..." : val;
                        samples.push(`${prop}: ${JSON.stringify(snippet)}`);
                    }
                }
            }
        }
    }
    return {
        hasExternalMacros: macroCount > 0,
        macroCount,
        samples
    };
}

function isAuthorizedSender(event, expectedUiUrl, expectedWebContents) {
    if (!expectedUiUrl || typeof expectedUiUrl !== "string") return false;
    if (!event || !event.sender || event.sender.isDestroyed()) return false;
    if (expectedWebContents !== undefined && expectedWebContents !== null) {
        const wc = typeof expectedWebContents === "function"
            ? expectedWebContents()
            : expectedWebContents;
        if (!wc || (typeof wc.isDestroyed === "function" && wc.isDestroyed()) || event.sender !== wc) {
            return false;
        }
    }
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) return false;
    const frameUrl = event.senderFrame.url;
    if (typeof frameUrl !== "string") return false;
    return frameUrl.split("#")[0].split("?")[0] === expectedUiUrl;
}

function sanitizeCssColor(val, fallback = "#000000") {
    if (typeof val !== "string") return fallback;
    const trimmed = val.trim();
    if (/^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.,\s%]+\)|hsla?\(\s*[\d.,\s%deg]+\)|[a-zA-Z]{1,32})$/.test(trimmed)) {
        return trimmed;
    }
    return fallback;
}

function clampColorByte(val, fallback = 255) {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(255, Math.max(0, Math.round(num)));
}

function sanitizeFontName(val, fallback = "") {
    if (typeof val !== "string") return fallback;
    const cleaned = val.trim().slice(0, 128);
    if (!cleaned) return fallback;
    if (!/^[a-zA-Z0-9\s._-]+$/.test(cleaned)) return fallback;
    return cleaned;
}

function sanitizeThemeForRenderer(rawTheme) {
    const src = stripDangerousKeys(rawTheme);
    const srcColors = stripDangerousKeys(src.colors);
    const srcCss = stripDangerousKeys(src.cssvars);
    const srcTerm = stripDangerousKeys(src.terminal);
    const srcGlobe = stripDangerousKeys(src.globe);

    const colors = {
        r: clampColorByte(srcColors.r, 255),
        g: clampColorByte(srcColors.g, 255),
        b: clampColorByte(srcColors.b, 255),
        black: sanitizeCssColor(srcColors.black, "#000000"),
        light_black: sanitizeCssColor(srcColors.light_black, "#05080d"),
        grey: sanitizeCssColor(srcColors.grey, "#262827"),
        red: sanitizeCssColor(srcColors.red, "red"),
        yellow: sanitizeCssColor(srcColors.yellow, "yellow")
    };
    for (const [k, v] of Object.entries(srcColors)) {
        if (Object.prototype.hasOwnProperty.call(colors, k)) continue;
        if (typeof v === "string") {
            const safeColor = sanitizeCssColor(v, "");
            if (safeColor) colors[k] = safeColor;
        } else if (typeof v === "number" && Number.isFinite(v)) {
            colors[k] = clampColorByte(v, 0);
        }
    }

    const cssvars = {
        font_main: sanitizeFontName(srcCss.font_main, "United Sans Medium"),
        font_main_light: sanitizeFontName(srcCss.font_main_light, "United Sans Light")
    };
    for (const [k, v] of Object.entries(srcCss)) {
        if (Object.prototype.hasOwnProperty.call(cssvars, k)) continue;
        if (typeof v === "string") {
            const safeFont = sanitizeFontName(v, "");
            if (safeFont) cssvars[k] = safeFont;
        }
    }

    const allowedCursorStyles = new Set(["block", "underline", "bar"]);
    const terminal = {
        fontFamily: sanitizeFontName(srcTerm.fontFamily, "Fira Mono"),
        cursorStyle: (typeof srcTerm.cursorStyle === "string" && allowedCursorStyles.has(srcTerm.cursorStyle))
            ? srcTerm.cursorStyle
            : "block"
    };
    if (srcTerm.foreground !== undefined) terminal.foreground = sanitizeCssColor(srcTerm.foreground, "#ffffff");
    if (srcTerm.background !== undefined) terminal.background = sanitizeCssColor(srcTerm.background, "#000000");
    if (srcTerm.cursor !== undefined) terminal.cursor = sanitizeCssColor(srcTerm.cursor, "#ffffff");
    if (srcTerm.cursorAccent !== undefined) terminal.cursorAccent = sanitizeCssColor(srcTerm.cursorAccent, "#000000");
    if (srcTerm.selection !== undefined) terminal.selection = sanitizeCssColor(srcTerm.selection, "rgba(255,255,255,0.3)");
    if (srcTerm.selectionBackground !== undefined) terminal.selectionBackground = sanitizeCssColor(srcTerm.selectionBackground, "rgba(255,255,255,0.3)");
    if (Array.isArray(srcTerm.colorFilter)) {
        terminal.colorFilter = srcTerm.colorFilter.filter(item => typeof item === "string");
    }
    for (const [k, v] of Object.entries(srcTerm)) {
        if (Object.prototype.hasOwnProperty.call(terminal, k)) continue;
        if (typeof v === "boolean") {
            terminal[k] = v;
        } else if (typeof v === "number" && Number.isFinite(v)) {
            terminal[k] = v;
        } else if (typeof v === "string" && /^font/i.test(k)) {
            const safeFont = sanitizeFontName(v, "");
            if (safeFont) terminal[k] = safeFont;
        } else if (typeof v === "string") {
            const safeColor = sanitizeCssColor(v, "");
            if (safeColor) terminal[k] = safeColor;
        }
    }

    const globe = {};
    for (const [k, v] of Object.entries(srcGlobe)) {
        if (typeof v === "string") {
            const safeColor = sanitizeCssColor(v, "");
            if (safeColor) globe[k] = safeColor;
        } else if (typeof v === "number" && Number.isFinite(v)) {
            globe[k] = v;
        } else if (typeof v === "boolean") {
            globe[k] = v;
        }
    }

    const out = { colors, cssvars, terminal, globe };
    if (typeof src.injectCSS === "string") {
        out.injectCSS = src.injectCSS;
    }
    return out;
}

function sanitizeSettingsForRenderer(raw) {
    const copy = stripDangerousKeys(raw);
    const hasKey = typeof copy.maxmindLicenseKey === "string" && copy.maxmindLicenseKey.trim().length > 0;
    copy.maxmindLicenseKey = "";
    copy.hasMaxmindLicenseKey = hasKey;
    delete copy.clearMaxmindLicenseKey;
    return copy;
}

const SETTING_BOOL_DEFAULTS = Object.freeze({
    termLigatures: true,
    allowWindowed: true,
    fsAutoCd: true,
    checkForUpdates: false,
    offlineMode: false,
    audio: false,
    disableFeedbackAudio: false,
    nointro: false,
    nocursor: false,
    excludeThreadsFromToplist: false,
    hideDotfiles: false,
    fsListView: false,
    experimentalGlobeFeatures: false,
    experimentalFeatures: false
});

function canonicalizeForCompare(val) {
    if (Array.isArray(val)) return val.map(canonicalizeForCompare);
    if (val && typeof val === "object") {
        const clean = stripDangerousKeys(val);
        const sorted = {};
        for (const k of Object.keys(clean).sort()) {
            sorted[k] = canonicalizeForCompare(clean[k]);
        }
        return sorted;
    }
    return val;
}

function normalizeSettingField(key, val) {
    if (key === "shellArgs") {
        return Array.isArray(val) ? val.join(" ") : (val === undefined || val === null ? "" : String(val));
    }
    if (key === "env") {
        if (val && typeof val === "object" && !Array.isArray(val)) return stripDangerousKeys(val);
        if (typeof val === "string") {
            const trimmed = val.trim();
            if (trimmed.startsWith("{")) {
                try {
                    const parsed = JSON.parse(trimmed);
                    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                        return stripDangerousKeys(parsed);
                    }
                } catch {}
            }
            return trimmed;
        }
        return "";
    }
    if (Object.prototype.hasOwnProperty.call(SETTING_BOOL_DEFAULTS, key)) {
        if (typeof val === "boolean") return val;
        if (val === undefined || val === null) return SETTING_BOOL_DEFAULTS[key];
        return val === "true" || val === true;
    }
    if (key === "keepGeometry") {
        if (val === undefined || val === null) return undefined;
        if (typeof val === "boolean") return val;
        return val === "true" || val === true;
    }
    if (key === "clockHours") {
        return Number(val) === 12 ? 12 : 24;
    }
    if (key === "audioVolume") {
        if (val === undefined || val === null || val === "") return 1;
        const n = Number(val);
        return Number.isFinite(n) ? n : 1;
    }
    if (key === "port") {
        if (val === undefined || val === null || val === "") return 3000;
        const n = Number(val);
        return Number.isFinite(n) ? n : 3000;
    }
    if (key === "termFontSize") {
        if (val === undefined || val === null || val === "") return 15;
        const n = Number(val);
        return Number.isFinite(n) ? n : 15;
    }
    if (key === "monitor") {
        if (val === undefined || val === null || val === "") return undefined;
        const n = Number(val);
        return Number.isFinite(n) ? n : undefined;
    }
    if (key === "pingAddr") return (typeof val === "string" && val.length > 0) ? val : "1.1.1.1";
    if (key === "keyboard") return (typeof val === "string" && val.length > 0) ? val : "en-US";
    if (key === "theme") return (typeof val === "string" && val.length > 0) ? val : "tron";
    if (key === "maxmindAccountId" || key === "termFontFamily" || key === "geoipDbPath" || key === "iface") {
        return typeof val === "string" ? val.trim() : "";
    }
    return (val === undefined || val === null) ? "" : val;
}

function settingsValuesEqual(a, b) {
    if (a === b) return true;
    if (typeof a === "number" && typeof b === "number") {
        return Number.isFinite(a) && Number.isFinite(b) && a === b;
    }
    if (a && b && typeof a === "object" && typeof b === "object") {
        return JSON.stringify(canonicalizeForCompare(a)) === JSON.stringify(canonicalizeForCompare(b));
    }
    return false;
}

function detectSettingsConflicts(existing, patch, baseValues) {
    const cur = stripDangerousKeys(existing);
    const incoming = stripDangerousKeys(patch);
    const base = stripDangerousKeys(baseValues);
    const conflicts = [];
    const addConflict = key => {
        if (!conflicts.includes(key)) conflicts.push(key);
    };

    const touchesSecret = (
        Object.prototype.hasOwnProperty.call(incoming, "maxmindLicenseKey") ||
        Object.prototype.hasOwnProperty.call(incoming, "clearMaxmindLicenseKey")
    );
    if (touchesSecret && Object.prototype.hasOwnProperty.call(base, "hasMaxmindLicenseKey")) {
        const curHasKey = typeof cur.maxmindLicenseKey === "string" && cur.maxmindLicenseKey.trim().length > 0;
        if (curHasKey !== Boolean(base.hasMaxmindLicenseKey)) {
            addConflict("maxmindLicenseKey");
        }
    }

    const skipKeys = new Set([
        "maxmindLicenseKey",
        "clearMaxmindLicenseKey",
        "hasMaxmindLicenseKey",
        "trustedExternalAssets",
        "nointroOverride",
        "nocursorOverride"
    ]);
    for (const key of Object.keys(incoming)) {
        if (skipKeys.has(key)) continue;
        if (!Object.prototype.hasOwnProperty.call(base, key)) continue;
        const curVal = normalizeSettingField(key, cur[key]);
        const baseVal = normalizeSettingField(key, base[key]);
        const nextVal = normalizeSettingField(key, incoming[key]);
        if (!settingsValuesEqual(curVal, baseVal) && !settingsValuesEqual(curVal, nextVal)) {
            addConflict(key);
        }
    }
    return conflicts;
}

function mergeSettingsPreservingSecrets(existing, patch, opts = {}) {
    const base = stripDangerousKeys(existing);
    const incoming = stripDangerousKeys(patch);
    const merged = Object.assign({}, base, incoming);
    const allowTrustUpdate = Boolean(opts && opts.allowTrustUpdate === true);

    if (merged.env && typeof merged.env === "object" && !Array.isArray(merged.env)) {
        merged.env = stripDangerousKeys(merged.env);
    }

    if (allowTrustUpdate && incoming.trustedExternalAssets && typeof incoming.trustedExternalAssets === "object" && !Array.isArray(incoming.trustedExternalAssets)) {
        merged.trustedExternalAssets = stripDangerousKeys(incoming.trustedExternalAssets);
    } else if (base.trustedExternalAssets && typeof base.trustedExternalAssets === "object" && !Array.isArray(base.trustedExternalAssets)) {
        merged.trustedExternalAssets = stripDangerousKeys(base.trustedExternalAssets);
    } else {
        delete merged.trustedExternalAssets;
    }

    if (incoming.clearMaxmindLicenseKey === true) {
        merged.maxmindLicenseKey = "";
    } else if (typeof incoming.maxmindLicenseKey === "string" && incoming.maxmindLicenseKey.trim().length > 0) {
        merged.maxmindLicenseKey = incoming.maxmindLicenseKey.trim();
    } else {
        merged.maxmindLicenseKey = typeof base.maxmindLicenseKey === "string" ? base.maxmindLicenseKey : "";
    }

    delete merged.hasMaxmindLicenseKey;
    delete merged.clearMaxmindLicenseKey;
    delete merged.nointroOverride;
    delete merged.nocursorOverride;

    Object.keys(merged).forEach(key => {
        if (merged[key] === "undefined" || typeof merged[key] === "undefined") {
            delete merged[key];
        }
    });

    return merged;
}

function parseColorFilterSteps(rawFilter) {
    if (!Array.isArray(rawFilter) || rawFilter.length === 0) return null;
    const steps = [];
    for (const step of rawFilter) {
        if (typeof step !== "string") return null;
        const openIdx = step.indexOf("(");
        const closeIdx = step.indexOf(")");
        if (openIdx <= 0 || closeIdx < openIdx) return null;

        const func = step.slice(0, openIdx).trim();
        if (ZERO_ARG_COLOR_FUNCS.has(func)) {
            steps.push({ func, arg: [] });
            continue;
        }
        if (!ONE_ARG_COLOR_FUNCS.has(func)) {
            return null;
        }
        const argStr = step.slice(openIdx + 1, closeIdx).trim();
        if (argStr.length === 0) return null;
        const num = Number(argStr);
        if (!Number.isFinite(num)) return null;
        steps.push({ func, arg: [num] });
    }
    return steps;
}

function resolveThemePalette(theme) {
    const colors = (theme && theme.colors && typeof theme.colors === "object") ? theme.colors : {};
    const term = (theme && theme.terminal && typeof theme.terminal === "object") ? theme.terminal : {};

    const r = Number.isFinite(Number(colors.r)) ? Number(colors.r) : 255;
    const g = Number.isFinite(Number(colors.g)) ? Number(colors.g) : 255;
    const b = Number.isFinite(Number(colors.b)) ? Number(colors.b) : 255;
    const themeColor = `rgb(${r}, ${g}, ${b})`;

    const filterSteps = parseColorFilterSteps(term.colorFilter);
    const defaultColorify = (base, target) => Color(base).grayscale().mix(Color(target), 0.3).hex();

    const colorify = filterSteps
        ? (base, target) => {
            try {
                let c = Color(base);
                const t = Color(target);
                for (const step of filterSteps) {
                    if (step.func === "mix") {
                        c = c.mix(t, ...step.arg);
                    } else {
                        c = c[step.func](...step.arg);
                    }
                }
                return c.hex();
            } catch {
                return defaultColorify(base, target);
            }
        }
        : defaultColorify;

    const palette = {
        foreground: term.foreground,
        background: term.background,
        cursor: term.cursor,
        cursorAccent: term.cursorAccent,
        selectionBackground: term.selectionBackground || term.selection
    };

    for (const [key, fallbackHex] of Object.entries(ANSI_BASE_HEX)) {
        palette[key] = colors[key] || colorify(fallbackHex, themeColor);
    }

    return palette;
}

function atomicWriteFileSync(targetPath, data, opts) {
    let encoding;
    let mode;
    if (typeof opts === "string") {
        encoding = opts;
    } else if (opts && typeof opts === "object") {
        encoding = opts.encoding;
        mode = opts.mode;
    }

    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    try {
        const writeOpts = {};
        if (typeof encoding === "string") writeOpts.encoding = encoding;
        if (typeof mode === "number") writeOpts.mode = mode;

        if (Object.keys(writeOpts).length > 0) {
            fs.writeFileSync(tmpPath, data, writeOpts);
        } else {
            fs.writeFileSync(tmpPath, data);
        }
        if (typeof mode === "number" && process.platform !== "win32") {
            try {
                fs.chmodSync(tmpPath, mode);
            } catch {}
        }
        fs.renameSync(tmpPath, targetPath);
    } catch (err) {
        try { fs.unlinkSync(tmpPath); } catch {}
        throw err;
    }
}

function ensureStrictFileMode(filePath, mode = 0o600) {
    if (process.platform === "win32") return;
    try {
        if (fs.existsSync(filePath)) {
            fs.chmodSync(filePath, mode);
        }
    } catch {}
}

module.exports = {
    MAX_TEXT_FILE_BYTES,
    MAX_PDF_FILE_BYTES,
    ALLOWED_PING_PORTS,
    ALLOWED_LOG_LEVELS,
    ALLOWED_KB_ESCAPED_DIRECTIVES,
    SAFE_VT_SEQUENCES,
    SI_ALLOWED_METHODS,
    DANGEROUS_KEYS,
    stripDangerousKeys,
    isSafeExternalUrl,
    isSafeAssetName,
    isPathInsideDir,
    isSameRealPath,
    isSameFileIdentity,
    isProtectedConfigPath,
    readFileBounded,
    writeTextFileChecked,
    isValidPingTarget,
    sha256Text,
    isSafeKeyboardCmd,
    analyzeExternalKeyboard,
    isAuthorizedSender,
    sanitizeCssColor,
    clampColorByte,
    sanitizeFontName,
    sanitizeThemeForRenderer,
    parseShellArgs,
    sanitizeSettingsForRenderer,
    settingsValuesEqual,
    detectSettingsConflicts,
    mergeSettingsPreservingSecrets,
    parseColorFilterSteps,
    resolveThemePalette,
    atomicWriteFileSync,
    ensureStrictFileMode
};
