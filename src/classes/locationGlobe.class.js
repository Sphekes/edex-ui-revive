class LocationGlobe {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        this.ENCOM = (window.__edexLibs && window.__edexLibs.ENCOM) || window.ENCOM;
        this._geodataPromise = window.edex.assets.getGlobeGrid();

        // Create DOM
        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_globe">
            <div id="mod_globe_innercontainer">
                <h1>WORLD VIEW<i>GLOBAL NETWORK MAP</i></h1>
                <h2>ENDPOINT LAT/LON<i class="mod_globe_headerInfo">0.0000, 0.0000</i></h2>
                <div id="mod_globe_canvas_placeholder"></div>
                <h3>OFFLINE</h3>
            </div>
        </div>`;

        this.lastgeo = {};
        this.conns = [];
        this._paused = Boolean(window.isBackgroundPaused && window.isBackgroundPaused());
        this._rafId = null;
        this._frameTimer = null;
        this._globeReady = false;
        this._updatersReady = false;
        this._updatingConns = false;

        setTimeout(() => {
            this._geodataPromise.then(geodata => {
                this._geodata = geodata;
                const container = document.getElementById("mod_globe_innercontainer");
                const placeholder = document.getElementById("mod_globe_canvas_placeholder");
                if (!container || !placeholder || !this.ENCOM) return;

                // Create Globe
                this.globe = new this.ENCOM.Globe(placeholder.offsetWidth, placeholder.offsetHeight, {
                    font: window.theme.cssvars.font_main,
                    data: [],
                    tiles: this._geodata.tiles,
                    baseColor: window.theme.globe.base || `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                    markerColor: window.theme.globe.marker || `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                    pinColor: window.theme.globe.pin || `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                    satelliteColor: window.theme.globe.satellite || `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                    scale: 1.1,
                    viewAngle: 0.630,
                    dayLength: 1000 * 45,
                    introLinesDuration: 2000,
                    introLinesColor: window.theme.globe.marker || `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                    maxPins: 300,
                    maxMarkers: 100
                });

                // Place Globe
                placeholder.remove();
                container.append(this.globe.domElement);

                // Init animations
                this._animate = () => {
                    if (this._paused || !window.mods || !window.mods.globe || !window.mods.globe.globe) {
                        return;
                    }
                    window.mods.globe.globe.tick();
                    this._frameTimer = setTimeout(() => {
                        this._frameTimer = null;
                        if (this._paused) return;
                        try {
                            this._rafId = requestAnimationFrame(() => {
                                this._rafId = null;
                                if (this._paused) return;
                                this._animate();
                            });
                        } catch (e) {
                            console.warn(e);
                        }
                    }, 1000 / 30);
                };
                this.globe.init(window.theme.colors.light_black, () => {
                    this._globeReady = true;
                    if (!this._paused) this._animate();
                    window.audioManager.scan.play();
                });

                // Resize handler
                this.resizeHandler = () => {
                    const canvas = document.querySelector("div#mod_globe canvas");
                    if (!canvas || !window.mods || !window.mods.globe || !window.mods.globe.globe) return;
                    window.mods.globe.globe.camera.aspect = canvas.offsetWidth / canvas.offsetHeight;
                    window.mods.globe.globe.camera.updateProjectionMatrix();
                    window.mods.globe.globe.renderer.setSize(canvas.offsetWidth, canvas.offsetHeight);
                };
                window.addEventListener("resize", this.resizeHandler);

                // Connections
                this.conns = [];
                this.addConnWithGeo = (ip, geo) => {
                    if (!this.globe || !geo || typeof geo.latitude !== "number" || typeof geo.longitude !== "number") return;
                    if (this.conns.some(c => c.ip === ip)) return;
                    const lat = Number(geo.latitude);
                    const lon = Number(geo.longitude);
                    this.conns.push({
                        ip,
                        pin: this.globe.addPin(lat, lon, "", 1.2)
                    });
                };
                this.addConn = ip => {
                    window.edex.net.geoipLookup(ip).then(geo => {
                        this.addConnWithGeo(ip, geo);
                    }).catch(() => {});
                };
                this.removeConn = ip => {
                    const index = this.conns.findIndex(x => x.ip === ip);
                    if (index === -1) return;
                    if (this.conns[index].pin) this.conns[index].pin.remove();
                    this.conns.splice(index, 1);
                };

                // Add random satellites
                const constellation = [];
                for (let i = 0; i < 2; i++) {
                    for (let j = 0; j < 3; j++) {
                        constellation.push({
                            lat: 50 * i - 30 + 15 * Math.random(),
                            lon: 120 * j - 120 + 30 * i,
                            altitude: Math.random() * (1.7 - 1.3) + 1.3
                        });
                    }
                }

                this.globe.addConstellation(constellation);
            }).catch(err => {
                console.warn("LocationGlobe initialization failed:", err);
            });
        }, 2000);

        // Init updaters when intro animation is done
        setTimeout(() => {
            this._updatersReady = true;
            if (!(window.isBackgroundPaused && window.isBackgroundPaused())) {
                this.updateLoc();
                this.updateConns();
            }
            this.locUpdater = setInterval(() => {
                if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
                this.updateLoc();
            }, 1000);

            this.connsUpdater = setInterval(() => {
                if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
                this.updateConns();
            }, 3000);
        }, 4000);
    }

    setPaused(paused) {
        this._paused = Boolean(paused);
        if (this._paused) {
            if (this._frameTimer) {
                clearTimeout(this._frameTimer);
                this._frameTimer = null;
            }
            if (this._rafId) {
                cancelAnimationFrame(this._rafId);
                this._rafId = null;
            }
        } else {
            if (this._globeReady && !this._frameTimer && !this._rafId) {
                this._animate();
            }
            if (this._updatersReady) {
                this.updateLoc();
                this.updateConns();
            }
        }
    }

    addRandomConnectedMarkers() {
        const randomLat = this.getRandomInRange(40, 90, 3);
        const randomLong = this.getRandomInRange(-180, 0, 3);
        this.globe.addMarker(randomLat, randomLong, "");
        this.globe.addMarker(randomLat - 20, randomLong + 150, "", true);
    }
    addTemporaryConnectedMarker(ip) {
        if (!this.globe) return;
        window.edex.net.geoipLookup(ip).then(geo => {
            if (!this.globe || !geo || typeof geo.latitude !== "number" || typeof geo.longitude !== "number") return;
            const lat = Number(geo.latitude);
            const lon = Number(geo.longitude);

            this.conns.push({
                ip,
                pin: this.globe.addPin(lat, lon, "", 1.2)
            });
            const mark = this.globe.addMarker(lat, lon, "", true);
            setTimeout(() => {
                mark.remove();
            }, 3000);
        }).catch(() => {});
    }
    removeMarkers() {
        if (!this.globe) return;
        this.globe.markers.forEach(marker => { marker.remove(); });
        this.globe.markers = [];
    }
    removePins() {
        if (!this.globe) return;
        this.globe.pins.forEach(pin => {
            pin.remove();
        });
        this.globe.pins = [];
    }
    getRandomInRange(from, to, fixed) {
        return (Math.random() * (to - from) + from).toFixed(fixed) * 1;
    }
    updateLoc() {
        if (window.mods.netstat.offline) {
            document.querySelector("div#mod_globe").setAttribute("class", "offline");
            document.querySelector("i.mod_globe_headerInfo").innerText = "(OFFLINE)";

            this.removePins();
            this.removeMarkers();
            this.conns = [];
            this.lastgeo = {
                latitude: 0,
                longitude: 0
            };
        } else {
            this.updateConOnlineConnection().then(() => {
                document.querySelector("div#mod_globe").setAttribute("class", "");
            }).catch(() => {
                document.querySelector("i.mod_globe_headerInfo").innerText = "UNKNOWN";
            });
        }
    }
    async updateConOnlineConnection() {
        if (!this.globe || !window.mods.netstat.ipinfo || !window.mods.netstat.ipinfo.geo) {
            throw new Error("GeoIP location unavailable");
        }
        const newgeo = Object.assign({}, window.mods.netstat.ipinfo.geo);
        if (typeof newgeo.latitude !== "number" || typeof newgeo.longitude !== "number") {
            throw new Error("GeoIP coordinates unavailable");
        }
        newgeo.latitude = Math.round(newgeo.latitude * 10000) / 10000;
        newgeo.longitude = Math.round(newgeo.longitude * 10000) / 10000;

        if (newgeo.latitude !== this.lastgeo.latitude || newgeo.longitude !== this.lastgeo.longitude) {
            document.querySelector("i.mod_globe_headerInfo").innerText = `${newgeo.latitude}, ${newgeo.longitude}`;
            this.removePins();
            this.removeMarkers();
            this.conns = [];

            this._locPin = this.globe.addPin(newgeo.latitude, newgeo.longitude, "", 1.2);
            this._locMarker = this.globe.addMarker(newgeo.latitude, newgeo.longitude, "", false, 1.2);
        }

        this.lastgeo = newgeo;
        document.querySelector("div#mod_globe").setAttribute("class", "");
    }
    updateConns() {
        if (!this.globe || window.mods.netstat.offline || this._updatingConns) return false;
        this._updatingConns = true;
        window.si.networkConnections().then(async conns => {
            if (!Array.isArray(conns) || !this.globe) return;
            const seen = new Set();
            const newconns = [];
            conns.forEach(conn => {
                const ip = conn.peeraddress;
                const state = conn.state;
                if (state === "ESTABLISHED" && ip && ip !== "0.0.0.0" && ip !== "127.0.0.1" && ip !== "::" && !seen.has(ip)) {
                    seen.add(ip);
                    newconns.push(ip);
                }
            });

            const existingSnapshot = this.conns.slice();
            existingSnapshot.forEach(conn => {
                const idx = newconns.indexOf(conn.ip);
                if (idx !== -1) {
                    newconns.splice(idx, 1);
                } else {
                    this.removeConn(conn.ip);
                }
            });

            if (newconns.length > 0) {
                const batch = await window.edex.net.geoipLookupBatch(newconns);
                if (batch && typeof batch === "object") {
                    newconns.forEach(ip => {
                        if (batch[ip]) this.addConnWithGeo(ip, batch[ip]);
                    });
                }
            }
        }).catch(() => {}).finally(() => {
            this._updatingConns = false;
        });
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        LocationGlobe
    };
}
