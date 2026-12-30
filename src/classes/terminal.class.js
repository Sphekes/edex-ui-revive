class Terminal {
    constructor(opts) {
        if (opts.role === "client") {
            if (!opts.parentId) throw "Missing options";

            const electron = require("electron");
            this.xTerm = require("@xterm/xterm").Terminal;
            const {FitAddon} = require("@xterm/addon-fit");
            const {LigaturesAddon} = require("@xterm/addon-ligatures");
            const {WebglAddon} = require("@xterm/addon-webgl");
            this.Ipc = electron.ipcRenderer;

            this.sessionId = (opts.sessionId !== undefined) ? opts.sessionId : 0;
            this.cwd = "";
            this.oncwdchange = () => {};
            this._disposed = false;
            this.lastRefit = Date.now();

            this._sendSizeToServer = () => {
                if (this._disposed) return;
                let cols = this.term.cols.toString();
                let rows = this.term.rows.toString();
                while (cols.length < 3) {
                    cols = "0"+cols;
                }
                while (rows.length < 3) {
                    rows = "0"+rows;
                }
                this.Ipc.send("terminal:resize", this.sessionId, cols, rows);
            };

            // Support for custom color filters on the terminal - see #483
            let doCustomFilter = (window.isTermFilterValidated) ? true : false;

            // Parse & validate color filter
            if (window.isTermFilterValidated !== true && typeof window.theme.terminal.colorFilter === "object" && window.theme.terminal.colorFilter.length > 0) {
                doCustomFilter = window.theme.terminal.colorFilter.every((step, i, a) => {
                    let func = step.slice(0, step.indexOf("("));

                    switch(func) {
                        case "negate":
                        case "grayscale":
                            a[i] = {
                                func,
                                arg: []
                            };
                            return true;
                        case "lighten":
                        case "darken":
                        case "saturate":
                        case "desaturate":
                        case "whiten":
                        case "blacken":
                        case "fade":
                        case "opaquer":
                        case "rotate":
                        case "mix":
                            break;
                        default:
                            return false;
                    }

                    let arg = step.slice(step.indexOf("(")+1, step.indexOf(")"));

                    if (typeof Number(arg) === "number") {
                        a[i] = {
                            func,
                            arg: [Number(arg)]
                        };
                        window.isTermFilterValidated = true;
                        return true;
                    }

                    return false;
                });
            }

            let color = require("color");
            let colorify;
            if (doCustomFilter) {
                colorify = (base, target) => {
                    let newColor = color(base);
                    target = color(target);

                    for (let i = 0; i < window.theme.terminal.colorFilter.length; i++) {
                        if (window.theme.terminal.colorFilter[i].func === "mix") {
                            newColor = newColor[window.theme.terminal.colorFilter[i].func](target, ...window.theme.terminal.colorFilter[i].arg);
                        } else {
                            newColor = newColor[window.theme.terminal.colorFilter[i].func](...window.theme.terminal.colorFilter[i].arg);
                        }
                    }

                    return newColor.hex();
                };
            } else {
                colorify = (base, target) => {
                    return color(base).grayscale().mix(color(target), 0.3).hex();
                };
            }

            let themeColor = `rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b})`;

            this.term = new this.xTerm({
                cols: 80,
                rows: 24,
                cursorBlink: (window.theme.terminal.cursorBlink !== undefined) ? window.theme.terminal.cursorBlink : true,
                cursorStyle: window.theme.terminal.cursorStyle || "block",
                allowTransparency: window.theme.terminal.allowTransparency || false,
                fontFamily: window._buildTerminalFontFamily
                    ? window._buildTerminalFontFamily(window.theme.terminal.fontFamily)
                    : (window.theme.terminal.fontFamily || "Fira Mono"),
                fontSize: window.theme.terminal.fontSize || window.settings.termFontSize || 15,
                fontWeight: window.theme.terminal.fontWeight || "normal",
                fontWeightBold: window.theme.terminal.fontWeightBold || "bold",
                letterSpacing: window.theme.terminal.letterSpacing || 0,
                lineHeight: window.theme.terminal.lineHeight || 1,
                scrollback: 1500,
                theme: {
                    foreground: window.theme.terminal.foreground,
                    background: window.theme.terminal.background,
                    cursor: window.theme.terminal.cursor,
                    cursorAccent: window.theme.terminal.cursorAccent,
                    selectionBackground: window.theme.terminal.selectionBackground || window.theme.terminal.selection,
                    black: window.theme.colors.black || colorify("#2e3436", themeColor),
                    red: window.theme.colors.red || colorify("#cc0000", themeColor),
                    green: window.theme.colors.green || colorify("#4e9a06", themeColor),
                    yellow: window.theme.colors.yellow || colorify("#c4a000", themeColor),
                    blue: window.theme.colors.blue || colorify("#3465a4", themeColor),
                    magenta: window.theme.colors.magenta || colorify("#75507b", themeColor),
                    cyan: window.theme.colors.cyan || colorify("#06989a", themeColor),
                    white: window.theme.colors.white || colorify("#d3d7cf", themeColor),
                    brightBlack: window.theme.colors.brightBlack || colorify("#555753", themeColor),
                    brightRed: window.theme.colors.brightRed || colorify("#ef2929", themeColor),
                    brightGreen: window.theme.colors.brightGreen || colorify("#8ae234", themeColor),
                    brightYellow: window.theme.colors.brightYellow || colorify("#fce94f", themeColor),
                    brightBlue: window.theme.colors.brightBlue || colorify("#729fcf", themeColor),
                    brightMagenta: window.theme.colors.brightMagenta || colorify("#ad7fa8", themeColor),
                    brightCyan: window.theme.colors.brightCyan || colorify("#34e2e2", themeColor),
                    brightWhite: window.theme.colors.brightWhite || colorify("#eeeeec", themeColor)
                }
            });

            let fitAddon = new FitAddon();
            this.term.loadAddon(fitAddon);

            let parent = document.getElementById(opts.parentId);
            this.term.open(parent);

            this._webglAddon = null;
            try {
                const webglAddon = new WebglAddon();
                if (typeof webglAddon.onContextLoss === "function") {
                    webglAddon.onContextLoss(() => {
                        console.warn("Terminal WebGL context lost, falling back to default renderer.");
                        if (this._webglAddon) {
                            this._webglAddon.dispose();
                            this._webglAddon = null;
                        }
                    });
                }
                this.term.loadAddon(webglAddon);
                this._webglAddon = webglAddon;
            } catch (e) {
                console.warn("WebGL terminal renderer unavailable, using default renderer:", e);
            }

            if (window.settings.termLigatures !== false) {
                try {
                    let ligaturesAddon = new LigaturesAddon();
                    this.term.loadAddon(ligaturesAddon);
                } catch (e) {
                    console.warn("Ligatures addon failed to load:", e);
                }
            } else {
                const xtermEl = parent.querySelector(".xterm");
                if (xtermEl) xtermEl.classList.add("no-ligatures");
            }

            this.term.attachCustomKeyEventHandler(e => {
                if (e.isComposing || e.key === "Process" || e.keyCode === 229) {
                    return true;
                }
                window.keyboard.keydownHandler(e);
                return true;
            });
            this.term.focus();

            this.lastSoundFX = Date.now();
            this._dataChannel = "terminal:data:" + this.sessionId;
            this._metaChannel = "terminal:meta:" + this.sessionId;
            this._exitChannel = "terminal:exit:" + this.sessionId;

            this._onIpcData = (e, data) => {
                if (this._disposed) return;
                this.term.write(data);

                let d = Date.now();
                if (d - this.lastSoundFX > 30) {
                    if (window.passwordMode == "false") {
                        window.audioManager.stdout.play();
                    }
                    this.lastSoundFX = d;
                }
                if (d - this.lastRefit > 10000) {
                    this.fit();
                }

                // See #397
                if (!window.settings.experimentalGlobeFeatures || !window.mods || !window.mods.globe) return;
                if (typeof data !== "string") return;
                let ips = data.match(/((25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)/g);
                if (ips !== null && ips.length >= 1) {
                    ips = ips.filter((val, index, self) => { return self.indexOf(val) === index; });
                    ips.forEach(ip => {
                        window.mods.globe.addTemporaryConnectedMarker(ip);
                    });
                }
            };

            this._onIpcMeta = (e, ...args) => {
                if (this._disposed) return;
                switch (args[0]) {
                    case "New cwd":
                        this.cwd = args[1];
                        this.oncwdchange(this.cwd);
                        break;
                    case "Fallback cwd":
                        this.cwd = "FALLBACK |-- " + args[1];
                        this.oncwdchange(this.cwd);
                        break;
                    case "New process":
                        if (this.onprocesschange) {
                            this.onprocesschange(args[1]);
                        }
                        break;
                    default:
                        return;
                }
            };

            this._onIpcExit = (e, code, signal) => {
                if (this._disposed) return;
                if (this.onclose) {
                    this.onclose({ code, signal });
                }
            };

            this.Ipc.on(this._dataChannel, this._onIpcData);
            this.Ipc.on(this._metaChannel, this._onIpcMeta);
            this.Ipc.on(this._exitChannel, this._onIpcExit);

            this._inputDisposable = this.term.onData(data => {
                if (!this._disposed) {
                    this.Ipc.send("terminal:input", this.sessionId, data);
                }
            });
            this._binaryDisposable = this.term.onBinary(data => {
                if (!this._disposed) {
                    this.Ipc.send("terminal:input", this.sessionId, data);
                }
            });

            this.resendCWD = () => {
                this.oncwdchange(this.cwd || null);
            };

            parent.addEventListener("wheel", e => {
                this.term.scrollLines(Math.round(e.deltaY/10));
            });
            this._lastTouchY = null;
            parent.addEventListener("touchstart", e => {
                this._lastTouchY = e.targetTouches[0].screenY;
            });
            parent.addEventListener("touchmove", e => {
                if (this._lastTouchY) {
                    let y = e.changedTouches[0].screenY;
                    let deltaY = y - this._lastTouchY;
                    this._lastTouchY = y;
                    this.term.scrollLines(-Math.round(deltaY/10));
                }
            });
            parent.addEventListener("touchend", () => {
                this._lastTouchY = null;
            });
            parent.addEventListener("touchcancel", () => {
                this._lastTouchY = null;
            });

            this.fit = () => {
                if (this._disposed) return;
                this.lastRefit = Date.now();
                const dims = fitAddon.proposeDimensions();
                if (!dims || !dims.cols || !dims.rows) return;
                let {cols, rows} = dims;

                // Apply custom fixes based on screen ratio, see #302
                let w = screen.width;
                let h = screen.height;
                let x = 1;
                let y = 0;

                function gcd(a, b) {
                    return (b == 0) ? a : gcd(b, a%b);
                }
                let d = gcd(w, h);

                if (d === 100) { y = 1; x = 3;}
                if (d === 256) x = 2;

                if (window.settings.termFontSize < 15) y = y - 1;

                cols = Math.max(1, cols + x);
                rows = Math.max(1, rows + y);

                if (this.term.cols !== cols || this.term.rows !== rows) {
                    this.resize(cols, rows);
                }
            };

            this.resize = (cols, rows) => {
                if (this._disposed) return;
                this.term.resize(cols, rows);
                this._sendSizeToServer();
            };

            this.write = cmd => {
                if (!this._disposed) {
                    this.Ipc.send("terminal:input", this.sessionId, cmd);
                }
            };

            this.writelr = cmd => {
                if (!this._disposed) {
                    this.Ipc.send("terminal:input", this.sessionId, cmd + "\r");
                }
            };

            this.clipboard = {
                copy: () => {
                    if (!this.term.hasSelection()) return false;
                    const selection = this.term.getSelection();
                    if (!selection) return false;
                    this.Ipc.invoke("clipboard:writeText", selection).catch(err => {
                        console.warn("Clipboard write failed:", err);
                    });
                    this.term.clearSelection();
                    this.clipboard.didCopy = true;
                    return true;
                },
                paste: () => {
                    this.Ipc.invoke("clipboard:readText").then(text => {
                        if (typeof text === "string" && text.length > 0) {
                            this.write(text);
                        }
                    }).catch(err => {
                        console.warn("Clipboard read failed:", err);
                    });
                    this.clipboard.didCopy = false;
                },
                didCopy: false
            };

            this.dispose = () => {
                if (this._disposed) return;
                this._disposed = true;
                this.Ipc.removeListener(this._dataChannel, this._onIpcData);
                this.Ipc.removeListener(this._metaChannel, this._onIpcMeta);
                this.Ipc.removeListener(this._exitChannel, this._onIpcExit);
                if (this._inputDisposable) this._inputDisposable.dispose();
                if (this._binaryDisposable) this._binaryDisposable.dispose();
                if (this._webglAddon) {
                    this._webglAddon.dispose();
                    this._webglAddon = null;
                }
                if (this.sessionId > 0) {
                    this.Ipc.send("terminal:detach", this.sessionId);
                }
                this.term.dispose();
            };

            this.Ipc.send("terminal:attach", this.sessionId);
            this.fit();

        } else if (opts.role === "server") {

            this.Pty = require("node-pty");
            this.Ipc = require("electron").ipcMain;

            this.renderer = null;
            this.sessionId = (opts.sessionId !== undefined) ? opts.sessionId : 0;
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

            const osMod = require("os");
            const fsMod = require("fs");
            const { execFile } = require("child_process");

            this._disableCWDtracking = false;
            this._getTtyCWD = tty => {
                return new Promise((resolve, reject) => {
                    const pid = Number(tty.pid || tty._pid);
                    if (!Number.isInteger(pid) || pid <= 0) {
                        reject(new Error("Invalid TTY PID"));
                        return;
                    }
                    switch (osMod.type()) {
                        case "Linux":
                            fsMod.readlink(`/proc/${pid}/cwd`, (e, cwd) => {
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
                    const osType = osMod.type();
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
                            } catch(err) {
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
                            } catch(err) {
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
                name: opts.env.TERM || "xterm-256color",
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
                    } catch (e) {
                        // Renderer closed
                    }
                } else {
                    this._pendingOutput += data;
                    if (this._pendingOutput.length > 65536) {
                        this._pendingOutput = this._pendingOutput.slice(-65536);
                    }
                }
            });

            this._onAttach = (e, sid) => {
                if (sid !== this.sessionId || this._closed) return;
                this.renderer = e.sender;
                if (this._pendingOutput.length > 0) {
                    const buffered = this._pendingOutput;
                    this._pendingOutput = "";
                    try {
                        if (!this.renderer.isDestroyed()) {
                            this.renderer.send(this._dataChannel, buffered);
                        }
                    } catch (err) {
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
                if (typeof data === "string") {
                    this.tty.write(data);
                }
            };

            this._onResize = (e, sid, cols, rows) => {
                if (sid !== this.sessionId || this._closed) return;
                const c = Math.floor(Number(cols));
                const r = Math.floor(Number(rows));
                if (!Number.isFinite(c) || !Number.isFinite(r) || c < 1 || r < 1) return;
                try {
                    this.tty.resize(c, r);
                } catch (error) {
                    // Keep going, it'll work anyways.
                }
                this.onresized(c, r);
            };

            this._onDetach = (e, sid) => {
                if (sid !== this.sessionId || this._closed) return;
                this.renderer = null;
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

            this.tty.onExit((evt) => {
                const code = (evt && typeof evt === "object") ? evt.exitCode : evt;
                const signal = (evt && typeof evt === "object") ? evt.signal : undefined;
                if (this._closed) return;
                this._closed = true;
                clearInterval(this._tick);
                this._cleanupIpc();
                if (this.renderer && !this.renderer.isDestroyed()) {
                    try {
                        this.renderer.send(this._exitChannel, code, signal);
                    } catch (e) {
                        // Renderer closed
                    }
                }
                this.onclosed(code, signal);
            });

            this.detachRenderer = () => {
                this.renderer = null;
            };

            this.close = () => {
                if (this._closed) return;
                this._closed = true;
                clearInterval(this._tick);
                this._cleanupIpc();
                try {
                    this.tty.kill();
                } catch (e) {
                    // Process already exited
                }
            };
        } else {
            throw "Unknown purpose";
        }
    }
}

module.exports = {
    Terminal
};
