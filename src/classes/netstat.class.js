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

        const syncGeoStatus = status => {
            if (!status || typeof status.provider !== "string") return;
            this.geoProvider = status.provider;
            if (this.ipinfo && this.ipinfo.ip) {
                window.edex.net.geoipLookup(this.ipinfo.ip).then(geo => {
                    if (geo && this.ipinfo) {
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
        window.si.networkInterfaces().then(async data => {
            let offline = false;

            const stateEl = document.querySelector("#mod_netstat_innercontainer > div:first-child > h2");
            const ipEl = document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2");
            const pingEl = document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2");
            const inameEl = document.getElementById("mod_netstat_iname");

            if (!Array.isArray(data) || data.length === 0) {
                this.iface = null;
                this.offline = true;
                if (inameEl) inameEl.textContent = "Interface: (offline)";
                if (stateEl) stateEl.textContent = "OFFLINE";
                if (ipEl) ipEl.textContent = "--.--.--.--";
                if (pingEl) pingEl.textContent = "--ms";
                return;
            }

            let net = data[0];
            let netID = 0;
            const useBoundLocal = typeof window.settings.iface === "string" && window.settings.iface.length > 0;

            if (useBoundLocal) {
                while (net.iface !== window.settings.iface) {
                    netID++;
                    if (data[netID]) {
                        net = data[netID];
                    } else {
                        // No detected interface has the custom iface name, fallback to automatic detection on next loop
                        window.settings.iface = false;
                        return false;
                    }
                }
            } else {
                // Find the first external, IPv4 connected networkInterface (allow virtual/TUN interfaces without MAC)
                while (net.operstate !== "up" || net.internal === true || net.ip4 === "") {
                    netID++;
                    if (data[netID]) {
                        net = data[netID];
                    } else {
                        this.iface = null;
                        this.offline = true;
                        if (inameEl) inameEl.textContent = "Interface: (offline)";
                        if (stateEl) stateEl.textContent = "OFFLINE";
                        if (ipEl) ipEl.textContent = "--.--.--.--";
                        if (pingEl) pingEl.textContent = "--ms";
                        return;
                    }
                }
            }

            if (net.ip4 !== this.internalIPv4) this.runsBeforeGeoIPUpdate = 0;

            this.iface = net.iface;
            this.internalIPv4 = net.ip4;
            if (inameEl) inameEl.textContent = "Interface: " + net.iface;

            if (net.ip4 === "127.0.0.1") {
                offline = true;
            } else {
                if (this.runsBeforeGeoIPUpdate === 0 && !this._ipFetchInFlight) {
                    this._ipFetchInFlight = true;
                    const reqOpts = useBoundLocal ? { localAddress: net.ip4 } : {};
                    window.edex.net.getPublicIp(reqOpts).then(res => {
                        if (res && res.ok && res.ip) {
                            this.ipinfo = {
                                ip: res.ip,
                                geo: res.geo || null
                            };
                            if (ipEl) ipEl.textContent = res.ip;
                            this.runsBeforeGeoIPUpdate = 10;
                        } else if (res && res.error) {
                            const key = String(res.error);
                            this.failedAttempts[key] = (this.failedAttempts[key] || 0) + 1;
                            if (this.failedAttempts[key] <= 2) {
                                window.edex.app.log("note", "NetStat: Error fetching public IP from myexternalip.com");
                                window.edex.app.log("debug", `Error: ${key}`);
                            }
                        }
                    }).catch(() => {}).finally(() => {
                        this._ipFetchInFlight = false;
                    });
                } else if (this.runsBeforeGeoIPUpdate !== 0) {
                    this.runsBeforeGeoIPUpdate = this.runsBeforeGeoIPUpdate - 1;
                }

                const pingTarget = window.settings.pingAddr || "1.1.1.1";
                const pingLocal = useBoundLocal ? net.ip4 : undefined;
                let p = await this.ping(pingTarget, 80, pingLocal)
                    .catch(() => this.ping(pingTarget, 443, pingLocal))
                    .catch(() => (pingLocal ? this.ping(pingTarget, 443) : Promise.reject()))
                    .catch(() => { offline = true; });

                this.offline = offline;
                if (offline) {
                    if (stateEl) stateEl.textContent = "OFFLINE";
                    if (ipEl) ipEl.textContent = "--.--.--.--";
                    if (pingEl) pingEl.textContent = "--ms";
                } else {
                    if (stateEl) stateEl.textContent = "ONLINE";
                    if (pingEl) pingEl.textContent = Math.round(p) + "ms";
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
