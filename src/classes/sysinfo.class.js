class Sysinfo {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        const rawPlatform = (window.edexBootstrap && window.edexBootstrap.platform)
            || (typeof process !== "undefined" && process.platform)
            || "linux";

        // See #255
        let osLabel;
        switch (rawPlatform) {
            case "darwin":
                osLabel = "macOS";
                break;
            case "win32":
                osLabel = "win";
                break;
            default:
                osLabel = rawPlatform;
        }
        const safeOsLabel = window._escapeHtml ? window._escapeHtml(String(osLabel)) : String(osLabel);

        // Create DOM
        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_sysinfo">
            <div>
                <h1>1970</h1>
                <h2>JAN 1</h2>
            </div>
            <div>
                <h1>UPTIME</h1>
                <h2>0:0:0</h2>
            </div>
            <div>
                <h1>TYPE</h1>
                <h2>${safeOsLabel}</h2>
            </div>
            <div>
                <h1>POWER</h1>
                <h2>00%</h2>
            </div>
        </div>`;

        this.updateDate();
        if (!(window.isBackgroundPaused && window.isBackgroundPaused())) {
            this.updateUptime();
            this.updateBattery();
        }
        this.uptimeUpdater = setInterval(() => {
            if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
            this.updateUptime();
        }, 60000);
        this.batteryUpdater = setInterval(() => {
            if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
            this.updateBattery();
        }, 3000);
    }
    setPaused(paused) {
        if (!paused) {
            this.updateUptime();
            this.updateBattery();
        }
    }
    updateDate() {
        const time = new Date();
        document.querySelector("#mod_sysinfo > div:first-child > h1").textContent = String(time.getFullYear());

        const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
        const month = months[time.getMonth()] || "JAN";
        document.querySelector("#mod_sysinfo > div:first-child > h2").textContent = `${month} ${time.getDate()}`;

        const timeToNewDay = ((23 - time.getHours()) * 3600000) + ((59 - time.getMinutes()) * 60000);
        setTimeout(() => {
            this.updateDate();
        }, timeToNewDay);
    }
    updateUptime() {
        window.edex.si.uptime().then(rawSeconds => {
            let remaining = Math.max(0, Math.floor(Number(rawSeconds) || 0));
            const days = Math.floor(remaining / 86400);
            remaining -= days * 86400;
            let hours = Math.floor(remaining / 3600);
            remaining -= hours * 3600;
            let minutes = Math.floor(remaining / 60);

            if (hours.toString().length !== 2) hours = "0" + hours;
            if (minutes.toString().length !== 2) minutes = "0" + minutes;

            const el = document.querySelector("#mod_sysinfo > div:nth-child(2) > h2");
            if (el) {
                el.innerHTML = `${days}<span style="opacity:0.5;">d</span>${hours}<span style="opacity:0.5;">:</span>${minutes}`;
            }
        }).catch(() => {});
    }
    updateBattery() {
        window.si.battery().then(bat => {
            const indicator = document.querySelector("#mod_sysinfo > div:last-child > h2");
            if (!indicator || !bat) return;
            if (bat.hasBattery) {
                if (bat.isCharging) {
                    indicator.textContent = "CHARGE";
                } else if (bat.acConnected) {
                    indicator.textContent = "WIRED";
                } else {
                    indicator.textContent = `${bat.percent}%`;
                }
            } else {
                indicator.textContent = "ON";
            }
        }).catch(() => {});
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        Sysinfo
    };
}
