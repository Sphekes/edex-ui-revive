const signale = require("signale");
const {app, BrowserWindow, clipboard, dialog, shell} = require("electron");

process.on("uncaughtException", e => {
    signale.fatal(e);
    dialog.showErrorBox("eDEX-UI crashed", e.message || "Cannot retrieve error message.");
    if (multithread && typeof multithread.shutdownWorkers === "function") {
        multithread.shutdownWorkers();
    }
    if (tty) {
        tty.close();
    }
    if (extraTtys) {
        Object.keys(extraTtys).forEach(key => {
            if (extraTtys[key] !== null) {
                extraTtys[key].close();
            }
        });
    }
    process.exit(1);
});

signale.start(`Starting eDEX-UI v${app.getVersion()}`);
signale.info(`With Node ${process.versions.node} and Electron ${process.versions.electron}`);
signale.info(`Renderer is Chrome ${process.versions.chrome}`);

const isPrimaryInstance = app.requestSingleInstanceLock();

signale.time("Startup");

const electron = require("electron");
const ipc = electron.ipcMain;
const path = require("path");
const os = require("os");
const url = require("url");
const fs = require("fs");
const which = require("which");
const Terminal = require("./main/terminalServer.js").Terminal;
const {
    ALLOWED_LOG_LEVELS,
    stripDangerousKeys,
    isSafeExternalUrl,
    isAuthorizedSender,
    parseShellArgs,
    atomicWriteFileSync,
    ensureStrictFileMode
} = require("./main/security.js");
const { registerMainIpc } = require("./main/ipc.js");

const expectedUiUrl = url.pathToFileURL(path.join(__dirname, "ui.html")).href;

function getSessionBaseDir() {
    let baseDir;
    if (process.platform === "linux" && process.env.XDG_RUNTIME_DIR) {
        baseDir = path.join(process.env.XDG_RUNTIME_DIR, "edex-ui-sessions");
    } else {
        const uid = (typeof process.getuid === "function")
            ? String(process.getuid())
            : String(os.userInfo().username || "user").replace(/[^a-zA-Z0-9_-]/g, "_");
        baseDir = path.join(os.tmpdir(), `edex-ui-sessions-${uid}`);
    }
    fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
    const lstat = fs.lstatSync(baseDir);
    if (!lstat.isDirectory() || lstat.isSymbolicLink()) {
        throw new Error(`Unsafe session base directory: ${baseDir}`);
    }
    if (process.platform !== "win32" && typeof process.getuid === "function") {
        if (lstat.uid !== process.getuid()) {
            throw new Error(`Session base directory owned by unexpected uid: ${baseDir}`);
        }
        fs.chmodSync(baseDir, 0o700);
    }
    return baseDir;
}

function sweepDeadSessionDirs() {
    let baseDir;
    try {
        baseDir = getSessionBaseDir();
    } catch (e) {
        signale.warn("Could not prepare private session base directory:", e.message || e);
        return;
    }
    try {
        for (const entry of fs.readdirSync(baseDir)) {
            const match = /^session-(\d+)-/.exec(entry);
            if (!match) continue;
            const pid = Number(match[1]);
            if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue;
            const fullPath = path.join(baseDir, entry);
            let lstat;
            try {
                lstat = fs.lstatSync(fullPath);
            } catch {
                continue;
            }
            if (!lstat.isDirectory() || lstat.isSymbolicLink()) continue;
            if (process.platform !== "win32" && typeof process.getuid === "function" && lstat.uid !== process.getuid()) {
                continue;
            }
            let alive = true;
            try {
                process.kill(pid, 0);
            } catch (err) {
                if (err && err.code === "ESRCH") alive = false;
            }
            if (!alive) {
                try {
                    fs.rmSync(fullPath, { recursive: true, force: true });
                } catch {}
            }
        }
    } catch {}
}

sweepDeadSessionDirs();

