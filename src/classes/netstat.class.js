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
        this.lastconn = null;
        this._ipFetchInFlight = false;
        this.iface = null;
        this.internalIPv4 = null;
        this.ipinfo = {
            ip: null,
            geo: null
        };
        this.failedAttempts = {};
        this.runsBeforeGeoIPUpdate = 0;

        this._httpsAgent = new require("https").Agent({
            keepAlive: false,
            maxSockets: 10
        });

        // Init updaters
        if (!(window.isBackgroundPaused && window.isBackgroundPaused())) {
            this.updateInfo();
        }
        this.infoUpdater = setInterval(() => {
            if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
            this.updateInfo();
        }, 2000);

        // Init four-tier GeoIP backend (decoupled from public IP lookup)
        this.geoLookup = {
            get: () => null
        };
        this.geoProvider = "loading";

        const path = require("path");
        const electron = require("electron");
        const { GeoIPManager } = require(path.join(__dirname, "classes", "geoip.class.js"));
        const logFn = (level, msg) => electron.ipcRenderer.send("log", level, msg);
        const applyGeoResult = res => {
            if (!res || !res.lookup) return;
            this.geoLookup = res.lookup;
            this.geoProvider = res.provider || "none";
            if (this.geoProvider === "none") {
                logFn("note", "NetStat: GeoIP running in fallback mode (no database)");
            } else {
                logFn("info", `NetStat: GeoIP ready (provider: ${this.geoProvider})`);
            }
            if (this.ipinfo && this.ipinfo.ip) {
                const loc = this.geoLookup.get(this.ipinfo.ip);
                this.ipinfo.geo = (loc && loc.location) ? loc.location : null;
            }
        };

        this.geoipManager = new GeoIPManager({
            cacheDir: path.join(require("@electron/remote").app.getPath("userData"), "geoIPcache"),
            settings: window.settings || {},
            logger: logFn
        });
        this.geoipManager.init(applyGeoResult).then(applyGeoResult).catch(() => {
            applyGeoResult({ lookup: { get: () => null }, provider: "none", dbPath: null });
        });
    }
    setPaused(paused) {
        if (!paused) {
            this.updateInfo();
        }
    }
    updateInfo() {
        window.si.networkInterfaces().then(async data => {
            let offline = false;

            if (!Array.isArray(data) || data.length === 0) {
                this.iface = null;
                this.offline = true;
                document.getElementById("mod_netstat_iname").innerText = "Interface: (offline)";
                document.querySelector("#mod_netstat_innercontainer > div:first-child > h2").innerHTML = "OFFLINE";
                document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2").innerHTML = "--.--.--.--";
                document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2").innerHTML = "--ms";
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
                        // No external connection!
                        this.iface = null;
                        document.getElementById("mod_netstat_iname").innerText = "Interface: (offline)";

                        this.offline = true;
                        document.querySelector("#mod_netstat_innercontainer > div:first-child > h2").innerHTML = "OFFLINE";
                        document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2").innerHTML = "--.--.--.--";
                        document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2").innerHTML = "--ms";
                        return;
                    }
                }
            }

            if (net.ip4 !== this.internalIPv4) this.runsBeforeGeoIPUpdate = 0;

            this.iface = net.iface;
            this.internalIPv4 = net.ip4;
            document.getElementById("mod_netstat_iname").innerText = "Interface: "+net.iface;

            if (net.ip4 === "127.0.0.1") {
                offline = true;
            } else {
                if (this.runsBeforeGeoIPUpdate === 0 && !this._ipFetchInFlight) {
                    this._ipFetchInFlight = true;
                    const ipReqOpts = {
                        host: "myexternalip.com",
                        port: 443,
                        path: "/json",
                        agent: this._httpsAgent
                    };
                    if (useBoundLocal) ipReqOpts.localAddress = net.ip4;
                    const finishIpReq = () => {
                        this._ipFetchInFlight = false;
                    };
                    const ipReq = require("https").get(ipReqOpts, res => {
                        let rawData = "";
                        res.on("data", chunk => {
                            rawData += chunk;
                        });
                        res.on("error", () => {
                            finishIpReq();
                        });
                        res.on("end", () => {
                            try {
                                let data = JSON.parse(rawData);
                                if (typeof data.ip !== "string" || !data.ip) {
                                    throw new Error("Missing IP field");
                                }
                                const loc = this.geoLookup.get(data.ip);
                                this.ipinfo = {
                                    ip: data.ip,
                                    geo: (loc && loc.location) ? loc.location : null
                                };

                                let ip = this.ipinfo.ip;
                                document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2").innerHTML = window._escapeHtml(ip);

                                this.runsBeforeGeoIPUpdate = 10;
                            } catch(e) {
                                this.failedAttempts[e] = (this.failedAttempts[e] || 0) + 1;
                                if (this.failedAttempts[e] <= 2) {
                                    console.warn(e);
                                    console.info(rawData.toString());
                                    let electron = require("electron");
                                    electron.ipcRenderer.send("log", "note", "NetStat: Error parsing data from myexternalip.com");
                                    electron.ipcRenderer.send("log", "debug", `Error: ${e}`);
                                }
                            } finally {
                                finishIpReq();
                            }
                        });
                    });
                    ipReq.setTimeout(10000, () => {
                        ipReq.destroy();
                        finishIpReq();
                    });
                    ipReq.on("error", () => {
                        finishIpReq();
                    });
                    this.lastconn = ipReq;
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
                    document.querySelector("#mod_netstat_innercontainer > div:first-child > h2").innerHTML = "OFFLINE";
                    document.querySelector("#mod_netstat_innercontainer > div:nth-child(2) > h2").innerHTML = "--.--.--.--";
                    document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2").innerHTML = "--ms";
                } else {
                    document.querySelector("#mod_netstat_innercontainer > div:first-child > h2").innerHTML = "ONLINE";
                    document.querySelector("#mod_netstat_innercontainer > div:nth-child(3) > h2").innerHTML = Math.round(p)+"ms";
                }
            }
        });
    }
    ping(target, port, local) {
        return new Promise((resolve, reject) => {
            let s = new require("net").Socket();
            let start = process.hrtime();
            const connOpts = {
                port,
                host: target,
                family: 4
            };
            if (local) connOpts.localAddress = local;

            s.connect(connOpts, () => {
                let time_arr = process.hrtime(start);
                let time = (time_arr[0] * 1e9 + time_arr[1]) / 1e6;
                resolve(time);
                s.destroy();
            });
            s.on('error', e => {
                s.destroy();
                reject(e);
            });
            s.setTimeout(1900, function() {
                s.destroy();
                reject(new Error("Socket timeout"));
            });
        });
    }
}

module.exports = {
    Netstat
};
