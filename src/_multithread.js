const cluster = require("cluster");
const { SI_ALLOWED_METHODS, isAuthorizedSender } = require("./main/security.js");

const DEFAULT_SI_TIMEOUT_MS = 15000;

if (cluster.isPrimary) {
    const electron = require("electron");
    const ipc = electron.ipcMain;
    const signale = require("signale");
    // Leave a core available for the renderer process
    const osCPUs = Math.max(0, require("os").cpus().length - 1);
    // See #904
    const numCPUs = (osCPUs > 7) ? 7 : osCPUs;

    const si = require("systeminformation");

    cluster.setupPrimary({
        exec: require("path").join(__dirname, "_multithread.js")
    });

    const workers = [];
    const pending = new Map();
    let shuttingDown = false;
    let lastIdx = 0;
    let nextReqId = 1;

    cluster.on("fork", worker => {
        workers.push(worker.id);
    });

    cluster.on("exit", worker => {
        const idx = workers.indexOf(worker.id);
        if (idx !== -1) workers.splice(idx, 1);

        for (const [reqId, entry] of pending.entries()) {
            if (entry.workerId === worker.id) {
                clearTimeout(entry.timer);
                pending.delete(reqId);
                entry.reject(new Error("Multithread worker exited"));
            }
        }
    });

    for (let i = 0; i < numCPUs; i++) {
        cluster.fork();
    }

    signale.success("Multithreaded controller ready");

    function pickWorker() {
        if (workers.length === 0) return null;
        for (let attempts = 0; attempts < workers.length; attempts++) {
            lastIdx = (lastIdx + 1) % workers.length;
            const worker = cluster.workers[workers[lastIdx]];
            if (worker && worker.isConnected()) return worker;
        }
        return null;
    }

    function callSi(type, args = [], timeoutMs = DEFAULT_SI_TIMEOUT_MS) {
        if (typeof type !== "string" || !SI_ALLOWED_METHODS.has(type) || typeof si[type] !== "function") {
            signale.warn(`Blocked illegal systeminformation method: ${String(type)}`);
            return Promise.reject(new Error(`Disallowed systeminformation method: ${String(type)}`));
        }

        const safeArgs = Array.isArray(args) ? args : [];

        if (shuttingDown) {
            return Promise.reject(new Error("Multithreaded controller is shutting down"));
        }

        const worker = (safeArgs.length <= 1) ? pickWorker() : null;
        if (!worker) {
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                    reject(new Error(`systeminformation.${type} timed out`));
                }, timeoutMs);
                Promise.resolve()
                    .then(() => si[type](...safeArgs))
                    .then(res => {
                        clearTimeout(timer);
                        resolve(res);
                    })
                    .catch(err => {
                        clearTimeout(timer);
                        reject(err);
                    });
            });
        }

        return new Promise((resolve, reject) => {
            const reqId = String(nextReqId++);
            const timer = setTimeout(() => {
                pending.delete(reqId);
                reject(new Error(`systeminformation.${type} timed out`));
            }, timeoutMs);

            pending.set(reqId, {
                resolve,
                reject,
                timer,
                workerId: worker.id
            });

            try {
                worker.send(JSON.stringify({
                    id: reqId,
                    type,
                    arg: safeArgs[0]
                }));
            } catch (err) {
                clearTimeout(timer);
                pending.delete(reqId);
                reject(err);
            }
        });
    }

    cluster.on("message", (worker, rawMsg) => {
        let msg;
        try {
            msg = JSON.parse(rawMsg);
        } catch {
            return;
        }
        const entry = pending.get(msg.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        pending.delete(msg.id);
        if (msg.err) {
            entry.reject(new Error(msg.err));
        } else {
            entry.resolve(msg.res);
        }
    });

    let authorizedUiUrl = null;
    let authorizedWebContentsGetter = null;

    function setAuthorizedUrl(uiUrl) {
        authorizedUiUrl = typeof uiUrl === "string" ? uiUrl : null;
    }

    function setAuthorizedWebContentsGetter(fn) {
        authorizedWebContentsGetter = typeof fn === "function" ? fn : null;
    }

    ipc.handle("si:call", (e, type, ...args) => {
        if (!isAuthorizedSender(e, authorizedUiUrl, authorizedWebContentsGetter)) {
            signale.warn("Blocked unauthorized IPC call on si:call");
            return Promise.reject(new Error("Unauthorized IPC sender"));
        }
        return callSi(type, args);
    });

    function shutdownWorkers() {
        if (shuttingDown) return;
        shuttingDown = true;

        for (const [reqId, entry] of pending.entries()) {
            clearTimeout(entry.timer);
            pending.delete(reqId);
            entry.reject(new Error("Application shutting down"));
        }

        for (const id of Object.keys(cluster.workers)) {
            const worker = cluster.workers[id];
            if (!worker) continue;
            try {
                worker.kill("SIGTERM");
            } catch {}
        }
    }

    module.exports = {
        callSi,
        setAuthorizedUrl,
        setAuthorizedWebContentsGetter,
        shutdownWorkers
    };
} else if (cluster.isWorker) {
    const signale = require("signale");
    const si = require("systeminformation");

    signale.info("Multithread worker started at " + process.pid);

    process.on("message", rawMsg => {
        let msg;
        try {
            msg = JSON.parse(rawMsg);
        } catch {
            return;
        }
        if (!msg || typeof msg.type !== "string" || !SI_ALLOWED_METHODS.has(msg.type) || typeof si[msg.type] !== "function") {
            try {
                process.send(JSON.stringify({
                    id: msg && msg.id,
                    err: `Disallowed systeminformation method: ${String(msg && msg.type)}`
                }));
            } catch {}
            return;
        }

        Promise.resolve()
            .then(() => si[msg.type](msg.arg))
            .then(res => {
                process.send(JSON.stringify({
                    id: msg.id,
                    res
                }));
            })
            .catch(err => {
                signale.warn(`Worker systeminformation.${msg.type} failed:`, err.message || err);
                try {
                    process.send(JSON.stringify({
                        id: msg.id,
                        err: err && err.message ? err.message : String(err)
                    }));
                } catch {}
            });
    });
}
