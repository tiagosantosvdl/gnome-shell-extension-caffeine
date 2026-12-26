/* -*- mode: js2 - indent-tabs-mode: nil - js2-basic-offset: 4 -*- */
// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
/* jshint multistr:true */
/* jshint esnext:true */
/* exported CaffeineExtension */
/**
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 *  This program is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 *  GNU General Public License for more details.
 *
 *  You should have received a copy of the GNU General Public License
 *  along with this program.  If not, see <http://www.gnu.org/licenses/>.
 **/

'use strict';

import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';
import Meta from 'gi://Meta';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

import { Extension, gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import { Countdown } from './countdown.js';
import { INHIBIT_IDLE, INHIBIT_NONE, INHIBIT_SUSPEND, SessionInhibitor } from './inhibitor.js';
import { LockTimer } from './lockTimer.js';
import { MprisPlayer } from './mprisMediaPlayer2.js';
import { NightLight } from './nightLight.js';
import { showOsd } from './osd.js';
import { MANAGED_CLASS, PanelSpacing, applySpacing, isInVerticalPanel } from './panelSpacing.js';
import { sessionState } from './sessionState.js';
import { PopupAnimation } from 'resource:///org/gnome/shell/ui/boxpointer.js';

import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
const QuickSettingsMenu = Main.panel.statusArea.quickSettings;
const ShellVersion = parseFloat(Config.PACKAGE_VERSION);

const INHIBIT_APPS_KEY = 'inhibit-apps';
const SHOW_INDICATOR_KEY = 'show-indicator';
const SHOW_NOTIFICATIONS_KEY = 'show-notifications';
const SHOW_TIMER_KEY = 'show-timer';
const SHOW_TOGGLE_KEY = 'show-toggle';
const DURATION_TIMER_LIST = 'duration-timer-list';
const USER_ENABLED_KEY = 'user-enabled';
const RESTORE_KEY = 'restore-state';
const FULLSCREEN_KEY = 'enable-fullscreen';
const MPRIS_KEY = 'enable-mpris';
const NIGHT_LIGHT_KEY = 'nightlight-control';
const TOGGLE_SHORTCUT = 'toggle-shortcut';
const TIMER_KEY = 'countdown-timer';
const SCREEN_BLANK = 'screen-blank';
const TRIGGER_APPS_MODE = 'trigger-apps-mode';
const INDICATOR_POSITION = 'indicator-position';
const INDICATOR_INDEX = 'indicator-position-index';
const INDICATOR_POS_MAX = 'indicator-position-max';
const CLI_TOGGLE_KEY = 'cli-toggle';

// How long the media players of a running session take to report again
const MPRIS_SETTLE_SECONDS = 2;
// How long the focus may take to move from one window to another
const FOCUS_SETTLE_MS = 1000;

const ActionsPath = '/icons/hicolor/scalable/actions/';
const DisabledIcon = 'my-caffeine-off-symbolic';
const EnabledIcon = 'my-caffeine-on-symbolic';
const TimerMenuIcon = 'stopwatch-symbolic';
const TimerIcons = [
    'caffeine-short-timer-symbolic',
    'caffeine-medium-timer-symbolic',
    'caffeine-long-timer-symbolic'
];
const InfiniteTimerIcon = 'caffeine-infinite-timer-symbolic';

const ControlContext = {
    NEVER: 0,
    ALWAYS: 1,
    FOR_APPS: 2
};

const ShowIndicator = {
    ONLY_ACTIVE: 0,
    ALWAYS: 1,
    NEVER: 2
};

const AppsTrigger = {
    ON_RUNNING: 0,
    ON_FOCUS: 1,
    ON_ACTIVE_WORKSPACE: 2
};

const InhibitorManager = GObject.registerClass({
    Signals: {
        // The state or the application that triggers it changed
        'update': {}
    }
}, class InhibitorManager extends GObject.Object {
    _init(settings, session) {
        super._init();

        this._settings = settings;
        this._session = session;
        this._appSystem = Shell.AppSystem.get_default();

        // Active reasons, without the ones the user switched off
        this._reasons = [];
        this._inhibitor = null;
        this._lockTimer = null;
        this._nightLight = null;
        this._nightLightChange = null;
        this._locked = false;
        this._started = false;

        // Trigger applications
        this._triggerApps = [];
        this._triggerMode = null;
        this._triggerOwner = {};
        this._focusTimeoutId = 0;
        this._mprisTimeoutId = 0;

        // State of the last 'update' signal
        this._emittedState = false;
        this._emittedApp = null;
    }

    start() {
        this._inhibitor = new SessionInhibitor(
            () => this._lockTimer.keepLastInput(),
            () => {
                this._lockTimer.sync();
                this._emitIfChanged();
            });
        this._lockTimer = new LockTimer(this._session, this._inhibitor);
        this._nightLight = new NightLight(this._session);

        // Update state when extension settings changed
        this._settings.connectObject(
            `changed::${SCREEN_BLANK}`,
            () => this._updateState(),
            `changed::${FULLSCREEN_KEY}`,
            () => this._updateState(),
            `changed::${MPRIS_KEY}`,
            () => this._syncMpris(),
            `changed::${NIGHT_LIGHT_KEY}`,
            () => this._updateState(),
            `changed::${INHIBIT_APPS_KEY}`,
            () => this._onTriggerAppsChanged(),
            `changed::${TRIGGER_APPS_MODE}`,
            () => this._onTriggerAppsChanged(), this);

        // Update state when fullscreened
        global.display.connectObject('in-fullscreen-changed', () => this._updateState(), this);

        // Update the inhibit flags when the screen is locked or unlocked. The
        // lock timer listens to the same signal and is connected before.
        this._locked = Main.sessionMode.isLocked;
        Main.sessionMode.connectObject('updated', () => {
            if (this._locked !== Main.sessionMode.isLocked) {
                this._locked = Main.sessionMode.isLocked;
                this._updateState();
            }
        }, this);

        this._started = true;
        this._startMpris();
        this._onTriggerAppsChanged();
    }

    _startMpris() {
        if (!this._settings.get_boolean(MPRIS_KEY)) {
            return;
        }

        this._watchMpris();
        if (this._session.mprisPlaying) {
            // The new watcher does not know the players yet
            this._mprisTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
                MPRIS_SETTLE_SECONDS, () => {
                    this._mprisTimeoutId = 0;
                    this._updateState();
                    return GLib.SOURCE_REMOVE;
                });
            GLib.Source.set_name_by_id(this._mprisTimeoutId, '[caffeine] media players');
        }
    }

    _watchMpris() {
        MprisPlayer.Get().connectIsPlaying((_isPlaying) => {
            this._clearMprisTimeout();
            this._updateState();
        });
    }

    _syncMpris() {
        const enable = this._settings.get_boolean(MPRIS_KEY);
        if (enable === MprisPlayer.isActive) {
            return;
        }

        if (enable) {
            this._watchMpris();
        } else {
            this._clearMprisTimeout();
            MprisPlayer.Destroy();
        }
        this._updateState();
    }

    _clearMprisTimeout() {
        if (this._mprisTimeoutId !== 0) {
            GLib.Source.remove(this._mprisTimeoutId);
            this._mprisTimeoutId = 0;
        }
    }

    _onTriggerAppsChanged() {
        const wasActive = this._triggerApps.length !== 0;
        const oldMode = this._triggerMode;
        this._triggerApps = this._settings.get_strv(INHIBIT_APPS_KEY);
        this._triggerMode = this._settings.get_enum(TRIGGER_APPS_MODE);

        const isActive = this._triggerApps.length !== 0;
        if (isActive !== wasActive || this._triggerMode !== oldMode) {
            this._disconnectTriggerSignals();
            if (isActive) {
                this._connectTriggerSignals();
            }
        }
        this._updateState();
    }

    _connectTriggerSignals() {
        this._appSystem.connectObject(
            'app-state-changed', () => this._updateState(), this._triggerOwner);

        // Only connect to relevant signals for the selected trigger
        switch (this._triggerMode) {
        case AppsTrigger.ON_FOCUS:
            global.display.connectObject(
                'notify::focus-window', () => this._updateState(), this._triggerOwner);
            break;
        case AppsTrigger.ON_ACTIVE_WORKSPACE:
            global.workspace_manager.connectObject(
                'workspace-switched', () => this._updateState(), this._triggerOwner);
            global.display.connectObject(
                'restacked', () => this._updateState(), this._triggerOwner);
            break;
        }
    }

    _disconnectTriggerSignals() {
        this._appSystem.disconnectObject(this._triggerOwner);
        global.display.disconnectObject(this._triggerOwner);
        global.workspace_manager.disconnectObject(this._triggerOwner);
        this._clearFocusTimeout();
    }

    _findRunningApp() {
        for (const app of this._appSystem.get_running()) {
            const appId = app.get_id();
            if (this._triggerApps.includes(appId)) {
                return appId;
            }
        }

        return null;
    }

    _findFocusedApp() {
        const focusedApp = Shell.WindowTracker.get_default().focus_app;
        if (focusedApp !== null || global.display.focus_window !== null) {
            this._clearFocusTimeout();
            const appId = focusedApp?.get_id();
            return this._triggerApps.includes(appId) ? appId : null;
        }

        /* Nothing has the focus. That happens for a moment between two windows,
           and for longer behind the lock screen and, on X11, behind a dialog of
           the desktop. The last application keeps the focus until then. */
        const lastApp = this._session.triggerApp;
        const isRunning = lastApp !== null && this._triggerApps.includes(lastApp) &&
            this._appSystem.lookup_app(lastApp)?.get_state() === Shell.AppState.RUNNING;
        if (!isRunning || this._locked) {
            this._clearFocusTimeout();
            return isRunning ? lastApp : null;
        }

        if (this._focusTimeoutId === 0) {
            this._focusTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
                FOCUS_SETTLE_MS, () => {
                    this._focusTimeoutId = 0;
                    if (Main.actionMode === Shell.ActionMode.NORMAL) {
                        this._session.triggerApp = null;
                    }
                    this._updateState();
                    return GLib.SOURCE_REMOVE;
                });
            GLib.Source.set_name_by_id(this._focusTimeoutId, '[caffeine] focus');
        }
        return lastApp;
    }

    _clearFocusTimeout() {
        if (this._focusTimeoutId !== 0) {
            GLib.Source.remove(this._focusTimeoutId);
            this._focusTimeoutId = 0;
        }
    }

    _findActiveApp() {
        const activeWorkspace = global.workspace_manager.get_active_workspace();
        return this._triggerApps.find((appId) =>
            this._appSystem.lookup_app(appId)?.is_on_workspace(activeWorkspace)) ?? null;
    }

    // Find any selected app that meets the trigger
    _findTriggerApp() {
        if (this._triggerApps.length === 0) {
            return null;
        }

        switch (this._triggerMode) {
        case AppsTrigger.ON_RUNNING:
            return this._findRunningApp();
        case AppsTrigger.ON_FOCUS:
            return this._findFocusedApp();
        case AppsTrigger.ON_ACTIVE_WORKSPACE:
            return this._findActiveApp();
        default:
            return null;
        }
    }

    _getInhibitReasons() {
        const reasons = [];
        if (this._settings.get_boolean(FULLSCREEN_KEY) && this.isFullscreen()) {
            reasons.push('fullscreen');
        }

        this._session.mprisPlaying = MprisPlayer.isActive &&
            (MprisPlayer.Get().isPlaying || this._mprisTimeoutId !== 0);
        if (this._session.mprisPlaying) {
            reasons.push('mpris');
        }

        if (this._session.userEnabled) {
            reasons.push('user');
        }

        // Save any responsible app and update reasons
        this._session.triggerApp = this._findTriggerApp();
        if (this._session.triggerApp !== null) {
            reasons.push('app');
        }

        return reasons;
    }

    _updateState() {
        if (!this._started) {
            return;
        }

        const activeReasons = this._getInhibitReasons();

        // If any ignored reasons are no longer active, stop ignoring them
        const ignoredReasons = this._session.ignoredReasons
            .filter((reason) => activeReasons.includes(reason));
        this._session.ignoredReasons = ignoredReasons;

        this._reasons = activeReasons.filter((reason) => !ignoredReasons.includes(reason));

        // Both do nothing when the result is the same as before
        this._nightLightChange = this._nightLight.setPaused(this._wantsNightLightPaused());
        this._inhibitor.setFlags(this._getInhibitFlags());

        // Let indicator know that either the state or the app may have changed
        this._emitIfChanged();
        this._nightLightChange = null;
    }

    // Whether a setting for "never", "always" or "for apps" applies now
    _isControlled(key) {
        const control = this._settings.get_enum(key);
        return control === ControlContext.ALWAYS ||
            (control === ControlContext.FOR_APPS && this._reasons.includes('app'));
    }

    _wantsNightLightPaused() {
        return this._reasons.length !== 0 && this._isControlled(NIGHT_LIGHT_KEY);
    }

    _getInhibitFlags() {
        if (this._reasons.length === 0) {
            return INHIBIT_NONE;
        }

        // Let the screen turn off when that is allowed, and always behind the
        // lock screen. The computer still does not suspend then.
        return this._locked || this._isControlled(SCREEN_BLANK) ? INHIBIT_SUSPEND : INHIBIT_IDLE;
    }

    _emitIfChanged() {
        const state = this.getInhibitState();
        const app = this.getInhibitApp();
        if (state !== this._emittedState || app !== this._emittedApp) {
            this._emittedState = state;
            this._emittedApp = app;
            this.emit('update');
        }
    }

    isFullscreen() {
        const monitorCount = global.display.get_n_monitors();
        for (let i = 0; i < monitorCount; i++) {
            if (global.display.get_monitor_in_fullscreen(i)) {
                return true;
            }
        }

        return false;
    }

    // 'paused' or 'resumed' while an 'update' signal reports such a change
    getNightLightChange() {
        return this._nightLightChange;
    }

    // An open request counts as active, so the state follows a click at once
    getInhibitState() {
        return this._reasons.length !== 0 && !this._inhibitor.failed;
    }

    // The application that keeps Caffeine active, if any
    getInhibitApp() {
        return this._reasons.includes('app') ? this._session.triggerApp : null;
    }

    /**
     * Change the manual state.
     *
     * @param {boolean} enabled Whether Caffeine is switched on by hand
     * @param {boolean} ignoreTriggers When switching off, also ignore the
     *   triggers that are active now, until they have ended
     */
    setUserEnabled(enabled, ignoreTriggers = true) {
        this._session.userEnabled = enabled;
        if (!enabled && ignoreTriggers) {
            this._session.ignoredReasons = this._getInhibitReasons();
        }

        this._updateState();
    }

    destroy() {
        this._started = false;
        this._settings.disconnectObject(this);
        global.display.disconnectObject(this);
        Main.sessionMode.disconnectObject(this);
        this._disconnectTriggerSignals();
        this._clearMprisTimeout();
        MprisPlayer.Destroy();

        // The lock timer has to see that the inhibitor is released
        this._inhibitor?.destroy();
        this._lockTimer?.destroy();
        this._nightLight?.destroy();
    }
});