const isWayland = process.platform === "linux" && Boolean(process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === "wayland");
let secondarySessionDir = null;
if (!isPrimaryInstance) {
    try {
        const baseDir = getSessionBaseDir();
        secondarySessionDir = fs.mkdtempSync(path.join(baseDir, `session-${process.pid}-`));
        if (process.platform !== "win32") {
            fs.chmodSync(secondarySessionDir, 0o700);
        }
        app.setPath("sessionData", secondarySessionDir);
        signale.info(`Secondary instance detected; isolated sessionData at ${secondarySessionDir}`);
    } catch (e) {
        signale.warn("Could not isolate secondary sessionData directory:", e.message || e);
    }
}

function cleanupSecondarySession() {
    if (!secondarySessionDir) return;
    try {
        fs.rmSync(secondarySessionDir, { recursive: true, force: true });
    } catch {}
}

app.on("quit", cleanupSecondarySession);
process.on("exit", cleanupSecondarySession);

function readJsonSafe(filePath, fallback) {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
        return fallback;
    }
}

function mirrorDirSafe(srcDir, dstDir) {
    try {
        fs.mkdirSync(dstDir, { recursive: true });
    } catch {
        // Folder already exists or cannot be created
    }
    try {
        fs.readdirSync(srcDir).forEach(entry => {
            const srcPath = path.join(srcDir, entry);
            const dstPath = path.join(dstDir, entry);
            try {
                if (!fs.statSync(srcPath).isFile()) return;
                const srcBuf = fs.readFileSync(srcPath);
                if (fs.existsSync(dstPath)) {
                    const dstBuf = fs.readFileSync(dstPath);
                    if (Buffer.compare(srcBuf, dstBuf) === 0) return;
                }
                atomicWriteFileSync(dstPath, srcBuf);
            } catch {
                // Skip transient concurrent write conflicts across instances
            }
        });
    } catch (e) {
        signale.warn(`Failed mirroring assets from ${srcDir}:`, e.message || e);
    }
}

function normalizeWindowState(raw) {
    return {
        useFullscreen: (raw && typeof raw.useFullscreen === "boolean") ? raw.useFullscreen : true,
        width: (raw && Number.isFinite(raw.width) && raw.width >= 640) ? Math.round(raw.width) : 1280,
        height: (raw && Number.isFinite(raw.height) && raw.height >= 400) ? Math.round(raw.height) : 720
    };
}

let currentSettings = null;
let multithread = null;
let mainIpcHandle = null;

const getExpectedWebContents = () => (
    win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()
        ? win.webContents
        : null
);

ipc.on("log", (e, type, content) => {
    if (!isAuthorizedSender(e, expectedUiUrl, getExpectedWebContents)) {
        signale.warn("Blocked unauthorized IPC call on log");
        return;
    }
    const level = (typeof type === "string" && ALLOWED_LOG_LEVELS.has(type)) ? type : "info";
    if (typeof signale[level] === "function") {
        signale[level](content);
    }
});

var win, tty, extraTtys;
const settingsFile = path.join(electron.app.getPath("userData"), "settings.json");
const shortcutsFile = path.join(electron.app.getPath("userData"), "shortcuts.json");
const lastWindowStateFile = path.join(electron.app.getPath("userData"), "lastWindowState.json");
const themesDir = path.join(electron.app.getPath("userData"), "themes");
const innerThemesDir = path.join(__dirname, "assets/themes");
const kblayoutsDir = path.join(electron.app.getPath("userData"), "keyboards");
const innerKblayoutsDir = path.join(__dirname, "assets/kb_layouts");
const fontsDir = path.join(electron.app.getPath("userData"), "fonts");
const innerFontsDir = path.join(__dirname, "assets/fonts");

// Use native Wayland + Wayland IME on Linux when available
if (process.platform === "linux") {
    app.commandLine.appendSwitch("ozone-platform-hint", "auto");
    app.commandLine.appendSwitch("enable-wayland-ime");
    app.commandLine.appendSwitch("wayland-text-input-version", "3");
}

// Bypass GPU acceleration blocklist, trading a bit of stability for a great deal of performance, mostly on Linux
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-video-decode");

