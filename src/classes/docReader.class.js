let _pdfjsLibPromise = null;

async function loadPdfjs() {
    if (!_pdfjsLibPromise) {
        _pdfjsLibPromise = Promise.resolve().then(async () => {
            const urls = (window.edexBootstrap && window.edexBootstrap.urls)
                ? window.edexBootstrap.urls
                : (await window.edex.app.getBootstrap()).urls;
            const mod = await import(urls.pdfjsUrl);
            mod.GlobalWorkerOptions.workerSrc = urls.pdfWorkerUrl;
            return mod;
        });
    }
    return _pdfjsLibPromise;
}

class DocReader {
    constructor(opts) {
        const modalElementId = "modal_" + opts.modalId;
        const filePath = opts.path;
        const modalEl = document.getElementById(modalElementId);
        if (!modalEl) return;

        const container = modalEl.querySelector(".pdf_container");
        const canvas = modalEl.querySelector(".pdf_canvas");
        const context = canvas.getContext("2d");
        const prevBtn = modalEl.querySelector(".previous_page");
        const nextBtn = modalEl.querySelector(".next_page");
        const zoomInBtn = modalEl.querySelector(".zoom_in");
        const zoomOutBtn = modalEl.querySelector(".zoom_out");
        const pageNumEl = modalEl.querySelector(".page_num");
        const pageCountEl = modalEl.querySelector(".page_count");
        const zoomEl = modalEl.querySelector(".pdf_zoom");

        const MIN_ZOOM = 50;
        const MAX_ZOOM = 250;
        const ZOOM_STEP = 25;
        const MAX_CANVAS_DIM = 4096;
        const MAX_CANVAS_PIXELS = 16 * 1024 * 1024;

        let pdfDoc = null;
        let pageNum = 1;
        let baseScale = 1;
        let zoom = 100;
        let activeRenderTask = null;
        let destroyed = false;

        const updateControls = () => {
            if (zoomEl) zoomEl.textContent = `${zoom}%`;
            if (pageNumEl) pageNumEl.textContent = String(pageNum);
            if (pageCountEl) pageCountEl.textContent = pdfDoc ? String(pdfDoc.numPages) : "-";
            if (prevBtn) prevBtn.disabled = !pdfDoc || pageNum <= 1;
            if (nextBtn) nextBtn.disabled = !pdfDoc || pageNum >= pdfDoc.numPages;
            if (zoomOutBtn) zoomOutBtn.disabled = !pdfDoc || zoom <= MIN_ZOOM;
            if (zoomInBtn) zoomInBtn.disabled = !pdfDoc || zoom >= MAX_ZOOM;
        };

        const cancelActiveRender = () => {
            if (activeRenderTask) {
                try {
                    activeRenderTask.cancel();
                } catch {}
                activeRenderTask = null;
            }
        };

        this.renderPage = num => {
            if (destroyed || !pdfDoc || !document.getElementById(modalElementId)) return;
            cancelActiveRender();
            updateControls();

            pdfDoc.getPage(num).then(page => {
                if (destroyed || !document.getElementById(modalElementId)) return null;
                const effectiveScale = baseScale * (zoom / 100);
                const outputScale = window.devicePixelRatio || 1;
                const viewport = page.getViewport({ scale: effectiveScale });
                const rawW = Math.max(1, viewport.width * outputScale);
                const rawH = Math.max(1, viewport.height * outputScale);
                const dimClamp = Math.min(1, MAX_CANVAS_DIM / rawW, MAX_CANVAS_DIM / rawH);
                const areaClamp = (rawW * rawH > MAX_CANVAS_PIXELS)
                    ? Math.sqrt(MAX_CANVAS_PIXELS / (rawW * rawH))
                    : 1;
                const clampRatio = Math.min(dimClamp, areaClamp);
                const renderScale = outputScale * clampRatio;

                canvas.width = Math.max(1, Math.min(MAX_CANVAS_DIM, Math.floor(viewport.width * renderScale)));
                canvas.height = Math.max(1, Math.min(MAX_CANVAS_DIM, Math.floor(viewport.height * renderScale)));
                canvas.style.width = `${Math.floor(viewport.width)}px`;
                canvas.style.height = `${Math.floor(viewport.height)}px`;

                const renderTask = page.render({
                    canvasContext: context,
                    viewport,
                    transform: renderScale !== 1 ? [renderScale, 0, 0, renderScale, 0, 0] : null
                });
                activeRenderTask = renderTask;
                return renderTask.promise.then(() => {
                    if (activeRenderTask === renderTask) activeRenderTask = null;
                });
            }).catch(err => {
                if (err && err.name === "RenderingCancelledException") return;
                window.edex.app.log("error", `DocReader: Failed to render page ${num}: ${err.message || err}`);
            });
        };

        this.onPrevPage = () => {
            if (destroyed || !pdfDoc || pageNum <= 1) return;
            pageNum--;
            this.renderPage(pageNum);
        };

        this.onNextPage = () => {
            if (destroyed || !pdfDoc || pageNum >= pdfDoc.numPages) return;
            pageNum++;
            this.renderPage(pageNum);
        };

        this.zoomIn = () => {
            if (destroyed || !pdfDoc || zoom >= MAX_ZOOM) return;
            zoom = Math.min(MAX_ZOOM, zoom + ZOOM_STEP);
            this.renderPage(pageNum);
        };

        this.zoomOut = () => {
            if (destroyed || !pdfDoc || zoom <= MIN_ZOOM) return;
            zoom = Math.max(MIN_ZOOM, zoom - ZOOM_STEP);
            this.renderPage(pageNum);
        };

        this._onKeyDown = e => {
            if (destroyed || !modalEl.classList.contains("focus")) return;
            if (e.key === "ArrowLeft" || e.key === "PageUp") {
                e.preventDefault();
                this.onPrevPage();
            } else if (e.key === "ArrowRight" || e.key === "PageDown") {
                e.preventDefault();
                this.onNextPage();
            } else if (e.key === "+" || e.key === "=") {
                e.preventDefault();
                this.zoomIn();
            } else if (e.key === "-" || e.key === "_") {
                e.preventDefault();
                this.zoomOut();
            }
        };

        this.destroy = () => {
            if (destroyed) return;
            destroyed = true;
            window.removeEventListener("keydown", this._onKeyDown);
            cancelActiveRender();
            if (pdfDoc && typeof pdfDoc.destroy === "function") {
                pdfDoc.destroy();
            }
            pdfDoc = null;
        };

        updateControls();
        if (prevBtn) prevBtn.addEventListener("click", this.onPrevPage);
        if (nextBtn) nextBtn.addEventListener("click", this.onNextPage);
        if (zoomInBtn) zoomInBtn.addEventListener("click", this.zoomIn);
        if (zoomOutBtn) zoomOutBtn.addEventListener("click", this.zoomOut);
        window.addEventListener("keydown", this._onKeyDown);

        Promise.all([loadPdfjs(), window.edex.fs.readBinaryFile(filePath)]).then(([pdfjsLib, fileRes]) => {
            if (!fileRes || !fileRes.ok || !fileRes.data) {
                throw new Error((fileRes && fileRes.error) || "Unable to read PDF file");
            }
            return pdfjsLib.getDocument({
                data: new Uint8Array(fileRes.data),
                isEvalSupported: false,
                enableScripting: false,
                enableXfa: false,
                useWorkerFetch: false
            }).promise;
        }).then(pdfDoc_ => {
            if (destroyed || !document.getElementById(modalElementId)) {
                if (typeof pdfDoc_.destroy === "function") pdfDoc_.destroy();
                return null;
            }
            pdfDoc = pdfDoc_;
            return pdfDoc.getPage(1);
        }).then(firstPage => {
            if (!firstPage || destroyed || !document.getElementById(modalElementId)) return;
            const unscaled = firstPage.getViewport({ scale: 1 });
            if (container) {
                const cs = getComputedStyle(container);
                const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
                const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
                const availW = Math.max(100, container.clientWidth - padX - 8);
                const availH = Math.max(100, container.clientHeight - padY - 8);
                const fitScale = Math.min(availW / unscaled.width, availH / unscaled.height);
                baseScale = Math.min(2.5, Math.max(0.01, fitScale));
            }
            this.renderPage(pageNum);
        }).catch(err => {
            if (destroyed) return;
            const errText = err && err.message ? err.message : String(err);
            window.edex.app.log("error", `DocReader: Failed to load PDF (${filePath}): ${errText}`);
            if (container) {
                container.innerHTML = "";
                const p = document.createElement("p");
                p.style.padding = "1em";
                p.textContent = `Failed to load PDF: ${errText}`;
                container.appendChild(p);
            }
        });
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        DocReader
    };
}
