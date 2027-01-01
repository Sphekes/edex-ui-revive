<p align="center">
  <br>
  <img alt="eDEX-UI Logo" src="media/logo.png">
  <br><br>
  <a href="https://github.com/Sphekes/edex-ui-revive/releases/latest"><img alt="Release" src="https://img.shields.io/github/release/Sphekes/edex-ui-revive.svg?style=popout"></a>
  <a href="https://github.com/Sphekes/edex-ui-revive/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/github/license/Sphekes/edex-ui-revive.svg?style=popout"></a>
  <a href="https://aur.archlinux.org/packages/edex-ui-revive-bin"><img alt="AUR Version" src="https://img.shields.io/aur/version/edex-ui-revive-bin"></a>
  <a href="packaging/arch/README.md"><img alt="Arch PKGBUILD" src="https://badgen.net/badge/Arch/PKGBUILD/cyan"></a>
  <br><br>
  <strong>eDEX-UI Revive</strong> — A modernized continuation of <a href="https://github.com/GitSquared/edex-ui">GitSquared/edex-ui</a>
</p>

---

<p align="center">
  <img alt="eDEX-UI Default Theme Screenshot" src="media/screenshot_default.png" width="90%">
</p>

## Overview

**eDEX-UI Revive** continues the sci-fi fullscreen terminal emulator and system monitor originally created by Gabriel "Squared" Saillard (`GitSquared/edex-ui`, archived at `v2.2.8` in October 2021).

The goal of this continuation is **faithfulness first**: keep the original visual identity, all five signature modules (boot/theme/audio, hardware monitors, 3D network globe + GeoIP, bottom file browser, and on-screen keyboard), and every original theme, keyboard layout, font, and sound asset intact—while modernizing the runtime, Wayland desktop integration, and security architecture for current systems.

## Why This Project Exists

The upstream repository has been archived since 2021 and relies on an outdated, higher-risk stack:

- **End-of-life runtime & broken data sources:** Electron 12 lacks years of Chromium/Node security fixes and native Wayland polish, while the old `geolite2-redist` GeoIP download source no longer works.
- **Unauthenticated local WebSocket PTY server:** Terminal sessions were bridged over a local TCP WebSocket port, exposing a known remote-code-execution class risk (`CVE-2023-30856`) and causing multi-instance port conflicts.
- **Deprecated `@electron/remote` and privileged renderer (`nodeIntegration: true`):** Both patterns are long deprecated in modern Electron security practice—`@electron/remote` synchronously bridges privileged main-process APIs into the UI layer (widening attack surface and causing IPC fragility), while `nodeIntegration: true` grants full Node.js and OS access directly inside the rendered web UI, meaning a single UI injection/XSS flaw could execute arbitrary system commands.

Rather than rewriting the UI from scratch and losing the original look and feel, **eDEX-UI Revive** preserves the full upstream Git history from `v2.2.8` and upgrades the underlying engine to **v3.0.0** so it runs cleanly and safely on modern Linux (Wayland) desktops while keeping Windows and macOS support intact.

## What Changed Compared to Original v2.2.8

| Area | Original (`v2.2.8`) | eDEX-UI Revive (`v3.0.0`) |
| :--- | :--- | :--- |
| **Core Runtime** | Electron 12, `xterm` v4, `pdfjs-dist` v2, legacy `electron-rebuild` | **Electron 45** (`45.8.2`), `@xterm/*` v5, ESM `pdfjs-dist` v6, `node-pty` v1, `systeminformation` v5 |
| **Terminal Transport** | Local `ws` WebSocket server (exposed TCP port) | **Zero-port Electron IPC** directly bridged to main-process `node-pty` |
| **Security & Isolation** | `nodeIntegration: true`, `@electron/remote`, inline handlers, loose CSP | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict `script-src 'self'` CSP, main-process IPC validation, `0600` settings with write-only MaxMind key, XSS/shell-injection hardening |
| **Linux & Wayland** | X11-oriented fixed geometry, broken IME (`readonly` textarea), global shortcut portal issues | Native **Ozone/Wayland**, working CJK **IME**, fractional scaling, `F11` window/fullscreen geometry memory, in-app shortcuts, Nerd Font / CJK fallback chain, multi-instance support |
| **GeoIP & Networking** | Defunct `geolite2-redist` auto-download; ignores bound interface/offline edge cases | Built-in **4-tier GeoIP engine** (optional MaxMind Account ID/Key, custom/system `.mmdb`, DB-IP City Lite fallback, graceful degradation), strict bound-interface & `offlineMode` controls |
| **Idle Efficiency** | Continuous 3D globe & chart rendering even when hidden | Automatic **background throttling** when minimized/hidden (keeps live display on visible secondary screens and active PTY jobs running) |
| **Packaging & Updates** | Legacy CI (Node 14 / QEMU), auto-checking archived upstream repo | Modern `electron-builder` targets (Linux `AppImage`/`deb`/`rpm` + Arch `PKGBUILD`, Windows `nsis`/`portable`, macOS `dmg`), Node 24 GitHub Actions; update check **disabled by default** |

