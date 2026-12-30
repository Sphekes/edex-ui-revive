// Temporarily hide CommonJS globals during dual-track transition so UMD vendor scripts attach to window
if (typeof window.module !== "undefined" || typeof window.exports !== "undefined") {
    window.__edexSavedModule = window.module;
    window.__edexSavedExports = window.exports;
    window.module = undefined;
    window.exports = undefined;
}
