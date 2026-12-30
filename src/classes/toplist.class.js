class Toplist {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        // Create DOM
        this.parent = document.getElementById(parentId);
        this._element = document.createElement("div");
        this._element.setAttribute("id", "mod_toplist");
        this._element.innerHTML = `<h1>TOP PROCESSES<i>PID | NAME | CPU | MEM</i></h1><br>
        <table id="mod_toplist_table"></table>`;
        this._element.addEventListener("click", () => this.processList());

        this.parent.append(this._element);

        this.currentlyUpdating = false;

        if (!(window.isBackgroundPaused && window.isBackgroundPaused())) {
            this.updateList();
        }
        this.listUpdater = setInterval(() => {
            if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
            this.updateList();
        }, 2000);
    }
    setPaused(paused) {
        if (!paused) {
            this.updateList();
        }
    }
    updateList() {
        if (this.currentlyUpdating) return;

        this.currentlyUpdating = true;
        window.si.processes().then(data => {
            if (!data || !Array.isArray(data.list)) return;
            if (window.settings.excludeThreadsFromToplist === true) {
                data.list = data.list.sort((a, b) => a.pid - b.pid).filter((e, index, a) => {
                    const i = a.findIndex(x => x.name === e.name);
                    if (i !== -1 && i !== index) {
                        a[i].cpu = a[i].cpu + e.cpu;
                        a[i].mem = a[i].mem + e.mem;
                        return false;
                    }
                    return true;
                });
            }

            const list = data.list.sort((a, b) => ((b.cpu - a.cpu) * 100 + b.mem - a.mem)).splice(0, 5);
            const table = document.getElementById("mod_toplist_table");
            if (!table) return;

            table.querySelectorAll("tr").forEach(el => el.remove());
            list.forEach(proc => {
                const tr = document.createElement("tr");

                const tdPid = document.createElement("td");
                tdPid.textContent = String(proc.pid);

                const tdName = document.createElement("td");
                const strong = document.createElement("strong");
                strong.textContent = String(proc.name || "");
                tdName.appendChild(strong);

                const tdCpu = document.createElement("td");
                tdCpu.textContent = `${Math.round(proc.cpu * 10) / 10}%`;

                const tdMem = document.createElement("td");
                tdMem.textContent = `${Math.round(proc.mem * 10) / 10}%`;

                tr.append(tdPid, tdName, tdCpu, tdMem);
                table.append(tr);
            });
        }).catch(() => {}).finally(() => {
            this.currentlyUpdating = false;
        });
    }

    processList() {
        let sortKey;
        let ascending = false;
        let removed = false;
        let currentlyUpdating = false;
        let updateInterval = null;

        function setSortKey(fieldName) {
            if (sortKey === fieldName) {
                if (ascending) {
                    sortKey = undefined;
                    ascending = false;
                } else {
                    ascending = true;
                }
            } else {
                sortKey = fieldName;
                ascending = false;
            }
        }

        function formatRuntime(ms) {
            if (!Number.isFinite(ms) || ms < 0) return "00:00:00:00";
            const msInDay = 24 * 60 * 60 * 1000;
            const days = Math.floor(ms / msInDay);
            let remainingMS = ms % msInDay;

            const msInHour = 60 * 60 * 1000;
            const hours = Math.floor(remainingMS / msInHour);
            remainingMS = ms % msInHour;

            const msInMin = 60 * 1000;
            const minutes = Math.floor(remainingMS / msInMin);
            remainingMS = ms % msInMin;

            const seconds = Math.floor(remainingMS / 1000);

            return `${days < 10 ? "0" : ""}${days}:${hours < 10 ? "0" : ""}${hours}:${minutes < 10 ? "0" : ""}${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
        }

        function makeCell(cls, text) {
            const td = document.createElement("td");
            td.className = cls;
            td.textContent = text;
            return td;
        }

        function updateProcessList() {
            if (window.isBackgroundPaused && window.isBackgroundPaused()) return;
            if (removed || currentlyUpdating) return;
            currentlyUpdating = true;
            window.si.processes().then(data => {
                if (!data || !Array.isArray(data.list)) return;
                if (window.settings.excludeThreadsFromToplist === true) {
                    data.list = data.list.sort((a, b) => a.pid - b.pid).filter((e, index, a) => {
                        const i = a.findIndex(x => x.name === e.name);
                        if (i !== -1 && i !== index) {
                            a[i].cpu = a[i].cpu + e.cpu;
                            a[i].mem = a[i].mem + e.mem;
                            return false;
                        }
                        return true;
                    });
                }

                data.list.forEach(proc => {
                    proc.runtime = Date.now() - Date.parse(proc.started);
                });

                const list = data.list.sort((a, b) => {
                    switch (sortKey) {
                        case "PID":
                            return ascending ? a.pid - b.pid : b.pid - a.pid;
                        case "Name":
                            if (ascending) return a.name > b.name ? -1 : (a.name < b.name ? 1 : 0);
                            return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
                        case "User":
                            if (ascending) return a.user > b.user ? -1 : (a.user < b.user ? 1 : 0);
                            return a.user < b.user ? -1 : (a.user > b.user ? 1 : 0);
                        case "CPU":
                            return ascending ? a.cpu - b.cpu : b.cpu - a.cpu;
                        case "Memory":
                            return ascending ? a.mem - b.mem : b.mem - a.mem;
                        case "State":
                            return a.state < b.state ? -1 : (a.state > b.state ? 1 : 0);
                        case "Started":
                            return ascending ? Date.parse(a.started) - Date.parse(b.started) : Date.parse(b.started) - Date.parse(a.started);
                        case "Runtime":
                            return ascending ? a.runtime - b.runtime : b.runtime - a.runtime;
                        default:
                            return ((b.cpu - a.cpu) * 100 + b.mem - a.mem);
                    }
                });

                if (removed) {
                    if (updateInterval) clearInterval(updateInterval);
                    return;
                }
                const tbody = document.getElementById("processList");
                if (!tbody) return;

                tbody.querySelectorAll("tr").forEach(el => el.remove());

                list.forEach(proc => {
                    const tr = document.createElement("tr");
                    tr.append(
                        makeCell("pid", String(proc.pid)),
                        makeCell("name", String(proc.name || "")),
                        makeCell("user", String(proc.user || "")),
                        makeCell("cpu", `${Math.round(proc.cpu * 10) / 10}%`),
                        makeCell("mem", `${Math.round(proc.mem * 10) / 10}%`),
                        makeCell("state", String(proc.state || "")),
                        makeCell("started", String(proc.started || "")),
                        makeCell("runtime", formatRuntime(proc.runtime))
                    );
                    tbody.append(tr);
                });
            }).catch(() => {}).finally(() => {
                currentlyUpdating = false;
            });
        }

        const kbLock = window.keyboard ? window.keyboard.detach() : null;
        new Modal(
            {
                type: "custom",
                title: "Active Processes",
                html: `<table id="processContainer">
                    <thead>
                        <tr>
                            <td class="pid header">PID</td>
                            <td class="name header">Name</td>
                            <td class="user header">User</td>
                            <td class="cpu header">CPU</td>
                            <td class="mem header">Memory</td>
                            <td class="state header">State</td>
                            <td class="started header">Started</td>
                            <td class="runtime header">Runtime</td>
                        </tr>
                    </thead>
                    <tbody id="processList">
                    </tbody>
                </table>`
            },
            () => {
                removed = true;
                if (updateInterval) {
                    clearInterval(updateInterval);
                    updateInterval = null;
                }
                if (window.keyboard) window.keyboard.attach(kbLock);
                if (typeof window._restoreInputAfterModalClose === "function") {
                    window._restoreInputAfterModalClose();
                } else if ((!window.keyboard || window.keyboard.linkedToTerm) && window.term && window.term[window.currentTerm]) {
                    window.term[window.currentTerm].term.focus();
                }
            }
        );

        const headers = document.getElementsByClassName("header");
        for (const header of headers) {
            const title = header.textContent;
            header.addEventListener("click", () => {
                for (const h of headers) {
                    h.textContent = h.textContent.replace("\u25B2", "").replace("\u25BC", "");
                }
                setSortKey(title);
                if (sortKey) {
                    header.textContent = `${title}${ascending ? "\u25B2" : "\u25BC"}`;
                }
            });
        }

        updateProcessList();
        updateInterval = setInterval(updateProcessList, 1000);
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        Toplist
    };
}
