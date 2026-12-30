// Standard programming ligature sequences (longest-first for character joiner matching)
const EDEX_LIGATURE_SEQUENCES = [
    "-------->",
    "<---->",
    "<====>",
    "<--->",
    "<===>",
    "<***>",
    "<!---",
    "<---",
    "--->",
    "<===",
    "===>",
    "<==>",
    "<!--",
    "<--",
    "<<-",
    "->>",
    "-->",
    "<==",
    "<<=",
    "=>>",
    "==>",
    ">>=",
    "<->",
    "<=>",
    "<~~",
    "~~>",
    ":::",
    "===",
    "!==",
    "<*>",
    "<|>",
    "+++",
    "<-",
    "->",
    "<=",
    "=>",
    ">=",
    "<~",
    "~>",
    "::",
    "==",
    "!=",
    ":=",
    ":-",
    ":+",
    "<*",
    "*>",
    "<|",
    "|>",
    "+:",
    "-:",
    "=:",
    ":>",
    "++"
];

function _fallbackMixAnsiColor(baseHex, r, g, b) {
    const clean = String(baseHex || "#ffffff").replace(/^#/, "");
    const br = parseInt(clean.slice(0, 2), 16) || 0;
    const bg = parseInt(clean.slice(2, 4), 16) || 0;
    const bb = parseInt(clean.slice(4, 6), 16) || 0;
    const gray = Math.round(0.299 * br + 0.587 * bg + 0.114 * bb);
    const weight = 0.3;
    const mr = Math.round(gray * (1 - weight) + (Number(r) || 0) * weight);
    const mg = Math.round(gray * (1 - weight) + (Number(g) || 0) * weight);
    const mb = Math.round(gray * (1 - weight) + (Number(b) || 0) * weight);
    const toHex = n => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0").toUpperCase();
    return `#${toHex(mr)}${toHex(mg)}${toHex(mb)}`;
}

function _buildFallbackTerminalPalette(theme) {
    const colors = (theme && theme.colors) || {};
    const term = (theme && theme.terminal) || {};
    const r = (theme && theme.r !== undefined) ? theme.r : (colors.r || 255);
    const g = (theme && theme.g !== undefined) ? theme.g : (colors.g || 255);
    const b = (theme && theme.b !== undefined) ? theme.b : (colors.b || 255);
    const mix = hex => _fallbackMixAnsiColor(hex, r, g, b);
    return {
        foreground: term.foreground,
        background: term.background,
        cursor: term.cursor,
        cursorAccent: term.cursorAccent,
        selectionBackground: term.selectionBackground || term.selection,
        black: colors.black || mix("#2e3436"),
        red: colors.red || mix("#cc0000"),
        green: colors.green || mix("#4e9a06"),
        yellow: colors.yellow || mix("#c4a000"),
        blue: colors.blue || mix("#3465a4"),
        magenta: colors.magenta || mix("#75507b"),
        cyan: colors.cyan || mix("#06989a"),
        white: colors.white || mix("#d3d7cf"),
        brightBlack: colors.brightBlack || mix("#555753"),
        brightRed: colors.brightRed || mix("#ef2929"),
        brightGreen: colors.brightGreen || mix("#8ae234"),
        brightYellow: colors.brightYellow || mix("#fce94f"),
        brightBlue: colors.brightBlue || mix("#729fcf"),
        brightMagenta: colors.brightMagenta || mix("#ad7fa8"),
        brightCyan: colors.brightCyan || mix("#34e2e2"),
        brightWhite: colors.brightWhite || mix("#eeeeec")
    };
}

class Terminal {
    constructor(opts) {
        if (!opts || (opts.role && opts.role !== "client") || !opts.parentId) {
            throw new Error("Missing Terminal client options");
        }

        const libs = window.__edexLibs || {};
        this.xTerm = libs.Xterm;
        const FitAddon = libs.FitAddon;
        const WebglAddon = libs.WebglAddon;
        if (!this.xTerm || !FitAddon) {
            throw new Error("Xterm browser libraries are not loaded");
        }

        this.sessionId = (opts.sessionId !== undefined) ? opts.sessionId : 0;
        this.cwd = "";
        this.oncwdchange = () => {};
        this._disposed = false;
        this.lastRefit = Date.now();
        this._ligaturesJoinerId = null;

        this._sendSizeToServer = () => {
            if (this._disposed) return;
            let cols = this.term.cols.toString();
            let rows = this.term.rows.toString();
            while (cols.length < 3) cols = "0" + cols;
            while (rows.length < 3) rows = "0" + rows;
            window.edex.terminal.resize(this.sessionId, cols, rows);
        };

        const palette = (window.theme && window.theme.terminalPalette)
            ? window.theme.terminalPalette
            : _buildFallbackTerminalPalette(window.theme);

        this.term = new this.xTerm({
            allowProposedApi: true,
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
            theme: palette
        });

        const fitAddon = new FitAddon();
        this.term.loadAddon(fitAddon);

        const parent = document.getElementById(opts.parentId);
        this.term.open(parent);

        this._webglAddon = null;
        if (WebglAddon) {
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
        }

        if (window.settings.termLigatures !== false) {
            try {
                this._ligaturesJoinerId = this.term.registerCharacterJoiner(text => {
                    const ranges = [];
                    for (let i = 0; i < text.length; i++) {
                        for (let j = 0; j < EDEX_LIGATURE_SEQUENCES.length; j++) {
                            const seq = EDEX_LIGATURE_SEQUENCES[j];
                            if (text.startsWith(seq, i)) {
                                ranges.push([i, i + seq.length]);
                                i += seq.length - 1;
                                break;
                            }
                        }
                    }
                    return ranges;
                });
            } catch (e) {
                console.warn("Ligatures joiner registration failed:", e);
            }
        } else {
            const xtermEl = parent.querySelector(".xterm");
            if (xtermEl) xtermEl.classList.add("no-ligatures");
        }

        this.term.attachCustomKeyEventHandler(e => {
            if (e.isComposing || e.key === "Process" || e.keyCode === 229) {
                return true;
            }
            if (window.keyboard && typeof window.keyboard.keydownHandler === "function") {
                window.keyboard.keydownHandler(e);
            }
            return true;
        });
        this.term.focus();

        this.lastSoundFX = Date.now();

        this._unsubData = window.edex.terminal.onData(this.sessionId, data => {
            if (this._disposed) return;
            this.term.write(data);

            const d = Date.now();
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
                ips = ips.filter((val, index, self) => self.indexOf(val) === index);
                ips.forEach(ip => {
                    window.mods.globe.addTemporaryConnectedMarker(ip);
                });
            }
        });

        this._unsubMeta = window.edex.terminal.onMeta(this.sessionId, (...args) => {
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
        });

        this._unsubExit = window.edex.terminal.onExit(this.sessionId, (code, signal) => {
            if (this._disposed) return;
            if (this.onclose) {
                this.onclose({ code, signal });
            }
        });

        this._inputDisposable = this.term.onData(data => {
            if (!this._disposed) {
                this._recordInputActivity(data);
                window.edex.terminal.input(this.sessionId, data);
            }
        });
        this._binaryDisposable = this.term.onBinary(data => {
            if (!this._disposed) {
                this._inputVersion += 1;
                window.edex.terminal.input(this.sessionId, data);
            }
        });

        this.resendCWD = () => {
            this.oncwdchange(this.cwd || null);
        };

        parent.addEventListener("wheel", e => {
            this.term.scrollLines(Math.round(e.deltaY / 10));
        });
        this._lastTouchY = null;
        parent.addEventListener("touchstart", e => {
            this._lastTouchY = e.targetTouches[0].screenY;
        });
        parent.addEventListener("touchmove", e => {
            if (this._lastTouchY) {
                const y = e.changedTouches[0].screenY;
                const deltaY = y - this._lastTouchY;
                this._lastTouchY = y;
                this.term.scrollLines(-Math.round(deltaY / 10));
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
            let { cols, rows } = dims;

            // Apply custom fixes based on screen ratio, see #302
            const w = screen.width;
            const h = screen.height;
            let x = 1;
            let y = 0;

            function gcd(a, b) {
                return (b == 0) ? a : gcd(b, a % b);
            }
            const d = gcd(w, h);

            if (d === 100) { y = 1; x = 3; }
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

        this._hasUnsentInput = false;
        this._inputVersion = 0;

        this._recordInputActivity = data => {
            if (typeof data !== "string" || data.length === 0) return;
            this._inputVersion += 1;
            let lastTerm = -1;
            for (let i = data.length - 1; i >= 0; i--) {
                const ch = data[i];
                if (ch === "\r" || ch === "\n" || ch === "\x03" || ch === "\x04" || ch === "\x15") {
                    lastTerm = i;
                    break;
                }
            }
            const tail = lastTerm >= 0 ? data.slice(lastTerm + 1) : data;
            if (lastTerm >= 0) {
                this._hasUnsentInput = false;
            }
            if (
                tail.length > 0 && (
                    tail.includes("\x1b[A") ||
                    tail.includes("\x1bOA") ||
                    tail.includes("\x1b[B") ||
                    tail.includes("\x1bOB") ||
                    tail.includes("\x12") ||
                    /[\t\x20-\x7e\u00a0-\uffff]/.test(tail)
                )
            ) {
                this._hasUnsentInput = true;
            }
        };

        this.getAutoCdGuardSnapshot = () => ({
            tabIndex: window.currentTerm,
            term: this,
            sessionId: this.sessionId,
            inputVersion: this._inputVersion
        });

        this._matchesAutoCdGuard = snapshot => {
            if (this._disposed || !snapshot) return false;
            if (this.term && this.term.buffer && this.term.buffer.active && this.term.buffer.active.type === "alternate") {
                return false;
            }
            if (this._hasUnsentInput) return false;
            if (window.currentTerm !== snapshot.tabIndex) return false;
            if (!window.term || window.term[snapshot.tabIndex] !== snapshot.term || snapshot.term !== this) return false;
            if (this.sessionId !== snapshot.sessionId) return false;
            if (this._inputVersion !== snapshot.inputVersion) return false;
            return true;
        };

        this.write = cmd => {
            if (!this._disposed) {
                this._recordInputActivity(cmd);
                window.edex.terminal.input(this.sessionId, cmd);
            }
        };

        this.writelr = cmd => {
            if (!this._disposed) {
                const payload = String(cmd) + "\r";
                this._recordInputActivity(payload);
                window.edex.terminal.input(this.sessionId, payload);
            }
        };

        this.pasteText = text => {
            if (!this._disposed && typeof text === "string" && text.length > 0) {
                if (typeof this.term.paste === "function") {
                    this.term.paste(text);
                } else {
                    this._recordInputActivity(text);
                    window.edex.terminal.input(this.sessionId, text);
                }
            }
        };

        this.isReadyForAutoCd = async snapshot => {
            const guard = snapshot || this.getAutoCdGuardSnapshot();
            if (!this._matchesAutoCdGuard(guard)) return false;
            const st = await window.edex.terminal.getState(this.sessionId).catch(() => null);
            if (!this._matchesAutoCdGuard(guard)) return false;
            return Boolean(st && st.ok && st.foregroundIdle === true);
        };

        this.handlePasteText = (text, targetTab = window.currentTerm, targetSessionId = this.sessionId) => {
            if (this._disposed || typeof text !== "string" || text.length === 0) return false;
            if (
                window.currentTerm !== targetTab ||
                !window.term || window.term[targetTab] !== this ||
                this.sessionId !== targetSessionId
            ) {
                return false;
            }

            const needsConfirm = /[\r\n\x00-\x1f\x7f-\x9f]/.test(text);
            if (!needsConfirm) {
                this.pasteText(text);
                return true;
            }

            const hasCtrl = /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text);
            const lineCount = text.split(/\r\n|\r|\n/).length;
            const previewRaw = text.length > 2000 ? text.slice(0, 2000) : text;
            const previewText = typeof window._visualizeControlChars === "function"
                ? window._visualizeControlChars(previewRaw)
                : previewRaw;

            const kbLock = (window.keyboard && typeof window.keyboard.detach === "function")
                ? window.keyboard.detach()
                : null;
            let pasteConfirmed = false;
            const modalInst = new Modal(
                {
                    type: "custom",
                    title: "Confirm Multi-line / Control Paste",
                    html: `<div class="edex_paste_confirm"></div>`,
                    buttons: [
                        {
                            label: "Paste into Terminal",
                            onClick: () => {
                                pasteConfirmed = true;
                                modalInst.close();
                                const canSend = !window.keyboard || typeof window.keyboard.isTerminalInputAllowed !== "function"
                                    ? (!window.keyboard || window.keyboard.linkedToTerm !== false)
                                    : window.keyboard.isTerminalInputAllowed();
                                if (
                                    canSend &&
                                    !this._disposed &&
                                    window.currentTerm === targetTab &&
                                    window.term && window.term[targetTab] === this &&
                                    this.sessionId === targetSessionId
                                ) {
                                    this.term.focus();
                                    this.pasteText(text);
                                }
                            }
                        }
                    ]
                },
                () => {
                    if (window.keyboard && typeof window.keyboard.attach === "function") {
                        window.keyboard.attach(kbLock);
                    }
                    if (!pasteConfirmed) {
                        if (typeof window._restoreInputAfterModalClose === "function") {
                            window._restoreInputAfterModalClose();
                        } else if (!this._disposed && window.currentTerm === targetTab && (!window.keyboard || window.keyboard.linkedToTerm !== false)) {
                            this.term.focus();
                        }
                    } else if (typeof window._hasOpenModal === "function" && window._hasOpenModal()) {
                        if (typeof window._restoreInputAfterModalClose === "function") {
                            window._restoreInputAfterModalClose();
                        }
                    }
                }
            );
            const host = document.querySelector(`#modal_${modalInst.id} .edex_paste_confirm`);
            if (host) {
                const info = document.createElement("h5");
                info.textContent = `Clipboard contains ${lineCount} line(s), ${text.length} character(s)${hasCtrl ? ", and hidden control character(s)" : ""}. Review before pasting:`;
                host.appendChild(info);
                const pre = document.createElement("pre");
                pre.className = "edex_paste_preview";
                pre.textContent = previewText;
                host.appendChild(pre);
                if (text.length > 2000) {
                    const trunc = document.createElement("p");
                    trunc.textContent = `... preview truncated (${text.length - 2000} more characters not shown).`;
                    host.appendChild(trunc);
                }
            }
            return true;
        };

        this._onNativePaste = e => {
            if (this._disposed) return;
            if (!e || !e.clipboardData || typeof e.clipboardData.getData !== "function") return;
            const text = e.clipboardData.getData("text/plain") || e.clipboardData.getData("text");
            if (typeof text !== "string" || text.length === 0) return;
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
            if (typeof window._hasOpenModal === "function" && window._hasOpenModal()) return;
            const targetTab = window.currentTerm;
            const targetSessionId = this.sessionId;
            if (!window.term || window.term[targetTab] !== this) return;
            this.handlePasteText(text, targetTab, targetSessionId);
        };
        parent.addEventListener("paste", this._onNativePaste, true);

        this.clipboard = {
            copy: () => {
                if (!this.term.hasSelection()) return false;
                const selection = this.term.getSelection();
                if (!selection) return false;
                window.edex.clipboard.writeText(selection).catch(err => {
                    console.warn("Clipboard write failed:", err);
                });
                this.term.clearSelection();
                this.clipboard.didCopy = true;
                return true;
            },
            paste: () => {
                if (this._disposed) return false;
                const targetTab = window.currentTerm;
                const targetSessionId = this.sessionId;
                const isFocusedNow = () => (
                    !this._disposed &&
                    window.currentTerm === targetTab &&
                    window.term && window.term[targetTab] === this &&
                    this.sessionId === targetSessionId &&
                    (typeof window._isActiveTerminalFocused !== "function" || window._isActiveTerminalFocused(targetTab))
                );
                if (!isFocusedNow()) return false;

                window.edex.clipboard.readText().then(text => {
                    if (typeof text !== "string" || text.length === 0) return;
                    if (!isFocusedNow()) return;
                    this.handlePasteText(text, targetTab, targetSessionId);
                }).catch(err => {
                    console.warn("Clipboard read failed:", err);
                });
                this.clipboard.didCopy = false;
                return true;
            },
            didCopy: false
        };

        this.dispose = () => {
            if (this._disposed) return;
            this._disposed = true;
            if (this._onNativePaste) {
                parent.removeEventListener("paste", this._onNativePaste, true);
                this._onNativePaste = null;
            }
            if (typeof this._unsubData === "function") this._unsubData();
            if (typeof this._unsubMeta === "function") this._unsubMeta();
            if (typeof this._unsubExit === "function") this._unsubExit();
            if (this._ligaturesJoinerId !== null && typeof this.term.deregisterCharacterJoiner === "function") {
                try {
                    this.term.deregisterCharacterJoiner(this._ligaturesJoinerId);
                } catch {}
                this._ligaturesJoinerId = null;
            }
            if (this._inputDisposable) this._inputDisposable.dispose();
            if (this._binaryDisposable) this._binaryDisposable.dispose();
            if (this._webglAddon) {
                this._webglAddon.dispose();
                this._webglAddon = null;
            }
            if (this.sessionId > 0) {
                window.edex.terminal.detach(this.sessionId);
            }
            this.term.dispose();
        };

        window.edex.terminal.attach(this.sessionId);
        this.fit();
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        Terminal
    };
}
