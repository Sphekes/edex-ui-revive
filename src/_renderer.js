// Disable eval()
window.eval = function () {
    throw new Error("eval() is disabled for security reasons.");
};
if (typeof global !== "undefined") {
    global.eval = window.eval;
}

// Security helpers
window._escapeHtml = text => {
    const map = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    };
    return String(text === undefined || text === null ? "" : text).replace(/[&<>"']/g, m => map[m]);
};
window._hasTerminalControlChars = str => /[\x00-\x1f\x7f-\x9f]/.test(String(str === undefined || str === null ? "" : str));

window._visualizeControlChars = str => String(str === undefined || str === null ? "" : str).replace(/[\x00-\x1f\x7f-\x9f]/g, ch => {
    if (ch === "\n") return "↵\n";
    if (ch === "\r") return "␍";
    if (ch === "\t") return "⇥";
    if (ch === "\x1b") return "<ESC>";
    return "<0x" + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0") + ">";
});

window._escapeShellArg = (arg, shellHint) => {
    const str = String(arg === undefined || arg === null ? "" : arg);
    const platform = (window.edexBootstrap && window.edexBootstrap.platform) || "linux";
    const rawShell = String(shellHint || (window.settings && window.settings.shell) || "");
    const shellBase = rawShell.split(/[\\/]/).pop().toLowerCase();
    if (platform === "win32") {
        if (shellBase === "cmd" || shellBase === "cmd.exe") {
            return '"' + str.replace(/"/g, '""') + '"';
        }
        return "'" + str.replace(/'/g, "''") + "'";
    }
    if (shellBase === "fish") {
        return "'" + str.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
    }
    return "'" + str.replace(/'/g, "'\\''") + "'";
};

window._isEditableNonTerminalElement = el => {
    if (!el || el.nodeType !== 1) return false;
    if (el.classList && el.classList.contains("xterm-helper-textarea")) return false;
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
};

window._hasOpenModal = () => Boolean(document.querySelector('.modal_popup:not([data-closing="true"])')) || Boolean(window.modals && Object.values(window.modals).some(m => m && !m._closed));

window._restoreInputAfterModalClose = () => {
    const hasOpen = window._hasOpenModal();
    const kbDetached = Boolean(window.keyboard && window.keyboard.linkedToTerm === false);
    if (hasOpen || kbDetached) {
        if (Array.isArray(window._modalStack)) {
            for (let i = window._modalStack.length - 1; i >= 0; i--) {
                const top = window._modalStack[i];
                if (!top || top._closed) continue;
                if (typeof top.focus === "function") top.focus();
                const topEl = document.getElementById("modal_" + top.id);
                const active = document.activeElement;
                if (!active || active === document.body || !topEl || !topEl.contains(active)) {
                    if (typeof top.restoreFocus === "function") top.restoreFocus();
                }
                break;
            }
        }
        return false;
    }
    if (window.term && window.term[window.currentTerm]) {
        window.term[window.currentTerm].term.focus();
        return true;
    }
    return false;
};

window._isActiveTerminalFocused = expectedTermIndex => {
    if (window._hasOpenModal()) return false;
    if (window.keyboard && window.keyboard.linkedToTerm === false) return false;
    if (expectedTermIndex !== undefined && window.currentTerm !== expectedTermIndex) return false;
    const term = window.term && window.term[window.currentTerm];
    if (!term || term._disposed) return false;
    const active = document.activeElement;
    if (window._isEditableNonTerminalElement(active)) return false;
    const container = document.getElementById("terminal" + window.currentTerm);
    return Boolean(container && active && container.contains(active));
};
window._encodePathURI = uri => {
    return encodeURI(uri).replace(/#/g, "%23");
};
window._purifyCSS = str => {
    if (typeof str === "undefined") return "";
    if (typeof str !== "string") {
        str = str.toString();
    }
    return str.replace(/[<]/g, "");
};
window._delay = ms => {
    return new Promise(resolve => {
        setTimeout(resolve, ms);
    });
};

// Initiate basic error handling (XSS-safe text nodes)
window.onerror = (msg, sourcePath, line, col, error) => {
    const bootEl = document.getElementById("boot_screen");
    if (!bootEl) return;
    bootEl.appendChild(document.createTextNode(`${error} :  ${msg}`));
    bootEl.appendChild(document.createElement("br"));
    bootEl.appendChild(document.createTextNode(`==> at ${sourcePath}  ${line}:${col}`));
    bootEl.appendChild(document.createElement("br"));
};

// Centralized background pause controller (never pauses on blur so secondary monitors stay live)
window._mainWinHidden = false;
window._isBackgroundPaused = false;
window.isBackgroundPaused = () => Boolean(window._isBackgroundPaused);

window._syncBackgroundPause = () => {
    const nextPaused = Boolean(window._mainWinHidden || document.hidden);
    if (nextPaused === window._isBackgroundPaused) return;
    window._isBackgroundPaused = nextPaused;
    if (window.mods) {
        Object.values(window.mods).forEach(mod => {
            if (mod && typeof mod.setPaused === "function") {
                try { mod.setPaused(nextPaused); } catch (e) { console.warn(e); }
            }
        });
    }
    if (window.fsDisp && typeof window.fsDisp.setPaused === "function") {
        try { window.fsDisp.setPaused(nextPaused); } catch (e) { console.warn(e); }
    }
};

window.edex.window.onVisibilityChange(state => {
    window._mainWinHidden = Boolean(state && state.hidden);
    window._syncBackgroundPause();
});
if (window.edex.config && typeof window.edex.config.onSettingsChanged === "function") {
    window.edex.config.onSettingsChanged(nextSettings => {
        if (!nextSettings || typeof nextSettings !== "object") return;
        const nointroOverride = window.settings ? window.settings.nointroOverride : undefined;
        const nocursorOverride = window.settings ? window.settings.nocursorOverride : undefined;
        window.settings = Object.assign({}, nextSettings, { nointroOverride, nocursorOverride });
        if (window.mods && window.mods.netstat && typeof window.mods.netstat.onPolicyChange === "function") {
            window.mods.netstat.onPolicyChange();
        }
        if (typeof window._syncOpenSettingsEditor === "function") {
            window._syncOpenSettingsEditor(nextSettings);
        }
    });
}
document.addEventListener("visibilitychange", () => {
    window._syncBackgroundPause();
});

window._isHotReload = () => {
    try {
        const nav = performance.getEntriesByType && performance.getEntriesByType("navigation")[0];
        if (nav && typeof nav.type === "string") return nav.type === "reload";
    } catch {}
    return false;
};

window._buildTerminalFontFamily = primary => {
    const custom = (window.settings && typeof window.settings.termFontFamily === "string")
        ? window.settings.termFontFamily.trim()
        : "";
    const seed = [];
    if (custom) {
        custom.split(",").forEach(part => {
            const p = part.trim().replace(/^["']+|["']+$/g, "");
            if (p) seed.push(p);
        });
    } else if (primary) {
        seed.push(String(primary).trim().replace(/^["']+|["']+$/g, ""));
    }
    const fallbacks = [
        "JetBrainsMono Nerd Font Mono",
        "JetBrainsMono Nerd Font",
        "Symbols Nerd Font Mono",
        "Fira Code",
        "Fira Mono",
        "Noto Sans Mono CJK SC",
        "Source Han Sans CN",
        "WenQuanYi Micro Hei Mono",
        "monospace"
    ];
    const seen = new Set();
    const result = [];
    for (const raw of seed.concat(fallbacks)) {
        const name = raw.trim();
        if (!name) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const safe = window._purifyCSS(name).replace(/["']/g, "");
        if (!safe) continue;
        result.push((/\s/.test(safe) && safe.toLowerCase() !== "monospace") ? `"${safe}"` : safe);
    }
    return result.join(", ");
};

window._kbLoadGeneration = 0;
window._activeKbMacroPrompt = null;
window._themeLoadGeneration = 0;
window._activeThemeCssPrompt = null;
window._currentThemeMeta = null;

// Load UI theme from main-process theme bundle { theme, terminalPalette, fontUrls, isBuiltIn, hasExternalCss, trusted, assetHash, themeName }
window._loadTheme = (themeBundle, opts = {}) => {
    const theme = (themeBundle && themeBundle.theme) ? themeBundle.theme : themeBundle;
    const fontUrls = (themeBundle && themeBundle.fontUrls) || {};
    const terminalPalette = (themeBundle && themeBundle.terminalPalette) || null;
    const hasMeta = Boolean(themeBundle && Object.prototype.hasOwnProperty.call(themeBundle, "isBuiltIn"));
    const applyInjectCss = !hasMeta || themeBundle.isBuiltIn !== false || themeBundle.trusted === true || opts.allowExternalCss === true;

    const nextThemeName = themeBundle && typeof themeBundle.themeName === "string" ? themeBundle.themeName : null;
    const nextAssetHash = themeBundle && typeof themeBundle.assetHash === "string" ? themeBundle.assetHash : null;
    const prevMeta = window._currentThemeMeta;
    window._themeLoadGeneration += 1;
    if (
        window._activeThemeCssPrompt &&
        (!prevMeta || prevMeta.themeName !== nextThemeName || prevMeta.assetHash !== nextAssetHash || applyInjectCss)
    ) {
        const stalePrompt = window._activeThemeCssPrompt;
        window._activeThemeCssPrompt = null;
        try { stalePrompt.close(); } catch {}
    }
    window._currentThemeMeta = {
        themeName: nextThemeName,
        assetHash: nextAssetHash,
        loadGeneration: window._themeLoadGeneration
    };

    const existingStyle = document.querySelector("style.theming");
    if (existingStyle) existingStyle.remove();

    const clampByte = (val, fallback = 255) => {
        const n = Number(val);
        return Number.isFinite(n) ? Math.min(255, Math.max(0, Math.round(n))) : fallback;
    };
    const safeCssColor = (val, fallback) => {
        if (typeof val !== "string") return fallback;
        const trimmed = val.trim();
        return /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.,\s%]+\)|hsla?\(\s*[\d.,\s%deg]+\)|[a-zA-Z]{1,32})$/.test(trimmed)
            ? trimmed
            : fallback;
    };
    const safeFontName = (val, fallback) => {
        if (typeof val !== "string") return fallback;
        const cleaned = val.trim().slice(0, 128);
        return (cleaned && /^[a-zA-Z0-9\s._-]+$/.test(cleaned)) ? cleaned : fallback;
    };

    const colors = (theme && theme.colors && typeof theme.colors === "object") ? theme.colors : {};
    const cssvars = (theme && theme.cssvars && typeof theme.cssvars === "object") ? theme.cssvars : {};
    const term = (theme && theme.terminal && typeof theme.terminal === "object") ? theme.terminal : {};

    const safeFontMain = safeFontName(cssvars.font_main, "United Sans Medium");
    const safeFontMainLight = safeFontName(cssvars.font_main_light, "United Sans Light");
    const safeTermFont = safeFontName(term.fontFamily, "Fira Mono");
    const colorR = clampByte(colors.r, 255);
    const colorG = clampByte(colors.g, 255);
    const colorB = clampByte(colors.b, 255);
    const safeColorBlack = safeCssColor(colors.black, "#000000");
    const safeColorLightBlack = safeCssColor(colors.light_black, "#05080d");
    const safeColorGrey = safeCssColor(colors.grey, "#262827");
    const safeColorRed = safeCssColor(colors.red, "red");
    const safeColorYellow = safeCssColor(colors.yellow, "yellow");

    // Load bundled fonts safely from file:// URLs resolved by main process
    if (fontUrls.main) {
        const mainFont = new FontFace(safeFontMain, `url("${fontUrls.main}")`);
        document.fonts.add(mainFont);
        document.fonts.load("12px " + safeFontMain);
    }
    if (fontUrls.mainLight) {
        const lightFont = new FontFace(safeFontMainLight, `url("${fontUrls.mainLight}")`);
        document.fonts.add(lightFont);
        document.fonts.load("12px " + safeFontMainLight);
    }
    if (fontUrls.terminal) {
        const termFont = new FontFace(safeTermFont, `url("${fontUrls.terminal}")`);
        document.fonts.add(termFont);
        document.fonts.load("12px " + safeTermFont);
    }

    const termFontStack = window._buildTerminalFontFamily(safeTermFont);
    const rootStyle = document.documentElement && document.documentElement.style;
    if (rootStyle && typeof rootStyle.setProperty === "function") {
        rootStyle.setProperty("--font_main", `"${safeFontMain}"`);
        rootStyle.setProperty("--font_main_light", `"${safeFontMainLight}"`);
        rootStyle.setProperty("--font_mono", termFontStack);
        rootStyle.setProperty("--color_r", String(colorR));
        rootStyle.setProperty("--color_g", String(colorG));
        rootStyle.setProperty("--color_b", String(colorB));
        rootStyle.setProperty("--color_black", safeColorBlack);
        rootStyle.setProperty("--color_light_black", safeColorLightBlack);
        rootStyle.setProperty("--color_grey", safeColorGrey);
        rootStyle.setProperty("--color_red", safeColorRed);
        rootStyle.setProperty("--color_yellow", safeColorYellow);
    }

    const noCursor = Boolean(window.settings.nocursorOverride || window.settings.nocursor);
    const styleParts = [
        `body { font-family: var(--font_main), sans-serif; cursor: ${noCursor ? "none" : "default"} !important; }`
    ];
    if (noCursor) {
        styleParts.push(`* { cursor: none !important; }`);
    }
    if (applyInjectCss && theme.injectCSS) {
        styleParts.push(window._purifyCSS(theme.injectCSS));
    }
    const styleEl = document.createElement("style");
    styleEl.className = "theming";
    styleEl.textContent = styleParts.join("\n");
    document.head.appendChild(styleEl);

    window.theme = theme;
    if (window.theme.colors && typeof window.theme.colors === "object") {
        window.theme.colors.r = colorR;
        window.theme.colors.g = colorG;
        window.theme.colors.b = colorB;
    }
    window.theme.r = colorR;
    window.theme.g = colorG;
    window.theme.b = colorB;
    if (terminalPalette) {
        window.theme.terminalPalette = terminalPalette;
    }
    if (hasMeta && themeBundle.hasExternalCss && !applyInjectCss) {
        window._pendingExternalThemeBundle = themeBundle;
    } else if (applyInjectCss) {
        window._pendingExternalThemeBundle = null;
    }
};

window._promptExternalThemeCss = (themeBundle, meta = {}) => {
    if (!themeBundle || !themeBundle.hasExternalCss || themeBundle.trusted) return;
    if (window._activeThemeCssPrompt) {
        const prior = window._activeThemeCssPrompt;
        window._activeThemeCssPrompt = null;
        try { prior.close(); } catch {}
    }
    const expectedName = typeof themeBundle.themeName === "string" ? themeBundle.themeName : null;
    const expectedHash = typeof themeBundle.assetHash === "string" ? themeBundle.assetHash : null;
    const expectedGen = Number.isInteger(meta.loadGeneration) ? meta.loadGeneration : window._themeLoadGeneration;
    const isStillActiveTheme = () => {
        const cur = window._currentThemeMeta;
        return Boolean(
            cur &&
            cur.themeName === expectedName &&
            cur.assetHash === expectedHash &&
            cur.loadGeneration === expectedGen
        );
    };

    const esc = window._escapeHtml;
    const modalInst = new Modal({
        type: "custom",
        title: "External Theme CSS Blocked",
        html: `<h5>The custom theme <strong>${esc(themeBundle.themeName || "unknown")}</strong> contains custom CSS (<code>injectCSS</code>) that can alter the entire UI.<br/>It is disabled until you explicitly authorize it.</h5>`,
        buttons: [
            {
                label: "Allow Custom CSS",
                onClick: async () => {
                    if (!isStillActiveTheme()) {
                        if (modalInst) modalInst.close();
                        return;
                    }
                    const res = await window.edex.config.trustExternalAsset(
                        "theme",
                        expectedName,
                        expectedHash
                    ).catch(() => ({ ok: false }));
                    if (res && res.ok && isStillActiveTheme()) {
                        themeBundle.trusted = true;
                        window._loadTheme(themeBundle, { allowExternalCss: true });
                    }
                    if (modalInst) modalInst.close();
                }
            }
        ]
    }, () => {
        if (window._activeThemeCssPrompt === modalInst) {
            window._activeThemeCssPrompt = null;
        }
    });
    window._activeThemeCssPrompt = modalInst;
};

window._promptExternalKeyboardMacros = (kbBundle, meta = {}) => {
    if (!kbBundle || !kbBundle.hasExternalMacros || kbBundle.trusted) return;
    if (window._activeKbMacroPrompt) {
        const prior = window._activeKbMacroPrompt;
        window._activeKbMacroPrompt = null;
        try { prior.close(); } catch {}
    }
    const expectedKb = meta.keyboardInstance || window.keyboard || null;
    const expectedName = typeof kbBundle.kbName === "string" ? kbBundle.kbName : null;
    const expectedHash = typeof kbBundle.assetHash === "string" ? kbBundle.assetHash : null;
    const expectedGen = Number.isInteger(meta.loadGeneration) ? meta.loadGeneration : window._kbLoadGeneration;
    const isStillActiveKeyboard = () => Boolean(
        expectedKb &&
        window.keyboard === expectedKb &&
        window._kbLoadGeneration === expectedGen &&
        expectedKb._layoutName === expectedName &&
        expectedKb._assetHash === expectedHash &&
        expectedKb._loadGeneration === expectedGen
    );

    const esc = window._escapeHtml;
    const modalInst = new Modal({
        type: "custom",
        title: "External Keyboard Macros Blocked",
        html: `<div class="edex_kb_macro_prompt"></div>`,
        buttons: [
            {
                label: "Authorize Macros",
                onClick: async () => {
                    if (!isStillActiveKeyboard()) {
                        if (modalInst) modalInst.close();
                        return;
                    }
                    const res = await window.edex.config.trustExternalAsset(
                        "keyboard",
                        expectedName,
                        expectedHash
                    ).catch(() => ({ ok: false }));
                    if (res && res.ok && isStillActiveKeyboard()) {
                        kbBundle.trusted = true;
                        if (typeof expectedKb.authorizeExternalMacros === "function") {
                            expectedKb.authorizeExternalMacros({
                                keyboardInstance: expectedKb,
                                kbName: expectedName,
                                assetHash: expectedHash,
                                loadGeneration: expectedGen
                            });
                        }
                    }
                    if (modalInst) modalInst.close();
                }
            }
        ]
    }, () => {
        if (window._activeKbMacroPrompt === modalInst) {
            window._activeKbMacroPrompt = null;
        }
    });
    window._activeKbMacroPrompt = modalInst;
    const host = document.querySelector(`#modal_${modalInst.id} .edex_kb_macro_prompt`);
    if (host) {
        const desc = document.createElement("h5");
        desc.textContent = `Keyboard layout "${kbBundle.kbName || "unknown"}" defines ${kbBundle.macroCount || 0} multi-character or non-standard key output(s). Those keys are blocked by default until authorized.`;
        host.appendChild(desc);
        if (Array.isArray(kbBundle.macroSamples) && kbBundle.macroSamples.length > 0) {
            const pre = document.createElement("pre");
            pre.className = "edex_paste_preview";
            pre.textContent = kbBundle.macroSamples.join("\n");
            host.appendChild(pre);
        }
    }
};

function initGraphicalErrorHandling() {
    window.edexErrorsModals = [];
    window.onerror = (msg, sourcePath, line, col, error) => {
        const safeTitle = window._escapeHtml(error || "Error");
        const safeMsg = `${window._escapeHtml(msg)}<br/>        at ${window._escapeHtml(sourcePath)}  ${window._escapeHtml(line)}:${window._escapeHtml(col)}`;
        const errorModal = new Modal({
            type: "error",
            title: safeTitle,
            message: safeMsg
        });
        window.edexErrorsModals.push(errorModal);

        window.edex.app.log("error", `${error}: ${msg}`);
        window.edex.app.log("debug", `at ${sourcePath} ${line}:${col}`);
    };
}

function waitForFonts() {
    return new Promise(resolve => {
        if (document.readyState !== "complete" || document.fonts.status !== "loaded") {
            const onReady = () => {
                if (document.readyState === "complete") {
                    if (document.fonts.status === "loaded") {
                        resolve();
                    } else {
                        document.fonts.onloadingdone = () => {
                            if (document.fonts.status === "loaded") resolve();
                        };
                    }
                }
            };
            document.addEventListener("readystatechange", onReady);
            if (document.readyState === "complete") onReady();
        } else {
            resolve();
        }
    });
}

// Proxy routing systeminformation calls through main-process whitelisted IPC
function initSystemInformationProxy() {
    window.si = new Proxy({}, {
        apply: () => { throw new Error("Cannot use sysinfo proxy directly as a function"); },
        set: () => { throw new Error("Cannot set a property on the sysinfo proxy"); },
        get: (target, prop) => {
            return function(...args) {
                const hasCb = typeof args[args.length - 1] === "function";
                const cb = hasCb ? args.pop() : null;
                const promise = window.edex.si.call(String(prop), ...args);
                if (cb) {
                    promise.then(res => cb(res)).catch(() => {});
                }
                return promise;
            };
        }
    });
}

// Startup boot log
let _bootLineIndex = 0;
let _bootLogLines = null;

async function displayLine() {
    const bootScreen = document.getElementById("boot_screen");
    if (!bootScreen) return;

    if (!_bootLogLines) {
        _bootLogLines = await window.edex.assets.getBootLog().catch(() => ["Boot Complete"]);
    }

    if (typeof _bootLogLines[_bootLineIndex] === "undefined") {
        setTimeout(displayTitleScreen, 300);
        return;
    }

    const lineText = _bootLogLines[_bootLineIndex];
    if (lineText === "Boot Complete") {
        window.audioManager.granted.play();
    } else {
        window.audioManager.stdout.play();
    }
    bootScreen.appendChild(document.createTextNode(lineText));
    bootScreen.appendChild(document.createElement("br"));
    _bootLineIndex++;

    switch (true) {
        case _bootLineIndex === 2:
            bootScreen.appendChild(document.createTextNode(
                `eDEX-UI Kernel version ${window.edexBootstrap.version} boot at ${Date().toString()}; root:xnu-1699.22.73~1/RELEASE_X86_64`
            ));
        case _bootLineIndex === 4:
            setTimeout(displayLine, 500);
            break;
        case _bootLineIndex > 4 && _bootLineIndex < 25:
            setTimeout(displayLine, 30);
            break;
        case _bootLineIndex === 25:
            setTimeout(displayLine, 400);
            break;
        case _bootLineIndex === 42:
            setTimeout(displayLine, 300);
            break;
        case _bootLineIndex > 42 && _bootLineIndex < 82:
            setTimeout(displayLine, 25);
            break;
        case _bootLineIndex === 83:
            if (window.edexBootstrap && window.edexBootstrap.isArchLinux) {
                bootScreen.appendChild(document.createTextNode("btw i use arch"));
                bootScreen.appendChild(document.createElement("br"));
            }
            setTimeout(displayLine, 25);
            break;
        case _bootLineIndex >= _bootLogLines.length - 2 && _bootLineIndex < _bootLogLines.length:
            setTimeout(displayLine, 300);
            break;
        default:
            setTimeout(displayLine, Math.pow(1 - (_bootLineIndex / 1000), 3) * 25);
    }
}

// Show "logo" and background grid
async function displayTitleScreen() {
    let bootScreen = document.getElementById("boot_screen");
    if (bootScreen === null) {
        bootScreen = document.createElement("section");
        bootScreen.setAttribute("id", "boot_screen");
        bootScreen.setAttribute("style", "z-index: 9999999");
        document.body.appendChild(bootScreen);
    }
    bootScreen.innerHTML = "";
    window.audioManager.theme.play();

    await _delay(400);

    document.body.setAttribute("class", "");
    bootScreen.setAttribute("class", "center");
    bootScreen.innerHTML = "<h1>eDEX-UI</h1>";
    const title = document.querySelector("section > h1");

    await _delay(200);

    document.body.setAttribute("class", "solidBackground");

    await _delay(100);

    title.setAttribute("style", `background-color: rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});border-bottom: 5px solid rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});`);

    await _delay(300);

    title.setAttribute("style", `border: 5px solid rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});`);

    await _delay(100);

    title.setAttribute("style", "");
    title.setAttribute("class", "glitch");

    await _delay(500);

    document.body.setAttribute("class", "");
    title.setAttribute("class", "");
    title.setAttribute("style", `border: 5px solid rgb(${window.theme.r}, ${window.theme.g}, ${window.theme.b});`);

    await _delay(1000);
    if (window.term) {
        bootScreen.remove();
        return true;
    }
    initGraphicalErrorHandling();
    initSystemInformationProxy();
    waitForFonts().then(() => {
        bootScreen.remove();
        initUI();
    });
}

// Returns the user's desired display name
function getDisplayName() {
    if (window.settings && window.settings.username) {
        return window.settings.username;
    }
    return (window.edexBootstrap && window.edexBootstrap.username) || null;
}

function _setTabLabel(tabId, text) {
    const tabEl = document.getElementById(tabId);
    if (!tabEl) return;
    tabEl.innerHTML = "";
    const p = document.createElement("p");
    p.textContent = text;
    tabEl.appendChild(p);
}

// Create the UI's html structure and initialize the terminal client and the keyboard
async function initUI() {
    document.body.innerHTML += `<section class="mod_column" id="mod_column_left">
        <h3 class="title"><p>PANEL</p><p>SYSTEM</p></h3>
    </section>
    <section id="main_shell" style="height:0%;width:0%;opacity:0;margin-bottom:30vh;" augmented-ui="bl-clip tr-clip exe">
        <h3 class="title" style="opacity:0;"><p>TERMINAL</p><p>MAIN SHELL</p></h3>
        <h1 id="main_shell_greeting"></h1>
    </section>
    <section class="mod_column" id="mod_column_right">
        <h3 class="title"><p>PANEL</p><p>NETWORK</p></h3>
    </section>`;

    await _delay(10);

    window.audioManager.expand.play();
    document.getElementById("main_shell").setAttribute("style", "height:0%;margin-bottom:30vh;");

    await _delay(500);

    document.getElementById("main_shell").setAttribute("style", "margin-bottom: 30vh;");
    document.querySelector("#main_shell > h3.title").setAttribute("style", "");

    await _delay(700);

    document.getElementById("main_shell").setAttribute("style", "opacity: 0;");
    document.body.innerHTML += `
    <section id="filesystem" style="width: 0px;" class="${window.settings.hideDotfiles ? "hideDotfiles" : ""} ${window.settings.fsListView ? "list-view" : ""}">
    </section>
    <section id="keyboard" style="opacity:0;">
    </section>`;

    const kbBundle = await window.edex.config.loadKeyboard(window.settings.keyboard || "en-US").catch(() => null);
    const initKbGen = ++window._kbLoadGeneration;
    window.keyboard = new Keyboard({
        layoutBundle: kbBundle,
        layoutName: window.settings.keyboard || "en-US",
        loadGeneration: initKbGen,
        container: "keyboard"
    });
    if (kbBundle && kbBundle.hasExternalMacros && !kbBundle.trusted) {
        window._pendingExternalKbBundle = kbBundle;
        window._pendingExternalKbMeta = {
            keyboardInstance: window.keyboard,
            loadGeneration: initKbGen
        };
    }

    await _delay(10);

    document.getElementById("main_shell").setAttribute("style", "");

    await _delay(270);

    const greeter = document.getElementById("main_shell_greeting");
    const displayUser = getDisplayName();
    if (displayUser) {
        greeter.textContent = "Welcome back, ";
        const em = document.createElement("em");
        em.textContent = String(displayUser);
        greeter.appendChild(em);
    } else {
        greeter.textContent = "Welcome back";
    }

    greeter.setAttribute("style", "opacity: 1;");

    document.getElementById("filesystem").setAttribute("style", "");
    document.getElementById("keyboard").setAttribute("style", "");
    document.getElementById("keyboard").setAttribute("class", "animation_state_1");
    window.audioManager.keyboard.play();

    await _delay(100);

    document.getElementById("keyboard").setAttribute("class", "animation_state_1 animation_state_2");

    await _delay(1000);

    greeter.setAttribute("style", "opacity: 0;");

    await _delay(100);

    document.getElementById("keyboard").setAttribute("class", "");

    await _delay(400);

    greeter.remove();

    // Initialize modules
    window.mods = {};

    // Left column
    window.mods.clock = new Clock("mod_column_left");
    window.mods.sysinfo = new Sysinfo("mod_column_left");
    window.mods.hardwareInspector = new HardwareInspector("mod_column_left");
    window.mods.cpuinfo = new Cpuinfo("mod_column_left");
    window.mods.ramwatcher = new RAMwatcher("mod_column_left");
    window.mods.toplist = new Toplist("mod_column_left");

    // Right column
    window.mods.netstat = new Netstat("mod_column_right");
    window.mods.globe = new LocationGlobe("mod_column_right");
    window.mods.conninfo = new Conninfo("mod_column_right");

    // Fade-in animations
    document.querySelectorAll(".mod_column").forEach(e => {
        e.setAttribute("class", "mod_column activated");
    });
    let idx = 0;
    const left = document.querySelectorAll("#mod_column_left > div");
    const right = document.querySelectorAll("#mod_column_right > div");
    const fadeTimer = setInterval(() => {
        if (!left[idx] && !right[idx]) {
            clearInterval(fadeTimer);
        } else {
            window.audioManager.panels.play();
            if (left[idx]) {
                left[idx].setAttribute("style", "animation-play-state: running;");
            }
            if (right[idx]) {
                right[idx].setAttribute("style", "animation-play-state: running;");
            }
            idx++;
        }
    }, 500);

    await _delay(100);

    // Initialize the terminal (zero inline onclick handlers)
    const shellContainer = document.getElementById("main_shell");
    shellContainer.innerHTML += `
        <ul id="main_shell_tabs">
            <li id="shell_tab0" class="active"><p>MAIN SHELL</p></li>
            <li id="shell_tab1"><p>EMPTY</p></li>
            <li id="shell_tab2"><p>EMPTY</p></li>
            <li id="shell_tab3"><p>EMPTY</p></li>
            <li id="shell_tab4"><p>EMPTY</p></li>
        </ul>
        <div id="main_shell_innercontainer">
            <pre id="terminal0" class="active"></pre>
            <pre id="terminal1"></pre>
            <pre id="terminal2"></pre>
            <pre id="terminal3"></pre>
            <pre id="terminal4"></pre>
        </div>`;

    for (let tabIdx = 0; tabIdx < 5; tabIdx++) {
        const tabEl = document.getElementById("shell_tab" + tabIdx);
        if (tabEl) {
            tabEl.addEventListener("click", () => window.focusShellTab(tabIdx));
        }
    }

    window.term = {
        0: new Terminal({
            role: "client",
            parentId: "terminal0",
            sessionId: 0
        })
    };
    window.currentTerm = 0;
    window.term[0].onprocesschange = p => {
        _setTabLabel("shell_tab0", `MAIN - ${p}`);
    };
    // Prevent losing hardware keyboard focus on the terminal when using touch keyboard
    window.onmouseup = () => {
        if (window.keyboard && typeof window.keyboard.isTerminalInputAllowed === "function"
            ? window.keyboard.isTerminalInputAllowed()
            : (window.keyboard && window.keyboard.linkedToTerm)) {
            if (window.term && window.term[window.currentTerm]) {
                window.term[window.currentTerm].term.focus();
            }
        }
    };
    window.term[0].term.writeln("\033[1m" + `Welcome to eDEX-UI v${window.edexBootstrap.version} - Electron v${window.edexBootstrap.electronVersion}` + "\033[0m");

    await _delay(100);

    window.fsDisp = new FilesystemDisplay({
        parentId: "filesystem"
    });

    await _delay(200);

    document.getElementById("filesystem").setAttribute("style", "opacity: 1;");

    // Resend terminal CWD to fsDisp if we're hot reloading
    if (window._isHotReload()) {
        window.term[window.currentTerm].resendCWD();
    }

    await _delay(200);

    if (window.settings.checkForUpdates === true && window.settings.offlineMode !== true) {
        window.updateCheck = new UpdateChecker();
    }

    if (window._pendingExternalThemeBundle) {
        const pendingTheme = window._pendingExternalThemeBundle;
        window._pendingExternalThemeBundle = null;
        window._promptExternalThemeCss(pendingTheme);
    }
    if (window._pendingExternalKbBundle) {
        const pendingKb = window._pendingExternalKbBundle;
        const pendingKbMeta = window._pendingExternalKbMeta || {};
        window._pendingExternalKbBundle = null;
        window._pendingExternalKbMeta = null;
        window._promptExternalKeyboardMacros(pendingKb, pendingKbMeta);
    }
}

window.themeChanger = theme => {
    window.edex.config.setThemeOverride(theme).then(() => {
        setTimeout(() => {
            window.location.reload();
        }, 100);
    }).catch(err => console.warn("Failed switching theme:", err));
};

window.remakeKeyboard = async layout => {
    const myGen = ++window._kbLoadGeneration;
    if (window._activeKbMacroPrompt) {
        const stalePrompt = window._activeKbMacroPrompt;
        window._activeKbMacroPrompt = null;
        try { stalePrompt.close(); } catch {}
    }
    const targetName = layout || window.settings.keyboard || "en-US";
    const kbBundle = await window.edex.config.loadKeyboard(targetName).catch(() => null);
    if (myGen !== window._kbLoadGeneration) return;
    document.getElementById("keyboard").innerHTML = "";
    const kbInst = new Keyboard({
        layoutBundle: kbBundle,
        layoutName: targetName,
        loadGeneration: myGen,
        container: "keyboard"
    });
    window.keyboard = kbInst;
    window.edex.config.setKbOverride(targetName).catch(() => {});
    if (kbBundle && kbBundle.hasExternalMacros && !kbBundle.trusted) {
        window._promptExternalKeyboardMacros(kbBundle, {
            keyboardInstance: kbInst,
            loadGeneration: myGen
        });
    }
};

window.focusShellTab = number => {
    window.audioManager.folder.play();

    if (number !== window.currentTerm && window.term[number]) {
        window.currentTerm = number;

        document.querySelectorAll(`ul#main_shell_tabs > li:not(:nth-child(${number + 1}))`).forEach(e => {
            e.setAttribute("class", "");
        });
        document.getElementById("shell_tab" + number).setAttribute("class", "active");

        document.querySelectorAll(`div#main_shell_innercontainer > pre:not(:nth-child(${number + 1}))`).forEach(e => {
            e.setAttribute("class", "");
        });
        document.getElementById("terminal" + number).setAttribute("class", "active");

        window.term[number].fit();
        window.term[number].term.focus();
        window.term[number].resendCWD();

        window.fsDisp.followTab();
    } else if (number > 0 && number <= 4 && window.term[number] !== null && typeof window.term[number] !== "object") {
        window.term[number] = null;

        _setTabLabel("shell_tab" + number, "LOADING...");
        window.edex.terminal.spawn().then(res => {
            if (!res || !res.ok) {
                delete window.term[number];
                _setTabLabel("shell_tab" + number, "ERROR");
                return;
            }
            const sessionId = res.sessionId;
            window.term[number] = new Terminal({
                role: "client",
                parentId: "terminal" + number,
                sessionId
            });

            window.term[number].onclose = () => {
                delete window.term[number].onprocesschange;
                _setTabLabel("shell_tab" + number, "EMPTY");
                document.getElementById("terminal" + number).innerHTML = "";
                window.term[number].dispose();
                delete window.term[number];
                window.useAppShortcut("PREVIOUS_TAB");
            };

            window.term[number].onprocesschange = p => {
                _setTabLabel("shell_tab" + number, `#${number + 1} - ${p}`);
            };

            _setTabLabel("shell_tab" + number, `#${number + 1}`);
            setTimeout(() => {
                window.focusShellTab(number);
            }, 500);
        }).catch(() => {
            delete window.term[number];
            _setTabLabel("shell_tab" + number, "ERROR");
        });
    }
};

// Settings editor
window.openSettings = async () => {
    if (document.getElementById("settingsEditor")) return;

    const [freshSettings, kbList, themeList, displayCount, nets] = await Promise.all([
        window.edex.config.getSettings().catch(() => window.settings),
        window.edex.config.listKeyboards().catch(() => []),
        window.edex.config.listThemes().catch(() => []),
        window.edex.app.getDisplayCount().catch(() => 1),
        window.si.networkInterfaces().catch(() => [])
    ]);

    if (freshSettings && typeof freshSettings === "object") {
        window.settings = Object.assign({}, window.settings, freshSettings);
    }

    const isWayland = Boolean(window.edexBootstrap && window.edexBootstrap.isWayland);
    const settingsFilePath = window.edexBootstrap && window.edexBootstrap.paths && window.edexBootstrap.paths.settingsFile;
    const esc = window._escapeHtml;

    let keyboards = "";
    kbList.forEach(kb => {
        if (kb === window.settings.keyboard) return;
        keyboards += `<option>${esc(kb)}</option>`;
    });

    let themes = "";
    themeList.forEach(th => {
        if (th === window.settings.theme) return;
        themes += `<option>${esc(th)}</option>`;
    });

    let monitors = "";
    for (let i = 0; i < displayCount; i++) {
        if (i !== window.settings.monitor) monitors += `<option>${i}</option>`;
    }

    const configuredIface = (typeof window.settings.iface === "string") ? window.settings.iface.trim() : "";
    const detectedIfaceNames = Array.isArray(nets) ? nets.map(n => n && n.iface).filter(Boolean) : [];
    let ifaces = `<option value=""${configuredIface === "" ? " selected" : ""}>(Auto)</option>`;
    if (configuredIface !== "") {
        const ifaceLabel = detectedIfaceNames.includes(configuredIface)
            ? esc(configuredIface)
            : `${esc(configuredIface)} (unavailable)`;
        ifaces += `<option value="${esc(configuredIface)}" selected>${ifaceLabel}</option>`;
    }
    detectedIfaceNames.forEach(name => {
        if (name !== configuredIface) ifaces += `<option value="${esc(name)}">${esc(name)}</option>`;
    });

    const envDisplay = (window.settings.env && typeof window.settings.env === "object")
        ? JSON.stringify(window.settings.env)
        : String(window.settings.env || "");

    const hasKey = Boolean(window.settings.hasMaxmindLicenseKey);
    const licensePlaceholder = hasKey
        ? "Configured (leave blank to keep, or enter new key)"
        : "Optional (stored locally only, 0600)";
    const clearKeyRow = hasKey
        ? `<label style="display:block;margin-top:4px;font-size:0.85em;cursor:pointer;"><input type="checkbox" id="settingsEditor-clearMaxmindLicenseKey"> Clear saved key</label>`
        : "";

    const kbLock = window.keyboard ? window.keyboard.detach() : null;

    new Modal({
        type: "custom",
        title: `Settings <i>(v${esc(window.edexBootstrap.version)})</i>`,
        html: `<table id="settingsEditor">
                    <tr>
                        <th>Key</th>
                        <th>Description</th>
                        <th>Value</th>
                    </tr>
                    <tr>
                        <td>shell</td>
                        <td>The program to run as a terminal emulator</td>
                        <td><input type="text" id="settingsEditor-shell" value="${esc(window.settings.shell || "")}"></td>
                    </tr>
                    <tr>
                        <td>shellArgs</td>
                        <td>Arguments to pass to the shell</td>
                        <td><input type="text" id="settingsEditor-shellArgs" value="${esc(Array.isArray(window.settings.shellArgs) ? window.settings.shellArgs.join(" ") : (window.settings.shellArgs || ""))}"></td>
                    </tr>
                    <tr>
                        <td>cwd</td>
                        <td>Working Directory to start in</td>
                        <td><input type="text" id="settingsEditor-cwd" value="${esc(window.settings.cwd || "")}"></td>
                    </tr>
                    <tr>
                        <td>env</td>
                        <td>Custom shell environment override</td>
                        <td><input type="text" id="settingsEditor-env" value="${esc(envDisplay)}"></td>
                    </tr>
                    <tr>
                        <td>username</td>
                        <td>Custom username to display at boot</td>
                        <td><input type="text" id="settingsEditor-username" value="${esc(window.settings.username || "")}"></td>
                    </tr>
                    <tr>
                        <td>keyboard</td>
                        <td>On-screen keyboard layout code</td>
                        <td><select id="settingsEditor-keyboard">
                            <option>${esc(window.settings.keyboard || "en-US")}</option>
                            ${keyboards}
                        </select></td>
                    </tr>
                    <tr>
                        <td>theme</td>
                        <td>Name of the theme to load</td>
                        <td><select id="settingsEditor-theme">
                            <option>${esc(window.settings.theme || "tron")}</option>
                            ${themes}
                        </select></td>
                    </tr>
                    <tr>
                        <td>termFontSize</td>
                        <td>Size of the terminal text in pixels</td>
                        <td><input type="number" id="settingsEditor-termFontSize" value="${esc(window.settings.termFontSize)}"></td>
                    </tr>
                    <tr>
                        <td>termFontFamily</td>
                        <td>Optional custom terminal font override (blank = theme default, auto-fallbacks to Nerd Font &amp; CJK)</td>
                        <td><input type="text" id="settingsEditor-termFontFamily" placeholder="Blank = theme default (e.g. JetBrainsMono Nerd Font Mono)" value="${esc(window.settings.termFontFamily || "")}"></td>
                    </tr>
                    <tr>
                        <td>termLigatures</td>
                        <td>Enable programming font ligatures in the terminal</td>
                        <td><select id="settingsEditor-termLigatures">
                            <option>${window.settings.termLigatures !== false}</option>
                            <option>${!(window.settings.termLigatures !== false)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>checkForUpdates</td>
                        <td>Check GitHub for new releases on startup (disabled by default until new repo is published)</td>
                        <td><select id="settingsEditor-checkForUpdates">
                            <option>${window.settings.checkForUpdates === true}</option>
                            <option>${!(window.settings.checkForUpdates === true)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>audio</td>
                        <td>Activate audio sound effects</td>
                        <td><select id="settingsEditor-audio">
                            <option>${Boolean(window.settings.audio)}</option>
                            <option>${!window.settings.audio}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>audioVolume</td>
                        <td>Set default volume for sound effects (0.0 - 1.0)</td>
                        <td><input type="number" id="settingsEditor-audioVolume" value="${esc(window.settings.audioVolume ?? "1.0")}"></td>
                    </tr>
                    <tr>
                        <td>disableFeedbackAudio</td>
                        <td>Disable recurring feedback sound FX (input/output, mostly)</td>
                        <td><select id="settingsEditor-disableFeedbackAudio">
                            <option>${Boolean(window.settings.disableFeedbackAudio)}</option>
                            <option>${!window.settings.disableFeedbackAudio}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>port</td>
                        <td>Legacy setting (unused; terminal now uses IPC)</td>
                        <td><input type="number" id="settingsEditor-port" value="${esc(window.settings.port ?? 3000)}"></td>
                    </tr>
                    <tr>
                        <td>pingAddr</td>
                        <td>IPv4 address to test Internet connectivity</td>
                        <td><input type="text" id="settingsEditor-pingAddr" value="${esc(window.settings.pingAddr || "1.1.1.1")}"></td>
                    </tr>
                    <tr>
                        <td>offlineMode</td>
                        <td>Disable outbound network probes, public IP lookups, update checks, and GeoIP downloads</td>
                        <td><select id="settingsEditor-offlineMode">
                            <option>${window.settings.offlineMode === true}</option>
                            <option>${!(window.settings.offlineMode === true)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>maxmindAccountId</td>
                        <td>MaxMind Account ID for GeoLite2-City downloads (stored locally only)</td>
                        <td><input type="text" id="settingsEditor-maxmindAccountId" placeholder="Optional (GeoLite2)" value="${esc(window.settings.maxmindAccountId || "")}"></td>
                    </tr>
                    <tr>
                        <td>maxmindLicenseKey</td>
                        <td>MaxMind License Key (write-only; stored locally with 0600 permissions)</td>
                        <td><input type="password" id="settingsEditor-maxmindLicenseKey" autocomplete="off" placeholder="${esc(licensePlaceholder)}" value="">${clearKeyRow}</td>
                    </tr>
                    <tr>
                        <td>geoipDbPath</td>
                        <td>Custom local .mmdb database path (fallback if MaxMind key unset)</td>
                        <td><input type="text" id="settingsEditor-geoipDbPath" placeholder="Optional local .mmdb path" value="${esc(window.settings.geoipDbPath || "")}"></td>
                    </tr>
                    <tr>
                        <td>clockHours</td>
                        <td>Clock format (12/24 hours)</td>
                        <td><select id="settingsEditor-clockHours">
                            <option>${(window.settings.clockHours === 12) ? "12" : "24"}</option>
                            <option>${(window.settings.clockHours === 12) ? "24" : "12"}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>monitor</td>
                        <td>Which monitor to spawn the UI in (defaults to primary display)</td>
                        <td><select id="settingsEditor-monitor">
                            ${(typeof window.settings.monitor !== "undefined") ? `<option>${esc(window.settings.monitor)}</option>` : ""}
                            ${monitors}
                        </select></td>
                    </tr>
                    <tr>
                        <td>nointro</td>
                        <td>Skip the intro boot log and logo${(window.settings.nointroOverride) ? " (Currently overridden by CLI flag)" : ""}</td>
                        <td><select id="settingsEditor-nointro">
                            <option>${Boolean(window.settings.nointro)}</option>
                            <option>${!window.settings.nointro}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>nocursor</td>
                        <td>Hide the mouse cursor${(window.settings.nocursorOverride) ? " (Currently overridden by CLI flag)" : ""}</td>
                        <td><select id="settingsEditor-nocursor">
                            <option>${Boolean(window.settings.nocursor)}</option>
                            <option>${!window.settings.nocursor}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>iface</td>
                        <td>Override the interface used for monitoring, GeoIP downloads, and update checks (strictly fails offline when unavailable)</td>
                        <td><select id="settingsEditor-iface">
                            ${ifaces}
                        </select></td>
                    </tr>
                    <tr>
                        <td>allowWindowed</td>
                        <td>Allow using F11 key to set the UI in windowed mode</td>
                        <td><select id="settingsEditor-allowWindowed">
                            <option>${window.settings.allowWindowed !== false}</option>
                            <option>${!(window.settings.allowWindowed !== false)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>keepGeometry</td>
                        <td>Try to keep a 16:9 aspect ratio in windowed mode (defaults to false on Wayland)</td>
                        <td><select id="settingsEditor-keepGeometry">
                            <option>${isWayland ? (window.settings.keepGeometry === true) : (window.settings.keepGeometry !== false)}</option>
                            <option>${!(isWayland ? (window.settings.keepGeometry === true) : (window.settings.keepGeometry !== false))}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>excludeThreadsFromToplist</td>
                        <td>Display threads in the top processes list</td>
                        <td><select id="settingsEditor-excludeThreadsFromToplist">
                            <option>${Boolean(window.settings.excludeThreadsFromToplist)}</option>
                            <option>${!window.settings.excludeThreadsFromToplist}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>hideDotfiles</td>
                        <td>Hide files and directories starting with a dot in file display</td>
                        <td><select id="settingsEditor-hideDotfiles">
                            <option>${Boolean(window.settings.hideDotfiles)}</option>
                            <option>${!window.settings.hideDotfiles}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>fsListView</td>
                        <td>Show files in a more detailed list instead of an icon grid</td>
                        <td><select id="settingsEditor-fsListView">
                            <option>${Boolean(window.settings.fsListView)}</option>
                            <option>${!window.settings.fsListView}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>fsAutoCd</td>
                        <td>Automatically send "cd" to an idle terminal when clicking directories in file display</td>
                        <td><select id="settingsEditor-fsAutoCd">
                            <option>${window.settings.fsAutoCd !== false}</option>
                            <option>${!(window.settings.fsAutoCd !== false)}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>experimentalGlobeFeatures</td>
                        <td>Toggle experimental features for the network globe</td>
                        <td><select id="settingsEditor-experimentalGlobeFeatures">
                            <option>${Boolean(window.settings.experimentalGlobeFeatures)}</option>
                            <option>${!window.settings.experimentalGlobeFeatures}</option>
                        </select></td>
                    </tr>
                    <tr>
                        <td>experimentalFeatures</td>
                        <td>Toggle Chrome's experimental web features (DANGEROUS)</td>
                        <td><select id="settingsEditor-experimentalFeatures">
                            <option>${Boolean(window.settings.experimentalFeatures)}</option>
                            <option>${!window.settings.experimentalFeatures}</option>
                        </select></td>
                    </tr>
                </table>
                <h6 id="settingsEditorStatus">Loaded values from memory</h6>
                <div id="settingsEditorConflictBar" style="margin-top:6px;display:flex;gap:8px;"></div>
                <br>`,
        buttons: [
            {
                label: "Open in External Editor",
                onClick: () => {
                    if (settingsFilePath) window.edex.app.openPath(settingsFilePath);
                    window.edex.window.minimize();
                }
            },
            { label: "Save to Disk", onClick: () => window.writeSettingsFile() },
            { label: "Reload UI", onClick: () => window.location.reload() },
            { label: "Restart eDEX", onClick: () => window.edex.app.relaunch() }
        ]
    }, () => {
        window._settingsEditorState = null;
        if (window.keyboard) window.keyboard.attach(kbLock);
        window._restoreInputAfterModalClose();
    });

    const initValues = {};
    for (const spec of SETTINGS_FORM_FIELDS) {
        initValues[spec.key] = _readSettingsFormField(spec);
    }
    window._settingsEditorState = {
        initialValues: initValues,
        initialHasMaxmindKey: hasKey,
        dirtyFields: new Set(),
        detectedIfaceNames,
        pendingExternalChanges: new Set(),
        isWayland
    };

    const editorTable = document.getElementById("settingsEditor");
    if (editorTable) {
        const markDirtyFromEvent = ev => {
            const state = window._settingsEditorState;
            const t = ev && ev.target;
            if (!state || !t || typeof t.id !== "string") return;
            if (t.id === "settingsEditor-maxmindLicenseKey" || t.id === "settingsEditor-clearMaxmindLicenseKey") {
                return;
            }
            const spec = SETTINGS_FORM_FIELDS.find(s => s.id === t.id);
            if (!spec) return;
            const cur = _readSettingsFormField(spec);
            if (_settingsFormValuesEqual(cur, state.initialValues[spec.key])) {
                state.dirtyFields.delete(spec.key);
            } else {
                state.dirtyFields.add(spec.key);
            }
        };
        editorTable.addEventListener("input", markDirtyFromEvent, true);
        editorTable.addEventListener("change", markDirtyFromEvent, true);
    }
};

const SETTINGS_FORM_FIELDS = [
    { key: "shell", id: "settingsEditor-shell", type: "string" },
    { key: "shellArgs", id: "settingsEditor-shellArgs", type: "string" },
    { key: "cwd", id: "settingsEditor-cwd", type: "string" },
    { key: "env", id: "settingsEditor-env", type: "env" },
    { key: "username", id: "settingsEditor-username", type: "string" },
    { key: "keyboard", id: "settingsEditor-keyboard", type: "string", defaultVal: "en-US" },
    { key: "theme", id: "settingsEditor-theme", type: "string", defaultVal: "tron" },
    { key: "termFontSize", id: "settingsEditor-termFontSize", type: "number", defaultVal: 15 },
    { key: "termFontFamily", id: "settingsEditor-termFontFamily", type: "trimmedString" },
    { key: "termLigatures", id: "settingsEditor-termLigatures", type: "boolean", defaultVal: true },
    { key: "checkForUpdates", id: "settingsEditor-checkForUpdates", type: "boolean", defaultVal: false },
    { key: "audio", id: "settingsEditor-audio", type: "boolean", defaultVal: false },
    { key: "audioVolume", id: "settingsEditor-audioVolume", type: "number", defaultVal: 1 },
    { key: "disableFeedbackAudio", id: "settingsEditor-disableFeedbackAudio", type: "boolean", defaultVal: false },
    { key: "port", id: "settingsEditor-port", type: "number", defaultVal: 3000 },
    { key: "pingAddr", id: "settingsEditor-pingAddr", type: "string", defaultVal: "1.1.1.1" },
    { key: "offlineMode", id: "settingsEditor-offlineMode", type: "boolean", defaultVal: false },
    { key: "maxmindAccountId", id: "settingsEditor-maxmindAccountId", type: "trimmedString" },
    { key: "geoipDbPath", id: "settingsEditor-geoipDbPath", type: "trimmedString" },
    { key: "clockHours", id: "settingsEditor-clockHours", type: "number", defaultVal: 24 },
    { key: "monitor", id: "settingsEditor-monitor", type: "monitor" },
    { key: "nointro", id: "settingsEditor-nointro", type: "boolean", defaultVal: false },
    { key: "nocursor", id: "settingsEditor-nocursor", type: "boolean", defaultVal: false },
    { key: "iface", id: "settingsEditor-iface", type: "iface" },
    { key: "allowWindowed", id: "settingsEditor-allowWindowed", type: "boolean", defaultVal: true },
    { key: "keepGeometry", id: "settingsEditor-keepGeometry", type: "boolean" },
    { key: "excludeThreadsFromToplist", id: "settingsEditor-excludeThreadsFromToplist", type: "boolean", defaultVal: false },
    { key: "hideDotfiles", id: "settingsEditor-hideDotfiles", type: "boolean", defaultVal: false },
    { key: "fsListView", id: "settingsEditor-fsListView", type: "boolean", defaultVal: false },
    { key: "fsAutoCd", id: "settingsEditor-fsAutoCd", type: "boolean", defaultVal: true },
    { key: "experimentalGlobeFeatures", id: "settingsEditor-experimentalGlobeFeatures", type: "boolean", defaultVal: false },
    { key: "experimentalFeatures", id: "settingsEditor-experimentalFeatures", type: "boolean", defaultVal: false }
];

function _canonicalizeSettingForCompare(val) {
    if (Array.isArray(val)) return val.map(_canonicalizeSettingForCompare);
    if (val && typeof val === "object") {
        const sorted = {};
        for (const k of Object.keys(val).sort()) {
            sorted[k] = _canonicalizeSettingForCompare(val[k]);
        }
        return sorted;
    }
    return val;
}

function _settingsFormValuesEqual(a, b) {
    if (a === b) return true;
    if (typeof a === "number" && typeof b === "number") {
        return Number.isFinite(a) && Number.isFinite(b) && a === b;
    }
    if (a && b && typeof a === "object" && typeof b === "object") {
        return JSON.stringify(_canonicalizeSettingForCompare(a)) === JSON.stringify(_canonicalizeSettingForCompare(b));
    }
    return false;
}

function _readSettingsFormField(spec) {
    const el = document.getElementById(spec.id);
    if (!el) return spec.type === "monitor" ? undefined : (spec.defaultVal ?? "");
    if (spec.type === "boolean") return el.value === "true";
    if (spec.type === "number") {
        if (el.value === "") return spec.defaultVal;
        const n = Number(el.value);
        return Number.isFinite(n) ? n : spec.defaultVal;
    }
    if (spec.type === "monitor") {
        if (el.value === "") return undefined;
        const n = Number(el.value);
        return Number.isFinite(n) ? n : undefined;
    }
    if (spec.type === "trimmedString" || spec.type === "iface") {
        return String(el.value || "").trim();
    }
    if (spec.type === "env") {
        const raw = String(el.value || "").trim();
        if (raw.startsWith("{")) {
            try {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
            } catch {}
        }
        return raw;
    }
    return String(el.value ?? "");
}

function _normalizeIncomingSettingField(spec, settings, isWayland) {
    const raw = settings ? settings[spec.key] : undefined;
    if (spec.key === "keepGeometry") {
        return isWayland ? (raw === true) : (raw !== false);
    }
    if (spec.key === "shellArgs") {
        return Array.isArray(raw) ? raw.join(" ") : String(raw || "");
    }
    if (spec.type === "boolean") {
        if (typeof raw === "boolean") return raw;
        return Boolean(spec.defaultVal);
    }
    if (spec.type === "number") {
        if (spec.key === "clockHours") return Number(raw) === 12 ? 12 : 24;
        if (raw === undefined || raw === null || raw === "") return spec.defaultVal;
        const n = Number(raw);
        return Number.isFinite(n) ? n : spec.defaultVal;
    }
    if (spec.type === "monitor") {
        if (raw === undefined || raw === null || raw === "") return undefined;
        const n = Number(raw);
        return Number.isFinite(n) ? n : undefined;
    }
    if (spec.type === "env") {
        if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
        return String(raw || "");
    }
    if (spec.type === "trimmedString" || spec.type === "iface") {
        return typeof raw === "string" ? raw.trim() : "";
    }
    return (typeof raw === "string" && raw.length > 0) ? raw : (spec.defaultVal ?? "");
}

function _writeSettingsFormField(spec, val, detectedIfaceNames) {
    const el = document.getElementById(spec.id);
    if (!el) return;
    if (spec.type === "env") {
        el.value = (val && typeof val === "object") ? JSON.stringify(val) : String(val || "");
        return;
    }
    const strVal = (val === undefined || val === null) ? "" : String(val);
    if (el.tagName === "SELECT") {
        const exists = Array.from(el.options).some(opt => opt.value === strVal);
        if (!exists && (spec.type !== "monitor" || strVal !== "")) {
            const opt = document.createElement("option");
            opt.value = strVal;
            if (spec.type === "iface" && strVal !== "" && (!Array.isArray(detectedIfaceNames) || !detectedIfaceNames.includes(strVal))) {
                opt.textContent = `${strVal} (unavailable)`;
            } else {
                opt.textContent = strVal === "" && spec.type === "iface" ? "(Auto)" : strVal;
            }
            el.appendChild(opt);
        }
        el.value = strVal;
    } else {
        el.value = strVal;
    }
}

function _syncMaxmindKeyControls(hasKey) {
    const keyInputEl = document.getElementById("settingsEditor-maxmindLicenseKey");
    if (!keyInputEl) return;
    keyInputEl.placeholder = hasKey
        ? "Configured (leave blank to keep, or enter new key)"
        : "Optional (stored locally only, 0600)";
    const td = keyInputEl.parentElement;
    if (!td) return;
    const existingLabel = td.querySelector("label");
    if (hasKey && !existingLabel) {
        const label = document.createElement("label");
        label.style.display = "block";
        label.style.marginTop = "4px";
        label.style.fontSize = "0.85em";
        label.style.cursor = "pointer";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.id = "settingsEditor-clearMaxmindLicenseKey";
        label.appendChild(cb);
        label.appendChild(document.createTextNode(" Clear saved key"));
        td.appendChild(label);
    } else if (!hasKey && existingLabel) {
        existingLabel.remove();
    }
}

function _clearSettingsConflictBar() {
    const bar = document.getElementById("settingsEditorConflictBar");
    if (bar) bar.innerHTML = "";
}

function _renderSettingsConflictBar(conflictingKeys, latestSettings) {
    const bar = document.getElementById("settingsEditorConflictBar");
    if (!bar) return;
    bar.innerHTML = "";
    const reloadBtn = document.createElement("button");
    reloadBtn.type = "button";
    reloadBtn.textContent = "Reload Latest";
    reloadBtn.addEventListener("click", () => {
        const state = window._settingsEditorState;
        if (state && Array.isArray(conflictingKeys)) {
            conflictingKeys.forEach(k => {
                state.dirtyFields.delete(k);
                state.pendingExternalChanges.delete(k);
            });
            const keyInputEl = document.getElementById("settingsEditor-maxmindLicenseKey");
            const clearKeyEl = document.getElementById("settingsEditor-clearMaxmindLicenseKey");
            if (conflictingKeys.includes("maxmindLicenseKey")) {
                if (keyInputEl) keyInputEl.value = "";
                if (clearKeyEl) clearKeyEl.checked = false;
            }
        }
        window._syncOpenSettingsEditor(latestSettings, { forceReloadKeys: new Set(conflictingKeys || []) });
        _clearSettingsConflictBar();
        const statusEl = document.getElementById("settingsEditorStatus");
        if (statusEl) {
            statusEl.textContent = "Reloaded latest values from settings.json.";
        }
    });

    const overwriteBtn = document.createElement("button");
    overwriteBtn.type = "button";
    overwriteBtn.textContent = "Overwrite Conflicts";
    overwriteBtn.addEventListener("click", () => {
        window.writeSettingsFile({ force: true });
    });

    bar.appendChild(reloadBtn);
    bar.appendChild(overwriteBtn);
}

window._syncOpenSettingsEditor = (nextSettings, opts = {}) => {
    const state = window._settingsEditorState;
    if (!state || !nextSettings || typeof nextSettings !== "object") return;
    if (!document.getElementById("settingsEditor")) return;

    const preserveKeys = opts.preserveKeys instanceof Set ? opts.preserveKeys : null;
    const forceReloadKeys = opts.forceReloadKeys instanceof Set ? opts.forceReloadKeys : null;

    for (const spec of SETTINGS_FORM_FIELDS) {
        if (preserveKeys && preserveKeys.has(spec.key)) continue;
        const curVal = _readSettingsFormField(spec);
        const initVal = state.initialValues[spec.key];
        const isDirty = !forceReloadKeys?.has(spec.key) && (
            state.dirtyFields.has(spec.key) ||
            !_settingsFormValuesEqual(curVal, initVal)
        );
        const incomingVal = _normalizeIncomingSettingField(spec, nextSettings, state.isWayland);
        if (!isDirty) {
            _writeSettingsFormField(spec, incomingVal, state.detectedIfaceNames);
            state.initialValues[spec.key] = _readSettingsFormField(spec);
            state.pendingExternalChanges.delete(spec.key);
        } else if (!_settingsFormValuesEqual(incomingVal, initVal)) {
            state.pendingExternalChanges.add(spec.key);
        }
    }

    const keyInputEl = document.getElementById("settingsEditor-maxmindLicenseKey");
    const clearKeyEl = document.getElementById("settingsEditor-clearMaxmindLicenseKey");
    const keyDirty = !forceReloadKeys?.has("maxmindLicenseKey") && (
        Boolean(keyInputEl && keyInputEl.value.trim().length > 0) ||
        Boolean(clearKeyEl && clearKeyEl.checked)
    );
    const nextHasKey = Boolean(nextSettings.hasMaxmindLicenseKey);
    if (!keyDirty && (!preserveKeys || !preserveKeys.has("maxmindLicenseKey"))) {
        _syncMaxmindKeyControls(nextHasKey);
        state.initialHasMaxmindKey = nextHasKey;
        state.pendingExternalChanges.delete("maxmindLicenseKey");
    } else if (nextHasKey !== state.initialHasMaxmindKey) {
        state.pendingExternalChanges.add("maxmindLicenseKey");
    }

    if (!opts.silent && state.pendingExternalChanges.size > 0) {
        const statusEl = document.getElementById("settingsEditorStatus");
        if (statusEl) {
            statusEl.textContent = "Updated untouched fields from another instance. Pending external changes on: " + Array.from(state.pendingExternalChanges).join(", ");
        }
    }
};

window.writeSettingsFile = async (opts = {}) => {
    const state = window._settingsEditorState;
    const statusEl = document.getElementById("settingsEditorStatus");
    if (!state || !document.getElementById("settingsEditor")) {
        return { ok: false, error: "Settings editor is not open." };
    }

    const patch = {};
    const baseValues = {};
    for (const spec of SETTINGS_FORM_FIELDS) {
        const curVal = _readSettingsFormField(spec);
        const initVal = state.initialValues[spec.key];
        if (!_settingsFormValuesEqual(curVal, initVal)) {
            patch[spec.key] = curVal;
            baseValues[spec.key] = initVal;
        }
    }

    const clearKeyEl = document.getElementById("settingsEditor-clearMaxmindLicenseKey");
    const keyInputEl = document.getElementById("settingsEditor-maxmindLicenseKey");
    const keyVal = keyInputEl ? keyInputEl.value.trim() : "";
    const clearChecked = Boolean(clearKeyEl && clearKeyEl.checked);
    if (keyVal.length > 0) {
        patch.maxmindLicenseKey = keyVal;
        baseValues.hasMaxmindLicenseKey = state.initialHasMaxmindKey;
    } else if (clearChecked) {
        patch.clearMaxmindLicenseKey = true;
        baseValues.hasMaxmindLicenseKey = state.initialHasMaxmindKey;
    }

    if (Object.keys(patch).length === 0) {
        _clearSettingsConflictBar();
        if (statusEl) statusEl.textContent = "No modified settings to save.";
        return { ok: true, unchanged: true };
    }

    const saveOpts = opts.force === true ? { force: true } : { baseValues };
    const res = await window.edex.config.saveSettings(patch, saveOpts).catch(err => ({
        ok: false,
        error: err && err.message ? err.message : String(err)
    }));

    if (res && res.conflict && Array.isArray(res.conflictingKeys)) {
        if (res.latestSettings && typeof res.latestSettings === "object") {
            const nointroOverride = window.settings.nointroOverride;
            const nocursorOverride = window.settings.nocursorOverride;
            window.settings = Object.assign({}, res.latestSettings, { nointroOverride, nocursorOverride });
            if (window.mods && window.mods.netstat && typeof window.mods.netstat.onPolicyChange === "function") {
                window.mods.netstat.onPolicyChange();
            }
            window._syncOpenSettingsEditor(res.latestSettings, {
                preserveKeys: new Set(res.conflictingKeys),
                silent: true
            });
        }
        if (statusEl) {
            statusEl.textContent = `Conflict detected on: ${res.conflictingKeys.join(", ")}. Reload latest or overwrite conflicts.`;
        }
        _renderSettingsConflictBar(res.conflictingKeys, res.latestSettings || window.settings);
        return res;
    }

    if (res && res.ok && res.settings) {
        const nointroOverride = window.settings.nointroOverride;
        const nocursorOverride = window.settings.nocursorOverride;
        window.settings = Object.assign({}, res.settings, { nointroOverride, nocursorOverride });
        if (window.mods && window.mods.netstat && typeof window.mods.netstat.onPolicyChange === "function") {
            window.mods.netstat.onPolicyChange();
        }
        state.dirtyFields.clear();
        state.pendingExternalChanges.clear();
        _clearSettingsConflictBar();
        if (keyInputEl) keyInputEl.value = "";
        if (clearKeyEl) clearKeyEl.checked = false;
        state.initialHasMaxmindKey = Boolean(res.settings.hasMaxmindLicenseKey);
        _syncMaxmindKeyControls(state.initialHasMaxmindKey);
        for (const spec of SETTINGS_FORM_FIELDS) {
            const incomingVal = _normalizeIncomingSettingField(spec, res.settings, state.isWayland);
            _writeSettingsFormField(spec, incomingVal, state.detectedIfaceNames);
            state.initialValues[spec.key] = _readSettingsFormField(spec);
        }
        if (statusEl) {
            statusEl.textContent = "New values written to settings.json file at " + new Date().toTimeString();
        }
    } else if (statusEl) {
        statusEl.textContent = "Failed to save settings: " + ((res && res.error) || "Unknown error");
    }
    return res;
};

window.toggleFullScreen = () => {
    window.edex.window.toggleFullScreen().then(useFullscreen => {
        if (window.lastWindowState) {
            window.lastWindowState.useFullscreen = Boolean(useFullscreen);
        }
    }).catch(() => {});
};

// Display available keyboard shortcuts and custom shortcuts helper
window.openShortcutsHelp = () => {
    if (document.getElementById("settingsEditor")) return;

    const shortcutsFilePath = window.edexBootstrap && window.edexBootstrap.paths && window.edexBootstrap.paths.shortcutsFile;
    const esc = window._escapeHtml;

    const shortcutsDefinition = {
        "COPY": "Copy selected buffer from the terminal.",
        "PASTE": "Paste system clipboard to the terminal.",
        "NEXT_TAB": "Switch to the next opened terminal tab (left to right order).",
        "PREVIOUS_TAB": "Switch to the previous opened terminal tab (right to left order).",
        "TAB_X": "Switch to terminal tab <strong>X</strong>, or create it if it hasn't been opened yet.",
        "SETTINGS": "Open the settings editor.",
        "SHORTCUTS": "List and edit available keyboard shortcuts.",
        "FUZZY_SEARCH": "Search for entries in the current working directory.",
        "FS_LIST_VIEW": "Toggle between list and grid view in the file browser.",
        "FS_DOTFILES": "Toggle hidden files and directories in the file browser.",
        "KB_PASSMODE": "Toggle the on-screen keyboard's \"Password Mode\", which allows you to safely<br>type sensitive information even if your screen might be recorded (disable visual input feedback).",
        "DEV_DEBUG": "Open Chromium Dev Tools, for debugging purposes.",
        "DEV_RELOAD": "Trigger front-end hot reload."
    };

    let appList = "";
    window.shortcuts.filter(e => e.type === "app").forEach(cut => {
        const action = (cut.action.startsWith("TAB_")) ? "TAB_X" : cut.action;
        appList += `<tr>
                        <td>${cut.enabled ? "YES" : "NO"}</td>
                        <td><input disabled type="text" maxlength="25" value="${esc(cut.trigger)}"></td>
                        <td>${shortcutsDefinition[action] || esc(action)}</td>
                    </tr>`;
    });

    let customList = "";
    window.shortcuts.filter(e => e.type === "shell").forEach(cut => {
        customList += `<tr>
                            <td>${cut.enabled ? "YES" : "NO"}</td>
                            <td><input disabled type="text" maxlength="25" value="${esc(cut.trigger)}"></td>
                            <td>
                                <input disabled type="text" placeholder="Run terminal command..." value="${esc(cut.action)}">
                                <input disabled type="checkbox" name="shortcutsHelpNew_Enter" ${cut.linebreak ? "checked" : ""}>
                                <label for="shortcutsHelpNew_Enter">Enter</label>
                            </td>
                        </tr>`;
    });

    const kbLock = window.keyboard ? window.keyboard.detach() : null;
    new Modal({
        type: "custom",
        title: `Available Keyboard Shortcuts <i>(v${esc(window.edexBootstrap.version)})</i>`,
        html: `<h5>Using either the on-screen or a physical keyboard, you can use the following shortcuts:</h5>
                <details open id="shortcutsHelpAccordeon1">
                    <summary>Emulator shortcuts</summary>
                    <table class="shortcutsHelp">
                        <tr>
                            <th>Enabled</th>
                            <th>Trigger</th>
                            <th>Action</th>
                        </tr>
                        ${appList}
                    </table>
                </details>
                <br>
                <details id="shortcutsHelpAccordeon2">
                    <summary>Custom command shortcuts</summary>
                    <table class="shortcutsHelp">
                        <tr>
                            <th>Enabled</th>
                            <th>Trigger</th>
                            <th>Command</th>
                        </tr>
                       ${customList}
                    </table>
                </details>
                <br>`,
        buttons: [
            {
                label: "Open Shortcuts File",
                onClick: () => {
                    if (shortcutsFilePath) window.edex.app.openPath(shortcutsFilePath);
                    window.edex.window.minimize();
                }
            },
            { label: "Reload UI", onClick: () => window.location.reload() }
        ]
    }, () => {
        if (window.keyboard) window.keyboard.attach(kbLock);
        window._restoreInputAfterModalClose();
    });

    const wrap1 = document.getElementById("shortcutsHelpAccordeon1");
    const wrap2 = document.getElementById("shortcutsHelpAccordeon2");

    wrap1.addEventListener("toggle", () => {
        wrap2.open = !wrap1.open;
    });

    wrap2.addEventListener("toggle", () => {
        wrap1.open = !wrap2.open;
    });
};

window.useAppShortcut = action => {
    switch (action) {
        case "COPY":
            if (!window._isActiveTerminalFocused()) return false;
            window.term[window.currentTerm].clipboard.copy();
            return true;
        case "PASTE":
            if (!window._isActiveTerminalFocused()) return false;
            window.term[window.currentTerm].clipboard.paste();
            return true;
        case "NEXT_TAB":
            if (window.term[window.currentTerm + 1]) {
                window.focusShellTab(window.currentTerm + 1);
            } else if (window.term[window.currentTerm + 2]) {
                window.focusShellTab(window.currentTerm + 2);
            } else if (window.term[window.currentTerm + 3]) {
                window.focusShellTab(window.currentTerm + 3);
            } else if (window.term[window.currentTerm + 4]) {
                window.focusShellTab(window.currentTerm + 4);
            } else {
                window.focusShellTab(0);
            }
            return true;
        case "PREVIOUS_TAB": {
            const i = window.currentTerm || 4;
            if (window.term[i] && i !== window.currentTerm) {
                window.focusShellTab(i);
            } else if (window.term[i - 1]) {
                window.focusShellTab(i - 1);
            } else if (window.term[i - 2]) {
                window.focusShellTab(i - 2);
            } else if (window.term[i - 3]) {
                window.focusShellTab(i - 3);
            } else if (window.term[i - 4]) {
                window.focusShellTab(i - 4);
            }
            return true;
        }
        case "TAB_1":
            window.focusShellTab(0);
            return true;
        case "TAB_2":
            window.focusShellTab(1);
            return true;
        case "TAB_3":
            window.focusShellTab(2);
            return true;
        case "TAB_4":
            window.focusShellTab(3);
            return true;
        case "TAB_5":
            window.focusShellTab(4);
            return true;
        case "SETTINGS":
            window.openSettings();
            return true;
        case "SHORTCUTS":
            window.openShortcutsHelp();
            return true;
        case "FUZZY_SEARCH":
            window.activeFuzzyFinder = new FuzzyFinder();
            return true;
        case "FS_LIST_VIEW":
            window.fsDisp.toggleListview();
            return true;
        case "FS_DOTFILES":
            window.fsDisp.toggleHidedotfiles();
            return true;
        case "KB_PASSMODE":
            window.keyboard.togglePasswordMode();
            return true;
        case "DEV_DEBUG":
            window.edex.window.toggleDevTools();
            return true;
        case "DEV_RELOAD":
            window.location.reload();
            return true;
        default:
            console.warn(`Unknown "${action}" app shortcut action`);
            return false;
    }
};

// In-window keyboard shortcuts (replaces remote.globalShortcut to avoid Wayland portal focus loss)
function parseShortcutTrigger(trigger) {
    if (typeof trigger !== "string" || !trigger.trim()) return null;
    const spec = { ctrl: false, shift: false, alt: false, meta: false, code: null, key: null };
    const parts = trigger.split("+").map(p => p.trim()).filter(Boolean);
    const isMac = Boolean(window.edexBootstrap && window.edexBootstrap.platform === "darwin");

    for (const part of parts) {
        const lower = part.toLowerCase();
        if (lower === "ctrl" || lower === "control") {
            spec.ctrl = true;
        } else if (lower === "commandorcontrol" || lower === "cmdorctrl") {
            if (isMac) spec.meta = true;
            else spec.ctrl = true;
        } else if (lower === "shift") {
            spec.shift = true;
        } else if (lower === "alt" || lower === "option") {
            spec.alt = true;
        } else if (lower === "meta" || lower === "super" || lower === "cmd" || lower === "command") {
            spec.meta = true;
        } else if (/^[a-z]$/i.test(part)) {
            spec.code = `Key${part.toUpperCase()}`;
            spec.key = lower;
        } else if (/^[0-9]$/.test(part)) {
            spec.code = `Digit${part}`;
            spec.key = part;
        } else if (/^f([1-9]|1[0-2])$/i.test(part)) {
            spec.code = `F${part.slice(1)}`;
            spec.key = lower;
        } else if (lower === "tab") {
            spec.code = "Tab";
            spec.key = "tab";
        } else if (lower === "space") {
            spec.code = "Space";
            spec.key = " ";
        } else if (lower === "escape" || lower === "esc") {
            spec.code = "Escape";
            spec.key = "escape";
        } else if (lower === "enter" || lower === "return") {
            spec.code = "Enter";
            spec.key = "enter";
        } else if (lower === "backspace") {
            spec.code = "Backspace";
            spec.key = "backspace";
        } else if (lower === "delete" || lower === "del") {
            spec.code = "Delete";
            spec.key = "delete";
        } else if (lower === "up" || lower === "arrowup") {
            spec.code = "ArrowUp";
            spec.key = "arrowup";
        } else if (lower === "down" || lower === "arrowdown") {
            spec.code = "ArrowDown";
            spec.key = "arrowdown";
        } else if (lower === "left" || lower === "arrowleft") {
            spec.code = "ArrowLeft";
            spec.key = "arrowleft";
        } else if (lower === "right" || lower === "arrowright") {
            spec.code = "ArrowRight";
            spec.key = "arrowright";
        } else {
            spec.key = lower;
        }
    }

    if (!spec.key) {
        console.warn(`Invalid keyboard shortcut trigger: "${trigger}"`);
        return null;
    }
    return spec;
}

function matchShortcut(e, spec) {
    if (e.ctrlKey !== spec.ctrl || e.shiftKey !== spec.shift || e.altKey !== spec.alt || e.metaKey !== spec.meta) {
        return false;
    }
    if (spec.code && e.code === spec.code) {
        return true;
    }
    return Boolean(e.key) && e.key.toLowerCase() === spec.key;
}

window._parsedShortcuts = [];
window.registerKeyboardShortcuts = () => {
    const parsed = [];
    if (Array.isArray(window.shortcuts)) {
        window.shortcuts.forEach(cut => {
            if (!cut.enabled) return;

            if (cut.type === "app") {
                if (cut.action === "TAB_X") {
                    for (let i = 1; i <= 5; i++) {
                        const trigger = cut.trigger.replace("X", String(i));
                        const spec = parseShortcutTrigger(trigger);
                        if (spec) parsed.push({ spec, type: "app", action: `TAB_${i}` });
                    }
                } else {
                    const spec = parseShortcutTrigger(cut.trigger);
                    if (spec) parsed.push({ spec, type: "app", action: cut.action });
                }
            } else if (cut.type === "shell") {
                const spec = parseShortcutTrigger(cut.trigger);
                if (spec) parsed.push({ spec, type: "shell", action: cut.action, linebreak: Boolean(cut.linebreak) });
            } else {
                console.warn(`${cut.trigger} has unknown type`);
            }
        });
    }
    window._parsedShortcuts = parsed;
};

const TERMINAL_SCOPED_ACTIONS = new Set([
    "COPY",
    "PASTE",
    "NEXT_TAB",
    "PREVIOUS_TAB",
    "TAB_1",
    "TAB_2",
    "TAB_3",
    "TAB_4",
    "TAB_5",
    "FUZZY_SEARCH"
]);

if (!window._shortcutHandlerAttached) {
    window._shortcutHandlerAttached = true;
    window.addEventListener("keydown", e => {
        if (e.isComposing || e.key === "Process" || e.keyCode === 229) return;
        if (e.key === "F11" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            if (window.settings && window.settings.allowWindowed !== false) {
                window.toggleFullScreen();
            }
            return;
        }
        for (const entry of window._parsedShortcuts) {
            if (!matchShortcut(e, entry.spec)) continue;
            if (entry.type === "shell" || entry.action === "COPY" || entry.action === "PASTE") {
                if (!window._isActiveTerminalFocused()) return;
            } else if (entry.type === "app" && TERMINAL_SCOPED_ACTIONS.has(entry.action)) {
                if (window._hasOpenModal() || window._isEditableNonTerminalElement(document.activeElement)) return;
            }
            e.preventDefault();
            e.stopPropagation();
            if (entry.type === "app") {
                window.useAppShortcut(entry.action);
            } else if (entry.type === "shell") {
                const term = window.term && window.term[window.currentTerm];
                if (term) {
                    const fn = entry.linebreak ? "writelr" : "write";
                    term[fn](entry.action);
                }
            }
            return;
        }
    }, true);
}

// Prevent showing menu, exiting fullscreen or app with keyboard shortcuts
document.addEventListener("keydown", e => {
    if (e.isComposing || e.key === "Process" || e.keyCode === 229) return;
    if (e.key === "Alt") {
        e.preventDefault();
    }
    if (e.code.startsWith("Alt") && e.ctrlKey && e.shiftKey) {
        e.preventDefault();
    }
    if (e.code === "KeyD" && e.ctrlKey) {
        e.preventDefault();
    }
    if (e.code === "KeyA" && e.ctrlKey) {
        e.preventDefault();
    }
});

// Fix #265
window.addEventListener("keyup", e => {
    if (window.edexBootstrap && window.edexBootstrap.platform === "win32" && e.key === "F4" && e.altKey === true) {
        window.edex.app.quit();
    }
});

// Resize terminal with window
window.onresize = () => {
    if (typeof window.currentTerm !== "undefined" && window.term && typeof window.term[window.currentTerm] !== "undefined") {
        window.term[window.currentTerm].fit();
    }
};

// Main async renderer bootstrap
(async function bootRenderer() {
    const bootstrap = await window.edex.app.getBootstrap();
    window.edexBootstrap = bootstrap;
    window.settings = Object.assign({}, bootstrap.settings || {});
    window.settings.nointroOverride = Boolean(bootstrap.nointroOverride);
    window.settings.nocursorOverride = Boolean(bootstrap.nocursorOverride);
    window.shortcuts = Array.isArray(bootstrap.shortcuts) ? bootstrap.shortcuts : [];
    window.lastWindowState = bootstrap.lastWindowState || { useFullscreen: true, width: 1280, height: 720 };

    if (bootstrap.themeOverride !== null && bootstrap.themeOverride !== undefined) {
        window.settings.theme = bootstrap.themeOverride;
        window.settings.nointroOverride = true;
    }
    if (bootstrap.kbOverride !== null && bootstrap.kbOverride !== undefined) {
        window.settings.keyboard = bootstrap.kbOverride;
        window.settings.nointroOverride = true;
    }

    const themeName = window.settings.theme || "tron";
    const themeBundle = await window.edex.config.loadTheme(themeName)
        .catch(() => window.edex.config.loadTheme("tron"));
    window._loadTheme(themeBundle);

    window.audioManager = new AudioManager();
    window.registerKeyboardShortcuts();

    // See #223
    window.edex.app.focus().catch(() => {});

    if (window.settings.nointro || window.settings.nointroOverride) {
        initGraphicalErrorHandling();
        initSystemInformationProxy();
        const bootEl = document.getElementById("boot_screen");
        if (bootEl) bootEl.remove();
        document.body.setAttribute("class", "");
        waitForFonts().then(initUI);
    } else {
        displayLine();
    }
})();
