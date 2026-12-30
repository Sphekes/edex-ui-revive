const fs = require("fs");
const path = require("path");
const os = require("os");
const net = require("net");
const https = require("https");
const { pathToFileURL } = require("url");
const mime = require("mime-types");
const { GeoIPManager } = require("../classes/geoip.class.js");
const {
    MAX_TEXT_FILE_BYTES,
    MAX_PDF_FILE_BYTES,
    ALLOWED_PING_PORTS,
    isSafeExternalUrl,
    isSafeAssetName,
    isPathInsideDir,
    isProtectedConfigPath,
    readFileBounded,
    writeTextFileChecked,
    isValidPingTarget,
    sha256Text,
    analyzeExternalKeyboard,
    isAuthorizedSender,
    stripDangerousKeys,
    sanitizeSettingsForRenderer,
    detectSettingsConflicts,
    mergeSettingsPreservingSecrets,
    sanitizeThemeForRenderer,
    resolveThemePalette,
    atomicWriteFileSync
} = require("./security.js");

const MAX_PUBLIC_IP_BYTES = 64 * 1024;
const MAX_UPDATE_RESP_BYTES = 256 * 1024;
const MAX_GEOIP_BATCH = 500;

function readJsonSafe(filePath, fallback) {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
        return fallback;
    }
}

function detectArchLinux() {
    if (process.platform !== "linux") return false;
    try {
        if (!fs.existsSync("/etc/os-release")) return false;
        return fs.readFileSync("/etc/os-release", "utf8").toLowerCase().includes("arch");
    } catch {
        return false;
    }
}

function compareSemverLoose(latestTag, currentVersion) {
    const cleanLatest = String(latestTag || "").replace(/^v/i, "").replace(/-.*$/, "");
    const cleanCurrent = String(currentVersion || "").replace(/^v/i, "").replace(/-.*$/, "");
    if (cleanLatest === cleanCurrent) return 0;

    const a = cleanLatest.split(".").map(n => parseInt(n, 10) || 0);
    const b = cleanCurrent.split(".").map(n => parseInt(n, 10) || 0);
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
        const av = a[i] || 0;
        const bv = b[i] || 0;
        if (av > bv) return 1;
        if (av < bv) return -1;
    }
    return 0;
}