// Fix userData folder not setup on Windows
try {
    fs.mkdirSync(electron.app.getPath("userData"));
    signale.info(`Created config dir at ${electron.app.getPath("userData")}`);
} catch(e) {
    signale.info(`Base config dir is ${electron.app.getPath("userData")}`);
}
// Create default settings file (strict 0600 permissions on POSIX)
if (!fs.existsSync(settingsFile)) {
    atomicWriteFileSync(settingsFile, JSON.stringify({
        shell: (process.platform === "win32") ? "powershell.exe" : "bash",
        shellArgs: '',
        cwd: electron.app.getPath("userData"),
        keyboard: "en-US",
        theme: "tron",
        termFontSize: 15,
        termFontFamily: "",
        termLigatures: true,
        checkForUpdates: false,
        audio: true,
        audioVolume: 1.0,
        disableFeedbackAudio: false,
        clockHours: 24,
        pingAddr: "1.1.1.1",
        offlineMode: false,
        maxmindAccountId: "",
        maxmindLicenseKey: "",
        geoipDbPath: "",
        port: 3000,
        nointro: false,
        nocursor: false,
        forceFullscreen: true,
        allowWindowed: true,
        keepGeometry: !isWayland,
        excludeThreadsFromToplist: true,
        hideDotfiles: false,
        fsListView: false,
        fsAutoCd: true,
        experimentalGlobeFeatures: false,
        experimentalFeatures: false
    }, "", 4), { encoding: "utf-8", mode: 0o600 });
    signale.info(`Default settings written to ${settingsFile}`);
} else {
    ensureStrictFileMode(settingsFile, 0o600);
}
// Create default shortcuts file
if (!fs.existsSync(shortcutsFile)) {
    atomicWriteFileSync(shortcutsFile, JSON.stringify([
        { type: "app", trigger: "Ctrl+Shift+C", action: "COPY", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+V", action: "PASTE", enabled: true },
        { type: "app", trigger: "Ctrl+Tab", action: "NEXT_TAB", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+Tab", action: "PREVIOUS_TAB", enabled: true },
        { type: "app", trigger: "Ctrl+X", action: "TAB_X", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+S", action: "SETTINGS", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+K", action: "SHORTCUTS", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+F", action: "FUZZY_SEARCH", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+L", action: "FS_LIST_VIEW", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+H", action: "FS_DOTFILES", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+P", action: "KB_PASSMODE", enabled: true },
        { type: "app", trigger: "Ctrl+Shift+I", action: "DEV_DEBUG", enabled: false },
        { type: "app", trigger: "Ctrl+Shift+F5", action: "DEV_RELOAD", enabled: true },
        { type: "shell", trigger: "Ctrl+Shift+Alt+Space", action: "neofetch", linebreak: true, enabled: false }
    ], "", 4), "utf-8");
    signale.info(`Default keymap written to ${shortcutsFile}`);
}
// Create default window state file
if (!fs.existsSync(lastWindowStateFile)) {
    atomicWriteFileSync(lastWindowStateFile, JSON.stringify({
        useFullscreen: true,
        width: 1280,
        height: 720
    }, "", 4), "utf-8");
    signale.info(`Default last window state written to ${lastWindowStateFile}`);
}

// Copy default themes & keyboard layouts & fonts (concurrent-safe)
signale.pending("Mirroring internal assets...");
mirrorDirSafe(innerThemesDir, themesDir);
mirrorDirSafe(innerKblayoutsDir, kblayoutsDir);
mirrorDirSafe(innerFontsDir, fontsDir);

// Version history logging (non-fatal under multi-instance concurrency)
const versionHistoryPath = path.join(electron.app.getPath("userData"), "versions_log.json");
try {
    let versionHistory = readJsonSafe(versionHistoryPath, {});
    if (!versionHistory || typeof versionHistory !== "object") versionHistory = {};
    const version = app.getVersion();
    if (typeof versionHistory[version] === "undefined") {
        versionHistory[version] = {
            firstSeen: Date.now(),
            lastSeen: Date.now()
        };
    } else {
        versionHistory[version].lastSeen = Date.now();
    }
    atomicWriteFileSync(versionHistoryPath, JSON.stringify(versionHistory, null, 2), "utf-8");
} catch (e) {
    signale.warn("Could not update versions_log.json:", e.message || e);
}

function createWindow(settings) {
    signale.info("Creating window...");

    currentSettings = settings;
    let windowState = normalizeWindowState(readJsonSafe(lastWindowStateFile, null));
    const saveWindowState = patch => {
        windowState = normalizeWindowState(Object.assign({}, windowState, patch));
        try {
            atomicWriteFileSync(lastWindowStateFile, JSON.stringify(windowState, null, 4), "utf-8");
        } catch (e) {
            signale.warn("Could not persist lastWindowState.json:", e.message || e);
        }
    };

    const allowWindowed = settings.allowWindowed !== false;
    const startFullscreen = (allowWindowed && windowState.useFullscreen === false)
        ? false
        : (settings.forceFullscreen !== false);

    let winOpts = {
        title: "eDEX-UI",
        show: false,
        minWidth: 640,
        minHeight: 400,
        resizable: true,
        movable: isWayland ? true : allowWindowed,
        fullscreen: isWayland ? startFullscreen : (settings.forceFullscreen !== false),
        autoHideMenuBar: true,
        frame: allowWindowed,
        backgroundColor: '#000000',
        webPreferences: {
            devTools: true,
            preload: path.join(__dirname, "preload.js"),
            contextIsolation: true,
            sandbox: true,
            backgroundThrottling: true,
            webSecurity: true,
            nodeIntegration: false,
            nodeIntegrationInSubFrames: false,
            allowRunningInsecureContent: false,
            experimentalFeatures: settings.experimentalFeatures || false
        }
    };

    if (isWayland) {
        // Let the Wayland compositor pick the target output and use remembered windowed bounds
        winOpts.width = windowState.width;
        winOpts.height = windowState.height;
    } else {
        let display;
        if (!isNaN(settings.monitor)) {
            display = electron.screen.getAllDisplays()[settings.monitor] || electron.screen.getPrimaryDisplay();
        } else {
            display = electron.screen.getPrimaryDisplay();
        }
        let {x, y, width, height} = (display && display.bounds) ? display.bounds : {x: 0, y: 0, width: 1280, height: 720};
        width++; height++;
        winOpts.x = x;
        winOpts.y = y;
        winOpts.width = width;
        winOpts.height = height;
    }

    win = new BrowserWindow(winOpts);

    const emitWinVisibility = hidden => {
        const isHidden = Boolean(hidden);
        if (tty && typeof tty.setPaused === "function") {
            tty.setPaused(isHidden);
        }
        if (extraTtys) {
            Object.keys(extraTtys).forEach(key => {
                if (extraTtys[key] && typeof extraTtys[key].setPaused === "function") {
                    extraTtys[key].setPaused(isHidden);
                }
            });
        }
        if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
            win.webContents.send("window:visibility", { hidden: isHidden });
        }
    };
    win.on("minimize", () => emitWinVisibility(true));
    win.on("hide", () => emitWinVisibility(true));
    win.on("restore", () => emitWinVisibility(false));
    win.on("show", () => emitWinVisibility(false));

    let resizeTimer = null;
    win.on("enter-full-screen", () => {
        if (resizeTimer) {
            clearTimeout(resizeTimer);
            resizeTimer = null;
        }
        saveWindowState({ useFullscreen: true });
    });

    win.on("leave-full-screen", () => {
        if (resizeTimer) {
            clearTimeout(resizeTimer);
            resizeTimer = null;
        }
        saveWindowState({ useFullscreen: false });
        if (!win.isDestroyed() && !win.isMaximized()) {
            win.setSize(windowState.width, windowState.height);
        }
    });

    win.on("resize", () => {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            resizeTimer = null;
            if (!win || win.isDestroyed() || win.isFullScreen()) return;
            const keepGeom = isWayland
                ? Boolean(currentSettings && currentSettings.keepGeometry === true)
                : !(currentSettings && currentSettings.keepGeometry === false);

            if (win.isMaximized()) {
                if (!isWayland && keepGeom) {
                    win.unmaximize();
                    win.setFullScreen(true);
                }
                return;
            }

            const [w, h] = win.getSize();
            if (keepGeom) {
                const targetW = w >= h ? w : h;
                const targetH = Math.max(400, Math.round(targetW * 9 / 16));
                if (Math.abs(targetH - h) > 2 || targetW !== w) {
                    win.setSize(targetW, targetH);
                }
                if (targetW >= 640 && targetH >= 400) {
                    saveWindowState({ width: targetW, height: targetH });
                }
                return;
            }

            if (w >= 640 && h >= 400) {
                saveWindowState({ width: w, height: h });
            }
        }, 250);
    });

    win.webContents.on("did-start-navigation", (e, navUrl, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) {
            if (tty && typeof tty.detachRenderer === "function") {
                tty.detachRenderer();
            }
            if (extraTtys) {
                Object.keys(extraTtys).forEach(key => {
                    if (extraTtys[key] !== null) {
                        const term = extraTtys[key];
                        extraTtys[key] = null;
                        term.close();
                    }
                });
            }
        }
    });

    win.loadURL(expectedUiUrl);

    signale.complete("Frontend window created!");
    win.show();
    if (!isWayland) {
        if (!allowWindowed) {
            win.setResizable(false);
        } else if (!windowState.useFullscreen) {
            win.setFullScreen(false);
        }
    }

    signale.watch("Waiting for frontend connection...");
}

