# Desktop Scroll

A GNOME Shell extension: **switch workspaces by scrolling on the desktop background**,
with optional wrap-around. For people who miss the GNOME 2 days.

Targets **GNOME Shell 51** and later. No compatibility code for older releases.

## Why

The classic [Desktop Scroller](https://github.com/BrOrlandi/Desktop-Scroller-GNOME-Extension)
extension is dormant (last release 2021, declares support up to GNOME 41) and
breaks on GNOME 48+, which changed the signature of the workspace-switcher
function it calls. extensions.gnome.org has no desktop-background scroller for
current GNOME at all — only panel scrollers. So here is a small one written
against the current API.

## Credits

Desktop Scroll is inspired by **Desktop Scroller** — the GNOME 2-style "scroll
on the desktop to switch workspaces" extension that has existed since 2011 —
by Marcos Diaz, Arnaud Bonatti, Bruno Orlandi and Thomas Wendt
([GitHub](https://github.com/BrOrlandi/Desktop-Scroller-GNOME-Extension) ·
[extensions.gnome.org](https://extensions.gnome.org/extension/561/desktop-scroller-all-sides-for-gnome-36/),
GPL-3.0). It served me well for years.

The code here is written from scratch for GNOME 51 and takes no code from
Desktop Scroller, but the idea — and the technique of attaching to each
monitor's background actor — are its legacy. Thank you.

## Features

- Scroll on any empty area of the desktop to go to the previous/next workspace.
  Works on every monitor and on every workspace layout (vertical or horizontal).
- **Wrap-around**: scrolling down on the last workspace lands on the first one,
  and vice versa (can be turned off).
- Respects your **natural scrolling** setting.
- Shows the standard workspace OSD popup, exactly like the keyboard shortcuts.
- Handles notched wheels, free-spinning/high-resolution wheels and touchpad
  gestures uniformly: one accumulated step = one workspace.
- Practically zero overhead when idle — see [Performance](#performance).

## Installation

### From source

```sh
make install        # copies the extension into ~/.local/share/gnome-shell/extensions/
```

then log out and back in (GNOME Shell only scans the extensions directory at
login), and enable **Desktop Scroll** in Extensions / `gnome-extensions enable
desktop-scroll@addadi`. To try it right away without logging out, see
[Development](#development).

### From a bundle

```sh
make zip            # dist/desktop-scroll@addadi.shell-extension.zip
gnome-extensions install --force dist/desktop-scroll@addadi.shell-extension.zip
```

### extensions.gnome.org

Not (yet) published there.

## Settings

Preferences dialog (`gnome-extensions prefs desktop-scroll@addadi`) or `gsettings`:

| Key | Default | Meaning |
|-----|---------|---------|
| `wrap-around` | `true` | Wrap at the first/last workspace. |
| `min-interval-ms` | `150` | Scroll events arriving sooner than this after a switch are ignored, so a fast wheel does not fire a burst of workspace-switch animations. `0` disables. |
| `debug` | `false` | Log every switch with its handling time and throttled-event count. |

```sh
S=org.gnome.shell.extensions.desktop-scroll
D=~/.local/share/gnome-shell/extensions/desktop-scroll@addadi/schemas
gsettings --schemadir "$D" set $S wrap-around false
```

## Performance

The design goal is that the extension costs nothing while you are not using it,
and next to nothing while you are.

**What it does not do:** no timers, no periodic callbacks, no actors or
animations of its own, no repaints, no settings reads or allocations in the
scroll path, no work on pointer motion.

**What it does:** attaches one `Clutter.ScrollController` to each monitor's
background actor. The only code that runs is a few lines when a wheel event
actually lands on the desktop: a throttle check, an index computation, and a
call into GNOME Shell's own workspace switcher (the same code path as
Super+PgUp/PgDn, so the switch animation is the shell's, not ours).

The throttle (`min-interval-ms`) exists because the realistic performance risk
is not the handler but *its effect*: a free-spinning wheel can emit dozens of
events per second, each of which would otherwise start a new workspace-switch
animation on top of the previous one.

### Measure it yourself

```sh
tools/measure.sh [seconds-per-phase]     # default 20
```

Compares gnome-shell's CPU time (from `/proc`, no root needed) with the
extension **disabled + idle**, **enabled + idle**, and **enabled while you scroll**,
then runs several enable/disable cycles and prints VmRSS as a rough leak check.
Expect phases 1 and 2 to be indistinguishable.

For a deeper look, `sysprof-cli --gnome-shell` records the shell's own
performance marks alongside the CPU profile, and with `debug` enabled the journal
shows the handling time of each switch:

```sh
gsettings --schemadir ~/.local/share/gnome-shell/extensions/desktop-scroll@addadi/schemas \
    set org.gnome.shell.extensions.desktop-scroll debug true
journalctl --user -b --grep desktop-scroll -f
```

## How it works

- Background actors: `Main.layoutManager._bgManagers[*].backgroundActor`, re-attached
  when the manager emits `changed` (wallpaper/monitor change) and when
  `monitors-changed` fires. Teardown is symmetrical; nothing leaks across
  disable/enable cycles.
- Input: `Clutter.ScrollController` with `DISCRETE | SCROLL_VERTICAL` (the
  non-deprecated replacement for the `scroll-event` signal).
- Switching: `Main.wm._showWorkspaceSwitcher(display, window, event, binding)` with
  the standard `switch-to-workspace-N` binding name.

`_bgManagers`, `backgroundActor` and `_showWorkspaceSwitcher` are private GNOME
Shell API (verified against 51). The switcher call falls back to
`Main.wm.actionMoveWorkspace()` if it ever disappears.

### Known limitations

- If **Desktop Icons NG** (or any other desktop-icons extension) is enabled, its
  window covers the background and receives the scroll events instead. There is
  nothing this extension can do about that; disable the desktop icons or use
  the panel scroller of your choice alongside it.
- Does nothing in the overview or on the lock screen (the desktop is not under
  the pointer there).

## Development

GNOME Shell imports extension modules exactly once per session (GJS caches them
by URL), and it only scans the extensions directory at login. So:

- **First load of a new UUID** without logging out: open Looking Glass
  (Alt+F2 → `lg`), Evaluator tab, paste this **single line** and press Enter
  (Looking Glass splits input on `;` and `return`s the last segment, so keep it
  one line; drop the leading `disableExtension(...)` segment if you have no
  other desktop scroller to turn off):

  ```js
  Main.extensionManager.disableExtension('desktop-scroller@brorlandi'); ((m, u, d) => (!m.lookup(u) && m.loadExtension(m.createExtensionObject(u, d, 2)), m.enableExtension(u)))(Main.extensionManager, 'desktop-scroll@addadi', Gio.File.new_for_path(GLib.get_home_dir() + '/.local/share/gnome-shell/extensions/desktop-scroll@addadi'))
  ```

  It returns `true` once the UUID is registered; the extension enables itself as
  soon as the module has loaded.

- **After changing code**: log out and back in (Wayland has no shell restart).
  Then check `make log` for errors, and run `tools/measure.sh`.

`node --check extension.js` catches syntax errors before the shell does.
Schema changes need `make schema` (and a re-login).

## License

GPL-3.0-or-later, see [LICENSE](LICENSE).
