function _formatPrettyBytes(num) {
    if (!Number.isFinite(num)) return "0 B";
    const neg = num < 0;
    const abs = Math.abs(num);
    if (abs < 1) return (neg ? "-" : "") + abs + " B";
    const units = ["B", "kB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
    const exp = Math.min(Math.floor(Math.log10(abs) / 3), units.length - 1);
    const val = Number((abs / Math.pow(1000, exp)).toPrecision(3));
    return `${neg ? "-" : ""}${val} ${units[exp]}`;
}

class Conninfo {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        // Create DOM
        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_conninfo">
            <div id="mod_conninfo_innercontainer">
                <h1>NETWORK TRAFFIC<i>UP / DOWN, MB/S</i></h1>
                <h2>TOTAL<i>0B OUT, 0B IN</i></h2>
                <canvas id="mod_conninfo_canvas_top"></canvas>
                <canvas id="mod_conninfo_canvas_bottom"></canvas>
                <h3>OFFLINE</h3>
            </div>
        </div>`;

        this.current = document.querySelector("#mod_conninfo_innercontainer > h1 > i");
        this.total = document.querySelector("#mod_conninfo_innercontainer > h2 > i");
        this._pb = _formatPrettyBytes;

        // Init Smoothie
        const libs = window.__edexLibs || {};
        const TimeSeries = libs.TimeSeries || window.TimeSeries;
        const SmoothieChart = libs.SmoothieChart || window.SmoothieChart;

        // Set chart options
        const chartOptions = [{
            limitFPS: 40,
            responsive: true,
            millisPerPixel: 70,
            interpolation: "linear",
            grid: {
                millisPerLine: 5000,
                fillStyle: "transparent",
                strokeStyle: `rgba(${window.theme.r},${window.theme.g},${window.theme.b},0.4)`,
                verticalSections: 3,
                borderVisible: false
            },
            labels: {
                fontSize: 10,
                fillStyle: `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                precision: 2
            }
        }];
        chartOptions.push(Object.assign({}, chartOptions[0]));
        chartOptions[0].minValue = 0;
        chartOptions[1].maxValue = 0;

        // Create chart
        this.series = [new TimeSeries(), new TimeSeries()];
        this.charts = [new SmoothieChart(chartOptions[0]), new SmoothieChart(chartOptions[1])];

        this.charts[0].addTimeSeries(this.series[0], { lineWidth: 1.7, strokeStyle: `rgb(${window.theme.r},${window.theme.g},${window.theme.b})` });
        this.charts[1].addTimeSeries(this.series[1], { lineWidth: 1.7, strokeStyle: `rgb(${window.theme.r},${window.theme.g},${window.theme.b})` });

        this.charts[0].streamTo(document.getElementById("mod_conninfo_canvas_top"), 1000);
        this.charts[1].streamTo(document.getElementById("mod_conninfo_canvas_bottom"), 1000);
        if (window.isBackgroundPaused && window.isBackgroundPaused()) {
            this.charts.forEach(chart => chart.stop());
        }

        // Init updater
        if (!(window.isBackgroundPaused && window.isBackgroundPaused())) {
            this.updateInfo();
        }
        this.infoUpdater = setInterval(() => {
            if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
            this.updateInfo();
        }, 1000);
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
        if (!isPaused) {
            this.updateInfo();
        }
    }
    updateInfo() {
        const time = new Date().getTime();

        if (window.mods.netstat.offline || window.mods.netstat.iface === null) {
            this.series[0].append(time, 0);
            this.series[1].append(time, 0);
            document.querySelector("div#mod_conninfo").setAttribute("class", "offline");
            return;
        }
        document.querySelector("div#mod_conninfo").setAttribute("class", "");
        window.si.networkStats(window.mods.netstat.iface).then(data => {
            if (!Array.isArray(data) || !data[0]) return;
            const max0 = this.series[0].maxValue;
            const max1 = -this.series[1].minValue;
            if (max0 > max1) {
                this.series[1].minValue = -max0;
            } else if (max1 > max0) {
                this.series[0].maxValue = max1;
            }

            this.series[0].append(time, data[0].tx_sec / 125000);
            this.series[1].append(time, -data[0].rx_sec / 125000);

            this.total.innerText = `${this._pb(data[0].tx_bytes)} OUT, ${this._pb(data[0].rx_bytes)} IN`.toUpperCase();
            this.current.innerText = "UP " + parseFloat(data[0].tx_sec / 125000).toFixed(2) + " DOWN " + parseFloat(data[0].rx_sec / 125000).toFixed(2);
        }).catch(() => {});
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        Conninfo
    };
}
