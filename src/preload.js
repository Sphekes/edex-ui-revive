"use strict";

const { contextBridge, ipcRenderer, webFrame } = require("electron");

webFrame.setVisualZoomLevelLimits(1, 1);

function isValidSessionId(sessionId) {
    return Number.isInteger(sessionId) && sessionId >= 0 && sessionId <= 4;
}

function subscribe(channel, handler) {
    if (typeof handler !== "function") {
        return () => {};
    }
    const listener = (event, ...args) => handler(...args);
    ipcRenderer.on(channel, listener);
    return () => {
        ipcRenderer.removeListener(channel, listener);
    };
}

const edexApi = Object.freeze({
    app: Object.freeze({
        getBootstrap: () => ipcRenderer.invoke("app:getBootstrap"),
        focus: () => ipcRenderer.invoke("app:focus"),
        relaunch: () => ipcRenderer.invoke("app:relaunch"),
        quit: () => ipcRenderer.invoke("app:quit"),
        getDisplayCount: () => ipcRenderer.invoke("app:getDisplayCount"),
        openExternal: url => ipcRenderer.invoke("shell:openExternal", url),
        openPath: targetPath => ipcRenderer.invoke("shell:openPath", targetPath),
        log: (level, content) => ipcRenderer.send("log", level, content)
    }),
    window: Object.freeze({
        minimize: () => ipcRenderer.invoke("window:minimize"),
        isFullScreen: () => ipcRenderer.invoke("window:isFullScreen"),
        toggleFullScreen: () => ipcRenderer.invoke("window:toggleFullScreen"),
        toggleDevTools: () => ipcRenderer.invoke("window:toggleDevTools"),
        onVisibilityChange: cb => subscribe("window:visibility", cb)
    }),
    config: Object.freeze({
        getSettings: () => ipcRenderer.invoke("config:getSettings"),
        saveSettings: (patch, opts) => ipcRenderer.invoke("config:saveSettings", patch, opts),
        onSettingsChanged: cb => subscribe("config:settings-changed", cb),
        getShortcuts: () => ipcRenderer.invoke("config:getShortcuts"),
        getLastWindowState: () => ipcRenderer.invoke("config:getLastWindowState"),
        listThemes: () => ipcRenderer.invoke("config:listThemes"),
        listKeyboards: () => ipcRenderer.invoke("config:listKeyboards"),
        loadTheme: name => ipcRenderer.invoke("config:loadTheme", name),
        loadKeyboard: name => ipcRenderer.invoke("config:loadKeyboard", name),
        trustExternalAsset: (kind, name, hash) => ipcRenderer.invoke("config:trustExternalAsset", kind, name, hash),
        getThemeOverride: () => ipcRenderer.invoke("config:getThemeOverride"),
        setThemeOverride: name => ipcRenderer.invoke("config:setThemeOverride", name),
        getKbOverride: () => ipcRenderer.invoke("config:getKbOverride"),
        setKbOverride: name => ipcRenderer.invoke("config:setKbOverride", name)
    }),
    assets: Object.freeze({
        getBootLog: () => ipcRenderer.invoke("assets:getBootLog"),
        getGlobeGrid: () => ipcRenderer.invoke("assets:getGlobeGrid"),
        getFileIcons: () => ipcRenderer.invoke("assets:getFileIcons")
    }),
    terminal: Object.freeze({
        spawn: () => ipcRenderer.invoke("terminal:spawn"),
        getState: sessionId => {
            if (!isValidSessionId(sessionId)) return Promise.resolve({ ok: false, foregroundIdle: false });
            return ipcRenderer.invoke("terminal:getState", sessionId);
        },
        attach: sessionId => {
            if (!isValidSessionId(sessionId)) return;
            ipcRenderer.send("terminal:attach", sessionId);
        },
        detach: sessionId => {
            if (!isValidSessionId(sessionId)) return;
            ipcRenderer.send("terminal:detach", sessionId);
        },
        input: (sessionId, data) => {
            if (!isValidSessionId(sessionId) || typeof data !== "string") return;
            ipcRenderer.send("terminal:input", sessionId, data);
        },
        resize: (sessionId, cols, rows) => {
            if (!isValidSessionId(sessionId)) return;
            ipcRenderer.send("terminal:resize", sessionId, cols, rows);
        },
        onData: (sessionId, cb) => {
            if (!isValidSessionId(sessionId)) return () => {};
            return subscribe(`terminal:data:${sessionId}`, cb);
        },
        onMeta: (sessionId, cb) => {
            if (!isValidSessionId(sessionId)) return () => {};
            return subscribe(`terminal:meta:${sessionId}`, cb);
        },
        onExit: (sessionId, cb) => {
            if (!isValidSessionId(sessionId)) return () => {};
            return subscribe(`terminal:exit:${sessionId}`, cb);
        }
    }),
    clipboard: Object.freeze({
        readText: () => ipcRenderer.invoke("clipboard:readText"),
        writeText: text => ipcRenderer.invoke("clipboard:writeText", text)
    }),
    si: Object.freeze({
        call: (method, ...args) => ipcRenderer.invoke("si:call", method, ...args),
        uptime: () => ipcRenderer.invoke("system:uptime")
    }),
    fs: Object.freeze({
        listDir: dirPath => ipcRenderer.invoke("fs:listDir", dirPath),
        watchDir: dirPath => ipcRenderer.invoke("fs:watchDir", dirPath),
        unwatchDir: () => ipcRenderer.invoke("fs:unwatchDir"),
        onChanged: cb => subscribe("fs:changed", cb),
        readTextFile: filePath => ipcRenderer.invoke("fs:readTextFile", filePath),
        writeTextFile: (filePath, content, expectedMeta) => ipcRenderer.invoke("fs:writeTextFile", filePath, content, expectedMeta),
        readBinaryFile: filePath => ipcRenderer.invoke("fs:readBinaryFile", filePath),
        getMimeInfo: filePathOrName => ipcRenderer.invoke("fs:getMimeInfo", filePathOrName),
        resolvePath: (basePath, ...segments) => ipcRenderer.invoke("fs:resolvePath", basePath, ...segments),
        dirname: targetPath => ipcRenderer.invoke("fs:dirname", targetPath),
        toFileUrl: targetPath => ipcRenderer.invoke("fs:toFileUrl", targetPath),
        getBlockDevices: () => ipcRenderer.invoke("fs:getBlockDevices")
    }),
    net: Object.freeze({
        geoipStatus: () => ipcRenderer.invoke("net:geoipStatus"),
        geoipLookup: ip => ipcRenderer.invoke("net:geoipLookup", ip),
        geoipLookupBatch: ips => ipcRenderer.invoke("net:geoipLookupBatch", ips),
        onGeoipStatus: cb => subscribe("net:geoip-status", cb),
        ping: opts => ipcRenderer.invoke("net:ping", opts),
        getPublicIp: opts => ipcRenderer.invoke("net:getPublicIp", opts),
        checkForUpdates: () => ipcRenderer.invoke("net:checkForUpdates")
    })
});

if (typeof process !== "undefined" && process.contextIsolated) {
    contextBridge.exposeInMainWorld("edex", edexApi);
} else {
    window.edex = edexApi;
}
