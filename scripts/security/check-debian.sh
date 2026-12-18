#!/bin/sh
# Run in the Debian runner during the build and again inside the assembled
# image. Use dpkg's ordering for epochs, upstream versions and Debian revisions.
set -eu

require_version() {
    installed=$(dpkg-query -W -f='${Version}' "$1")
    if ! dpkg --compare-versions "$installed" ge "$2"; then
        printf '%s needs %s or newer, found %s\n' "$1" "$2" "$installed" >&2
        exit 1
    fi
}

require_version libbrotli1 '1.1.0-2+deb13u1'
require_version libapt-pkg7.0 '3.0.4'
require_version libc6 '2.41-12+deb13u6'
require_version libc-bin '2.41-12+deb13u6'
require_version libzstd1 '1.5.7+dfsg-1+deb13u1'
require_version login.defs '1:4.17.5-0+deb13u1'
require_version passwd '1:4.17.5-0+deb13u1'
require_version zlib1g '1:1.3.dfsg+really1.3.1-1+deb13u1'
