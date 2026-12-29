let _pdfjsLibPromise = null;

async function loadPdfjs() {
    if (!_pdfjsLibPromise) {
        const fsPath = require("path");
        const { pathToFileURL } = require("url");
        const pdfModuleUrl = pathToFileURL(
            fsPath.join(__dirname, "node_modules", "pdfjs-dist", "build", "pdf.min.mjs")
        ).href;
        const workerModuleUrl = pathToFileURL(
            fsPath.join(__dirname, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs")
        ).href;

        _pdfjsLibPromise = import(pdfModuleUrl).then(mod => {
            mod.GlobalWorkerOptions.workerSrc = workerModuleUrl;
            return mod;
        });
    }
    return _pdfjsLibPromise;
}

class DocReader {
    constructor(opts) {
        const fs = require("fs");
        const electron = require("electron");
        const modalElementId = "modal_" + opts.modalId;
        const filePath = opts.path;
        const scale = 1;
        const modalEl = document.getElementById(modalElementId);
        if (!modalEl) return;

        const canvas = modalEl.querySelector(".pdf_canvas");
        const context = canvas.getContext("2d");
        let pdfDoc = null;
        let pageNum = 1;
        let pageRendering = false;
        let pageNumPending = null;
        let zoom = 100;

        this.renderPage = (num) => {
            if (!pdfDoc || !document.getElementById(modalElementId)) return;
            pageRendering = true;
            pdfDoc.getPage(num).then((page) => {
                const viewport = page.getViewport({ scale });
                canvas.height = viewport.height;
                canvas.width = viewport.width;

                const renderTask = page.render({
                    canvasContext: context,
                    viewport
                });
                return renderTask.promise;
            }).then(() => {
                pageRendering = false;
                if (pageNumPending !== null) {
                    const nextNum = pageNumPending;
                    pageNumPending = null;
                    this.renderPage(nextNum);
                }
            }).catch((err) => {
                pageRendering = false;
                electron.ipcRenderer.send("log", "error", `DocReader: Failed to render page ${num}: ${err.message || err}`);
            });

            const pageNumEl = modalEl.querySelector(".page_num");
            if (pageNumEl) pageNumEl.textContent = num;
        };

        this.queueRenderPage = (num) => {
            if (pageRendering) {
                pageNumPending = num;
            } else {
                this.renderPage(num);
            }
        };

        this.onPrevPage = () => {
            if (!pdfDoc || pageNum <= 1) return;
            pageNum--;
            this.queueRenderPage(pageNum);
        };

        this.onNextPage = () => {
            if (!pdfDoc || pageNum >= pdfDoc.numPages) return;
            pageNum++;
            this.queueRenderPage(pageNum);
        };

        this.zoomIn = () => {
            if (zoom >= 200) return;
            zoom = zoom + 10;
            canvas.style.zoom = zoom + "%";
        };

        this.zoomOut = () => {
            if (zoom <= 50) return;
            zoom = zoom - 10;
            canvas.style.zoom = zoom + "%";
        };

        modalEl.querySelector(".previous_page").addEventListener("click", this.onPrevPage);
        modalEl.querySelector(".next_page").addEventListener("click", this.onNextPage);
        modalEl.querySelector(".zoom_in").addEventListener("click", this.zoomIn);
        modalEl.querySelector(".zoom_out").addEventListener("click", this.zoomOut);

        Promise.all([loadPdfjs(), fs.promises.readFile(filePath)]).then(([pdfjsLib, buffer]) => {
            return pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
        }).then((pdfDoc_) => {
            if (!document.getElementById(modalElementId)) {
                if (typeof pdfDoc_.destroy === "function") pdfDoc_.destroy();
                return;
            }
            pdfDoc = pdfDoc_;
            const pageCountEl = modalEl.querySelector(".page_count");
            if (pageCountEl) pageCountEl.textContent = pdfDoc.numPages;
            this.renderPage(pageNum);
        }).catch((err) => {
            electron.ipcRenderer.send("log", "error", `DocReader: Failed to load PDF (${filePath}): ${err.message || err}`);
            const container = modalEl.querySelector(".pdf_container");
            if (container) {
                container.innerHTML = `<p style="padding: 1em;">Failed to load PDF: ${window._escapeHtml ? window._escapeHtml(String(err.message || err)) : String(err.message || err)}</p>`;
            }
        });
    }
}

module.exports = {
    DocReader
};