app.on('ready', async () => {
    // Deny all sensitive Chromium permission requests by default
    const defaultSession = electron.session.defaultSession;
    defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        callback(false);
    });
    defaultSession.setPermissionCheckHandler(() => false);

    signale.pending(`Loading settings file...`);
    let settings = readJsonSafe(settingsFile, {});
    signale.pending(`Resolving shell path...`);
    settings.shell = await which(settings.shell).catch(e => { throw(e) });
    signale.info(`Shell found at ${settings.shell}`);
    signale.success(`Settings loaded!`);

    if (!require("fs").existsSync(settings.cwd)) throw new Error("Configured cwd path does not exist.");

    // See #366
    let cleanEnv = await require("shell-env")(settings.shell).catch(e => { throw e; });

    Object.assign(cleanEnv, {
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        TERM_PROGRAM: "eDEX-UI",
        TERM_PROGRAM_VERSION: app.getVersion()
    });
    if (settings.env && typeof settings.env === "object" && !Array.isArray(settings.env)) {
        Object.assign(cleanEnv, stripDangerousKeys(settings.env));
    }

    signale.pending("Creating new primary terminal session (IPC)");
    tty = new Terminal({
        role: "server",
        shell: settings.shell,
        params: parseShellArgs(settings.shellArgs),
        cwd: settings.cwd,
        env: cleanEnv,
        sessionId: 0,
        expectedUiUrl,
        getExpectedWebContents
    });
    signale.success(`Terminal back-end initialized!`);
    tty.onclosed = (code, signal) => {
        tty.ondisconnected = () => {};
        signale.complete("Terminal exited", code, signal);
        app.quit();
    };
    tty.onopened = () => {
        signale.success("Connected to frontend!");
        signale.timeEnd("Startup");
    };
    tty.onresized = (cols, rows) => {
        signale.info("Resized TTY to ", cols, rows);
    };
    tty.ondisconnected = () => {
        signale.error("Lost connection to frontend");
        signale.watch("Waiting for frontend connection...");
    };

    // Support for multithreaded systeminformation calls
    signale.pending("Starting multithreaded calls controller...");
    multithread = require("./_multithread.js");
    if (multithread && typeof multithread.setAuthorizedUrl === "function") {
        multithread.setAuthorizedUrl(expectedUiUrl);
    }
    if (multithread && typeof multithread.setAuthorizedWebContentsGetter === "function") {
        multithread.setAuthorizedWebContentsGetter(getExpectedWebContents);
    }

    // Support for more terminals, used for creating tabs (currently limited to 4 extra terms)
    extraTtys = {
        1: null,
        2: null,
        3: null,
        4: null
    };

    const spawnExtraTty = () => {
        let sessionId = null;
        Object.keys(extraTtys).forEach(key => {
            if (extraTtys[key] === null && sessionId === null) {
                extraTtys[key] = {};
                sessionId = Number(key);
            }
        });

        if (sessionId === null) {
            signale.error("TTY spawn denied (Reason: exceeded max TTYs number)");
            return { ok: false, error: "max number of ttys reached" };
        }

        signale.pending(`Creating new TTY session #${sessionId} (IPC)`);
        const activeSettings = currentSettings || settings;
        let term = new Terminal({
            role: "server",
            shell: settings.shell,
            params: parseShellArgs(activeSettings.shellArgs),
            cwd: tty.tty._cwd || settings.cwd,
            env: cleanEnv,
            sessionId,
            expectedUiUrl,
            getExpectedWebContents
        });
        signale.success(`New terminal back-end initialized for session #${sessionId}`);
        term.onclosed = (code, signal) => {
            term.ondisconnected = () => {};
            signale.complete(`TTY session #${sessionId} exited`, code, signal);
            extraTtys[sessionId] = null;
            term = null;
        };
        term.onopened = pid => {
            signale.success(`TTY session #${sessionId} connected to frontend (process PID ${pid})`);
        };
        term.onresized = () => {};
        term.ondisconnected = () => {
            term.onclosed = () => {};
            term.close();
            extraTtys[sessionId] = null;
            term = null;
        };

        extraTtys[sessionId] = term;
        return { ok: true, sessionId };
    };

    // Backend support for theme and keyboard hotswitch
    let themeOverride = null;
    let kbOverride = null;

    currentSettings = settings;
    mainIpcHandle = registerMainIpc({
        app,
        BrowserWindow,
        clipboard,
        shell,
        screen: electron.screen,
        ipc,
        signale,
        rootDir: __dirname,
        userDataDir: electron.app.getPath("userData"),
        settingsFile,
        shortcutsFile,
        lastWindowStateFile,
        themesDir,
        innerThemesDir,
        keyboardsDir: kblayoutsDir,
        innerKblayoutsDir,
        fontsDir,
        expectedUiUrl,
        getExpectedWebContents,
        getTerminalBySessionId: sid => (sid === 0 ? tty : (extraTtys && extraTtys[sid]) || null),
        isWayland,
        getWin: () => win,
        getSettings: () => currentSettings || settings,
        setSettings: updated => { currentSettings = updated; },
        getThemeOverride: () => themeOverride,
        setThemeOverride: val => { themeOverride = val; },
        getKbOverride: () => kbOverride,
        setKbOverride: val => { kbOverride = val; },
        spawnExtraTty,
        callSi: multithread.callSi
    });

    createWindow(settings);
});

