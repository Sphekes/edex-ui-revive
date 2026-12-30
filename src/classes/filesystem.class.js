class FilesystemDisplay {
    constructor(opts) {
        if (!opts || !opts.parentId) throw "Missing options";

        this._platform = (window.edexBootstrap && window.edexBootstrap.platform)
            || (typeof process !== "undefined" && process.platform)
            || "linux";
        this.cwd = [];
        this.cwd_path = null;
        const clampByte = v => {
            const n = Math.round(Number(v));
            return Number.isFinite(n) ? Math.max(0, Math.min(255, n)) : 255;
        };
        const sanitizeColor = (val, fallback) => {
            const s = typeof val === "string" ? val.trim() : "";
            return /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.,\s%]+\)|hsla?\(\s*[\d.,\s%deg]+\)|[a-zA-Z]{1,32})$/.test(s) ? s : fallback;
        };
        this.iconcolor = `rgb(${clampByte(window.theme.r)}, ${clampByte(window.theme.g)}, ${clampByte(window.theme.b)})`;
        const safeLightBlack = sanitizeColor(window.theme.colors && window.theme.colors.light_black, "#000000");
        this._formatBytes = (a, b) => {
            if (a === 0) return "0 Bytes";
            const c = 1024;
            const d = b || 2;
            const e = ["Bytes", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
            const f = Math.floor(Math.log(a) / Math.log(c));
            return parseFloat((a / Math.pow(c, f)).toFixed(d)) + " " + e[f];
        };
        this.fileIconsMatcher = (window.__edexLibs && window.__edexLibs.matchIcon) || window.matchIcon || (() => undefined);
        this.icons = {};
        this._iconsReady = window.edex.assets.getFileIcons().then(icons => {
            this.icons = icons || {};
            return this.icons;
        }).catch(() => ({}));

        this.edexIcons = {
            theme: {
                width: 24,
                height: 24,
                svg: '<path d="M 17.9994,3.99805L 17.9994,2.99805C 17.9994,2.44604 17.5514,1.99805 16.9994,1.99805L 4.9994,1.99805C 4.4474,1.99805 3.9994,2.44604 3.9994,2.99805L 3.9994,6.99805C 3.9994,7.55005 4.4474,7.99805 4.9994,7.99805L 16.9994,7.99805C 17.5514,7.99805 17.9994,7.55005 17.9994,6.99805L 17.9994,5.99805L 18.9994,5.99805L 18.9994,9.99805L 8.9994,9.99805L 8.9994,20.998C 8.9994,21.55 9.4474,21.998 9.9994,21.998L 11.9994,21.998C 12.5514,21.998 12.9994,21.55 12.9994,20.998L 12.9994,11.998L 20.9994,11.998L 20.9994,3.99805L 17.9994,3.99805 Z"/>'
            },
            themesDir: {
                width: 24,
                height: 24,
                svg: `<path d="m9.9994 3.9981h-6c-1.105 0-1.99 0.896-1.99 2l-0.01 12c0 1.104 0.895 2 2 2h16c1.104 0 2-0.896 2-2v-9.9999c0-1.104-0.896-2-2-2h-8l-1.9996-2z" stroke-width=".2"/><path stroke-linejoin="round" d="m18.8 9.3628v-0.43111c0-0.23797-0.19314-0.43111-0.43111-0.43111h-5.173c-0.23797 0-0.43111 0.19313-0.43111 0.43111v1.7244c0 0.23797 0.19314 0.43111 0.43111 0.43111h5.1733c0.23797 0 0.43111-0.19314 0.43111-0.43111v-0.43111h0.43111v1.7244h-4.3111v4.7422c0 0.23797 0.19314 0.43111 0.43111 0.43111h0.86221c0.23797 0 0.43111-0.19314 0.43111-0.43111v-3.879h3.449v-3.4492z" stroke-width=".086221" fill="${safeLightBlack}"/>`
            },
            kblayout: {
                width: 24,
                height: 24,
                svg: '<path d="M 18.9994,9.99807L 16.9994,9.99807L 16.9994,7.99807L 18.9994,7.99807M 18.9994,12.9981L 16.9994,12.9981L 16.9994,10.9981L 18.9994,10.9981M 15.9994,9.99807L 13.9994,9.99807L 13.9994,7.99807L 15.9994,7.99807M 15.9994,12.9981L 13.9994,12.9981L 13.9994,10.9981L 15.9994,10.9981M 15.9994,16.9981L 7.99941,16.9981L 7.99941,14.9981L 15.9994,14.9981M 6.99941,9.99807L 4.99941,9.99807L 4.99941,7.99807L 6.99941,7.99807M 6.99941,12.9981L 4.99941,12.9981L 4.99941,10.9981L 6.99941,10.9981M 7.99941,10.9981L 9.99941,10.9981L 9.99941,12.9981L 7.99941,12.9981M 7.99941,7.99807L 9.99941,7.99807L 9.99941,9.99807L 7.99941,9.99807M 10.9994,10.9981L 12.9994,10.9981L 12.9994,12.9981L 10.9994,12.9981M 10.9994,7.99807L 12.9994,7.99807L 12.9994,9.99807L 10.9994,9.99807M 19.9994,4.99807L 3.99941,4.99807C 2.89441,4.99807 2.0094,5.89406 2.0094,6.99807L 1.99941,16.9981C 1.99941,18.1021 2.89441,18.9981 3.99941,18.9981L 19.9994,18.9981C 21.1034,18.9981 21.9994,18.1021 21.9994,16.9981L 21.9994,6.99807C 21.9994,5.89406 21.1034,4.99807 19.9994,4.99807 Z"/>'
            },
            kblayoutsDir: {
                width: 24,
                height: 24,
                svg: `<path d="m9.9994 3.9981h-6c-1.105 0-1.99 0.896-1.99 2l-0.01 12c0 1.104 0.895 2 2 2h16c1.104 0 2-0.896 2-2v-9.9999c0-1.104-0.896-2-2-2h-8l-1.9996-2z" stroke-width=".2"/><path stroke-linejoin="round" d="m17.48 11.949h-1.14v-1.14h1.14m0 2.8499h-1.14v-1.14h1.14m-1.7099-0.56999h-1.14v-1.14h1.14m0 2.8499h-1.14v-1.14h1.14m0 3.4199h-4.56v-1.14h4.56m-5.13-2.85h-1.1399v-1.14h1.14m0 2.8499h-1.1399v-1.14h1.14m0.56998 0h1.14v1.14h-1.14m0-2.8499h1.14v1.14h-1.14m1.7099 0.56999h1.14v1.14h-1.14m0-2.8499h1.14v1.14h-1.14m5.13-2.8494h-9.1199c-0.62982 0-1.1343 0.51069-1.1343 1.14l-0.0057 5.6998c0 0.62925 0.51013 1.14 1.14 1.14h9.1196c0.62925 0 1.14-0.5107 1.14-1.14v-5.6998c0-0.62926-0.5107-1.14-1.14-1.14z" stroke-width="0.114" fill="${safeLightBlack}"/>`
            },
            settings: {
                width: 24,
                height: 24,
                svg: '<path d="M 11.9994,15.498C 10.0664,15.498 8.49939,13.931 8.49939,11.998C 8.49939,10.0651 10.0664,8.49805 11.9994,8.49805C 13.9324,8.49805 15.4994,10.0651 15.4994,11.998C 15.4994,13.931 13.9324,15.498 11.9994,15.498 Z M 19.4284,12.9741C 19.4704,12.6531 19.4984,12.329 19.4984,11.998C 19.4984,11.6671 19.4704,11.343 19.4284,11.022L 21.5414,9.36804C 21.7294,9.21606 21.7844,8.94604 21.6594,8.73004L 19.6594,5.26605C 19.5354,5.05005 19.2734,4.96204 19.0474,5.04907L 16.5584,6.05206C 16.0424,5.65607 15.4774,5.32104 14.8684,5.06903L 14.4934,2.41907C 14.4554,2.18103 14.2484,1.99805 13.9994,1.99805L 9.99939,1.99805C 9.74939,1.99805 9.5434,2.18103 9.5054,2.41907L 9.1304,5.06805C 8.52039,5.32104 7.95538,5.65607 7.43939,6.05206L 4.95139,5.04907C 4.7254,4.96204 4.46338,5.05005 4.33939,5.26605L 2.33939,8.73004C 2.21439,8.94604 2.26938,9.21606 2.4574,9.36804L 4.5694,11.022C 4.5274,11.342 4.49939,11.6671 4.49939,11.998C 4.49939,12.329 4.5274,12.6541 4.5694,12.9741L 2.4574,14.6271C 2.26938,14.78 2.21439,15.05 2.33939,15.2661L 4.33939,18.73C 4.46338,18.946 4.7254,19.0341 4.95139,18.947L 7.4404,17.944C 7.95639,18.34 8.52139,18.675 9.1304,18.9271L 9.5054,21.577C 9.5434,21.8151 9.74939,21.998 9.99939,21.998L 13.9994,21.998C 14.2484,21.998 14.4554,21.8151 14.4934,21.577L 14.8684,18.9271C 15.4764,18.6741 16.0414,18.34 16.5574,17.9431L 19.0474,18.947C 19.2734,19.0341 19.5354,18.946 19.6594,18.73L 21.6594,15.2661C 21.7844,15.05 21.7294,14.78 21.5414,14.6271L 19.4284,12.9741 Z"/>'
            }
        };

        const container = document.getElementById(opts.parentId);
        container.innerHTML = `
            <h3 class="title"><p>FILESYSTEM</p><p id="fs_disp_title_dir"></p></h3>
            <div id="fs_disp_container">
            </div>
            <div id="fs_space_bar">
                <h1>EXIT DISPLAY</h1>
                <h3>Calculating available space...</h3><progress value="100" max="100"></progress>
            </div>`;
        this.filesContainer = document.getElementById("fs_disp_container");
        this._spaceBarEl = document.getElementById("fs_space_bar");
        this.space_bar = {
            text: document.querySelector("#fs_space_bar > h3"),
            bar: document.querySelector("#fs_space_bar > progress")
        };
        this.fsBlock = {};
        this.dirpath = "";
        this.failed = false;
        this._noTracking = false;
        this._runNextTick = false;
        this._reading = false;
        this._isDiskView = false;
        this._renderGen = 0;

        this._spaceBarEl.addEventListener("click", () => {
            if (this._isDiskView) {
                this.render(this.cwd, false);
            }
        });

        this._unsubFsChanged = window.edex.fs.onChanged(() => {
            this._runNextTick = true;
        });

        this._timer = setInterval(() => {
            if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
            if (this._runNextTick === true && this.dirpath) {
                this._runNextTick = false;
                this.readFS(this.dirpath);
            }
        }, 1000);
        this.setPaused = paused => {
            if (!paused && this._runNextTick && !this.failed && this.dirpath) {
                this._runNextTick = false;
                this.readFS(this.dirpath);
            }
        };

        this.setFailedState = () => {
            this.failed = true;
            container.innerHTML = `
            <h3 class="title"><p>FILESYSTEM</p><p id="fs_disp_title_dir">EXECUTION FAILED</p></h3>
            <h2 id="fs_disp_error">CANNOT ACCESS CURRENT WORKING DIRECTORY</h2>`;
        };

        this.followTab = () => {
            // Don't follow tabs when running in detached mode, see #432
            if (this._noTracking) return false;

            const num = window.currentTerm;

            window.term[num].oncwdchange = cwd => {
                // See #501
                if (this._noTracking) return false;

                if (cwd && cwd !== this.cwd_path && window.currentTerm === num) {
                    this.cwd_path = cwd;
                    if (cwd.startsWith("FALLBACK |-- ")) {
                        window.edex.fs.unwatchDir().catch(() => {});
                        this._noTracking = true;
                        this.readFS(cwd.slice(13));
                    } else {
                        this.readFS(cwd);
                        this.watchFS(cwd);
                    }
                }
            };
        };
        this.followTab();

        this.watchFS = dir => {
            window.edex.fs.watchDir(dir).catch(() => {});
        };

        this.toggleHidedotfiles = () => {
            if (window.settings.hideDotfiles) {
                container.classList.remove("hideDotfiles");
                window.settings.hideDotfiles = false;
            } else {
                container.classList.add("hideDotfiles");
                window.settings.hideDotfiles = true;
            }
        };

        this.toggleListview = () => {
            if (window.settings.fsListView) {
                container.classList.remove("list-view");
                window.settings.fsListView = false;
            } else {
                container.classList.add("list-view");
                window.settings.fsListView = true;
            }
        };

        this.readFS = async dir => {
            if (this.failed === true || this._reading || !dir) return false;
            this._reading = true;

            try {
                await this._iconsReady;
                const titleDirEl = document.getElementById("fs_disp_title_dir");
                if (titleDirEl) titleDirEl.textContent = this.dirpath;
                this.filesContainer.setAttribute("class", "");
                this.filesContainer.innerHTML = "";
                if (this._noTracking) {
                    const headerP = document.querySelector("section#filesystem > h3.title > p:first-of-type");
                    if (headerP) headerP.textContent = "FILESYSTEM - TRACKING FAILED, RUNNING DETACHED FROM TTY";
                }

                const res = await window.edex.fs.listDir(dir);
                if (!res || !res.ok || !Array.isArray(res.entries)) {
                    console.warn("FilesystemDisplay: listDir failed:", res && res.error);
                    if (this._noTracking === true && this.dirpath) {
                        this.setFailedState();
                        setTimeout(() => {
                            this.failed = false;
                            this.readFS(this.dirpath);
                        }, 1000);
                    } else {
                        this.setFailedState();
                    }
                    return false;
                }

                const tcwd = res.dirpath;
                this.reCalculateDiskUsage(tcwd);

                const ordering = {
                    dir: 0,
                    symlink: 1,
                    file: 2,
                    other: 3
                };

                const entries = res.entries.slice().sort((a, b) => {
                    const oa = (a.category in ordering) ? ordering[a.category] : 3;
                    const ob = (b.category in ordering) ? ordering[b.category] : 3;
                    return (oa - ob) || a.name.localeCompare(b.name);
                });

                entries.unshift({
                    name: "Show disks",
                    type: "showDisks",
                    category: "showDisks"
                });

                if (tcwd !== "/" && /^[A-Z]:\\$/i.test(tcwd) === false) {
                    entries.splice(1, 0, {
                        name: "Go up",
                        type: "up",
                        category: "up"
                    });
                }

                this.cwd = entries;
                this.dirpath = tcwd;
                this._reading = false;
                await this.render(this.cwd, false);
                return true;
            } catch (err) {
                console.warn("FilesystemDisplay: readFS error:", err);
                this.setFailedState();
                return false;
            } finally {
                this._reading = false;
            }
        };

        this.readDevices = async () => {
            if (this.failed === true) return false;
            const devices = await window.edex.fs.getBlockDevices().catch(() => []);
            await this.render(Array.isArray(devices) ? devices : [], true);
            return true;
        };

        this._warnControlChars = (label, value) => {
            const shown = typeof window._visualizeControlChars === "function"
                ? window._visualizeControlChars(String(value || ""))
                : String(value || "");
            const esc = typeof window._escapeHtml === "function" ? window._escapeHtml : s => String(s || "");
            new Modal({
                type: "warning",
                title: "Blocked Unsafe Path Input",
                message: `The ${esc(label)} contains hidden control character(s) and was not sent to the terminal:<br/><code>${esc(shown)}</code>`
            });
        };

        this._insertPathToTerminal = rawPath => {
            const term = window.term && window.term[window.currentTerm];
            if (!term || !rawPath) return false;
            if (typeof window._hasTerminalControlChars === "function" && window._hasTerminalControlChars(rawPath)) {
                this._warnControlChars("path", rawPath);
                return false;
            }
            const quoted = window._escapeShellArg(rawPath);
            if (typeof term.pasteText === "function") {
                term.pasteText(quoted);
            } else {
                term.write(quoted);
            }
            return true;
        };

        this._setFsHeaderMode = label => {
            const headerP = document.querySelector("section#filesystem > h3.title > p:first-of-type");
            if (headerP) headerP.textContent = label;
        };

        this._tryAutoCdOrBrowse = async (term, cmdToSend, browseFallbackFn) => {
            if (window.settings && window.settings.fsAutoCd === false) {
                this._setFsHeaderMode("FILESYSTEM");
                browseFallbackFn();
                return false;
            }
            if (!term || typeof term.isReadyForAutoCd !== "function") {
                this._setFsHeaderMode("FILESYSTEM (TERMINAL BUSY - BROWSE ONLY)");
                browseFallbackFn();
                return false;
            }
            const snapshot = typeof term.getAutoCdGuardSnapshot === "function"
                ? term.getAutoCdGuardSnapshot()
                : {
                    tabIndex: window.currentTerm,
                    term,
                    sessionId: term.sessionId,
                    inputVersion: term._inputVersion
                };
            const idle = await term.isReadyForAutoCd(snapshot);
            if (
                window.currentTerm !== snapshot.tabIndex ||
                !window.term || window.term[snapshot.tabIndex] !== snapshot.term ||
                term._disposed ||
                term.sessionId !== snapshot.sessionId
            ) {
                return false;
            }
            if (
                !idle ||
                term._hasUnsentInput ||
                term._inputVersion !== snapshot.inputVersion ||
                (term.term && term.term.buffer && term.term.buffer.active && term.term.buffer.active.type === "alternate")
            ) {
                this._setFsHeaderMode("FILESYSTEM (TERMINAL BUSY - BROWSE ONLY)");
                browseFallbackFn();
                return false;
            }
            this._setFsHeaderMode("FILESYSTEM");
            term.writelr(cmdToSend);
            return true;
        };

        this._handleEntryClick = async (entry, rawType, isMediaType) => {
            if (rawType === "system") return;

            if (rawType === "showDisks") {
                this.readDevices();
                return;
            }

            if (rawType === "up") {
                const browseParent = () => {
                    window.edex.fs.resolvePath(this.dirpath, "..").then(parentDir => {
                        if (parentDir) this.readFS(parentDir);
                    }).catch(() => {});
                };
                if (!this._noTracking) {
                    const term = window.term && window.term[window.currentTerm];
                    await this._tryAutoCdOrBrowse(term, "cd ..", browseParent);
                } else {
                    browseParent();
                }
                return;
            }

            const kbDataset = (window.keyboard && window.keyboard.container && window.keyboard.container.dataset) || {};
            if (kbDataset.isCtrlOn === "true") {
                if (entry.path) {
                    window.edex.app.openPath(entry.path).catch(() => {});
                    window.edex.window.minimize().catch(() => {});
                }
                return;
            }
            if (kbDataset.isShiftOn === "true") {
                if (entry.path) {
                    this._insertPathToTerminal(entry.path);
                }
                return;
            }

            if (isMediaType) {
                this.openMedia(entry, isMediaType);
                return;
            }
            if (rawType === "edex-theme") {
                window.themeChanger(entry.name.slice(0, -5));
                return;
            }
            if (rawType === "edex-kblayout") {
                window.remakeKeyboard(entry.name.slice(0, -5));
                return;
            }
            if (rawType === "edex-settings") {
                window.openSettings();
                return;
            }
            if (rawType === "edex-shortcuts") {
                window.openShortcutsHelp();
                return;
            }
            if (rawType === "file") {
                this.openFile(entry);
                return;
            }

            if (!this._noTracking) {
                const term = window.term && window.term[window.currentTerm];
                if (rawType === "dir" || rawType.endsWith("Dir")) {
                    const hasCtrl = typeof window._hasTerminalControlChars === "function" &&
                        (window._hasTerminalControlChars(entry.name) || window._hasTerminalControlChars(entry.path));
                    if (hasCtrl) {
                        this._warnControlChars("directory name", entry.name);
                        this.readFS(entry.path);
                        return;
                    }
                    await this._tryAutoCdOrBrowse(
                        term,
                        "cd -- " + window._escapeShellArg(entry.name),
                        () => this.readFS(entry.path)
                    );
                } else if (rawType === "disk" || rawType === "rom" || rawType === "usb") {
                    const targetDiskPath = String(entry.path || "");
                    if (typeof window._hasTerminalControlChars === "function" && window._hasTerminalControlChars(targetDiskPath)) {
                        this._warnControlChars("disk path", targetDiskPath);
                        this.readFS(targetDiskPath);
                        return;
                    }
                    if (this._platform === "win32") {
                        const drive = targetDiskPath.replace(/\\/g, "");
                        if (/^[A-Za-z]:$/.test(drive)) {
                            await this._tryAutoCdOrBrowse(term, drive, () => this.readFS(targetDiskPath));
                        } else {
                            this.readFS(targetDiskPath);
                        }
                    } else {
                        await this._tryAutoCdOrBrowse(
                            term,
                            "cd -- " + window._escapeShellArg(targetDiskPath),
                            () => this.readFS(targetDiskPath)
                        );
                    }
                } else if (entry.path) {
                    this._insertPathToTerminal(entry.path);
                }
            } else {
                if (rawType === "dir" || rawType.endsWith("Dir")) {
                    this.readFS(entry.path);
                } else if (rawType === "disk" || rawType === "rom" || rawType === "usb") {
                    this.readFS(entry.path);
                } else if (entry.path) {
                    this._insertPathToTerminal(entry.path);
                }
            }
        };

        this.render = async (originBlockList, isDiskView) => {
            if (this.failed === true) return false;
            await this._iconsReady;
            const myGen = ++this._renderGen;
            this._isDiskView = Boolean(isDiskView);

            const titleDirEl = document.getElementById("fs_disp_title_dir");
            if (isDiskView) {
                if (titleDirEl) titleDirEl.textContent = "Showing available block devices";
                this.filesContainer.setAttribute("class", "disks");
            } else {
                if (titleDirEl) titleDirEl.textContent = this.dirpath;
                this.filesContainer.setAttribute("class", "");
            }
            if (this._noTracking) {
                const headerP = document.querySelector("section#filesystem > h3.title > p:first-of-type");
                if (headerP) headerP.textContent = "FILESYSTEM - TRACKING FAILED, RUNNING DETACHED FROM TTY";
            }

            this.filesContainer.innerHTML = "";
            const frag = document.createDocumentFragment();
            const fallbackIcon = this.icons.other || this.icons.file || { width: 24, height: 24, svg: "" };

            originBlockList.forEach(entry => {
                const rawType = entry.type || "other";
                let icon = null;
                let displayType = "";
                let mediaType = null;

                switch (rawType) {
                    case "showDisks":
                        icon = this.icons.showDisks;
                        displayType = "--";
                        break;
                    case "up":
                        icon = this.icons.up;
                        displayType = "--";
                        break;
                    case "symlink":
                        icon = this.icons.symlink;
                        break;
                    case "disk":
                        icon = this.icons.disk;
                        break;
                    case "rom":
                        icon = this.icons.rom;
                        break;
                    case "usb":
                        icon = this.icons.usb;
                        break;
                    case "edex-theme":
                        icon = this.edexIcons.theme;
                        displayType = "eDEX-UI theme";
                        break;
                    case "edex-kblayout":
                        icon = this.edexIcons.kblayout;
                        displayType = "eDEX-UI keyboard layout";
                        break;
                    case "edex-settings":
                    case "edex-shortcuts":
                        icon = this.edexIcons.settings;
                        displayType = "eDEX-UI config file";
                        break;
                    case "system":
                        icon = this.edexIcons.settings;
                        break;
                    case "edex-themesDir":
                        icon = this.edexIcons.themesDir;
                        displayType = "eDEX-UI themes folder";
                        break;
                    case "edex-kblayoutsDir":
                        icon = this.edexIcons.kblayoutsDir;
                        displayType = "eDEX-UI keyboards folder";
                        break;
                    default: {
                        const iconName = this.fileIconsMatcher(entry.name);
                        icon = iconName ? this.icons[iconName] : undefined;
                        if (typeof icon === "undefined") {
                            if (rawType === "file") icon = this.icons.file;
                            if (rawType === "dir") {
                                icon = this.icons.dir;
                                displayType = "folder";
                            }
                            if (typeof icon === "undefined") icon = fallbackIcon;
                        } else if (entry.category !== "dir") {
                            displayType = iconName.replace("icon-", "");
                        } else {
                            displayType = "special folder";
                        }
                        break;
                    }
                }

                if (!icon) icon = fallbackIcon;
                if (displayType === "") displayType = rawType;

                if (displayType === "video" || displayType === "audio" || displayType === "image") {
                    mediaType = displayType;
                }

                const sizeText = (typeof entry.size === "number") ? this._formatBytes(entry.size) : "--";
                const mtimeText = (typeof entry.lastAccessed === "number") ? new Date(entry.lastAccessed).toLocaleString() : "--";
                const hiddenCls = entry.hidden ? " hidden" : "";

                const itemEl = document.createElement("div");
                itemEl.className = `fs_disp_${displayType}${hiddenCls} animationWait`;
                itemEl.addEventListener("click", () => {
                    this._handleEntryClick(entry, rawType, mediaType);
                });

                const svgWrap = document.createElement("div");
                svgWrap.innerHTML = `<svg viewBox="0 0 ${icon.width} ${icon.height}" fill="${this.iconcolor}">${icon.svg}</svg>`;
                if (svgWrap.firstChild) itemEl.appendChild(svgWrap.firstChild);

                const nameEl = document.createElement("h3");
                nameEl.textContent = String(entry.name || "");
                const typeEl = document.createElement("h4");
                typeEl.textContent = String(displayType);
                const sizeEl = document.createElement("h4");
                sizeEl.textContent = sizeText;
                const timeEl = document.createElement("h4");
                timeEl.textContent = mtimeText;

                itemEl.append(nameEl, typeEl, sizeEl, timeEl);
                frag.appendChild(itemEl);
            });

            this.filesContainer.appendChild(frag);

            // Render animation
            let id = 0;
            while (this.filesContainer.childNodes[id]) {
                if (myGen !== this._renderGen) return;
                const el = this.filesContainer.childNodes[id];
                el.classList.remove("animationWait");

                if (window.settings.hideDotfiles !== true || !el.classList.contains("hidden")) {
                    window.audioManager.folder.play();
                    await _delay(30);
                }

                id++;
            }
        };

        this.reCalculateDiskUsage = async targetPath => {
            this.fsBlock = null;
            this.space_bar.text.textContent = "Calculating available space...";
            this.space_bar.bar.removeAttribute("value");

            window.si.fsSize().then(d => {
                if (!Array.isArray(d)) return;
                d.forEach(fsBlock => {
                    if (fsBlock && typeof fsBlock.mount === "string" && targetPath.startsWith(fsBlock.mount)) {
                        this.fsBlock = fsBlock;
                    }
                });
                this.renderDiskUsage(this.fsBlock);
            }).catch(() => {
                this.space_bar.text.textContent = "Could not calculate mountpoint usage.";
                this.space_bar.bar.value = 100;
            });
        };

        this.renderDiskUsage = async fsBlock => {
            if (this._isDiskView || fsBlock === null) return;

            const splitter = (this._platform === "win32") ? "\\" : "/";
            const displayMount = (fsBlock.mount.length < 18) ? fsBlock.mount : "..." + splitter + fsBlock.mount.split(splitter).pop();

            let usage = null;
            if (!isNaN(fsBlock.use)) {
                usage = Math.round(fsBlock.use);
            } else if (!isNaN((fsBlock.size / fsBlock.used) * 100)) {
                usage = Math.round((fsBlock.size / fsBlock.used) * 100);
            }

            if (usage !== null) {
                this.space_bar.text.innerHTML = "";
                const strongMount = document.createElement("strong");
                strongMount.textContent = displayMount;
                const strongUsage = document.createElement("strong");
                strongUsage.textContent = `${usage}%`;
                this.space_bar.text.append(
                    document.createTextNode("Mount "),
                    strongMount,
                    document.createTextNode(" used "),
                    strongUsage
                );
                this.space_bar.bar.value = usage;
            } else {
                this.space_bar.text.textContent = "Could not calculate mountpoint usage.";
                this.space_bar.bar.value = 100;
            }
        };

        // Automatically start indexing supposed beginning CWD (except on hot reload)
        if (!(window._isHotReload && window._isHotReload())) {
            this.readFS(window.term[window.currentTerm].cwd || window.settings.cwd);
        }

        this.openFile = async indexOrBlock => {
            const block = (typeof indexOrBlock === "number") ? this.cwd[indexOrBlock] : indexOrBlock;
            if (!block || !block.path) return;
            await this._iconsReady;

            const name = block.name || block.path;
            const mimeInfo = await window.edex.fs.getMimeInfo(name).catch(() => ({ mimeType: null, charset: null }));
            const filetype = mimeInfo && mimeInfo.mimeType;

            if (filetype === "application/pdf") {
                const html = `<div class="pdf_viewer">
                    <div class="pdf_options">
                        <div class="pdf_options_group">
                            <button class="zoom_out" title="Zoom Out">
                                <svg viewBox="0 0 ${this.icons["zoom-out"].width} ${this.icons["zoom-out"].height}" fill="none" stroke="${this.iconcolor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                    ${this.icons["zoom-out"].svg}
                                </svg>
                            </button>
                            <span class="pdf_zoom">100%</span>
                            <button class="zoom_in" title="Zoom In">
                                <svg viewBox="0 0 ${this.icons["zoom-in"].width} ${this.icons["zoom-in"].height}" fill="none" stroke="${this.iconcolor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                    ${this.icons["zoom-in"].svg}
                                </svg>
                            </button>
                        </div>
                        <div class="pdf_options_group">
                            <button class="previous_page" title="Previous Page">
                                <svg viewBox="0 0 ${this.icons["backwards"].width} ${this.icons["backwards"].height}" fill="${this.iconcolor}">
                                    ${this.icons["backwards"].svg}
                                </svg>
                            </button>
                            <span class="pdf_page_info">Page <span class="page_num">1</span> / <span class="page_count">-</span></span>
                            <button class="next_page" title="Next Page">
                                <svg viewBox="0 0 ${this.icons["forwards"].width} ${this.icons["forwards"].height}" fill="${this.iconcolor}">
                                    ${this.icons["forwards"].svg}
                                </svg>
                            </button>
                        </div>
                    </div>
                    <div class="pdf_container">
                        <canvas class="pdf_canvas"></canvas>
                    </div>
                </div>`;
                const kbLock = window.keyboard ? window.keyboard.detach() : null;
                let docReader = null;
                const newModal = new Modal(
                    {
                        type: "custom",
                        title: window._escapeHtml(name),
                        html
                    },
                    () => {
                        if (docReader && typeof docReader.destroy === "function") {
                            docReader.destroy();
                        }
                        if (window.keyboard) window.keyboard.attach(kbLock);
                        if (typeof window._restoreInputAfterModalClose === "function") {
                            window._restoreInputAfterModalClose();
                        } else if ((!window.keyboard || window.keyboard.linkedToTerm) && window.term && window.term[window.currentTerm]) {
                            window.term[window.currentTerm].term.focus();
                        }
                    }
                );
                docReader = new DocReader({
                    modalId: newModal.id,
                    path: block.path
                });
                return;
            }

            if (mimeInfo && mimeInfo.charset === "UTF-8") {
                const res = await window.edex.fs.readTextFile(block.path).catch(err => ({
                    ok: false,
                    error: err && err.message ? err.message : String(err)
                }));

                if (!res || !res.ok) {
                    const reason = (res && res.tooLarge)
                        ? `${res.error} (Size: ${this._formatBytes(res.size)})`
                        : ((res && res.error) || "Unable to read file.");
                    new Modal({
                        type: "info",
                        title: "Failed to load file: " + window._escapeHtml(name),
                        message: window._escapeHtml(reason)
                    });
                    return;
                }

                const kbLock = window.keyboard ? window.keyboard.detach() : null;
                const targetPath = block.path;
                let currentFileMeta = res.meta || null;
                const modalInst = new Modal(
                    {
                        type: "custom",
                        title: window._escapeHtml(name),
                        html: `<textarea id="fileEdit" rows="40" cols="150" spellcheck="false"></textarea><p id="fedit-status"></p>`,
                        buttons: [
                            {
                                label: "Save to Disk",
                                onClick: async () => {
                                    const modalEl = document.getElementById("modal_" + modalInst.id);
                                    const editorEl = modalEl ? modalEl.querySelector("#fileEdit") : document.getElementById("fileEdit");
                                    const statusEl = modalEl ? modalEl.querySelector("#fedit-status") : document.getElementById("fedit-status");
                                    if (!editorEl) return;
                                    const saveRes = await window.edex.fs.writeTextFile(targetPath, editorEl.value, currentFileMeta).catch(err => ({
                                        ok: false,
                                        error: err && err.message ? err.message : String(err)
                                    }));
                                    if (saveRes && saveRes.ok && saveRes.meta) {
                                        currentFileMeta = saveRes.meta;
                                    }
                                    if (statusEl) {
                                        statusEl.innerHTML = "";
                                        const italic = document.createElement("i");
                                        if (saveRes && saveRes.ok) {
                                            italic.textContent = "File saved.";
                                        } else if (saveRes && saveRes.conflict) {
                                            italic.textContent = `Save conflict: ${saveRes.error || "File changed on disk."}`;
                                        } else {
                                            italic.textContent = `Failed to save: ${(saveRes && saveRes.error) || "Unknown error"}`;
                                        }
                                        statusEl.appendChild(italic);
                                    }
                                }
                            }
                        ]
                    },
                    () => {
                        if (window.keyboard) window.keyboard.attach(kbLock);
                        if (typeof window._restoreInputAfterModalClose === "function") {
                            window._restoreInputAfterModalClose();
                        } else if ((!window.keyboard || window.keyboard.linkedToTerm) && window.term && window.term[window.currentTerm]) {
                            window.term[window.currentTerm].term.focus();
                        }
                    }
                );
                const modalEl = document.getElementById("modal_" + modalInst.id);
                const editorEl = modalEl ? modalEl.querySelector("#fileEdit") : document.getElementById("fileEdit");
                if (editorEl) {
                    editorEl.value = res.content;
                }
            }
        };

        this.openMedia = async (indexOrBlock, explicitType) => {
            const block = (typeof indexOrBlock === "number") ? this.cwd[indexOrBlock] : indexOrBlock;
            if (!block || !block.path) return;
            await this._iconsReady;

            const name = block.name || block.path;
            const mediaKind = explicitType || block.type;
            const fileUrl = await window.edex.fs.toFileUrl(block.path).catch(() => "");
            if (!fileUrl) return;
            const safeUrl = window._escapeHtml(fileUrl);

            let html;
            switch (mediaKind) {
                case "image":
                    html = `<img class="fsDisp_mediaDisp" src="${safeUrl}">`;
                    break;
                case "audio":
                    html = `<div>
                                <div class="media_container" data-fullscreen="false">
                                    <audio class="media fsDisp_mediaDisp" preload="auto">
                                        <source src="${safeUrl}">
                                        Unsupported audio format!
                                    </audio>
                                    <div class="media_controls" data-state="hidden">
                                        <div class="playpause media_button" data-state="play">
                                            <svg viewBox="0 0 ${this.icons["play"].width} ${this.icons["play"].height}" fill="${this.iconcolor}">
                                                ${this.icons["play"].svg}
                                            </svg>
                                        </div>
                                        <div class="progress_container">
                                            <div class="progress">
                                                <span class="progress_bar"></span>
                                            </div>
                                        </div>
                                        <div class="media_time">00:00:00</div>
                                        <div class="volume_icon">
                                            <svg viewBox="0 0 ${this.icons["volume"].width} ${this.icons["volume"].height}" fill="${this.iconcolor}">
                                                ${this.icons["volume"].svg}
                                            </svg>
                                        </div>
                                        <div class="volume">
                                            <div class="volume_bkg"></div>
                                            <div class="volume_bar"></div>
                                        </div>
                                    </div>
                                </div>
                            </div>`;
                    break;
                case "video":
                    html = `<div>
                                <div class="media_container" data-fullscreen="false">
                                    <video class="media fsDisp_mediaDisp" preload="auto">
                                        <source src="${safeUrl}">
                                        Unsupported video format!
                                    </video>
                                    <div class="media_controls" data-state="hidden">
                                        <div class="playpause media_button" data-state="play">
                                            <svg viewBox="0 0 ${this.icons["play"].width} ${this.icons["play"].height}" fill="${this.iconcolor}">
                                                ${this.icons["play"].svg}
                                            </svg>
                                        </div>
                                        <div class="progress_container">
                                            <div class="progress">
                                                <span class="progress_bar"></span>
                                            </div>
                                        </div>
                                        <div class="media_time">00:00:00</div>
                                        <div class="volume_icon">
                                            <svg viewBox="0 0 ${this.icons["volume"].width} ${this.icons["volume"].height}" fill="${this.iconcolor}">
                                                ${this.icons["volume"].svg}
                                            </svg>
                                        </div>
                                        <div class="volume">
                                            <div class="volume_bkg"></div>
                                            <div class="volume_bar"></div>
                                        </div>
                                        <div class="fs media_button" data-state="go-fullscreen">
                                            <svg viewBox="0 0 ${this.icons["fullscreen"].width} ${this.icons["fullscreen"].height}" fill="${this.iconcolor}">
                                                ${this.icons["fullscreen"].svg}
                                            </svg>
                                        </div>
                                    </div>
                                </div>
                            </div>`;
                    break;
                default:
                    throw new Error("fsDisp media displayer: unknown type " + mediaKind);
            }

            const newModal = new Modal({
                type: "custom",
                title: window._escapeHtml(name),
                html
            });
            const modalEl = document.getElementById("modal_" + newModal.id);
            if (mediaKind === "image" && modalEl) {
                const img = modalEl.querySelector("img.fsDisp_mediaDisp");
                if (img) img.addEventListener("dragstart", ev => ev.preventDefault());
            }
            if (mediaKind === "audio" || mediaKind === "video") {
                new MediaPlayer({
                    modalId: newModal.id,
                    path: block.path,
                    type: mediaKind
                });
            }
        };
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        FilesystemDisplay
    };
}