**Unchanged from upstream:** All 21 built-in themes, 19 keyboard layouts, 13 sound effects, 4 bundled fonts, `encom-globe.js` 3D engine, and cross-platform conditional branches remain preserved.

## Getting Started

- **Prebuilt binaries:** Download from the [Releases](https://github.com/Sphekes/edex-ui-revive/releases) page (Linux `x64`/`arm64`, Windows `x64`, macOS `arm64`/`x64`).
- **Arch Linux (AUR):** Install the prebuilt package [`edex-ui-revive-bin`](https://aur.archlinux.org/packages/edex-ui-revive-bin) (`x86_64` / `aarch64`):
  ```bash
  paru -S edex-ui-revive-bin   # or: yay -S edex-ui-revive-bin
  ```
  To build from source instead, an in-repo `PKGBUILD` is also provided under [`packaging/arch/`](packaging/arch/README.md).
- **Run from source** (Node.js 24+):
  ```bash
  npm run install-linux   # or npm run install-windows
  npm start
  ```

## Acknowledgments

- **Original Creator:** Deep thanks to **Gabriel "Squared" SAILLARD** ([GitSquared](https://github.com/GitSquared)) for creating eDEX-UI and releasing it under `GPL-3.0`.
- **Original Contributors & Assets:** Sound design by [IceWolf](https://soundcloud.com/iamicewolf), Windows foundation by [PixelyIon](https://github.com/PixelyIon), inspiration from [DEX-UI](https://github.com/seenaburns/dex-ui), and the 3D globe by [Rob "Arscan" Scanlon](https://github.com/arscan/encom-globe).
- **Open-Source Ecosystem:** Built on [Electron](https://www.electronjs.org/), [xterm.js](https://github.com/xtermjs/xterm.js), [node-pty](https://github.com/microsoft/node-pty), [systeminformation](https://github.com/sebhildebrandt/systeminformation), [SmoothieCharts](https://github.com/joewalnes/smoothie), [PDF.js](https://mozilla.github.io/pdf.js/), and [Howler.js](https://howlerjs.com/).
- The original `v2.2.8` documentation, screenshots, Q&A, and press links are preserved verbatim in [`README.original.md`](README.original.md).

## Disclaimer

- **Unofficial Continuation:** This repository is an independent community-maintained continuation of `GitSquared/edex-ui`. It is **not** affiliated with, endorsed by, or maintained by Gabriel Saillard or the original eDEX-UI project.
- **AI-Assisted Modernization:** This modernization was developed with the help of AI coding tools out of appreciation for the original project, paired with multi-round security audits and real-hardware verification. Code reviews, feedback, and pull requests are welcome.
- **Platform Testing Scope:** Primary real-hardware development and testing are performed on **Arch Linux + KDE Plasma 6 (Wayland)**. Windows and macOS code paths are preserved and packaged via CI, but may receive less frequent hands-on testing.
- **Unsigned Binaries & Terminal Privileges:** Release artifacts are unsigned. Like any terminal emulator, eDEX-UI executes commands with your user account's shell privileges—review releases or build from source according to your own threat model.
- **No Warranty:** Distributed under the GNU General Public License v3.0 **"AS IS"**, without warranty of any kind. See [`LICENSE`](LICENSE) for full terms.

## License

Licensed under the [GNU General Public License v3.0](LICENSE), preserving all original copyright notices.
