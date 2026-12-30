class UpdateChecker {
    constructor() {
        if (typeof window !== "undefined" && window.settings && window.settings.checkForUpdates !== true) {
            return;
        }

        window.edex.net.checkForUpdates().then(res => {
            if (!res || res.skipped) return;
            if (!res.ok) {
                window.edex.app.log("note", "UpdateChecker: Could not fetch latest release from GitHub's API.");
                window.edex.app.log("debug", `Error: ${res.error || "Unknown error"}`);
                return;
            }
            if (res.status === "update" && res.latestTag) {
                const safeTag = window._escapeHtml ? window._escapeHtml(String(res.latestTag)) : String(res.latestTag);
                new Modal({
                    type: "custom",
                    title: "New version available",
                    html: `<h5>eDEX-UI <strong>${safeTag}</strong> is now available.<br/>Click below to open GitHub Releases in your browser.</h5>`,
                    buttons: [
                        {
                            label: "Open GitHub Releases",
                            onClick: () => {
                                if (res.htmlUrl) {
                                    window.edex.app.openExternal(res.htmlUrl);
                                }
                            }
                        }
                    ]
                });
            }
        }).catch(err => {
            window.edex.app.log("note", "UpdateChecker: Could not fetch latest release from GitHub's API.");
            window.edex.app.log("debug", `Error: ${err && err.message ? err.message : String(err)}`);
        });
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        UpdateChecker
    };
}
