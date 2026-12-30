// Snapshot browser UMD libraries before app classes define globals (e.g. Terminal)
window.__edexLibs = Object.freeze({
    Xterm: window.Terminal,
    FitAddon: (window.FitAddon && window.FitAddon.FitAddon) || window.FitAddon,
    WebglAddon: (window.WebglAddon && window.WebglAddon.WebglAddon) || window.WebglAddon,
    Howl: window.Howl,
    Howler: window.Howler,
    TimeSeries: window.TimeSeries,
    SmoothieChart: window.SmoothieChart,
    ENCOM: window.ENCOM,
    matchIcon: window.matchIcon
});

if ("__edexSavedModule" in window) {
    window.module = window.__edexSavedModule;
    window.exports = window.__edexSavedExports;
    delete window.__edexSavedModule;
    delete window.__edexSavedExports;
}
