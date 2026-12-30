#!/bin/sh
set -eu

flags_file="${XDG_CONFIG_HOME:-$HOME/.config}/edex-ui-flags.conf"
user_flags=""
if [ -r "$flags_file" ]; then
    user_flags="$(sed 's/#.*$//' "$flags_file" | tr '\n' ' ')"
fi

# Note: src/_boot.js already configures native Wayland/IME switches on Linux.
# shellcheck disable=SC2086
exec /usr/lib/edex-ui-revive/edex-ui $user_flags "$@"
