#!/bin/sh
# FocusFlow is now called NorthStar. This launcher stays so a Dock item or alias to the old name keeps working.
exec "$(dirname "$0")/Start-NorthStar.command" "$@"
