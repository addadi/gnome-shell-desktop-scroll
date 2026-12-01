// Preferences for Desktop Scroll.
//
// Copyright (C) 2026 Guy Addadi
// SPDX-License-Identifier: GPL-3.0-or-later

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/shell/extensions/prefs.js';

export default class DesktopScrollPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({title: 'Behavior'});

        const wrapRow = new Adw.SwitchRow({
            title: 'Wrap around',
            subtitle: 'Scrolling down on the last workspace goes to the first one, and vice versa.',
        });
        settings.bind('wrap-around', wrapRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(wrapRow);

        const intervalRow = new Adw.SpinRow({
            title: 'Minimum interval between switches',
            subtitle: 'Scroll events arriving sooner are ignored, so a fast wheel does not fire a burst of workspace animations. 0 disables.',
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 2000,
                step_increment: 50,
                page_increment: 100,
            }),
        });
        settings.bind('min-interval-ms', intervalRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(intervalRow);

        const debugRow = new Adw.SwitchRow({
            title: 'Debug logging',
            subtitle: 'Log each switch and its handling time to the journal (journalctl --user -b --grep desktop-scroll).',
        });
        settings.bind('debug', debugRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(debugRow);

        page.add(group);
        window.add(page);
    }
}
