// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { hideOsd, showOsd } from './osd.js';

// System lock policy (read only)
const SESSION_SCHEMA = 'org.gnome.desktop.session';
const IDLE_DELAY_KEY = 'idle-delay';
const SCREENSAVER_SCHEMA = 'org.gnome.desktop.screensaver';
const LOCK_ENABLED_KEY = 'lock-enabled';
const LOCK_DELAY_KEY = 'lock-delay';
const LOCKDOWN_SCHEMA = 'org.gnome.desktop.lockdown';
const DISABLE_LOCK_KEY = 'disable-lock-screen';

// Minimum delay GNOME Shell waits between going idle and locking (seconds)
const SHELL_MIN_LOCK_DELAY = 10;
// The warning is shown for this long before the screen locks
const WARNING_MS = 10000;
const WARNING_STEP_MS = 1000;
// An application can keep GNOME Shell from locking; try again after this time
const RETRY_MS = 30000;
// An inhibitor change this soon after the last input does not delay the
// system's own lock noticeably
const SMALL_DELAY_MS = 2000;
// Time for the last inhibitor change of a previous instance to take effect
const SETTLE_MS = 1000;

const WarningIcon = 'system-lock-screen-symbolic';

const monotonicTime = () => GLib.get_monotonic_time() / 1000;

/* An idle inhibitor stops the session going idle, which also stops GNOME
   Shell's automatic screen lock. This locks the screen after the same time
   without input as the system policy asks for. Not configurable: the system
   lock policy always applies.

   Mutter restarts its idle time when the inhibited actions change and idle is
   not one of them, for example when an idle inhibitor is released, which would
   delay the lock. The time of the last real input is therefore kept across all
   of Caffeine's own changes, and the countdown also runs after the inhibitor is
   released, until there is input. An inhibitor change does not trigger a
   user-active watch. */
export class LockTimer {
    constructor(session, inhibitor) {
        this._session = session;
        this._inhibitor = inhibitor;
        this._idleMonitor = global.backend.get_core_idle_monitor();
        this._timeoutId = 0;
        this._watchId = 0;

        // Last input before Caffeine's first change since then, in monotonic
        // time; null while Mutter's idle time is still correct
        this._lastInput = null;
        this._lastChange = 0;
        // Time of the lock once the warning or a retry has started
        this._lockAt = null;
        this._warningShown = false;
        this._checking = false;
        this._destroyed = false;

        this._sessionSettings = new Gio.Settings({ schema_id: SESSION_SCHEMA });
        this._screensaverSettings = new Gio.Settings({ schema_id: SCREENSAVER_SCHEMA });
        this._lockdownSettings = new Gio.Settings({ schema_id: LOCKDOWN_SCHEMA });
        this._sessionSettings.connectObject(
            `changed::${IDLE_DELAY_KEY}`, () => this._onPolicyChanged(), this);
        this._screensaverSettings.connectObject(
            `changed::${LOCK_ENABLED_KEY}`, () => this._onPolicyChanged(),
            `changed::${LOCK_DELAY_KEY}`, () => this._onPolicyChanged(), this);
        this._lockdownSettings.connectObject(
            `changed::${DISABLE_LOCK_KEY}`, () => this._onPolicyChanged(), this);
        this._threshold = this._readThreshold();

        this._locked = Main.sessionMode.isLocked;
        Main.sessionMode.connectObject('updated', () => this._onSessionModeUpdated(), this);

        this._restore();
        this.sync();
    }

    // Time without input after which the policy locks, null for never
    _readThreshold() {
        const idleDelay = this._sessionSettings.get_uint(IDLE_DELAY_KEY);
        if (!Main.screenShield || idleDelay === 0 ||
            !this._screensaverSettings.get_boolean(LOCK_ENABLED_KEY) ||
            this._lockdownSettings.get_boolean(DISABLE_LOCK_KEY)) {
            return null;
        }

        const lockDelay = Math.max(SHELL_MIN_LOCK_DELAY,
            this._screensaverSettings.get_uint(LOCK_DELAY_KEY));
        return (idleDelay + lockDelay) * 1000;
    }

    _onPolicyChanged() {
        const threshold = this._readThreshold();
        if (threshold !== this._threshold) {
            this._threshold = threshold;
            this._lockAt = null;
            this.sync();
        }
    }

    _onSessionModeUpdated() {
        if (this._locked === Main.sessionMode.isLocked) {
            return;
        }

        this._locked = Main.sessionMode.isLocked;
        this._forgetInput();
        if (!this._locked) {
            // Unlocking counts as input, however it was done
            this._lastInput = monotonicTime();
            this._lastChange = this._lastInput;
            this._watchInput();
        }
        this.sync();
    }

