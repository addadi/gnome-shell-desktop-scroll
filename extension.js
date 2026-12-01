// Desktop Scroll — switch workspaces by scrolling on the desktop background.
//
// Inspired by Desktop Scroller (2011–2021) by Marcos Diaz, Arnaud Bonatti,
// Bruno Orlandi and Thomas Wendt:
// https://github.com/BrOrlandi/Desktop-Scroller-GNOME-Extension
//
// Copyright (C) 2026 Guy Addadi
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Targets GNOME Shell 51+. There is deliberately no compatibility code for
// older releases.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const TAG = 'desktop-scroll';

// DISCRETE: accumulate wheel ticks and smooth-scroll deltas into integer steps,
//           so one "click" (real or accumulated) equals one workspace.
// SCROLL_VERTICAL: ignore horizontal (tilt-wheel) input.
// PHYSICAL_DIRECTION is intentionally NOT set, so the user's natural-scrolling
// preference is honoured: wheel-down means "next workspace" either way.
const SCROLL_FLAGS =
    Clutter.ScrollControllerFlags.DISCRETE | Clutter.ScrollControllerFlags.SCROLL_VERTICAL;

export default class DesktopScroll extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._config = {};
        this._reloadConfig();
        this._settingsChangedId = this._settings.connect('changed', () => this._reloadConfig());

        /** @type {{actor: Clutter.Actor, controller: Clutter.ScrollController, destroyId: number, wasReactive: boolean, dead: boolean}[]} */
        this._attachments = [];
        /** @type {[GObject.Object, number][]} */
        this._bgManagerIds = [];
        this._monitorsChangedId =
            Main.layoutManager.connect('monitors-changed', () => this._reattachAll());

        // Instrumentation (only read/written when `debug` is on, plus the throttle).
        this._lastSwitchUs = 0;
        this._dropped = 0;
        this._switches = 0;

        this._reattachAll();
    }

    disable() {
        if (this._settingsChangedId)
            this._settings.disconnect(this._settingsChangedId);
        this._settingsChangedId = null;

        if (this._monitorsChangedId)
            Main.layoutManager.disconnect(this._monitorsChangedId);
        this._monitorsChangedId = null;

        this._detachAll();

        this._settings = null;
        this._config = null;
    }

    // ---------------------------------------------------------------- settings

    _reloadConfig() {
        // Copied into plain fields so the scroll hot path never touches GSettings.
        this._config.wrap = this._settings.get_boolean('wrap-around');
        this._config.minIntervalUs = this._settings.get_int('min-interval-ms') * 1000;
        this._config.debug = this._settings.get_boolean('debug');
    }

    // ------------------------------------------------------------ attachments

    _reattachAll() {
        this._detachAll();

        // Private API: the LayoutConstructor keeps one BackgroundManager per
        // monitor, each owning a background actor. Verified against GNOME 51
        // (js/ui/layout.js, js/ui/background.js).
        const bgManagers = Main.layoutManager._bgManagers ?? [];
        for (const bgManager of bgManagers) {
            const handlerId = bgManager.connect('changed', () => {
                // The wallpaper/monitor changed: the manager swapped in a new
                // background actor; the old one is being destroyed.
                this._pruneDestroyed();
                this._attach(bgManager.backgroundActor);
            });
            this._bgManagerIds.push([bgManager, handlerId]);
            this._attach(bgManager.backgroundActor);
        }

        if (this._config.debug)
            console.log(`${TAG}: attached to ${this._attachments.length} background actor(s)`);
    }

    _attach(actor) {
        if (!actor)
            return;

        if (this._attachments.some(a => a.actor === actor && !a.dead))
            return; // already attached

        const controller = new Clutter.ScrollController({flags: SCROLL_FLAGS});
        controller.connect('scroll', (c, sprite, source, dx, dy) => this._onScroll(dy));

        // Mutter only delivers events to actors flagged `reactive`, and
        // MetaBackgroundActor does not set it. Remember the previous value so
        // we can restore it on disable.
        const wasReactive = actor.reactive;
        actor.reactive = true;
        actor.add_action(controller);

        const entry = {actor, controller, wasReactive, dead: false, destroyId: 0};
        entry.destroyId = actor.connect('destroy', () => {
            entry.dead = true;
        });
        this._attachments.push(entry);
    }

    _pruneDestroyed() {
        this._attachments = this._attachments.filter(a => !a.dead);
    }

    _detachAll() {
        for (const [bgManager, handlerId] of this._bgManagerIds) {
            try {
                bgManager.disconnect(handlerId);
            } catch (e) {
                console.warn(`${TAG}: failed to disconnect from BackgroundManager: ${e.message}`);
            }
        }
        this._bgManagerIds = [];

        for (const entry of this._attachments) {
            if (entry.dead)
                continue; // the actor (and its actions) is gone already

            const {actor, controller} = entry;
            actor.remove_action(controller);
            if (!entry.wasReactive)
                actor.reactive = false;
            actor.disconnect(entry.destroyId);
        }
        this._attachments = [];
    }

    // ---------------------------------------------------------------- hot path

    /**
     * @param {number} dy integer scroll steps: > 0 = wheel down, < 0 = wheel up
     */
    _onScroll(dy) {
        if (dy === 0)
            return;

        const now = GLib.get_monotonic_time();
        if (now - this._lastSwitchUs < this._config.minIntervalUs) {
            // Storm guard: a fast wheel must not queue up a burst of
            // workspace-switch animations.
            this._dropped++;
            return;
        }

        const workspaceManager = global.display.get_workspace_manager();
        const count = workspaceManager.get_n_workspaces();
        if (count < 2)
            return;

        const current = workspaceManager.get_active_workspace_index();
        let target = current + (dy > 0 ? 1 : -1);
        if (this._config.wrap) {
            target = (target + count) % count;
        } else if (target < 0 || target >= count) {
            return;
        }

        this._lastSwitchUs = now;
        this._switches++;

        const startedUs = this._config.debug ? GLib.get_monotonic_time() : 0;
        this._switchTo(target);
        if (this._config.debug) {
            const elapsedUs = GLib.get_monotonic_time() - startedUs;
            console.log(`${TAG}: switch #${this._switches}: workspace ${current + 1} -> ${target + 1} ` +
                `(${dy > 0 ? 'next' : 'previous'}) handled in ${elapsedUs} µs; ` +
                `dropped since last switch: ${this._dropped}`);
            this._dropped = 0;
        }
    }

    _switchTo(index) {
        // Reuse the same binding names as the built-in keyboard shortcuts
        // (switch-to-workspace-1 … -N). That gets the standard workspace OSD
        // and overview handling for free. Private API; signature is GNOME 48+.
        const binding = {get_name: () => `switch-to-workspace-${index + 1}`};
        if (typeof Main.wm._showWorkspaceSwitcher === 'function')
            Main.wm._showWorkspaceSwitcher(global.display, null, null, binding);
        else
            Main.wm.actionMoveWorkspace(global.display.get_workspace_manager().get_workspace_by_index(index));
    }
}
