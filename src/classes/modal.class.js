window.modals = {};
window._modalStack = [];

function _isModalEditableElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled || el.readOnly) return false;
    if (el.classList && el.classList.contains("xterm-helper-textarea")) return false;
    const tag = String(el.tagName || "").toUpperCase();
    if (tag === "INPUT") {
        const type = String(el.type || (typeof el.getAttribute === "function" ? el.getAttribute("type") : "") || "").toLowerCase();
        return type !== "hidden" && type !== "checkbox" && type !== "radio" && type !== "button" && type !== "submit";
    }
    return tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
}

function _generateModalId() {
    const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-";
    const bytes = new Uint8Array(21);
    crypto.getRandomValues(bytes);
    let id = "";
    for (let i = 0; i < bytes.length; i++) {
        id += alphabet[bytes[i] & 63];
    }
    return id;
}

class Modal {
    constructor(options, onclose) {
        if (!options || !options.type) throw "Missing parameters";

        this.type = options.type;
        this.id = _generateModalId();
        while (typeof window.modals[this.id] !== "undefined") {
            this.id = _generateModalId();
        }
        this.title = options.title || options.type || "Modal window";
        this.message = options.message || "Lorem ipsum dolor sit amet.";
        this.onclose = onclose;
        this.classes = "modal_popup";
        this._closed = false;
        this._lastFocusedEl = null;

        let buttons = [];
        let augs = [];
        let zindex = 0;

        // Reserve a slot in window.modals
        window.modals[this.id] = this;
        window._modalStack = Array.isArray(window._modalStack) ? window._modalStack : [];

        this.restoreFocus = () => {
            if (this._closed) return false;
            const modalElement = document.getElementById("modal_" + this.id);
            if (!modalElement) return false;
            if (
                this._lastFocusedEl &&
                this._lastFocusedEl.isConnected &&
                modalElement.contains(this._lastFocusedEl) &&
                _isModalEditableElement(this._lastFocusedEl)
            ) {
                this._lastFocusedEl.focus();
                return true;
            }
            const fallback = modalElement.querySelector(
                'textarea:not([disabled]):not([readonly]), input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([disabled]):not([readonly]), select:not([disabled]), [contenteditable="true"]'
            );
            if (fallback && typeof fallback.focus === "function") {
                fallback.focus();
                return true;
            }
            return false;
        };

        this.close = () => {
            if (this._closed) return;
            this._closed = true;
            if (Array.isArray(window._modalStack)) {
                const idx = window._modalStack.indexOf(this);
                if (idx >= 0) window._modalStack.splice(idx, 1);
            }
            delete window.modals[this.id];

            const modalElement = document.getElementById("modal_" + this.id);
            if (modalElement) {
                modalElement.dataset.closing = "true";
                modalElement.setAttribute("class", "modal_popup " + this.type + " blink");
                if (window.audioManager && window.audioManager.denied) {
                    window.audioManager.denied.play();
                }
                setTimeout(() => {
                    if (modalElement.parentNode) modalElement.remove();
                }, 100);
            }

            if (typeof this.onclose === "function") {
                this.onclose();
            }
        };

        this.focus = () => {
            if (this._closed) return;
            const modalElement = document.getElementById("modal_" + this.id);
            if (!modalElement) return;
            if (Array.isArray(window._modalStack)) {
                const idx = window._modalStack.indexOf(this);
                if (idx >= 0) window._modalStack.splice(idx, 1);
                window._modalStack.push(this);
            }
            modalElement.setAttribute("class", this.classes + " focus");
            Object.keys(window.modals).forEach(id => {
                if (id === this.id) return;
                if (window.modals[id] && typeof window.modals[id].unfocus === "function") {
                    window.modals[id].unfocus();
                }
            });
        };

        this.unfocus = () => {
            const modalElement = document.getElementById("modal_" + this.id);
            if (!modalElement) return;
            modalElement.setAttribute("class", this.classes);
        };

        switch (this.type) {
            case "error":
                this.classes += " error";
                zindex = 1500;
                buttons.push(
                    { label: "PANIC", onClick: () => this.close() },
                    { label: "RELOAD", onClick: () => window.location.reload() }
                );
                augs.push("tr-clip", "bl-rect", "r-clip");
                break;
            case "warning":
                this.classes += " warning";
                zindex = 1000;
                buttons.push({ label: "OK", onClick: () => this.close() });
                augs.push("bl-clip", "tr-clip", "r-rect", "b-rect");
                break;
            case "custom":
                this.classes += " info custom";
                zindex = 500;
                buttons = Array.isArray(options.buttons) ? options.buttons.slice() : [];
                buttons.push({ label: "Close", onClick: () => this.close() });
                augs.push("tr-clip", "bl-clip");
                break;
            default:
                this.classes += " info";
                zindex = 500;
                buttons.push({ label: "OK", onClick: () => this.close() });
                augs.push("tr-clip", "bl-clip");
                break;
        }

        const element = document.createElement("div");
        element.id = `modal_${this.id}`;
        element.setAttribute("class", this.classes);
        element.setAttribute("style", `z-index:${zindex + Object.keys(window.modals).length};`);
        element.setAttribute("augmented-ui", `${augs.join(" ")} exe`);

        const titleEl = document.createElement("h1");
        if (options.rawTitle === true) {
            titleEl.innerHTML = this.title;
        } else {
            titleEl.innerHTML = this.title;
        }
        element.appendChild(titleEl);

        if (this.type === "custom") {
            const bodyTmp = document.createElement("div");
            bodyTmp.innerHTML = options.html || "";
            while (bodyTmp.firstChild) {
                element.appendChild(bodyTmp.firstChild);
            }
        } else {
            const msgEl = document.createElement("h5");
            msgEl.innerHTML = this.message;
            element.appendChild(msgEl);
        }

        const buttonsRow = document.createElement("div");
        buttons.forEach(b => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.textContent = b.label;
            if (typeof b.onClick === "function") {
                btn.addEventListener("click", () => b.onClick(this));
            }
            buttonsRow.appendChild(btn);
        });
        element.appendChild(buttonsRow);

