# Arch Linux Packaging (`edex-ui-revive`)

This directory contains an Arch Linux `PKGBUILD` using **Route 1 (bundled Electron 45 runtime)**.

For a prebuilt package, install [`edex-ui-revive-bin`](https://aur.archlinux.org/packages/edex-ui-revive-bin) from the AUR (`paru -S edex-ui-revive-bin`).

- Arch's official repositories do not yet ship an `electron45` package, so `build()` compiles `dist/linux-unpacked` via `electron-builder` with the pinned Electron 45.8.2 runtime and installs it under `/usr/lib/edex-ui-revive/`.
- `edex-ui.sh` is installed as `/usr/bin/edex-ui` and optionally reads extra CLI flags from `${XDG_CONFIG_HOME:-$HOME/.config}/edex-ui-flags.conf` (`#` comments supported). Native Wayland/IME switches are already configured in `src/_boot.js`.
- Provides and conflicts with `edex-ui`.

## Local Build (regular user, never `sudo makepkg`)

```bash
cd packaging/arch
makepkg -s
```

To build directly from a local Git checkout before the `v3.0.0` GitHub tag exists, export an archive named `edex-ui-revive-3.0.0.tar.gz` into a temporary build directory alongside `PKGBUILD`, `edex-ui.sh`, and `edex-ui.desktop`, then run `makepkg --cleanbuild`.

## Updating for Future Releases

1. Tag and publish the new release on `https://github.com/Sphekes/edex-ui-revive`.
2. Update `pkgver`, `pkgrel`, and the `sha256sums` entry for the new release tarball (e.g., via `updpkgsums` or `makepkg -g`).
3. Verify with `makepkg --verifysource` and regenerate `.SRCINFO` with `makepkg --printsrcinfo > .SRCINFO` if publishing to AUR.