function registerMainIpc(ctx) {
    const {
        app,
        BrowserWindow,
        clipboard,
        shell,
        screen,
        ipc,
        signale,
        rootDir,
        userDataDir,
        settingsFile,
        shortcutsFile,
        lastWindowStateFile,
        themesDir,
        innerThemesDir,
        keyboardsDir,
        innerKblayoutsDir,
        fontsDir,
        expectedUiUrl,
        getExpectedWebContents,
        getTerminalBySessionId,
        isWayland,
        getWin,
        getSettings,
        setSettings,
        getThemeOverride,
        setThemeOverride,
        getKbOverride,
        setKbOverride,
        spawnExtraTty,
        callSi
    } = ctx;

    const handleSecure = (channel, handler) => {
        ipc.handle(channel, (e, ...args) => {
            if (!isAuthorizedSender(e, expectedUiUrl, getExpectedWebContents)) {
                signale.warn(`Blocked unauthorized IPC call on ${channel}`);
                throw new Error("Unauthorized IPC sender");
            }
            return handler(e, ...args);
        });
    };

    const isBuiltInAssetFile = (userPath, innerDir, fileName) => {
        if (!innerDir || !fileName) return false;
        const innerPath = path.join(innerDir, fileName);
        if (!fs.existsSync(innerPath) || !isPathInsideDir(innerPath, innerDir)) return false;
        try {
            const innerBuf = fs.readFileSync(innerPath);
            const userBuf = fs.readFileSync(userPath);
            return Buffer.compare(innerBuf, userBuf) === 0;
        } catch {
            return false;
        }
    };

    const getTrustedAssetsMap = () => {
        const s = getSettings() || {};
        if (s.trustedExternalAssets && typeof s.trustedExternalAssets === "object" && !Array.isArray(s.trustedExternalAssets)) {
            return stripDangerousKeys(s.trustedExternalAssets);
        }
        return {};
    };

    const resolveStrictBoundLocalAddress = (settings, requestedLocal) => {
        if (settings && settings.offlineMode === true) {
            return { blocked: true, error: "Offline mode enabled" };
        }
        const boundIface = (settings && typeof settings.iface === "string") ? settings.iface.trim() : "";
        if (boundIface.length > 0) {
            const ifaces = os.networkInterfaces();
            const entries = ifaces[boundIface];
            const ipv4Entry = Array.isArray(entries)
                ? entries.find(addr => addr && !addr.internal && (addr.family === "IPv4" || addr.family === 4))
                : null;
            if (!ipv4Entry || !ipv4Entry.address) {
                return { blocked: true, error: "Configured network interface is unavailable" };
            }
            return { blocked: false, localAddress: ipv4Entry.address };
        }
        if (requestedLocal !== undefined && requestedLocal !== "") {
            if (typeof requestedLocal !== "string" || net.isIP(requestedLocal) === 0) {
                return { blocked: true, error: "Invalid localAddress" };
            }
            return { blocked: false, localAddress: requestedLocal };
        }
        return { blocked: false, localAddress: undefined };
    };

    const isArchLinux = detectArchLinux();
    let cachedBootLog = null;
    let cachedGlobeGrid = null;
    let cachedFileIcons = null;
    let cachedUsernamePromise = null;

    const getUsername = () => {
        if (!cachedUsernamePromise) {
            cachedUsernamePromise = Promise.resolve()
                .then(() => require("username")())
                .catch(() => {
                    try {
                        return os.userInfo().username || null;
                    } catch {
                        return null;
                    }
                });
        }
        return cachedUsernamePromise;
    };

    const getTargetWindow = sender => {
        if (sender && !sender.isDestroyed()) {
            const bw = BrowserWindow.fromWebContents(sender);
            if (bw && !bw.isDestroyed()) return bw;
        }
        const fallback = getWin();
        return (fallback && !fallback.isDestroyed()) ? fallback : null;
    };

    // Main-process singleton GeoIPManager (keeps MaxMind credentials strictly in main process)
    let geoLookup = { get: () => null };
    let geoProvider = "loading";
    let geoInitGeneration = 0;
    let activeGeoAbortController = null;
    let netPolicyVersion = 0;
    const activeNetDisposers = new Set();

    const trackNetDisposer = disposer => {
        activeNetDisposers.add(disposer);
        return () => {
            activeNetDisposers.delete(disposer);
        };
    };

    const abortActiveGeoip = (reason = "GeoIP download cancelled") => {
        if (!activeGeoAbortController) return;
        const controller = activeGeoAbortController;
        activeGeoAbortController = null;
        try {
            controller.abort(new Error(reason));
        } catch {
            try { controller.abort(); } catch {}
        }
    };

    const cancelAllInFlightNet = (reason = "Network policy changed") => {
        netPolicyVersion += 1;
        geoInitGeneration += 1;
        abortActiveGeoip(reason);
        const disposers = Array.from(activeNetDisposers);
        activeNetDisposers.clear();
        for (const dispose of disposers) {
            try { dispose(reason); } catch {}
        }
    };

    const broadcastGeoStatus = () => {
        for (const bw of BrowserWindow.getAllWindows()) {
            if (bw && !bw.isDestroyed() && bw.webContents && !bw.webContents.isDestroyed()) {
                bw.webContents.send("net:geoip-status", { provider: geoProvider });
            }
        }
    };

    const getSettingsFileSig = () => {
        try {
            const st = fs.statSync(settingsFile);
            return `${st.dev}:${st.ino}:${st.mtimeMs}:${st.size}`;
        } catch {
            return "";
        }
    };

    let lastSettingsStatSig = getSettingsFileSig();
    let settingsWatcher = null;
    let settingsWatchTimer = null;

    const broadcastSettingsChanged = sanitized => {
        for (const bw of BrowserWindow.getAllWindows()) {
            if (bw && !bw.isDestroyed() && bw.webContents && !bw.webContents.isDestroyed()) {
                bw.webContents.send("config:settings-changed", sanitized);
            }
        }
    };

    const refreshSettingsFromDiskIfChanged = (force = false) => {
        const sig = getSettingsFileSig();
        if (!force && (!sig || sig === lastSettingsStatSig)) {
            return getSettings() || {};
        }
        const disk = readJsonSafe(settingsFile, null);
        if (!disk || typeof disk !== "object" || Array.isArray(disk)) {
            return getSettings() || {};
        }
        const prev = getSettings() || {};
        lastSettingsStatSig = sig;
        const offlineChanged = (prev.offlineMode === true) !== (disk.offlineMode === true);
        const ifaceChanged = String(prev.iface || "").trim() !== String(disk.iface || "").trim();
        const geoChanged = (
            prev.maxmindAccountId !== disk.maxmindAccountId ||
            prev.maxmindLicenseKey !== disk.maxmindLicenseKey ||
            prev.geoipDbPath !== disk.geoipDbPath ||
            offlineChanged ||
            ifaceChanged
        );
        setSettings(disk);
        if (offlineChanged || ifaceChanged) {
            cancelAllInFlightNet(disk.offlineMode === true ? "Offline mode enabled" : "Network interface changed");
        }
        if (geoChanged) {
            initGeoip(disk);
        }
        broadcastSettingsChanged(sanitizeSettingsForRenderer(disk));
        return disk;
    };

    const initGeoip = settings => {
        const gen = ++geoInitGeneration;
        abortActiveGeoip("GeoIP reinitialized");
        const controller = new AbortController();
        activeGeoAbortController = controller;

        const applyResult = res => {
            if (gen !== geoInitGeneration || controller.signal.aborted || !res || !res.lookup) return;
            geoLookup = res.lookup;
            geoProvider = res.provider || "none";
            if (geoProvider === "none") {
                signale.note("NetStat: GeoIP running in fallback mode (no database)");
            } else {
                signale.info(`NetStat: GeoIP ready (provider: ${geoProvider})`);
            }
            broadcastGeoStatus();
        };

        const manager = new GeoIPManager({
            cacheDir: path.join(userDataDir, "geoIPcache"),
            settings: settings || {},
            signal: controller.signal,
            isOffline: () => Boolean(refreshSettingsFromDiskIfChanged(false).offlineMode === true),
            resolveLocalAddress: () => resolveStrictBoundLocalAddress(refreshSettingsFromDiskIfChanged(false)),
            logger: (level, msg) => {
                if (typeof signale[level] === "function") {
                    signale[level](msg);
                } else {
                    signale.info(msg);
                }
            }
        });

        manager.init(applyResult).then(applyResult).catch(() => {
            applyResult({ lookup: { get: () => null }, provider: "none", dbPath: null });
        });
    };

    initGeoip(getSettings());

    try {
        const settingsDir = path.dirname(settingsFile);
        const settingsBaseName = path.basename(settingsFile);
        if (fs.existsSync(settingsDir)) {
            settingsWatcher = fs.watch(settingsDir, (eventType, filename) => {
                if (filename && String(filename) !== settingsBaseName) return;
                if (settingsWatchTimer) clearTimeout(settingsWatchTimer);
                settingsWatchTimer = setTimeout(() => {
                    settingsWatchTimer = null;
                    refreshSettingsFromDiskIfChanged(false);
                }, 50);
                if (typeof settingsWatchTimer.unref === "function") settingsWatchTimer.unref();
            });
            settingsWatcher.on("error", () => {
                if (settingsWatcher) {
                    try { settingsWatcher.close(); } catch {}
                    settingsWatcher = null;
                }
            });
            if (typeof settingsWatcher.unref === "function") settingsWatcher.unref();
        }
    } catch {}

    const lookupGeoCoords = ip => {
        if (typeof ip !== "string" || ip.length === 0 || ip.length > 64) return null;
        try {
            const res = geoLookup.get(ip);
            if (res && res.location && typeof res.location.latitude === "number" && typeof res.location.longitude === "number") {
                return {
                    latitude: res.location.latitude,
                    longitude: res.location.longitude
                };
            }
        } catch {}
        return null;
    };

    // Per-webContents fs.watch tracker (cleaned up on navigation or destroy)
    const dirWatchers = new Map();

    const closeWatcherFor = wcId => {
        const entry = dirWatchers.get(wcId);
        if (!entry) return;
        dirWatchers.delete(wcId);
        try {
            entry.watcher.close();
        } catch {}
    };

    // --- app & shell ---
    handleSecure("app:getBootstrap", async () => {
        const rawSettings = readJsonSafe(settingsFile, getSettings() || {});
        const username = await getUsername();
        return {
            version: app.getVersion(),
            electronVersion: process.versions.electron,
            platform: process.platform,
            isWayland,
            isArchLinux,
            username,
            nointroOverride: process.argv.includes("--nointro"),
            nocursorOverride: process.argv.includes("--nocursor"),
            displayCount: screen.getAllDisplays().length,
            paths: {
                userData: userDataDir,
                settingsFile,
                shortcutsFile,
                themesDir,
                keyboardsDir,
                fontsDir
            },
            urls: {
                pdfjsUrl: pathToFileURL(path.join(rootDir, "node_modules", "pdfjs-dist", "build", "pdf.min.mjs")).href,
                pdfWorkerUrl: pathToFileURL(path.join(rootDir, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs")).href
            },
            settings: sanitizeSettingsForRenderer(rawSettings),
            shortcuts: readJsonSafe(shortcutsFile, []),
            lastWindowState: readJsonSafe(lastWindowStateFile, { useFullscreen: true, width: 1280, height: 720 }),
            themeOverride: getThemeOverride(),
            kbOverride: getKbOverride()
        };
    });

    handleSecure("app:focus", () => {
        app.focus();
        return true;
    });

    handleSecure("app:relaunch", () => {
        app.relaunch();
        app.quit();
        return true;
    });

    handleSecure("app:quit", () => {
        app.quit();
        return true;
    });

    handleSecure("app:getDisplayCount", () => {
        return screen.getAllDisplays().length;
    });

    handleSecure("shell:openExternal", async (e, targetUrl) => {
        if (!isSafeExternalUrl(targetUrl)) {
            signale.warn(`Blocked unsafe external URL: ${String(targetUrl).slice(0, 120)}`);
            return { ok: false, error: "Only http:// and https:// URLs are allowed." };
        }
        await shell.openExternal(targetUrl);
        return { ok: true };
    });

    handleSecure("shell:openPath", async (e, targetPath) => {
        if (typeof targetPath !== "string" || !targetPath.trim()) {
            return { ok: false, error: "Invalid path." };
        }
        const resolved = path.resolve(targetPath);
        if (!fs.existsSync(resolved)) {
            return { ok: false, error: "Path does not exist." };
        }
        const errMsg = await shell.openPath(resolved);
        return { ok: !errMsg, error: errMsg || null };
    });

    // --- window ---
    handleSecure("window:minimize", e => {
        const bw = getTargetWindow(e.sender);
        if (bw) bw.minimize();
        return Boolean(bw);
    });

    handleSecure("window:isFullScreen", e => {
        const bw = getTargetWindow(e.sender);
        return Boolean(bw && bw.isFullScreen());
    });

    handleSecure("window:toggleFullScreen", e => {
        const bw = getTargetWindow(e.sender);
        if (!bw) return false;
        const next = !bw.isFullScreen();
        bw.setFullScreen(next);
        return next;
    });

    handleSecure("window:toggleDevTools", e => {
        if (e.sender && !e.sender.isDestroyed()) {
            e.sender.toggleDevTools();
            return true;
        }
        return false;
    });

    // --- clipboard ---
    handleSecure("clipboard:readText", async () => {
        const text = await clipboard.readText();
        return typeof text === "string" ? text : "";
    });

    handleSecure("clipboard:writeText", async (e, text) => {
        if (typeof text !== "string") return false;
        await clipboard.writeText(text);
        return true;
    });

    // --- config ---
    handleSecure("config:getSettings", () => {
        const raw = refreshSettingsFromDiskIfChanged(false);
        return sanitizeSettingsForRenderer(raw);
    });

    handleSecure("config:saveSettings", (e, patch, saveOpts) => {
        if (!patch || typeof patch !== "object") {
            return { ok: false, error: "Invalid settings payload." };
        }
        const existing = refreshSettingsFromDiskIfChanged(false);
        if (
            saveOpts &&
            typeof saveOpts === "object" &&
            saveOpts.force !== true &&
            saveOpts.baseValues &&
            typeof saveOpts.baseValues === "object"
        ) {
            const conflictingKeys = detectSettingsConflicts(existing, patch, saveOpts.baseValues);
            if (conflictingKeys.length > 0) {
                return {
                    ok: false,
                    conflict: true,
                    conflictingKeys,
                    latestSettings: sanitizeSettingsForRenderer(existing),
                    error: `Settings changed in another instance: ${conflictingKeys.join(", ")}`
                };
            }
        }
        const merged = mergeSettingsPreservingSecrets(existing, patch);
        atomicWriteFileSync(settingsFile, JSON.stringify(merged, "", 4), {
            encoding: "utf-8",
            mode: 0o600
        });
        lastSettingsStatSig = getSettingsFileSig();
        setSettings(merged);

        const offlineTurnedOn = (existing.offlineMode !== true && merged.offlineMode === true);
        const ifaceChanged = String(existing.iface || "").trim() !== String(merged.iface || "").trim();
        if (offlineTurnedOn || ifaceChanged) {
            cancelAllInFlightNet(offlineTurnedOn ? "Offline mode enabled" : "Network interface changed");
        }

        const geoChanged = (
            existing.maxmindAccountId !== merged.maxmindAccountId ||
            existing.maxmindLicenseKey !== merged.maxmindLicenseKey ||
            existing.geoipDbPath !== merged.geoipDbPath ||
            existing.offlineMode !== merged.offlineMode ||
            ifaceChanged
        );
        if (geoChanged) {
            initGeoip(merged);
        }

        return {
            ok: true,
            settings: sanitizeSettingsForRenderer(merged)
        };
    });

    handleSecure("config:getShortcuts", () => readJsonSafe(shortcutsFile, []));
    handleSecure("config:getLastWindowState", () => readJsonSafe(lastWindowStateFile, { useFullscreen: true, width: 1280, height: 720 }));

    handleSecure("config:listThemes", () => {
        try {
            return fs.readdirSync(themesDir)
                .filter(f => f.endsWith(".json"))
                .map(f => f.slice(0, -5))
                .sort();
        } catch {
            return [];
        }
    });

    handleSecure("config:listKeyboards", () => {
        try {
            return fs.readdirSync(keyboardsDir)
                .filter(f => f.endsWith(".json"))
                .map(f => f.slice(0, -5))
                .sort();
        } catch {
            return [];
        }
    });

    const makeFontUrl = fontName => {
        if (typeof fontName !== "string" || !fontName.trim()) return null;
        const fileName = fontName.toLowerCase().replace(/ /g, "_") + ".woff2";
        if (!isSafeAssetName(fileName)) return null;
        const fullPath = path.join(fontsDir, fileName);
        if (!fs.existsSync(fullPath) || !isPathInsideDir(fullPath, fontsDir)) return null;
        return pathToFileURL(fullPath).href;
    };

    handleSecure("config:loadTheme", (e, themeName) => {
        if (!isSafeAssetName(themeName)) {
            throw new Error("Invalid theme name");
        }
        const fileName = `${themeName}.json`;
        const themePath = path.join(themesDir, fileName);
        if (!fs.existsSync(themePath) || !isPathInsideDir(themePath, themesDir)) {
            throw new Error(`Theme not found: ${themeName}`);
        }
        const rawText = fs.readFileSync(themePath, "utf8");
        const rawTheme = JSON.parse(rawText);
        const theme = sanitizeThemeForRenderer(rawTheme);
        const terminalPalette = resolveThemePalette(theme);
        const fontUrls = {
            main: makeFontUrl(theme && theme.cssvars && theme.cssvars.font_main),
            mainLight: makeFontUrl(theme && theme.cssvars && theme.cssvars.font_main_light),
            terminal: makeFontUrl(theme && theme.terminal && theme.terminal.fontFamily)
        };
        const isBuiltIn = isBuiltInAssetFile(themePath, innerThemesDir, fileName);
        const hasExternalCss = !isBuiltIn && Boolean(theme && typeof theme.injectCSS === "string" && theme.injectCSS.trim().length > 0);
        const assetHash = sha256Text(rawText);
        const trustedMap = getTrustedAssetsMap();
        const trusted = isBuiltIn || !hasExternalCss || (trustedMap[`theme:${themeName}`] === assetHash);
        return {
            theme,
            terminalPalette,
            fontUrls,
            isBuiltIn,
            hasExternalCss,
            trusted,
            assetHash,
            themeName
        };
    });

    handleSecure("config:loadKeyboard", (e, kbName) => {
        if (!isSafeAssetName(kbName)) {
            throw new Error("Invalid keyboard layout name");
        }
        const fileName = `${kbName}.json`;
        const kbPath = path.join(keyboardsDir, fileName);
        if (!fs.existsSync(kbPath) || !isPathInsideDir(kbPath, keyboardsDir)) {
            throw new Error(`Keyboard layout not found: ${kbName}`);
        }
        const rawText = fs.readFileSync(kbPath, "utf8");
        const layout = JSON.parse(rawText);
        const isBuiltIn = isBuiltInAssetFile(kbPath, innerKblayoutsDir, fileName);
        const analysis = isBuiltIn
            ? { hasExternalMacros: false, macroCount: 0, samples: [] }
            : analyzeExternalKeyboard(layout);
        const assetHash = sha256Text(rawText);
        const trustedMap = getTrustedAssetsMap();
        const trusted = isBuiltIn || !analysis.hasExternalMacros || (trustedMap[`keyboard:${kbName}`] === assetHash);
        return {
            layout,
            isBuiltIn,
            hasExternalMacros: analysis.hasExternalMacros,
            macroCount: analysis.macroCount,
            macroSamples: analysis.samples,
            trusted,
            assetHash,
            kbName
        };
    });

    handleSecure("config:trustExternalAsset", (e, kind, name, hash) => {
        if (kind !== "theme" && kind !== "keyboard") {
            return { ok: false, error: "Invalid asset kind" };
        }
        if (!isSafeAssetName(name)) {
            return { ok: false, error: "Invalid asset name" };
        }
        if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) {
            return { ok: false, error: "Invalid asset hash" };
        }
        const baseDir = kind === "theme" ? themesDir : keyboardsDir;
        const assetPath = path.join(baseDir, `${name}.json`);
        if (!fs.existsSync(assetPath) || !isPathInsideDir(assetPath, baseDir)) {
            return { ok: false, error: "Asset not found" };
        }
        let actualHash;
        try {
            actualHash = sha256Text(fs.readFileSync(assetPath, "utf8"));
        } catch {
            return { ok: false, error: "Could not read asset" };
        }
        if (actualHash !== hash) {
            return { ok: false, error: "Asset changed since preview; please reload and review again." };
        }
        const existing = readJsonSafe(settingsFile, getSettings() || {});
        const nextTrust = (existing.trustedExternalAssets && typeof existing.trustedExternalAssets === "object" && !Array.isArray(existing.trustedExternalAssets))
            ? stripDangerousKeys(existing.trustedExternalAssets)
            : {};
        nextTrust[`${kind}:${name}`] = hash;
        const merged = mergeSettingsPreservingSecrets(
            existing,
            { trustedExternalAssets: nextTrust },
            { allowTrustUpdate: true }
        );
        atomicWriteFileSync(settingsFile, JSON.stringify(merged, "", 4), {
            encoding: "utf-8",
            mode: 0o600
        });
        lastSettingsStatSig = getSettingsFileSig();
        setSettings(merged);
        return { ok: true };
    });

    handleSecure("config:getThemeOverride", () => getThemeOverride());
    handleSecure("config:setThemeOverride", (e, themeName) => {
        if (themeName !== null && !isSafeAssetName(themeName)) {
            throw new Error("Invalid theme override name");
        }
        setThemeOverride(themeName);
        return true;
    });

    handleSecure("config:getKbOverride", () => getKbOverride());
    handleSecure("config:setKbOverride", (e, kbName) => {
        if (kbName !== null && !isSafeAssetName(kbName)) {
            throw new Error("Invalid keyboard override name");
        }
        setKbOverride(kbName);
        return true;
    });

    // --- assets ---
    handleSecure("assets:getBootLog", () => {
        if (!cachedBootLog) {
            const raw = fs.readFileSync(path.join(rootDir, "assets", "misc", "boot_log.txt"), "utf8");
            cachedBootLog = raw.split("\n");
        }
        return cachedBootLog;
    });

    handleSecure("assets:getGlobeGrid", () => {
        if (!cachedGlobeGrid) {
            cachedGlobeGrid = JSON.parse(
                fs.readFileSync(path.join(rootDir, "assets", "misc", "grid.json"), "utf8")
            );
        }
        return cachedGlobeGrid;
    });

    handleSecure("assets:getFileIcons", () => {
        if (!cachedFileIcons) {
            cachedFileIcons = JSON.parse(
                fs.readFileSync(path.join(rootDir, "assets", "icons", "file-icons.json"), "utf8")
            );
        }
        return cachedFileIcons;
    });

    // --- terminal ---
    handleSecure("terminal:spawn", () => spawnExtraTty());

    handleSecure("terminal:getState", async (e, sessionId) => {
        const sid = Number(sessionId);
        if (!Number.isInteger(sid) || sid < 0 || sid > 4) {
            return { ok: false, foregroundIdle: false };
        }
        const term = typeof getTerminalBySessionId === "function" ? getTerminalBySessionId(sid) : null;
        if (!term || typeof term.isOwnedBy !== "function" || !term.isOwnedBy(e.sender, e.senderFrame)) {
            return { ok: false, foregroundIdle: false };
        }
        const state = await term.getForegroundState();
        return Object.assign({ ok: true }, state);
    });

    // --- system ---
    handleSecure("system:uptime", () => Math.floor(os.uptime()));

    // --- fs ---
    const resolvedSettingsDir = path.resolve(userDataDir);
    const resolvedThemesDir = path.resolve(themesDir);
    const resolvedKeyboardsDir = path.resolve(keyboardsDir);
    const resolvedSettingsFile = path.resolve(settingsFile);

    handleSecure("fs:listDir", async (e, rawDir) => {
        if (typeof rawDir !== "string" || !rawDir.trim()) {
            return { ok: false, error: "Missing directory path" };
        }
        let targetDir = rawDir;
        if (process.platform === "win32" && targetDir.endsWith(":")) {
            targetDir = targetDir + "\\";
        }
        const tcwd = path.resolve(targetDir);

        let names;
        try {
            names = await fs.promises.readdir(tcwd);
        } catch (err) {
            return { ok: false, error: err && err.message ? err.message : String(err) };
        }

        const entries = await Promise.all(names.map(async file => {
            const fullPath = path.resolve(tcwd, file);
            const item = {
                name: file,
                path: fullPath,
                type: "other",
                category: "other",
                hidden: file.startsWith(".")
            };

            try {
                const fstat = await fs.promises.lstat(fullPath);
                item.lastAccessed = fstat.mtime.getTime();
                if (fstat.isDirectory()) {
                    item.category = "dir";
                    item.type = "dir";
                    if (tcwd === resolvedSettingsDir && file === "themes") item.type = "edex-themesDir";
                    if (tcwd === resolvedSettingsDir && file === "keyboards") item.type = "edex-kblayoutsDir";
                } else if (fstat.isSymbolicLink()) {
                    item.category = "symlink";
                    item.type = "symlink";
                } else if (fstat.isFile()) {
                    item.category = "file";
                    item.type = "file";
                    item.size = fstat.size;
                    if (tcwd === resolvedThemesDir && file.endsWith(".json")) item.type = "edex-theme";
                    if (tcwd === resolvedKeyboardsDir && file.endsWith(".json")) item.type = "edex-kblayout";
                    if (tcwd === resolvedSettingsDir && file === "settings.json") item.type = "edex-settings";
                    if (tcwd === resolvedSettingsDir && file === "shortcuts.json") item.type = "edex-shortcuts";
                }
            } catch {
                item.type = "system";
                item.hidden = true;
            }

            return item;
        }));

        return { ok: true, dirpath: tcwd, entries };
    });

    handleSecure("fs:watchDir", (e, rawDir) => {
        const sender = e.sender;
        if (!sender || sender.isDestroyed()) return { ok: false };
        const wcId = sender.id;
        closeWatcherFor(wcId);

        if (typeof rawDir !== "string" || !rawDir.trim()) {
            return { ok: false, error: "Invalid directory path" };
        }
        const resolved = path.resolve(rawDir);
        try {
            const watcher = fs.watch(resolved, (eventType, filename) => {
                if (eventType === "change") return; // Preserve #758
                if (!sender.isDestroyed()) {
                    sender.send("fs:changed", {
                        dir: resolved,
                        eventType: String(eventType || ""),
                        filename: filename ? String(filename) : ""
                    });
                }
            });
            watcher.on("error", () => {
                closeWatcherFor(wcId);
            });
            dirWatchers.set(wcId, { watcher, dir: resolved });

            if (!sender._edexFsCleanupHooked) {
                sender._edexFsCleanupHooked = true;
                sender.once("destroyed", () => closeWatcherFor(wcId));
                sender.on("did-start-navigation", (ev, navUrl, isInPlace, isMainFrame) => {
                    if (isMainFrame && !isInPlace) closeWatcherFor(wcId);
                });
            }
            return { ok: true };
        } catch (err) {
            return { ok: false, error: err && err.message ? err.message : String(err) };
        }
    });

    handleSecure("fs:unwatchDir", e => {
        if (e.sender) closeWatcherFor(e.sender.id);
        return true;
    });

    handleSecure("fs:readTextFile", async (e, filePath) => {
        if (isProtectedConfigPath(filePath, resolvedSettingsFile)) {
            return {
                ok: false,
                error: "settings.json cannot be accessed through the generic file editor; use the Settings modal instead."
            };
        }
        const res = await readFileBounded(filePath, MAX_TEXT_FILE_BYTES, {
            protectedPaths: [resolvedSettingsFile]
        });
        if (!res.ok) {
            if (res.tooLarge) {
                return {
                    ok: false,
                    tooLarge: true,
                    size: res.size,
                    maxBytes: MAX_TEXT_FILE_BYTES,
                    error: `File exceeds built-in editor limit (${Math.round(MAX_TEXT_FILE_BYTES / (1024 * 1024))} MB).`
                };
            }
            return res;
        }
        return {
            ok: true,
            content: res.buffer.toString("utf8"),
            size: res.size,
            meta: res.meta
        };
    });

    handleSecure("fs:writeTextFile", async (e, filePath, content, expectedMeta) => {
        return writeTextFileChecked(filePath, content, expectedMeta, {
            protectedPaths: [resolvedSettingsFile],
            requireMeta: true,
            maxBytes: MAX_TEXT_FILE_BYTES
        });
    });

    handleSecure("fs:readBinaryFile", async (e, filePath) => {
        if (isProtectedConfigPath(filePath, resolvedSettingsFile)) {
            return {
                ok: false,
                error: "settings.json cannot be accessed through the generic file reader."
            };
        }
        const res = await readFileBounded(filePath, MAX_PDF_FILE_BYTES, {
            protectedPaths: [resolvedSettingsFile]
        });
        if (!res.ok) {
            if (res.tooLarge) {
                return {
                    ok: false,
                    tooLarge: true,
                    size: res.size,
                    maxBytes: MAX_PDF_FILE_BYTES,
                    error: `File exceeds preview limit (${Math.round(MAX_PDF_FILE_BYTES / (1024 * 1024))} MB).`
                };
            }
            return res;
        }
        return {
            ok: true,
            data: new Uint8Array(res.buffer.buffer, res.buffer.byteOffset, res.buffer.byteLength),
            size: res.size
        };
    });

    handleSecure("fs:getMimeInfo", (e, filePathOrName) => {
        if (typeof filePathOrName !== "string" || !filePathOrName) {
            return { mimeType: null, charset: null };
        }
        const mimeType = mime.lookup(filePathOrName) || null;
        const charset = mimeType ? (mime.charset(mimeType) || null) : null;
        return { mimeType, charset };
    });

    handleSecure("fs:resolvePath", (e, basePath, ...segments) => {
        const safeBase = typeof basePath === "string" ? basePath : "";
        const safeSegs = segments.filter(s => typeof s === "string");
        return path.resolve(safeBase, ...safeSegs);
    });

    handleSecure("fs:dirname", (e, targetPath) => {
        if (typeof targetPath !== "string" || !targetPath) return "";
        return path.dirname(targetPath);
    });

    handleSecure("fs:toFileUrl", (e, targetPath) => {
        if (typeof targetPath !== "string" || !targetPath) return "";
        return pathToFileURL(path.resolve(targetPath)).href;
    });

    handleSecure("fs:getBlockDevices", async () => {
        try {
            const blocks = await callSi("blockDevices", []);
            if (!Array.isArray(blocks)) return [];
            const devices = [];
            for (const block of blocks) {
                if (!block || typeof block.mount !== "string" || !block.mount) continue;
                if (!fs.existsSync(block.mount)) continue;
                let type = (block.type === "rom") ? "rom" : "disk";
                if (block.removable && block.type !== "rom") {
                    type = "usb";
                }
                devices.push({
                    name: (block.label && block.label !== "")
                        ? `${block.label} (${block.name})`
                        : `${block.mount} (${block.name})`,
                    type,
                    path: block.mount
                });
            }
            return devices;
        } catch {
            return [];
        }
    });

    // --- net ---
    const netHttpsAgent = new https.Agent({
        keepAlive: false,
        maxSockets: 10
    });

    handleSecure("net:geoipStatus", () => ({ provider: geoProvider }));

    handleSecure("net:geoipLookup", (e, ip) => lookupGeoCoords(ip));

    handleSecure("net:geoipLookupBatch", (e, ips) => {
        const out = {};
        if (!Array.isArray(ips)) return out;
        const limit = Math.min(ips.length, MAX_GEOIP_BATCH);
        for (let i = 0; i < limit; i++) {
            const ip = ips[i];
            if (typeof ip === "string" && ip.length > 0 && ip.length <= 64) {
                out[ip] = lookupGeoCoords(ip);
            }
        }
        return out;
    });

    handleSecure("net:ping", (e, opts) => {
        const target = (opts && typeof opts.target === "string" && opts.target.trim()) ? opts.target.trim() : "1.1.1.1";
        const port = Number(opts && opts.port);
        const requestedLocal = (opts && typeof opts.localAddress === "string" && opts.localAddress.trim())
            ? opts.localAddress.trim()
            : undefined;

        if (!isValidPingTarget(target)) {
            return Promise.resolve({ ok: false, error: "Invalid ping target" });
        }
        if (!Number.isInteger(port) || !ALLOWED_PING_PORTS.has(port)) {
            return Promise.resolve({ ok: false, error: "Disallowed ping port" });
        }

        const bindCheck = resolveStrictBoundLocalAddress(refreshSettingsFromDiskIfChanged(false), requestedLocal);
        if (bindCheck.blocked) {
            return Promise.resolve({ ok: false, error: bindCheck.error });
        }
        const localAddress = bindCheck.localAddress;
        const myPolicyVer = netPolicyVersion;

        return new Promise(resolve => {
            const s = new net.Socket();
            const start = process.hrtime.bigint();
            let settled = false;
            let untrack = () => {};

            const finish = payload => {
                if (settled) return;
                settled = true;
                untrack();
                try { s.destroy(); } catch {}
                if (payload && payload.ok && (myPolicyVer !== netPolicyVersion || (getSettings() || {}).offlineMode === true)) {
                    resolve({ ok: false, cancelled: true, error: "Network policy changed" });
                    return;
                }
                resolve(payload);
            };

            untrack = trackNetDisposer(reason => {
                finish({ ok: false, cancelled: true, error: reason || "Network policy changed" });
            });

            const connOpts = { port, host: target, family: 4 };
            if (localAddress) connOpts.localAddress = localAddress;

            s.setTimeout(1900, () => finish({ ok: false, error: "Socket timeout" }));
            s.on("error", err => finish({ ok: false, error: err && err.message ? err.message : "Socket error" }));
            s.connect(connOpts, () => {
                const elapsedNs = process.hrtime.bigint() - start;
                const ms = Number(elapsedNs) / 1e6;
                finish({ ok: true, ms });
            });
        });
    });

    handleSecure("net:getPublicIp", (e, opts) => {
        const requestedLocal = (opts && typeof opts.localAddress === "string" && opts.localAddress.trim())
            ? opts.localAddress.trim()
            : undefined;

        const bindCheck = resolveStrictBoundLocalAddress(refreshSettingsFromDiskIfChanged(false), requestedLocal);
        if (bindCheck.blocked) {
            return Promise.resolve({ ok: false, error: bindCheck.error });
        }
        const localAddress = bindCheck.localAddress;
        const myPolicyVer = netPolicyVersion;

        return new Promise(resolve => {
            let settled = false;
            let req = null;
            let untrack = () => {};

            const finish = payload => {
                if (settled) return;
                settled = true;
                untrack();
                if (payload && payload.ok && (myPolicyVer !== netPolicyVersion || (getSettings() || {}).offlineMode === true)) {
                    resolve({ ok: false, cancelled: true, error: "Network policy changed" });
                    return;
                }
                resolve(payload);
            };

            untrack = trackNetDisposer(reason => {
                try { if (req && !req.destroyed) req.destroy(); } catch {}
                finish({ ok: false, cancelled: true, error: reason || "Network policy changed" });
            });

            const reqOpts = {
                host: "myexternalip.com",
                port: 443,
                path: "/json",
                agent: netHttpsAgent
            };
            if (localAddress) reqOpts.localAddress = localAddress;

            req = https.get(reqOpts, res => {
                let rawData = "";
                let bytes = 0;
                res.on("data", chunk => {
                    bytes += chunk.length;
                    if (bytes > MAX_PUBLIC_IP_BYTES) {
                        try { req.destroy(); } catch {}
                        finish({ ok: false, error: "Response too large" });
                        return;
                    }
                    rawData += chunk;
                });
                res.on("error", err => finish({ ok: false, error: err && err.message ? err.message : "Response error" }));
                res.on("end", () => {
                    try {
                        const parsed = JSON.parse(rawData);
                        if (typeof parsed.ip !== "string" || !parsed.ip) {
                            finish({ ok: false, error: "Missing IP field" });
                            return;
                        }
                        finish({
                            ok: true,
                            ip: parsed.ip,
                            geo: lookupGeoCoords(parsed.ip)
                        });
                    } catch (err) {
                        finish({ ok: false, error: err && err.message ? err.message : "Parse error" });
                    }
                });
            });
            if (settled) return;
            if (typeof req.setTimeout === "function") {
                req.setTimeout(10000, () => {
                    try { req.destroy(); } catch {}
                    finish({ ok: false, error: "Request timeout" });
                });
            }
            if (typeof req.on === "function") {
                req.on("error", err => finish({ ok: false, error: err && err.message ? err.message : "Network error" }));
            }
        });
    });

    handleSecure("net:checkForUpdates", () => {
        const settings = refreshSettingsFromDiskIfChanged(false);
        if (settings.offlineMode === true || settings.checkForUpdates !== true) {
            return Promise.resolve({ ok: true, skipped: true });
        }

        const bindCheck = resolveStrictBoundLocalAddress(settings);
        if (bindCheck.blocked) {
            return Promise.resolve({ ok: false, error: bindCheck.error });
        }

        const current = app.getVersion();
        const myPolicyVer = netPolicyVersion;
        return new Promise(resolve => {
            let settled = false;
            let req = null;
            let untrack = () => {};

            const finish = payload => {
                if (settled) return;
                settled = true;
                untrack();
                if (payload && payload.ok && (myPolicyVer !== netPolicyVersion || (getSettings() || {}).offlineMode === true)) {
                    resolve({ ok: false, cancelled: true, error: "Network policy changed" });
                    return;
                }
                resolve(payload);
            };

            untrack = trackNetDisposer(reason => {
                try { if (req && !req.destroyed) req.destroy(); } catch {}
                finish({ ok: false, cancelled: true, error: reason || "Network policy changed" });
            });

            const reqOpts = {
                protocol: "https:",
                host: "api.github.com",
                path: "/repos/Sphekes/edex-ui-revive/releases/latest",
                agent: netHttpsAgent,
                headers: {
                    "User-Agent": "eDEX-UI UpdateChecker"
                }
            };
            if (bindCheck.localAddress) {
                reqOpts.localAddress = bindCheck.localAddress;
                reqOpts.family = 4;
            }

            req = https.get(reqOpts, res => {
                if (res.statusCode !== 200) {
                    res.resume();
                    finish({ ok: false, error: `HTTP ${res.statusCode}` });
                    return;
                }
                let rawData = "";
                let bytes = 0;
                res.on("data", chunk => {
                    bytes += chunk.length;
                    if (bytes > MAX_UPDATE_RESP_BYTES) {
                        try { req.destroy(); } catch {}
                        finish({ ok: false, error: "Response too large" });
                        return;
                    }
                    rawData += chunk;
                });
                res.on("error", err => finish({ ok: false, error: err && err.message ? err.message : "Response error" }));
                res.on("end", () => {
                    try {
                        const release = JSON.parse(rawData);
                        const tagName = typeof release.tag_name === "string" ? release.tag_name : "";
                        const htmlUrl = typeof release.html_url === "string" ? release.html_url : "";
                        if (!tagName) {
                            finish({ ok: false, error: "Missing release tag" });
                            return;
                        }
                        const cmp = compareSemverLoose(tagName, current);
                        if (cmp === 0) {
                            signale.info("UpdateChecker: Running latest version.");
                            finish({ ok: true, status: "latest", current, latestTag: tagName });
                        } else if (cmp < 0) {
                            signale.info("UpdateChecker: Running an unreleased, development version.");
                            finish({ ok: true, status: "dev", current, latestTag: tagName });
                        } else {
                            const safeUrl = (isSafeExternalUrl(htmlUrl) && htmlUrl.startsWith("https://github.com/Sphekes/edex-ui-revive/"))
                                ? htmlUrl
                                : "https://github.com/Sphekes/edex-ui-revive/releases";
                            signale.info(`UpdateChecker: New version ${tagName} available.`);
                            finish({
                                ok: true,
                                status: "update",
                                current,
                                latestTag: tagName,
                                htmlUrl: safeUrl
                            });
                        }
                    } catch (err) {
                        finish({ ok: false, error: err && err.message ? err.message : "Parse error" });
                    }
                });
            });
            if (settled) return;
            if (typeof req.setTimeout === "function") {
                req.setTimeout(10000, () => {
                    try { req.destroy(); } catch {}
                    finish({ ok: false, error: "Request timeout" });
                });
            }
            if (typeof req.on === "function") {
                req.on("error", err => finish({ ok: false, error: err && err.message ? err.message : "Network error" }));
            }
        });
    });

    return {
        closeAllWatchers: () => {
            if (settingsWatchTimer) {
                clearTimeout(settingsWatchTimer);
                settingsWatchTimer = null;
            }
            if (settingsWatcher) {
                try { settingsWatcher.close(); } catch {}
                settingsWatcher = null;
            }
            cancelAllInFlightNet("Application closing");
            for (const wcId of Array.from(dirWatchers.keys())) {
                closeWatcherFor(wcId);
            }
        }
    };
}

module.exports = {
    registerMainIpc
};
