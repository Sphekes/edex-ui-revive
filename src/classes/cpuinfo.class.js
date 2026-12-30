class Cpuinfo {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        this._platform = (window.edexBootstrap && window.edexBootstrap.platform)
            || (typeof process !== "undefined" && process.platform)
            || "linux";

        // Create initial DOM
        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_cpuinfo">
        </div>`;
        this.container = document.getElementById("mod_cpuinfo");

        // Init Smoothie
        const libs = window.__edexLibs || {};
        const TimeSeries = libs.TimeSeries || window.TimeSeries;
        const SmoothieChart = libs.SmoothieChart || window.SmoothieChart;

        this.series = [];
        this.charts = [];
        window.si.cpu().then(data => {
            const divide = Math.floor(data.cores / 2);
            this.divide = divide;

            let cpuName = String(data.manufacturer || "") + String(data.brand || "");
            cpuName = cpuName.substr(0, 30);
            const safeCpuName = window._escapeHtml ? window._escapeHtml(cpuName) : cpuName;
            const isWin = this._platform === "win32";

            const innercontainer = document.createElement("div");
            innercontainer.setAttribute("id", "mod_cpuinfo_innercontainer");
            innercontainer.innerHTML = `<h1>CPU USAGE<i>${safeCpuName}</i></h1>
                <div>
                    <h1># <em>1</em> - <em>${divide}</em><br>
                    <i id="mod_cpuinfo_usagecounter0">Avg. --%</i></h1>
                    <canvas id="mod_cpuinfo_canvas_0" height="60"></canvas>
                </div>
                <div>
                    <h1># <em>${divide + 1}</em> - <em>${data.cores}</em><br>
                    <i id="mod_cpuinfo_usagecounter1">Avg. --%</i></h1>
                    <canvas id="mod_cpuinfo_canvas_1" height="60"></canvas>
                </div>
                <div>
                    <div>
                        <h1>${isWin ? "CORES" : "TEMP"}<br>
                        <i id="mod_cpuinfo_temp">${isWin ? data.cores : "--°C"}</i></h1>
                    </div>
                    <div>
                        <h1>SPD<br>
                        <i id="mod_cpuinfo_speed_min">--GHz</i></h1>
                    </div>
                    <div>
                        <h1>MAX<br>
                        <i id="mod_cpuinfo_speed_max">--GHz</i></h1>
                    </div>
                    <div>
                        <h1>TASKS<br>
                        <i id="mod_cpuinfo_tasks">---</i></h1>
                    </div>
                </div>`;
            this.container.append(innercontainer);

            for (let i = 0; i < 2; i++) {
                this.charts.push(new SmoothieChart({
                    limitFPS: 30,
                    responsive: true,
                    millisPerPixel: 50,
                    grid: {
                        fillStyle: "transparent",
                        strokeStyle: "transparent",
                        verticalSections: 0,
                        borderVisible: false
                    },
                    labels: {
                        disabled: true
                    },
                    yRangeFunction: () => ({ min: 0, max: 100 })
                }));
            }

            for (let i = 0; i < data.cores; i++) {
                this.series.push(new TimeSeries());

                const serie = this.series[i];
                const options = {
                    lineWidth: 1.7,
                    strokeStyle: `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`
                };

                if (i < divide) {
                    this.charts[0].addTimeSeries(serie, options);
                } else {
                    this.charts[1].addTimeSeries(serie, options);
                }
            }

            for (let i = 0; i < 2; i++) {
                this.charts[i].streamTo(document.getElementById(`mod_cpuinfo_canvas_${i}`), 500);
            }
            if (window.isBackgroundPaused && window.isBackgroundPaused()) {
                this.charts.forEach(chart => chart.stop());
            }

            // Init updater
            this.updatingCPUload = false;
            this.updatingCPUspeed = false;
            this.updatingCPUtasks = false;
            if (!(window.isBackgroundPaused && window.isBackgroundPaused())) {
                this.updateCPUload();
                if (!isWin) this.updateCPUtemp();
                this.updateCPUspeed();
                this.updateCPUtasks();
            }
            this.loadUpdater = setInterval(() => {
                if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
                this.updateCPUload();
            }, 500);
            if (!isWin) {
                this.tempUpdater = setInterval(() => {
                    if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
                    this.updateCPUtemp();
                }, 2000);
            }
            this.speedUpdater = setInterval(() => {
                if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
                this.updateCPUspeed();
            }, 1000);
            this.tasksUpdater = setInterval(() => {
                if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
                this.updateCPUtasks();
            }, 5000);
        }).catch(() => {});
    }
    setPaused(paused) {
        const isPaused = Boolean(paused);
        this.charts.forEach(chart => {
            if (!chart) return;
            if (isPaused) {
                chart.stop();
            } else if (chart.canvas) {
                chart.start();
            }
        });
        if (!isPaused && this.charts.length > 0) {
            this.updateCPUload();
            this.updateCPUspeed();
            this.updateCPUtasks();
            if (this._platform !== "win32") this.updateCPUtemp();
        }
    }
    updateCPUload() {
        if (this.updatingCPUload) return;
        this.updatingCPUload = true;
        window.si.currentLoad().then(data => {
            const average = [[], []];

            if (!data || !data.cpus) return;

            data.cpus.forEach((e, i) => {
                if (this.series[i]) {
                    this.series[i].append(new Date().getTime(), e.load);
                }

                if (i < this.divide) {
                    average[0].push(e.load);
                } else {
                    average[1].push(e.load);
                }
            });
            average.forEach((stats, i) => {
                if (stats.length === 0) return;
                const avg = Math.round(stats.reduce((a, b) => a + b, 0) / stats.length);
                try {
                    document.getElementById(`mod_cpuinfo_usagecounter${i}`).innerText = `Avg. ${avg}%`;
                } catch {}
            });
        }).catch(() => {}).finally(() => {
            this.updatingCPUload = false;
        });
    }
    updateCPUtemp() {
        window.si.cpuTemperature().then(data => {
            try {
                document.getElementById("mod_cpuinfo_temp").innerText = `${data.max}°C`;
            } catch {}
        }).catch(() => {});
    }
    updateCPUspeed() {
        if (this.updatingCPUspeed) return;
        this.updatingCPUspeed = true;
        window.si.cpu().then(data => {
            try {
                document.getElementById("mod_cpuinfo_speed_min").innerText = `${data.speed}GHz`;
                document.getElementById("mod_cpuinfo_speed_max").innerText = `${data.speedMax}GHz`;
            } catch {}
        }).catch(() => {}).finally(() => {
            this.updatingCPUspeed = false;
        });
    }
    updateCPUtasks() {
        if (this.updatingCPUtasks) return;
        this.updatingCPUtasks = true;
        window.si.processes().then(data => {
            try {
                document.getElementById("mod_cpuinfo_tasks").innerText = `${data.all}`;
            } catch {}
        }).catch(() => {}).finally(() => {
            this.updatingCPUtasks = false;
        });
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        Cpuinfo
    };
}
