// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// NightLightActive tells whether it is night, also while Night Light is paused
const ColorInterface = `<node>
  <interface name="org.gnome.SettingsDaemon.Color">
    <property name="DisabledUntilTomorrow" type="b" access="readwrite"/>
    <property name="NightLightActive" type="b" access="read"/>
  </interface>
</node>`;

const ColorProxy = Gio.DBusProxy.makeProxyWrapper(ColorInterface);

// Time for the settings daemon to report all properties of one change
const SETTLE_SECONDS = 2;

/* Pauses Night Light while that is wanted, with the same switch as the "until
   tomorrow" button in GNOME. Only a pause made here is undone here: when the
   user has already paused Night Light, it stays that way, and when the user
   resumes it, it is not paused again until the next time it is wanted. */
export class NightLight {
    constructor(session) {
        this._session = session;
        // Paused by Caffeine
        this._paused = false;
        // Resumed by the user while the pause was wanted, maybe before the
        // extension was disabled and enabled
        this._declined = session.nightLightDeclined;
        this._wanted = this._declined;
        this._timeoutId = 0;
        this._destroyed = false;

        this._proxy = new ColorProxy(Gio.DBus.session,
            'org.gnome.SettingsDaemon.Color',
            '/org/gnome/SettingsDaemon/Color',
            (proxy, error) => {
                if (this._destroyed) {
                    return;
                }
                if (error) {
                    console.error(`Caffeine: Night Light is not available: ${error.message}`);
                    return;
                }
                proxy.connectObject(
                    'notify::g-name-owner', () => this._onOwnerChanged(),
                    'g-properties-changed', (_proxy, changed) => this._onPropertiesChanged(changed),
                    this);
                this._apply();
            });
    }

    /**
     * Pause Night Light, or undo the pause.
     *
     * @param {boolean} wanted Whether Night Light should be paused
     * @returns {string|null} 'paused' or 'resumed' when this changed it
     */
    setPaused(wanted) {
        if (wanted === this._wanted) {
            return null;
        }

        this._wanted = wanted;
        this._declined = false;
        this._clearTimeout();
        return this._apply();
    }

    _apply() {
        // Without the service there is nothing to change. This runs again as
        // soon as the service appears.
        if (!this._proxy.g_name_owner || this._declined || this._wanted === this._paused) {
            return null;
        }

        if (!this._wanted) {
            this._paused = false;
            this._proxy.DisabledUntilTomorrow = false;
            return 'resumed';
        }

        if (this._proxy.DisabledUntilTomorrow) {
            // Paused by the user
            return null;
        }

        this._paused = true;
        this._proxy.DisabledUntilTomorrow = true;
        return 'paused';
    }

    _onOwnerChanged() {
        // A new service starts without a pause
        this._paused = false;
        this._declined = false;
        this._clearTimeout();
        this._apply();
    }

    _onPropertiesChanged(changed) {
        if (this._wanted && !this._declined && this._timeoutId === 0 &&
            changed.lookup_value('DisabledUntilTomorrow', null)?.get_boolean() === false) {
            this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, SETTLE_SECONDS, () => {
                this._timeoutId = 0;
                this._onResumed();
                return GLib.SOURCE_REMOVE;
            });
            GLib.Source.set_name_by_id(this._timeoutId, '[caffeine] Night Light');
        }
    }

    _onResumed() {
        if (this._proxy.DisabledUntilTomorrow) {
            return;
        }

        this._paused = false;
        if (this._proxy.NightLightActive) {
            // The user resumed it during the night
            this._declined = true;
        } else {
            // The service ends every pause at sunrise
            this._apply();
        }
    }

    _clearTimeout() {
        if (this._timeoutId !== 0) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = 0;
        }
    }

    destroy() {
        this._destroyed = true;
        this._proxy.disconnectObject(this);
        // Also when the user resumed it only a moment ago
        this._session.nightLightDeclined = this._declined || (this._timeoutId !== 0 &&
            !this._proxy.DisabledUntilTomorrow && this._proxy.NightLightActive);
        this.setPaused(false);
        this._clearTimeout();
    }
}