const CaffeineToggle = GObject.registerClass({
    Signals: {
        'timer-clicked': {}
    }
}, class CaffeineToggle extends QuickSettings.QuickMenuToggle {
    _init(Me) {
        super._init({
            'title': _('Caffeine'),
            toggleMode: false
        });

        this._settings = Me._settings;
        this._path = Me.path;

        // Icons
        this.finalTimerMenuIcon = TimerMenuIcon;
        this._iconActivated = Gio.ThemedIcon.new(EnabledIcon);
        this._iconDeactivated = Gio.ThemedIcon.new(DisabledIcon);
        this._iconTheme = new St.IconTheme();
        if (!this._iconTheme.has_icon(TimerMenuIcon)) {
            this.finalTimerMenuIcon =
                Gio.icon_new_for_string(`${this._path}${ActionsPath}${TimerMenuIcon}.svg`);
        }
        if (!this._iconTheme.has_icon(EnabledIcon)) {
            this._iconActivated = Gio.icon_new_for_string(`${this._path}${ActionsPath}${EnabledIcon}.svg`);
        }
        if (!this._iconTheme.has_icon(DisabledIcon)) {
            this._iconDeactivated = Gio.icon_new_for_string(`${this._path}${ActionsPath}${DisabledIcon}.svg`);
        }
        this.updateIcon();

        // Set up entry
        this.menu.setHeader(this.finalTimerMenuIcon, _('Caffeine Timer'), null);

        // Add elements
        this._itemsSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._itemsSection);

        // Add an entry-point for more settings
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const settingsItem = this.menu.addAction(_('Settings'), () => Me._openPreferences());

        // Ensure the settings are unavailable when the screen is locked
        settingsItem.visible = Main.sessionMode.allowSettings;
        this.menu._settingsActions[Me.uuid] = settingsItem;

        // Init Timers
        this._durations = [];
        this._timerItems = new Map();
        this._syncTimers();

        // Bind signals
        this._settings.connectObject(
            `changed::${TIMER_KEY}`,
            () => this._sync(),
            `changed::${DURATION_TIMER_LIST}`,
            () => this._onDurationsChanged(),
            `changed::${SHOW_TOGGLE_KEY}`,
            () => this._updateVisibility(),
            this);
        Main.sessionMode.connectObject('updated', () => this._updateVisibility(), this);
        this.connect('destroy', () => {
            this._iconActivated = null;
            this._iconDeactivated = null;
            this.gicon = null;
        });

        // Set menu visibility
        this._updateVisibility();
    }

    // Caffeine cannot be switched behind the lock screen
    _updateVisibility() {
        this.visible = this._settings.get_boolean(SHOW_TOGGLE_KEY) && !Main.sessionMode.isLocked;
    }

    _getDurations() {
        return this._settings.get_value(DURATION_TIMER_LIST).deepUnpack();
    }

    _onDurationsChanged() {
        // The signal is also sent when the list is written again unchanged
        if (JSON.stringify(this._getDurations()) === JSON.stringify(this._durations)) {
            return;
        }

        this._syncTimers();

        // The selected duration is gone
        const selected = this._settings.get_int(TIMER_KEY);
        if (selected !== 0 && !this._durations.includes(selected)) {
            this._settings.set_int(TIMER_KEY, 0);
        }
    }

    _syncTimers() {
        this._itemsSection.removeAll();
        this._timerItems.clear();
        this._durations = this._getDurations();

        // Create menu timer, with '0' for the 'infinite' entry (no timer)
        for (const [index, timer] of [...this._durations, 0].entries()) {
            let label = null;
            if (timer === 0) {
                label = _('Infinite');
            } else {
                const hours = Math.floor(timer / 3600);
                const minutes = Math.floor((timer % 3600) / 60);
                switch (hours) {
                case 0:
                    break;
                case 1:
                    label = hours + _(' hour ');
                    break;
                default:
                    label = hours + _(' hours ');
                    break;
                }
                switch (minutes) {
                case 0:
                    break;
                case 1:
                    label = label + minutes + _(' minute');
                    break;
                default:
                    label = label + minutes + _(' minutes');
                    break;
                }
            }
            if (!label) {
                continue;
            }
            const iconName = timer === 0
                ? InfiniteTimerIcon
                : TimerIcons[Math.min(index, TimerIcons.length - 1)];
            let icon = Gio.ThemedIcon.new(iconName);
            if (!this._iconTheme.has_icon(iconName)) {
                icon = Gio.icon_new_for_string(`${this._path}${ActionsPath}${iconName}.svg`);
            }
            const item = new PopupMenu.PopupImageMenuItem(label, icon);
            item.connectObject('activate', () => this._checkTimer(timer), this);
            this._timerItems.set(timer, item);
            this._itemsSection.addMenuItem(item);
        }

        // Select active duration
        this._sync();
    }

    _sync() {
        const activeTimerId = this._settings.get_int(TIMER_KEY);
        for (const [timerId, item] of this._timerItems) {
            item.setOrnament(timerId === activeTimerId
                ? PopupMenu.Ornament.CHECK
                : PopupMenu.Ornament.NONE);
        }
    }

    _checkTimer(timerId) {
        if (Main.sessionMode.isLocked) {
            return;
        }

        this._settings.set_int(TIMER_KEY, timerId);
        this.emit('timer-clicked');
    }

    updateIcon() {
        if (this.checked) {
            this.gicon = this._iconActivated;
        } else {
            this.gicon = this._iconDeactivated;
        }
    }
});

