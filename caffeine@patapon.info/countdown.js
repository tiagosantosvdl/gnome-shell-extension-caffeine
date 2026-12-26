// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';

// A timeout may fire slightly before the whole second it was set for
const SLACK_MS = 50;
// Smaller differences between the clocks are drift, larger ones a clock change
const CLOCK_CHANGE_MS = 1000;

const realTime = () => GLib.get_real_time() / 1000;
const monotonicTime = () => GLib.get_monotonic_time() / 1000;

/* The countdown follows the wall clock, which includes the time the computer
   was suspended. The deadline is kept in the session state, so a new instance
   can resume it. */
export class Countdown {
    constructor(session, onTick, onEnd) {
        this._session = session;
        this._onTick = onTick;
        this._onEnd = onEnd;
        this._timeoutId = 0;
    }

    get running() {
        return this._session.timer !== null;
    }

    // Selected duration of the running countdown in seconds, 0 without one
    get duration() {
        return this._session.timer?.duration ?? 0;
    }

    start(seconds) {
        const real = realTime();
        this._session.timer = {
            duration: seconds,
            deadline: real + seconds * 1000,
            real,
            monotonic: monotonicTime()
        };
        this._tick();
    }

    resume() {
        if (this.running) {
            this._tick();
        }
    }

    stop() {
        this._clearTimeout();
        this._session.timer = null;
    }

    _tick() {
        this._clearTimeout();

        const { timer } = this._session;
        const real = realTime();
        const monotonic = monotonicTime();
        // A clock set back would lengthen the countdown
        const change = (real - timer.real) - (monotonic - timer.monotonic);
        if (change < -CLOCK_CHANGE_MS) {
            timer.deadline += change;
        }
        timer.real = real;
        timer.monotonic = monotonic;

        const remaining = timer.deadline - real;
        const seconds = Math.ceil((remaining - SLACK_MS) / 1000);
        if (seconds <= 0) {
            this.stop();
            this._onEnd();
            return;
        }

        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
            Math.max(1, Math.ceil(remaining - (seconds - 1) * 1000)), () => {
                this._timeoutId = 0;
                this._tick();
                return GLib.SOURCE_REMOVE;
            });
        GLib.Source.set_name_by_id(this._timeoutId, '[caffeine] countdown');
        this._onTick(seconds);
    }

    _clearTimeout() {
        if (this._timeoutId !== 0) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = 0;
        }
    }

    // The deadline stays in the session state
    destroy() {
        this._clearTimeout();
    }
}