app.on('web-contents-created', (e, contents) => {
    const isSameUiUrl = rawUrl => typeof rawUrl === "string" && rawUrl.split("#")[0].split("?")[0] === expectedUiUrl;

    // Prevent creating more than one window and only allow http/https external links
    contents.setWindowOpenHandler(({url: targetUrl}) => {
        if (isSafeExternalUrl(targetUrl)) {
            shell.openExternal(targetUrl);
        } else {
            signale.warn(`Blocked unsafe window.open URL: ${String(targetUrl).slice(0, 120)}`);
        }
        return {action: "deny"};
    });

    // Block webviews, redirects, subframe navigations, and leaving the local UI
    contents.on("will-attach-webview", ev => {
        ev.preventDefault();
    });
    contents.on("will-navigate", (ev, navUrl) => {
        if (!isSameUiUrl(navUrl)) ev.preventDefault();
    });
    contents.on("will-redirect", (ev, navUrl) => {
        if (!isSameUiUrl(navUrl)) ev.preventDefault();
    });
    contents.on("will-frame-navigate", ev => {
        if (!ev.isMainFrame || !isSameUiUrl(ev.url)) ev.preventDefault();
    });
});

app.on('window-all-closed', () => {
    signale.info("All windows closed");
    app.quit();
});

app.on('before-quit', () => {
    if (mainIpcHandle && typeof mainIpcHandle.closeAllWatchers === "function") {
        mainIpcHandle.closeAllWatchers();
    }
    if (multithread && typeof multithread.shutdownWorkers === "function") {
        multithread.shutdownWorkers();
    }
    if (tty) {
        tty.close();
    }
    if (extraTtys) {
        Object.keys(extraTtys).forEach(key => {
            if (extraTtys[key] !== null) {
                extraTtys[key].close();
            }
        });
    }
    signale.complete("Shutting down...");
});
