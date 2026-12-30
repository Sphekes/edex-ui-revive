const os = require("os");
const fs = require("fs");
const { execFile } = require("child_process");
const { isAuthorizedSender } = require("./security.js");

class TerminalServer {
    constructor(opts) {
        if (!opts || (opts.role && opts.role !== "server")) {
            throw new Error("TerminalServer only supports server role");
        }

        this.Pty = require("node-pty");
        this.Ipc = require("electron").ipcMain;

        this.renderer = null;
        this._ownerFrame = null;
        this._detachOwnerListeners = null;
        this.sessionId = (opts.sessionId !== undefined) ? opts.sessionId : 0;
        this._expectedUiUrl = opts.expectedUiUrl || null;
        this._getExpectedWebContents = typeof opts.getExpectedWebContents === "function"
            ? opts.getExpectedWebContents
            : null;
        this._pendingOutput = "";
        this._dataChannel = "terminal:data:" + this.sessionId;
        this._metaChannel = "terminal:meta:" + this.sessionId;
        this._exitChannel = "terminal:exit:" + this.sessionId;

        this._closed = false;
        this._paused = false;
        this._ipcCleaned = false;
        this.onclosed = () => {};
        this.onopened = () => {};
        this.onresized = () => {};
        this.ondisconnected = () => {};
        this.setPaused = paused => {
            this._paused = Boolean(paused);
        };

        this._disableCWDtracking = false;
        this._getTtyCWD = tty => {
            return new Promise((resolve, reject) => {
                const pid = Number(tty.pid || tty._pid);
                if (!Number.isInteger(pid) || pid <= 0) {
                    reject(new Error("Invalid TTY PID"));
                    return;
                }
                switch (os.type()) {
                    case "Linux":
                        fs.readlink(`/proc/${pid}/cwd`, (e, cwd) => {
                            if (e !== null) {
                                reject(e);
                            } else {
                                resolve(cwd);
                            }
                        });
                        break;
                    case "Darwin":
                        execFile("lsof", ["-a", "-d", "cwd", "-Fn", "-p", String(pid)], { timeout: 3000 }, (e, stdout) => {
                            if (e !== null) {
                                reject(e);
                                return;
                            }
                            const lines = String(stdout || "").split(/\r?\n/).filter(l => l.startsWith("n"));
                            if (lines.length === 0) {
                                reject(new Error("Could not parse lsof cwd output"));
                                return;
                            }
                            resolve(lines[lines.length - 1].slice(1).trim());
                        });
                        break;
                    default:
                        reject("Unsupported OS");
                }
            });
        };

        this._getTtyProcess = tty => {
            return new Promise((resolve, reject) => {
                const pid = Number(tty.pid || tty._pid);
                if (!Number.isInteger(pid) || pid <= 0) {
                    reject(new Error("Invalid TTY PID"));
                    return;
                }
                const osType = os.type();
                if (osType === "Linux" || osType === "Darwin") {
                    const psArgs = osType === "Linux"
                        ? ["-o", "comm=", "--sort=+pid", "-g", String(pid)]
                        : ["-o", "comm=", "-g", String(pid)];
                    execFile("ps", psArgs, { timeout: 3000 }, (e, stdout) => {
                        if (e !== null) {
                            reject(e);
                            return;
                        }
                        const lines = String(stdout || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
                        resolve(lines.length > 0 ? lines[lines.length - 1] : "");
                    });
                } else {
                    reject("Unsupported OS");
                }
            });
        };

        this._nextTickUpdateTtyCWD = false;
        this._nextTickUpdateProcess = false;
        this._tick = setInterval(() => {
            if (this._closed || this._paused) return;
            if (this._nextTickUpdateTtyCWD && this._disableCWDtracking === false) {
                this._nextTickUpdateTtyCWD = false;
                this._getTtyCWD(this.tty).then(cwd => {
                    if (this._closed || this.tty._cwd === cwd) return;
                    this.tty._cwd = cwd;
                    if (this.renderer && !this.renderer.isDestroyed()) {
                        this.renderer.send(this._metaChannel, "New cwd", cwd);
                    }
                }).catch(e => {
                    if (!this._closed) {
                        console.log("Error while tracking TTY working directory: ", e);
                        this._disableCWDtracking = true;
                        try {
                            if (this.renderer && !this.renderer.isDestroyed()) {
                                this.renderer.send(this._metaChannel, "Fallback cwd", opts.cwd || process.env.PWD);
                            }
                        } catch {
                            // renderer closed
                        }
                    }
                });
            }

            if (this.renderer && !this.renderer.isDestroyed() && this._nextTickUpdateProcess) {
                this._nextTickUpdateProcess = false;
                this._getTtyProcess(this.tty).then(processName => {
                    if (this._closed || this.tty._process === processName) return;
                    this.tty._process = processName;
                    if (this.renderer && !this.renderer.isDestroyed()) {
                        this.renderer.send(this._metaChannel, "New process", processName);
                    }
                }).catch(e => {
                    if (!this._closed) {
                        console.log("Error while retrieving TTY subprocess: ", e);
                        try {
                            if (this.renderer && !this.renderer.isDestroyed()) {
                                this.renderer.send(this._metaChannel, "New process", "");
                            }
                        } catch {
                            // renderer closed
                        }
                    }
                });
            }
        }, 1000);

        const spawnParams = Array.isArray(opts.params)
            ? opts.params
            : (typeof opts.params === "string" && opts.params.trim() ? opts.params.trim().split(/\s+/) : []);

        this.tty = this.Pty.spawn(opts.shell || "bash", (spawnParams.length > 0 ? spawnParams : (process.platform === "win32" ? [] : ["--login"])), {
            name: (opts.env && opts.env.TERM) || "xterm-256color",
            cols: 80,
            rows: 24,
            cwd: opts.cwd || process.env.PWD,
            env: opts.env || process.env
        });

        this.tty.onData(data => {
            if (this._closed) return;
            this._nextTickUpdateTtyCWD = true;
            this._nextTickUpdateProcess = true;
            if (this.renderer && !this.renderer.isDestroyed()) {
                try {
                    this.renderer.send(this._dataChannel, data);
                } catch {
                    // Renderer closed
                }
            } else {
                this._pendingOutput += data;
                if (this._pendingOutput.length > 65536) {
                    this._pendingOutput = this._pendingOutput.slice(-65536);
                }
            }
        });

        this._isAuthorized = e => {
            if (!this._expectedUiUrl) return true;
            return isAuthorizedSender(e, this._expectedUiUrl, this._getExpectedWebContents);
        };

        this._clearOwner = () => {
            if (typeof this._detachOwnerListeners === "function") {
                const detach = this._detachOwnerListeners;
                this._detachOwnerListeners = null;
                try { detach(); } catch {}
            }
            this.renderer = null;
            this._ownerFrame = null;
        };

        this._bindOwner = (sender, frame) => {
            this._clearOwner();
            if (!sender || sender.isDestroyed()) return;
            this.renderer = sender;
            this._ownerFrame = frame || null;

            const onOwnerGone = () => {
                if (this.renderer !== sender) return;
                this._clearOwner();
                if (!this._closed) this.ondisconnected();
            };
            const onOwnerNav = (ev, navUrl, isInPlace, isMainFrame) => {
                if (!isMainFrame || isInPlace) return;
                if (this.renderer !== sender) return;
                this._clearOwner();
                if (!this._closed) this.ondisconnected();
            };

            sender.once("destroyed", onOwnerGone);
            sender.on("did-start-navigation", onOwnerNav);
            this._detachOwnerListeners = () => {
                if (!sender.isDestroyed()) {
                    sender.removeListener("destroyed", onOwnerGone);
                    sender.removeListener("did-start-navigation", onOwnerNav);
                }
            };
        };

        this.isOwnedBy = (sender, frame) => {
            if (!this.renderer || this.renderer.isDestroyed()) return false;
            if (sender !== this.renderer) return false;
            if (this._ownerFrame && frame !== this._ownerFrame) return false;
            return true;
        };

        this.getForegroundState = async () => {
            const processName = (this.tty && typeof this.tty._process === "string") ? this.tty._process : "";
            if (this._closed || !this.tty) {
                return { foregroundIdle: false, supported: false, processName };
            }
            const pid = Number(this.tty.pid || this.tty._pid);
            if (!Number.isInteger(pid) || pid <= 0) {
                return { foregroundIdle: false, supported: false, processName };
            }
            const osType = os.type();
            if (osType === "Linux") {
                try {
                    const statRaw = await fs.promises.readFile(`/proc/${pid}/stat`, "utf8");
                    const closeParen = statRaw.lastIndexOf(")");
                    if (closeParen === -1) {
                        return { foregroundIdle: false, supported: false, processName };
                    }
                    const fields = statRaw.slice(closeParen + 2).trim().split(/\s+/);
                    const pgrp = Number(fields[2]);
                    const tpgid = Number(fields[5]);
                    const foregroundIdle = Number.isInteger(pgrp) && Number.isInteger(tpgid) && tpgid > 0 && tpgid === pgrp;
                    return { foregroundIdle, supported: true, processName };
                } catch {
                    return { foregroundIdle: false, supported: false, processName };
                }
            }
            if (osType === "Darwin") {
                return new Promise(resolve => {
                    execFile("ps", ["-o", "pgid=,tpgid=", "-p", String(pid)], { timeout: 1500 }, (err, stdout) => {
                        if (err !== null) {
                            resolve({ foregroundIdle: false, supported: false, processName });
                            return;
                        }
                        const parts = String(stdout || "").trim().split(/\s+/);
                        const pgid = Number(parts[0]);
                        const tpgid = Number(parts[1]);
                        const foregroundIdle = Number.isInteger(pgid) && Number.isInteger(tpgid) && tpgid > 0 && pgid === tpgid;
                        resolve({ foregroundIdle, supported: true, processName });
                    });
                });
            }
            return { foregroundIdle: false, supported: false, processName };
        };

        this._onAttach = (e, sid) => {
            if (sid !== this.sessionId || this._closed) return;
            if (!this._isAuthorized(e)) return;
            if (this.renderer && !this.renderer.isDestroyed() && this.renderer !== e.sender) {
                return;
            }
            this._bindOwner(e.sender, e.senderFrame);
            if (this._pendingOutput.length > 0) {
                const buffered = this._pendingOutput;
                this._pendingOutput = "";
                try {
                    if (!this.renderer.isDestroyed()) {
                        this.renderer.send(this._dataChannel, buffered);
                    }
                } catch {
                    // Renderer closed
                }
            }
            if (!this._disableCWDtracking && this.tty._cwd) {
                this.renderer.send(this._metaChannel, "New cwd", this.tty._cwd);
            }
            if (this._disableCWDtracking) {
                this.renderer.send(this._metaChannel, "Fallback cwd", opts.cwd || process.env.PWD);
            }
            this.onopened(this.tty.pid || this.tty._pid);
        };

        this._onInput = (e, sid, data) => {
            if (sid !== this.sessionId || this._closed) return;
            if (!this._isAuthorized(e) || !this.isOwnedBy(e.sender, e.senderFrame)) return;
            if (typeof data === "string") {
                this.tty.write(data);
            }
        };

        this._onResize = (e, sid, cols, rows) => {
            if (sid !== this.sessionId || this._closed) return;
            if (!this._isAuthorized(e) || !this.isOwnedBy(e.sender, e.senderFrame)) return;
            const c = Math.floor(Number(cols));
            const r = Math.floor(Number(rows));
            if (!Number.isFinite(c) || !Number.isFinite(r) || c < 1 || r < 1) return;
            try {
                this.tty.resize(c, r);
            } catch {
                // Keep going, it'll work anyways.
            }
            this.onresized(c, r);
        };

        this._onDetach = (e, sid) => {
            if (sid !== this.sessionId || this._closed) return;
            if (!this._isAuthorized(e) || !this.isOwnedBy(e.sender, e.senderFrame)) return;
            this._clearOwner();
            this.ondisconnected();
        };

        this._cleanupIpc = () => {
            if (this._ipcCleaned) return;
            this._ipcCleaned = true;
            this.Ipc.removeListener("terminal:attach", this._onAttach);
            this.Ipc.removeListener("terminal:input", this._onInput);
            this.Ipc.removeListener("terminal:resize", this._onResize);
            this.Ipc.removeListener("terminal:detach", this._onDetach);
        };

        this.Ipc.on("terminal:attach", this._onAttach);
        this.Ipc.on("terminal:input", this._onInput);
        this.Ipc.on("terminal:resize", this._onResize);
        this.Ipc.on("terminal:detach", this._onDetach);

        this.tty.onExit(evt => {
            const code = (evt && typeof evt === "object") ? evt.exitCode : evt;
            const signal = (evt && typeof evt === "object") ? evt.signal : undefined;
            if (this._closed) return;
            this._closed = true;
            clearInterval(this._tick);
            this._cleanupIpc();
            const activeRenderer = this.renderer;
            this._clearOwner();
            if (activeRenderer && !activeRenderer.isDestroyed()) {
                try {
                    activeRenderer.send(this._exitChannel, code, signal);
                } catch {
                    // Renderer closed
                }
            }
            this.onclosed(code, signal);
        });

        this.detachRenderer = () => {
            this._clearOwner();
        };

        this.close = () => {
            if (this._closed) return;
            this._closed = true;
            clearInterval(this._tick);
            this._cleanupIpc();
            this._clearOwner();
            try {
                this.tty.kill();
            } catch {
                // Process already exited
            }
        };
    }
}

module.exports = {
    Terminal: TerminalServer,
    TerminalServer
};