        element.addEventListener("focusin", e => {
            if (_isModalEditableElement(e && e.target)) {
                this._lastFocusedEl = e.target;
            }
        }, true);
        element.addEventListener("mousedown", () => {
            this.focus();
        });
        element.addEventListener("touchstart", () => {
            this.focus();
        });

        switch (this.type) {
            case "error":
                window.audioManager.error.play();
                break;
            case "warning":
                window.audioManager.alarm.play();
                break;
            default:
                window.audioManager.info.play();
                break;
        }
        window.modals[this.id] = this;
        document.body.appendChild(element);
        this.focus();

        // Allow dragging the modal around
        const draggedModal = document.getElementById(`modal_${this.id}`);
        const dragTarget = document.querySelector(`div#modal_${this.id} > h1:first-child`);

        draggedModal.zindex = draggedModal.getAttribute("style");

        // Wait for correct rendering of medias and such before calculating rect size
        setTimeout(() => {
            if (this._closed || !draggedModal.isConnected) return;
            const rect = draggedModal.getBoundingClientRect();
            draggedModal.posX = rect.left;
            draggedModal.posY = rect.top;
        }, 500);

        // Mouse
        function modalMousedownHandler(e) {
            draggedModal.lastMouseX = e.clientX;
            draggedModal.lastMouseY = e.clientY;

            draggedModal.setAttribute("style", `${draggedModal.zindex}background: rgba(var(--color_r), var(--color_g), var(--color_b), 0.5);left: ${draggedModal.posX}px;top: ${draggedModal.posY}px;`);

            window.addEventListener("mousemove", modalMousemoveHandler);
            window.addEventListener("mouseup", modalMouseupHandler);
        }
        function modalMousemoveHandler(e) {
            draggedModal.posX = draggedModal.posX + (e.clientX - draggedModal.lastMouseX);
            draggedModal.posY = draggedModal.posY + (e.clientY - draggedModal.lastMouseY);
            draggedModal.lastMouseX = e.clientX;
            draggedModal.lastMouseY = e.clientY;

            draggedModal.setAttribute("style", `${draggedModal.zindex}background: rgba(var(--color_r), var(--color_g), var(--color_b), 0.5);left: ${draggedModal.posX}px;top: ${draggedModal.posY}px;`);
        }
        function modalMouseupHandler() {
            window.removeEventListener("mousemove", modalMousemoveHandler);
            draggedModal.setAttribute("style", `${draggedModal.zindex}left: ${draggedModal.posX}px;top: ${draggedModal.posY}px;`);

            window.removeEventListener("mouseup", modalMouseupHandler);
        }
        dragTarget.addEventListener("mousedown", modalMousedownHandler);

        // Touch
        function modalTouchstartHandler(e) {
            draggedModal.lastMouseX = e.changedTouches[0].clientX;
            draggedModal.lastMouseY = e.changedTouches[0].clientY;

            draggedModal.setAttribute("style", `${draggedModal.zindex}background: rgba(var(--color_r), var(--color_g), var(--color_b), 0.5);left: ${draggedModal.posX}px;top: ${draggedModal.posY}px;`);

            window.addEventListener("touchmove", modalTouchmoveHandler);
            window.addEventListener("touchend", modalTouchendHandler);
        }
        function modalTouchmoveHandler(e) {
            draggedModal.posX = draggedModal.posX + (e.changedTouches[0].clientX - draggedModal.lastMouseX);
            draggedModal.posY = draggedModal.posY + (e.changedTouches[0].clientY - draggedModal.lastMouseY);
            draggedModal.lastMouseX = e.changedTouches[0].clientX;
            draggedModal.lastMouseY = e.changedTouches[0].clientY;

            draggedModal.setAttribute("style", `${draggedModal.zindex}background: rgba(var(--color_r), var(--color_g), var(--color_b), 0.5);left: ${draggedModal.posX}px;top: ${draggedModal.posY}px;`);
        }
        function modalTouchendHandler() {
            window.removeEventListener("touchmove", modalTouchmoveHandler);
            draggedModal.setAttribute("style", `${draggedModal.zindex}left: ${draggedModal.posX}px;top: ${draggedModal.posY}px;`);

            window.removeEventListener("touchend", modalTouchendHandler);
        }
        dragTarget.addEventListener("touchstart", modalTouchstartHandler);

        return this.id;
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        Modal
    };
}
