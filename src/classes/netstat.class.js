class Netstat {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        // Create DOM
        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_netstat">
            <div id="mod_netstat_inner">
                <h1>NETWORK STATUS<i id="mod_netstat_iname"></i></h1>
                <div id="mod_netstat_innercontainer">
                    <div>
                        <h1>STATE</h1>
                        <h2>UNKNOWN</h2>
                    </div>
                    <div>
                        <h1>IPv4</h1>
                        <h2>--.--.--.--</h2>
                    </div>
                    <div>
                        <h1>PING</h1>
                        <h2>--ms</h2>
                    </div>
                </div>
            </div>
        </div>`;

        this.offline = false;
        this._ipFetchInFlight = false;
        this.iface = null;
        this.internalIPv4 = null;
        this.ipinfo = {
            ip: null,
            geo: null
        };
        this.failedAttempts = {};
        this.runsBeforeGeoIPUpdate = 0;
        this.geoProvider = "loading";
        this._policyVersion = 0;
        this._lastOfflineMode = Boolean(window.settings && window.settings.offlineMode === true);
        this._lastIface = (window.settings && typeof window.settings.iface === "string")
            ? window.settings.iface.trim()
            : "";

        this._syncPolicyVersion = () => {
            const curOffline = Boolean(window.settings && window.settings.offlineMode === true);
            const curIface = (window.settings && typeof window.settings.iface === "string")
                ? window.settings.iface.trim()
                : "";
            if (curOffline !== this._lastOfflineMode || curIface !== this._lastIface) {
                this._policyVersion += 1;
                this._lastOfflineMode = curOffline;
                this._lastIface = curIface;
                this._ipFetchInFlight = false;
                this.runsBeforeGeoIPUpdate = 0;
            }
            return this._policyVersion;
        };

        this.onPolicyChange = () => {
            this._syncPolicyVersion();
            this._policyVersion += 1;
            this._ipFetchInFlight = false;
            this.runsBeforeGeoIPUpdate = 0;
            this.updateInfo();
        };

        const syncGeoStatus = status => {
            if (!status || typeof status.provider !== "string") return;
            this.geoProvider = status.provider;
            if (window.settings && window.settings.offlineMode === true) return;
            const myVer = this._syncPolicyVersion();
            if (this.ipinfo && this.ipinfo.ip) {
                const targetIp = this.ipinfo.ip;
                window.edex.net.geoipLookup(targetIp).then(geo => {
                    if (myVer !== this._policyVersion || (window.settings && window.settings.offlineMode === true)) return;
                    if (geo && this.ipinfo && this.ipinfo.ip === targetIp) {
                        this.ipinfo.geo = geo;
                    }
                }).catch(() => {});
            }
        };

        this._unsubGeoStatus = window.edex.net.onGeoipStatus(syncGeoStatus);
        window.edex.net.geoipStatus().then(syncGeoStatus).catch(() => {
            this.geoProvider = "none";
        });

        // Init updaters
        if (!(window.isBackgroundPaused && window.isBackgroundPaused())) {
            this.updateInfo();
        }
        this.infoUpdater = setInterval(() => {
            if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
            this.updateInfo();
        }, 2000);
    }
    setPaused(paused) {
        if (!paused) {
            this.updateInfo();
        }
    }
    updateInfo() {
        const myVer = this._syncPolicyVersion();
        const isStale = () => (
            myVer !== this._policyVersion ||
            Boolean(window.settings && window.settings.offlineMode === true)
        );
        const stateEl = document.querySelector("#mod_netstat_innercontainer > div:first-child > h2");
        const ipEl = document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2");
        const pingEl = document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2");
        const inameEl = document.getElementById("mod_netstat_iname");

        if (window.settings && window.settings.offlineMode === true) {
            this.iface = null;
            this.offline = true;
            this.ipinfo = { ip: null, geo: null };
            if (inameEl) inameEl.textContent = "Interface: (offline mode)";
            if (stateEl) stateEl.textContent = "OFFLINE";
            if (ipEl) ipEl.textContent = "--.--.--.--";
            if (pingEl) pingEl.textContent = "--ms";
            return;
        }

        window.si.networkInterfaces().then(async data => {
            if (isStale()) return;
            let offline = false;

            const curStateEl = document.querySelector("#mod_netstat_innercontainer > div:first-child > h2");
            const curIpEl = document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2");
            const curPingEl = document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2");
            const curInameEl = document.getElementById("mod_netstat_iname");

            if (!Array.isArray(data) || data.length === 0) {
                this.iface = null;
                this.offline = true;
                this.ipinfo = { ip: null, geo: null };
                if (curInameEl) curInameEl.textContent = "Interface: (offline)";
                if (curStateEl) curStateEl.textContent = "OFFLINE";
                if (curIpEl) curIpEl.textContent = "--.--.--.--";
                if (curPingEl) curPingEl.textContent = "--ms";
                return;
            }

            const boundIface = (window.settings && typeof window.settings.iface === "string")
                ? window.settings.iface.trim()
                : "";
            const useBoundLocal = boundIface.length > 0;
            let net = null;

            if (useBoundLocal) {
                net = data.find(d => d && d.iface === boundIface) || null;
                if (!net || net.operstate !== "up" || !net.ip4 || net.ip4 === "127.0.0.1") {
                    // Strictly preserve user's configured interface and fail closed offline
                    this.iface = null;
                    this.offline = true;
                    this.ipinfo = { ip: null, geo: null };
                    if (curInameEl) curInameEl.textContent = `Interface: ${boundIface} (unavailable)`;
                    if (curStateEl) curStateEl.textContent = "OFFLINE";
                    if (curIpEl) curIpEl.textContent = "--.--.--.--";
                    if (curPingEl) curPingEl.textContent = "--ms";
                    return false;
                }
            } else {
                // Find the first external, IPv4 connected networkInterface (allow virtual/TUN interfaces without MAC)
                net = data.find(d => d && d.operstate === "up" && d.internal !== true && d.ip4 !== "") || null;
                if (!net) {
                    this.iface = null;
                    this.offline = true;
                    this.ipinfo = { ip: null, geo: null };
                    if (curInameEl) curInameEl.textContent = "Interface: (offline)";
                    if (curStateEl) curStateEl.textContent = "OFFLINE";
                    if (curIpEl) curIpEl.textContent = "--.--.--.--";
                    if (curPingEl) curPingEl.textContent = "--ms";
                    return;
                }
            }

            if (net.ip4 !== this.internalIPv4) this.runsBeforeGeoIPUpdate = 0;

            this.iface = net.iface;
            this.internalIPv4 = net.ip4;
            if (curInameEl) curInameEl.textContent = "Interface: " + net.iface;

            if (net.ip4 === "127.0.0.1") {
                offline = true;
            } else {
                if (this.runsBeforeGeoIPUpdate === 0 && !this._ipFetchInFlight) {
                    this._ipFetchInFlight = true;
                    const reqOpts = useBoundLocal ? { localAddress: net.ip4 } : {};
                    window.edex.net.getPublicIp(reqOpts).then(res => {
                        if (isStale()) return;
                        if (res && res.ok && res.ip) {
                            this.ipinfo = {
                                ip: res.ip,
                                geo: res.geo || null
                            };
                            if (curIpEl) curIpEl.textContent = res.ip;
                            this.runsBeforeGeoIPUpdate = 10;
                        } else if (res && res.error && !res.cancelled) {
                            const key = String(res.error);
                            this.failedAttempts[key] = (this.failedAttempts[key] || 0) + 1;
                            if (this.failedAttempts[key] <= 2) {
                                window.edex.app.log("note", "NetStat: Error fetching public IP from myexternalip.com");
                                window.edex.app.log("debug", `Error: ${key}`);
                            }
                        }
                    }).catch(() => {}).finally(() => {
                        if (myVer === this._policyVersion) {
                            this._ipFetchInFlight = false;
                        }
                    });
                } else if (this.runsBeforeGeoIPUpdate !== 0) {
                    this.runsBeforeGeoIPUpdate = this.runsBeforeGeoIPUpdate - 1;
                }

                const pingTarget = window.settings.pingAddr || "1.1.1.1";
                const pingLocal = useBoundLocal ? net.ip4 : undefined;
                let p = await this.ping(pingTarget, 80, pingLocal)
                    .catch(() => (isStale() ? null : this.ping(pingTarget, 443, pingLocal)))
                    .catch(() => { offline = true; });

                if (isStale()) return;
                this.offline = offline;
                if (offline || typeof p !== "number") {
                    if (curStateEl) curStateEl.textContent = "OFFLINE";
                    if (curIpEl) curIpEl.textContent = "--.--.--.--";
                    if (curPingEl) curPingEl.textContent = "--ms";
                } else {
                    if (curStateEl) curStateEl.textContent = "ONLINE";
                    if (curPingEl) curPingEl.textContent = Math.round(p) + "ms";
                }
            }
        }).catch(() => {});
    }
    async ping(target, port, local) {
        const res = await window.edex.net.ping({
            target,
            port,
            localAddress: local
        });
        if (!res || !res.ok || typeof res.ms !== "number") {
            throw new Error((res && res.error) || "Ping failed");
        }
        return res.ms;
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        Netstat
    };
}