const Caffeine = GObject.registerClass(
class Caffeine extends QuickSettings.SystemIndicator {
    // Creates only what destroy() can take down before start()
    _init(Me) {
        super._init();

        this._appSystem = Shell.AppSystem.get_default();
        this._indicator = this._addIndicator();
        this._settings = Me._settings;
        this._session = sessionState;
        this._state = false;
        this._silent = false;
        this._remaining = null;
        this._spacing = null;
        this._inhibitorManager = null;
        this._positionIdleId = 0;

        // Add indicator label for the timer
        this._timerLabel = new St.Label({
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER
        });
        this._timerLabel.visible = false;
        this.add_child(this._timerLabel);

        // Space the icon and timer from Dash to Panel's status item spacing
        // while it is active; Dash to Panel leaves marked actors alone.
        this.add_style_class_name(MANAGED_CLASS);
        this.connectObject('notify::mapped', () => this._applySpacing(), this);
        // The icon and timer are paired only while the timer is shown.
        this._timerLabel.connectObject('notify::visible', () => this._applySpacing(), this);

        // Icons
        this._iconActivated = Gio.ThemedIcon.new(EnabledIcon);
        this._iconDeactivated = Gio.ThemedIcon.new(DisabledIcon);
        this._iconTheme = new St.IconTheme();
        if (!this._iconTheme.has_icon(EnabledIcon)) {
            this._iconActivated = Gio.icon_new_for_string(`${Me.path}${ActionsPath}${EnabledIcon}.svg`);
        }
        if (!this._iconTheme.has_icon(DisabledIcon)) {
            this._iconDeactivated = Gio.icon_new_for_string(`${Me.path}${ActionsPath}${DisabledIcon}.svg`);
        }

        // Show icon
        this._manageShowIndicator();

        // Quick Settings
        this._caffeineToggle = new CaffeineToggle(Me);
        this.quickSettingsItems.push(this._caffeineToggle);

        // Timer of the manual state
        this._countdown = new Countdown(this._session,
            (seconds) => this._onTimerTick(seconds),
            () => this._onTimerEnd());
    }

    start() {
        this._spacing = new PanelSpacing(Main.extensionManager, () => this._applySpacing());
        this._applySpacing();

        this._caffeineToggle.connectObject(
            'clicked', () => this._handleUserToggle(),
            'timer-clicked', () => this._setUserEnabled(true), this);
        this._connectSettings();
        this._connectScroll();
        this._addToPanel();

        // GNOME Shell also disables and enables this extension on its own, for
        // example when another extension is disabled. The manual state and the
        // timer continue then; a new session starts from the saved state.
        const resumed = this._session.started;
        if (!resumed) {
            this._session.started = true;
            this._session.userEnabled = this._settings.get_boolean(RESTORE_KEY) &&
                this._settings.get_boolean(USER_ENABLED_KEY);
        }

        this._inhibitorManager = new InhibitorManager(this._settings, this._session);
        this._inhibitorManager.connectObject('update', () => this._inhibitorUpdated(), this);
        if (resumed) {
            this._countdown.resume();
        } else if (this._session.userEnabled) {
            this._startTimer();
        }

        this._silent = resumed;
        this._inhibitorManager.start();
        this._inhibitorUpdated();
        this._silent = false;
        this._writeBoolean(USER_ENABLED_KEY, this._session.userEnabled);

        // Connect command line toggle
        this._settings.connectObject(
            `changed::${CLI_TOGGLE_KEY}`,
            () => this._commandStateChanged(),
            this);
    }

    _connectSettings() {
        this._settings.connectObject(
            `changed::${TIMER_KEY}`,
            () => this._onDurationSelected(),
            `changed::${SHOW_TIMER_KEY}`,
            () => this._updateTimerDisplay(),
            `changed::${INDICATOR_POSITION}`,
            () => this._updateIndicatorPosition(),
            `changed::${SHOW_INDICATOR_KEY}`,
            () => {
                this._updateTimerDisplay();
                this._manageShowIndicator();
            },
            this);
    }

    // Change user state on icon scroll event
    _connectScroll() {
        this._indicator.reactive = true;
        if (ShellVersion >= 51) {
            const scrollController = new Clutter.ScrollController({
                flags: Clutter.ScrollControllerFlags.DISCRETE |
                    Clutter.ScrollControllerFlags.SCROLL_VERTICAL |
                    Clutter.ScrollControllerFlags.PHYSICAL_DIRECTION
            });
            scrollController.connectObject(
                'scroll', this._handleScrollController.bind(this), this);
            this._indicator.add_action(scrollController);
        } else {
            this._indicator.connectObject('scroll-event',
                (_actor, event) => this._handleScrollEvent(event), this);
        }
    }

    // Add indicator and toggle
    _addToPanel() {
        QuickSettingsMenu.addExternalIndicator(this);
        this._indicatorPosition = this._settings.get_int(INDICATOR_POSITION);
        this._applyIndicatorIndex();
        this._updateMaxPosition();

        // Other indicators are added and removed in groups, and at login in
        // any order. Return to the saved place after each group.
        const [added, removed] = ShellVersion >= 46
            ? ['child-added', 'child-removed']
            : ['actor-added', 'actor-removed'];
        QuickSettingsMenu._indicators.connectObject(
            added, () => this._queuePositionUpdate(),
            removed, () => this._queuePositionUpdate(),
            this);
    }

    _applySpacing() {
        if (!this._spacing) {
            return;
        }
        applySpacing(
            {
                items: [this._indicator, this._timerLabel],
                boxes: [this],
                pairs: [[this._indicator, this._timerLabel]]
            },
            this._spacing.padding,
            isInVerticalPanel(this)
        );
    }

    // Every write wakes the settings service, also when nothing changes
    _writeBoolean(key, value) {
        if (this._settings.get_boolean(key) !== value) {
            this._settings.set_boolean(key, value);
        }
    }

    _writeInt(key, value) {
        if (this._settings.get_int(key) !== value) {
            this._settings.set_int(key, value);
        }
    }

    _commandStateChanged() {
        if (this._settings.get_boolean(CLI_TOGGLE_KEY) === this._state) {
            return;
        }

        this._handleToggleClick();
        // The key keeps showing the state when it did not change
        this._writeBoolean(CLI_TOGGLE_KEY, this._state);
    }

    // A click, scroll or shortcut, which the lock screen does not accept
    _handleUserToggle() {
        if (!Main.sessionMode.isLocked) {
            this._handleToggleClick();
        }
    }

    _handleToggleClick() {
        this._setUserEnabled(!this._state);
    }

    _setUserEnabled(enabled) {
        if (enabled) {
            // Enable timer when toggled on and duration is set
            this._startTimer();
        } else {
            this._countdown.stop();
        }

        this._inhibitorManager.setUserEnabled(enabled);
        this._writeBoolean(USER_ENABLED_KEY, enabled);
        this._updateTimerDisplay();
    }

    _startTimer() {
        const duration = this._settings.get_int(TIMER_KEY);
        if (duration > 0) {
            this._countdown.start(duration);
        } else {
            this._countdown.stop();
        }
    }

    _onTimerTick(seconds) {
        this._remaining = seconds;
        this._updateTimerDisplay();
    }

    // Fullscreen, media players and applications can keep Caffeine active
    _onTimerEnd() {
        this._inhibitorManager.setUserEnabled(false, false);
        this._writeBoolean(USER_ENABLED_KEY, false);
        this._updateTimerDisplay();
    }

    _onDurationSelected() {
        // The signal is also sent when the same duration is written again
        const duration = this._settings.get_int(TIMER_KEY);
        if (this._session.userEnabled && duration !== this._countdown.duration) {
            this._startTimer();
        }
        this._updateTimerDisplay();
    }

    _isOnPanel(indicator) {
        return indicator !== this && indicator.is_visible();
    }

    _updateMaxPosition() {
        // Count the other visible items in the status area
        const indicators = QuickSettingsMenu._indicators.get_children();
        this._writeInt(INDICATOR_POS_MAX,
            indicators.filter((indicator) => this._isOnPanel(indicator)).length);
    }

    // The place in the status area for a position among the visible indicators
    _findIndicatorIndex(position) {
        if (position <= 0) {
            return Math.max(position, -1);
        }

        const others = QuickSettingsMenu._indicators.get_children()
            .filter((indicator) => indicator !== this);
        let visible = 0;
        for (const [index, indicator] of others.entries()) {
            if (this._isOnPanel(indicator)) {
                visible += 1;
            }
            if (visible === position) {
                return index + 1;
            }
        }
        return -1;
    }

    _updateIndicatorPosition() {
        const newPosition = this._settings.get_int(INDICATOR_POSITION);
        if (this._indicatorPosition !== newPosition) {
            this._indicatorPosition = newPosition;
            this._writeInt(INDICATOR_INDEX, this._findIndicatorIndex(newPosition));
            this._applyIndicatorIndex();
        }
        this._updateMaxPosition();
    }

    // Move to the saved place, or to the end when it is negative or too high
    _applyIndicatorIndex() {
        const indicators = QuickSettingsMenu._indicators;
        const last = indicators.get_n_children() - 1;
        const index = this._settings.get_int(INDICATOR_INDEX);
        indicators.set_child_at_index(this, index < 0 ? last : Math.min(index, last));
    }

    _queuePositionUpdate() {
        if (this._positionIdleId !== 0) {
            return;
        }

        this._positionIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._positionIdleId = 0;
            this._applyIndicatorIndex();
            this._updateMaxPosition();
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._positionIdleId, '[caffeine] indicator position');
    }

    _printTimer(seconds) {
        const hours = Math.floor(seconds / 3600).toString().padStart(2, '0');
        const min = Math.floor((seconds % 3600) / 60).toString().padStart(2, '0');
        const sec = Math.floor(seconds % 60).toString().padStart(2, '0');
        return hours !== '00' ? `${hours}:${min}:${sec}` : `${min}:${sec}`;
    }

    // Show the remaining time in the system indicator and the toggle
    _updateTimerDisplay() {
        const isRunning = this._state && this._countdown.running;
        const text = isRunning ? this._printTimer(this._remaining) : null;

        this._timerLabel.text = text ?? '';
        this._timerLabel.visible = isRunning &&
            this._settings.get_boolean(SHOW_TIMER_KEY) &&
            this._settings.get_enum(SHOW_INDICATOR_KEY) !== ShowIndicator.NEVER;
        this._caffeineToggle.menu.setHeader(this._caffeineToggle.finalTimerMenuIcon,
            _('Caffeine Timer'), text);
        this._caffeineToggle.subtitle = text ??
            (this._state ? this._getAppSubtitle() : this._getDurationSubtitle());
    }

    _handleScrollController(_controller, _sprite, _source, _dx, dy) {
        if (dy < 0) {
            this._handleScrollDirection(Clutter.ScrollDirection.UP);
        } else if (dy > 0) {
            this._handleScrollDirection(Clutter.ScrollDirection.DOWN);
        }
    }

    _handleScrollEvent(event) {
        // Undo natural scrolling inversions (available on GNOME 49+)
        let scrollDirection = event.get_scroll_direction();
        if (ShellVersion >= 49) {
            if (event.get_scroll_flags() & Clutter.ScrollFlags.INVERTED) {
                switch (scrollDirection) {
                case Clutter.ScrollDirection.UP:
                    scrollDirection = Clutter.ScrollDirection.DOWN;
                    break;
                case Clutter.ScrollDirection.DOWN:
                    scrollDirection = Clutter.ScrollDirection.UP;
                    break;
                }
            }
        }

        switch (scrollDirection) {
        case Clutter.ScrollDirection.UP:
        case Clutter.ScrollDirection.DOWN:
            this._handleScrollDirection(scrollDirection);
            return Clutter.EVENT_STOP;
        case Clutter.ScrollDirection.SMOOTH:
            // The panel would change the volume or the workspace with it
            return Clutter.EVENT_STOP;
        default:
            return Clutter.EVENT_PROPAGATE;
        }
    }

    _handleScrollDirection(scrollDirection) {
        // User state on - UP, off - DOWN
        if (this._state === (scrollDirection === Clutter.ScrollDirection.DOWN)) {
            this._handleUserToggle();
        }
    }

    _inhibitorUpdated() {
        // Update the tracked state
        const oldState = this._state;
        this._state = this._inhibitorManager.getInhibitState();

        // Sync command state
        this._writeBoolean(CLI_TOGGLE_KEY, this._state);

        // Update the visual state
        this._caffeineToggle.checked = this._state;
        this._caffeineToggle.updateIcon();

        // Send an OSD notification, if enabled and state changed
        if (this._state !== oldState && !this._silent) {
            if (this._settings.get_boolean(SHOW_NOTIFICATIONS_KEY) &&
                !this._inhibitorManager.isFullscreen()) {
                this._sendOSDNotification(this._state);
            }
        }

        // Update indicator, icon and subtitle
        this._updateTimerDisplay();
        this._manageShowIndicator();
        if (this._state !== oldState) {
            this._updateMaxPosition();
        }
    }

    // Call this after hiding the timer: the indicator only hides itself together
    // with its last visible icon
    _manageShowIndicator() {
        if (this._state) {
            this._indicator.visible = this._settings.get_enum(SHOW_INDICATOR_KEY) !== ShowIndicator.NEVER;
            this._indicator.gicon = this._iconActivated;
        } else {
            this._indicator.visible = this._settings.get_enum(SHOW_INDICATOR_KEY) === ShowIndicator.ALWAYS;
            this._indicator.gicon = this._iconDeactivated;
        }
    }

    _sendOSDNotification(state) {
        let message = _('Caffeine enabled');
        let icon = this._iconActivated;
        if (!state) {
            message = _('Caffeine disabled');
            icon = this._iconDeactivated;
        }

        switch (this._inhibitorManager.getNightLightChange()) {
        case 'paused':
            message = message + '. ' + _('Night Light paused');
            break;
        case 'resumed':
            message = message + '. ' + _('Night Light resumed');
            break;
        }

        showOsd(icon, message);
    }

    // The name of the app that keeps Caffeine active
    _getAppSubtitle() {
        const appId = this._inhibitorManager.getInhibitApp();
        return appId === null
            ? null
            : this._appSystem.lookup_app(appId)?.get_name() ?? null;
    }

    // The timer duration selected
    _getDurationSubtitle() {
        const timerDuration = this._settings.get_int(TIMER_KEY);
        if (timerDuration === 0) {
            return null;
        }

        const hours = Math.floor(timerDuration / 3600);
        const min = Math.floor((timerDuration % 3600) / 60);
        let timeLabel = '';
        switch (hours) {
        case 0:
            break;
        case 1:
            timeLabel = hours + _(' hour ');
            break;
        default:
            timeLabel = hours + _(' hours ');
            break;
        }
        switch (min) {
        case 0:
            break;
        case 1:
            timeLabel += min + _(' minute ');
            break;
        default:
            timeLabel += min + _(' minutes ');
            break;
        }
        return timeLabel;
    }

    // Also cleans up after a start() that failed halfway
    destroy() {
        if (this._positionIdleId !== 0) {
            GLib.Source.remove(this._positionIdleId);
            this._positionIdleId = 0;
        }
        QuickSettingsMenu._indicators.disconnectObject(this);
        this._settings.disconnectObject(this);

        this._countdown.destroy();
        this._inhibitorManager?.destroy();
        this._spacing?.destroy();
        this._spacing = null;

        // Remove ToggleMenu
        this.quickSettingsItems.forEach((item) => item.destroy());

        super.destroy();
    }
});

export default class CaffeineExtension extends Extension {
    enable() {
        try {
            this._settings = this.getSettings();
            this._caffeineIndicator = new Caffeine(this);
            this._caffeineIndicator.start();

            // Register shortcut
            Main.wm.addKeybinding(TOGGLE_SHORTCUT, this._settings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.ALL, () => this._caffeineIndicator?._handleUserToggle());
        } catch (error) {
            // GNOME Shell does not call disable() for a failed extension
            this.disable();
            throw error;
        }
    }

    disable() {
        // Unregister shortcut
        Main.wm.removeKeybinding(TOGGLE_SHORTCUT);

        this._caffeineIndicator?.destroy();
        this._caffeineIndicator = null;
        this._settings = null;
    }

    _openPreferences() {
        this.openPreferences();
        if (ShellVersion >= 51) {
            QuickSettingsMenu.menu.close({ fadeOnly: true });
        } else {
            QuickSettingsMenu.menu.close(PopupAnimation.FADE);
        }
    }
}
