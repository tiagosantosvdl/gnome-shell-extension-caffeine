// SPDX-License-Identifier: GPL-2.0-or-later

/* GNOME Shell keeps extension modules loaded for its whole life. It also
   disables and re-enables extensions on its own, for example when another
   extension is switched off. This object outlives such a cycle, so the manual
   state, the timer and the lock countdown continue where they were. */
export const sessionState = {
    // Caffeine has run before in this GNOME Shell process
    started: false,
    // Switched on by hand
    userEnabled: false,
    // Triggers that were active when the user switched Caffeine off
    ignoredReasons: [],
    // Application that triggers Caffeine
    triggerApp: null,
    // A media player was playing; its watcher needs a moment to find out again
    mprisPlaying: false,
    // The user resumed Night Light while Caffeine wanted it paused
    nightLightDeclined: false,
    // Running countdown, see countdown.js
    timer: null,
    // Last real input, see lockTimer.js
    lock: null
};
