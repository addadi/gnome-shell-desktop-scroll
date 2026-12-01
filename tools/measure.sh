#!/usr/bin/env bash
# Measure what Desktop Scroll costs gnome-shell.
#
# Works unprivileged by reading /proc/<pid>/stat (utime + stime) of the running
# gnome-shell over a fixed window. Three phases:
#
#   1. extension disabled, idle           -> baseline
#   2. extension enabled,  idle           -> steady-state overhead (expect ~0)
#   3. extension enabled, scrolling       -> cost of the feature while in use
#
# then a few enable/disable cycles with VmRSS readings as a rough leak check
# (GJS GC makes VmRSS noisy; treat it as an indicator, not a measurement).
#
# Usage: tools/measure.sh [SECONDS_PER_PHASE]     (default 20)
set -euo pipefail

UUID="desktop-scroll@addadi"
SECONDS_PER_PHASE="${1:-20}"
CLK_TCK=$(getconf CLK_TCK)

if ! gnome-extensions info "$UUID" >/dev/null 2>&1; then
    echo "gnome-shell does not know '$UUID' yet; it must be loaded once first" >&2
    exit 1
fi

PID=$(pgrep -u "$USER" -x gnome-shell | head -n 1)
[[ -n "$PID" ]] || { echo "gnome-shell process not found" >&2; exit 1; }

cpu_ms()   { awk -v tck="$CLK_TCK" '{printf "%d", ($14 + $15) * 1000 / tck}' "/proc/$PID/stat"; }
rss_kb()   { awk '/VmRSS/ {print $2}' "/proc/$PID/status"; }
is_enabled() { gnome-extensions info "$UUID" | grep -q 'Enabled: Yes'; }

phase() {
    local label=$1 prompt=${2:-}
    local t0 t1
    [[ -n "$prompt" ]] && echo "      $prompt"
    t0=$(cpu_ms)
    sleep "$SECONDS_PER_PHASE"
    t1=$(cpu_ms)
    awk -v l="$label" -v used=$((t1 - t0)) -v secs="$SECONDS_PER_PHASE" -v rss="$(rss_kb)" \
        'BEGIN {printf "  %-28s CPU %5d ms in %ds (%.1f%% of one core)   VmRSS %6d kB\n", l, used, secs, used / (secs * 10), rss}'
}

echo "gnome-shell pid $PID, ${SECONDS_PER_PHASE}s per phase"
echo

is_enabled && gnome-extensions disable "$UUID"
sleep 2
phase "1. disabled, idle"

is_enabled || gnome-extensions enable "$UUID"
sleep 2
phase "2. enabled, idle"

phase "3. enabled, scrolling" \
     ">>> Keep scrolling on an empty area of the desktop for ${SECONDS_PER_PHASE}s..."

echo
echo "Enable/disable cycles (leak check):"
for i in 1 2 3 4 5; do
    gnome-extensions disable "$UUID"; sleep 1
    gnome-extensions enable "$UUID";  sleep 1
    printf '  after cycle %d: VmRSS %6d kB\n' "$i" "$(rss_kb)"
done

echo
echo "Recent errors from the extension (if any):"
journalctl --user -b --since "-3 min" --no-pager -o cat 2>/dev/null \
    | grep -iE 'desktop-scroll|JS ERROR' | tail -n 10 || true
echo "(no output above = clean)"
