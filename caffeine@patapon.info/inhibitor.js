// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// GNOME Session inhibit flags
export const INHIBIT_NONE = 0;
export const INHIBIT_SUSPEND = 4;
export const INHIBIT_IDLE = 8;

const APP_ID = 'caffeine-gnome-extension';
const REASON = 'Inhibited by Caffeine GNOME extension';

const NO_TIMEOUT = GLib.MAXINT32;
const QUERY_TIMEOUT_MS = 1000;

/* One inhibitor at GNOME Session that follows the wanted flags. Requests are
   asynchronous, so a slow session manager cannot freeze the desktop. At most
   one Inhibit request is open. When its reply arrives, the previous inhibitor
   is released and the result is compared with the flags wanted by then. */
export class SessionInhibitor {
    /**
     * @param {Function} beforeChange Called before a request that can reset
     *   the idle time of the session
     * @param {Function} onChanged Called after a change of the inhibitor
     */
    constructor(beforeChange, onChanged) {
        this._beforeChange = beforeChange;
        this._onChanged = onChanged;
        this._wanted = INHIBIT_NONE;
        this._held = INHIBIT_NONE;
        this._cookie = null;
        // Flags of the open request
        this._requested = null;
        this._failed = false;
    }

    // An inhibitor is wanted, but GNOME Session did not grant one
    get failed() {
        return this._failed;
    }

    // The session cannot go idle, so GNOME Shell does not lock on its own
    get blocksIdle() {
        return this._held === INHIBIT_IDLE || this._requested === INHIBIT_IDLE;
    }

    setFlags(flags) {
        this._wanted = flags;
        if (flags === INHIBIT_NONE) {
            this._failed = false;
        }
        this._sync();
    }

    _sync() {
        // The reply to the open request compares again
        if (this._requested !== null) {
            return;
        }

        if (this._wanted === this._held) {
            return;
        }

        if (this._wanted === INHIBIT_NONE) {
            this._release();
        } else {
            this._request(this._wanted);
        }
        this._onChanged();
    }

    _request(flags) {
        this._requested = flags;
        this._beforeChange();
        this._call('Inhibit',
            new GLib.Variant('(susu)', [APP_ID, 0, REASON, flags]), '(u)', NO_TIMEOUT,
            (reply) => {
                this._requested = null;
                if (reply === null) {
                    this._failed = this._cookie === null && this._wanted !== INHIBIT_NONE;
                    // Try again only if something else is wanted by now
                    if (this._wanted !== flags) {
                        this._sync();
                    }
                    this._onChanged();
                    return;
                }

                // Release the previous inhibitor only now, to leave no gap
                this._release();
                [this._cookie] = reply;
                this._held = flags;
                this._failed = false;
                this._sync();
                this._onChanged();
            });
    }

    _release() {
        this._held = INHIBIT_NONE;
        if (this._cookie === null) {
            return;
        }

        const cookie = this._cookie;
        this._cookie = null;
        this._beforeChange();
        this._call('Uninhibit', new GLib.Variant('(u)', [cookie]), null, NO_TIMEOUT, () => {});
    }

    /**
     * Find out whether any program keeps the session from going idle.
     *
     * @param {Function} callback Receives the answer, false without a reply
     */
    isIdleInhibited(callback) {
        this._call('IsInhibited', new GLib.Variant('(u)', [INHIBIT_IDLE]), '(b)', QUERY_TIMEOUT_MS,
            (reply) => callback(reply?.[0] ?? false));
    }

    _call(method, parameters, replyType, timeout, callback) {
        Gio.DBus.session.call(
            'org.gnome.SessionManager',
            '/org/gnome/SessionManager',
            'org.gnome.SessionManager',
            method,
            parameters,
            replyType === null ? null : new GLib.VariantType(replyType),
            Gio.DBusCallFlags.NONE,
            timeout,
            null,
            (connection, result) => {
                let reply = null;
                try {
                    reply = connection.call_finish(result).deepUnpack();
                } catch (error) {
                    console.error(`Caffeine: ${method} failed: ${error.message}`);
                }
                callback(reply);
            });
    }

    // The inhibitor of an open request is released as soon as its reply arrives
    destroy() {
        this._onChanged = () => {};
        this.setFlags(INHIBIT_NONE);
        this._beforeChange = () => {};
    }
}
