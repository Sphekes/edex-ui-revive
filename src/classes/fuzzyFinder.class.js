class FuzzyFinder {
    constructor() {
        if (document.getElementById("fuzzyFinder") || document.getElementById("settingsEditor")) {
            return false;
        }

        const kbLock = window.keyboard ? window.keyboard.detach() : null;

        this.disp = new Modal({
            type: "custom",
            title: "Fuzzy cwd file search",
            html: `<input type="search" id="fuzzyFinder" placeholder="Search file in cwd..." />
                <ul id="fuzzyFinder-results">
                    <li class="fuzzyFinderMatchSelected"></li>
                    <li></li>
                    <li></li>
                    <li></li>
                    <li></li>
                </ul>`,
            buttons: [
                {
                    label: "Select",
                    onClick: () => this.submit()
                }
            ]
        }, () => {
            delete window.activeFuzzyFinder;
            if (window.keyboard) window.keyboard.attach(kbLock);
            if (typeof window._restoreInputAfterModalClose === "function") {
                window._restoreInputAfterModalClose();
            } else if ((!window.keyboard || window.keyboard.linkedToTerm) && window.term && window.term[window.currentTerm]) {
                window.term[window.currentTerm].term.focus();
            }
        });

        this.input = document.getElementById("fuzzyFinder");
        this.results = document.getElementById("fuzzyFinder-results");

        this.input.addEventListener("input", e => {
            if ((e.inputType && e.inputType.startsWith("delete")) || (e.detail && e.detail.startsWith("delete"))) {
                this.input.value = "";
                this.search("");
            } else {
                this.search(this.input.value);
            }
        });
        this.input.addEventListener("change", e => {
            if (e.detail === "enter") {
                this.submit();
            }
        });
        this.input.addEventListener("keydown", e => {
            let selectedEl, selected, next, nextEl;
            switch (e.key) {
                case "Enter":
                    this.submit();
                    e.preventDefault();
                    break;
                case "ArrowDown":
                    selectedEl = document.querySelector("li.fuzzyFinderMatchSelected");
                    if (!selectedEl || !selectedEl.id) break;
                    selected = Number(selectedEl.id.substr(17));
                    next = document.getElementById(`fuzzyFinderMatch-${selected + 1}`) ? selected + 1 : 0;
                    nextEl = document.getElementById(`fuzzyFinderMatch-${next}`);
                    if (nextEl) {
                        selectedEl.removeAttribute("class");
                        nextEl.setAttribute("class", "fuzzyFinderMatchSelected");
                    }
                    e.preventDefault();
                    break;
                case "ArrowUp":
                    selectedEl = document.querySelector("li.fuzzyFinderMatchSelected");
                    if (!selectedEl || !selectedEl.id) break;
                    selected = Number(selectedEl.id.substr(17));
                    next = document.getElementById(`fuzzyFinderMatch-${selected - 1}`) ? selected - 1 : 0;
                    nextEl = document.getElementById(`fuzzyFinderMatch-${next}`);
                    if (nextEl) {
                        selectedEl.removeAttribute("class");
                        nextEl.setAttribute("class", "fuzzyFinderMatchSelected");
                    }
                    e.preventDefault();
                    break;
                default:
                    break;
            }
        });

        this.search("");
        this.input.focus();
    }

    search(text) {
        const files = (window.fsDisp && Array.isArray(window.fsDisp.cwd)) ? window.fsDisp.cwd : [];
        const query = String(text || "").toLowerCase();
        let count = 0;
        const results = files.filter(file => {
            if (count >= 5 || file.type === "showDisks" || file.type === "up") {
                return false;
            }
            if (String(file.name || "").toLowerCase().includes(query)) {
                count++;
                return true;
            }
            return false;
        });

        results.sort((a, b) => {
            const aStarts = String(a.name || "").toLowerCase().startsWith(query);
            const bStarts = String(b.name || "").toLowerCase().startsWith(query);
            if (aStarts && !bStarts) return -1;
            if (!aStarts && bStarts) return 1;
            return 0;
        });

        this.results.innerHTML = "";
        if (results.length === 0) {
            const emptyLi = document.createElement("li");
            emptyLi.className = "fuzzyFinderMatchSelected";
            emptyLi.textContent = "No results";
            this.results.appendChild(emptyLi);
            for (let i = 1; i < 5; i++) {
                this.results.appendChild(document.createElement("li"));
            }
            return;
        }

        results.forEach((file, idx) => {
            const li = document.createElement("li");
            li.id = `fuzzyFinderMatch-${idx}`;
            if (idx === 0) li.className = "fuzzyFinderMatchSelected";
            li.textContent = String(file.name || "");
            li.dataset.filePath = String(file.path || "");
            li.addEventListener("click", () => {
                const prev = this.results.querySelector("li.fuzzyFinderMatchSelected");
                if (prev) prev.removeAttribute("class");
                li.className = "fuzzyFinderMatchSelected";
            });
            this.results.appendChild(li);
        });

        for (let i = results.length; i < 5; i++) {
            this.results.appendChild(document.createElement("li"));
        }
    }

    submit() {
        const selectedEl = this.results.querySelector("li.fuzzyFinderMatchSelected");
        const filePath = selectedEl ? selectedEl.dataset.filePath : "";
        if (!filePath) {
            this.disp.close();
            return;
        }

        this.disp.close();
        if (typeof window._hasTerminalControlChars === "function" && window._hasTerminalControlChars(filePath)) {
            const shown = typeof window._visualizeControlChars === "function"
                ? window._visualizeControlChars(filePath)
                : filePath;
            const esc = typeof window._escapeHtml === "function" ? window._escapeHtml : s => String(s || "");
            new Modal({
                type: "warning",
                title: "Blocked Unsafe Path Input",
                message: `The selected path contains hidden control character(s) and was not sent to the terminal:<br/><code>${esc(shown)}</code>`
            });
            return;
        }

        const term = window.term && window.term[window.currentTerm];
        const quoted = window._escapeShellArg(filePath);
        if (term && typeof term.pasteText === "function") {
            term.pasteText(quoted);
        } else if (term) {
            term.write(quoted);
        }
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        FuzzyFinder
    };
}