    /**
     * Keep the time of the last input. Call this before every change that
     * restarts Mutter's idle time.
     */
    keepLastInput() {
        if (Main.sessionMode.isLocked) {
            return;
        }

        const now = monotonicTime();
        this._lastInput ??= now - this._getIdleTime();
        this._lastChange = now;
        this._watchInput();
    }

    // Take over from an instance that was destroyed since the last input
    _restore() {
        const saved = this._session.lock;
        this._session.lock = null;
        if (saved && monotonicTime() - this._getIdleTime() <= saved.at + SETTLE_MS) {
            this._lastInput = saved.lastInput;
            this._lastChange = saved.lastChange;
            this._watchInput();
        }
    }

    _getIdleTime() {
        return Number(this._idleMonitor.get_idletime());
    }

    _watchInput() {
        if (this._watchId === 0) {
            this._watchId = this._idleMonitor.add_user_active_watch(() => {
                // Mutter removes this kind of watch after its first call
                this._watchId = 0;
                this._forgetInput();
                this.sync();
            });
        }
    }

    // Back to Mutter's idle time
    _forgetInput() {
        this._lastInput = null;
        this._lockAt = null;
        if (this._watchId !== 0) {
            this._idleMonitor.remove_watch(this._watchId);
            this._watchId = 0;
        }
    }

    /**
     * Continue the countdown. Safe to call at any time: everything is derived
     * from the last input, so a call never extends the countdown.
     */
    sync() {
        this._advance(false);
    }

    _advance(systemChecked) {
        this._clearTimeout();

        const { blocksIdle } = this._inhibitor;
        if (this._threshold === null || this._locked || (!blocksIdle && this._lastInput === null)) {
            this._lockAt = null;
            this._hideWarning();
            return;
        }

        const now = monotonicTime();
        const due = this._lockAt ??
            (this._lastInput ?? now - this._getIdleTime()) + this._threshold;
        if (due - now > WARNING_MS) {
            this._hideWarning();
            this._schedule(due - now - WARNING_MS);
            return;
        }

        if (!blocksIdle && this._lockAt === null &&
            this._lastChange - this._lastInput < SMALL_DELAY_MS) {
            // GNOME Shell locks at practically the same time
            this._forgetInput();
            this._hideWarning();
            return;
        }

        const starting = this._lockAt === null;
        if (!blocksIdle && !systemChecked && (starting || now >= due)) {
            this._checkSystem();
            return;
        }

        if (starting) {
            // Always give the full warning, also when the lock is overdue
            this._lockAt = now + WARNING_MS;
            this._lastInput ??= now - this._getIdleTime();
            this._watchInput();
        } else if (now >= due) {
            this._lock();
            return;
        }

        const left = this._lockAt - now;
        this._showWarning(left);
        this._schedule(Math.min(left, WARNING_STEP_MS));
    }

    /* Caffeine no longer blocks idle here. Another program may do so, for
       example a video player; the system would not lock then either. */
    _checkSystem() {
        if (this._checking) {
            return;
        }

        this._checking = true;
        this._inhibitor.isIdleInhibited((inhibited) => {
            this._checking = false;
            if (this._destroyed) {
                return;
            }
            if (inhibited && !this._inhibitor.blocksIdle) {
                this._forgetInput();
            }
            this._advance(true);
        });
    }

    _lock() {
        this._hideWarning();
        this._lockAt = monotonicTime() + RETRY_MS;
        try {
            Main.screenShield.lock(true);
        } catch (error) {
            console.error(`Caffeine: locking failed: ${error.message}`);
        }
        // Locking can disable this extension, and it ends the countdown
        if (!this._destroyed) {
            this.sync();
        }
    }

    _showWarning(left) {
        this._warningShown = true;
        showOsd(Gio.ThemedIcon.new(WarningIcon), _('Screen locks soon'), left / WARNING_MS);
    }

    _hideWarning() {
        if (this._warningShown) {
            this._warningShown = false;
            hideOsd();
        }
    }

    _schedule(delay) {
        // Round up so the check never runs early
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
            Math.max(1, Math.ceil(delay)), () => {
                this._timeoutId = 0;
                this.sync();
                return GLib.SOURCE_REMOVE;
            });
        GLib.Source.set_name_by_id(this._timeoutId, '[caffeine] lock check');
    }

    _clearTimeout() {
        if (this._timeoutId !== 0) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = 0;
        }
    }

    destroy() {
        this._destroyed = true;
        this._sessionSettings.disconnectObject(this);
        this._screensaverSettings.disconnectObject(this);
        this._lockdownSettings.disconnectObject(this);
        Main.sessionMode.disconnectObject(this);

        this._session.lock = this._lastInput === null || Main.sessionMode.isLocked
            ? null
            : { lastInput: this._lastInput, lastChange: this._lastChange, at: monotonicTime() };
        this._clearTimeout();
        this._forgetInput();
        this._hideWarning();
    }
}
