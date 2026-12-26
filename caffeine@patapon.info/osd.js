// SPDX-License-Identifier: GPL-2.0-or-later

import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const ShellVersion = parseFloat(Config.PACKAGE_VERSION);

/**
 * Show a message on all monitors.
 *
 * @param {Gio.Icon} icon Icon of the message
 * @param {string} label Text of the message
 * @param {number|null} level Level bar from 0 to 1, null for no bar
 */
export function showOsd(icon, label, level = null) {
    if (ShellVersion >= 49) {
        Main.osdWindowManager.showAll(icon, label, level, 1);
    } else {
        Main.osdWindowManager.show(-1, icon, label, level, 1);
    }
}

/**
 * Hide the message before it disappears on its own.
 */
export function hideOsd() {
    Main.osdWindowManager.hideAll();
}
