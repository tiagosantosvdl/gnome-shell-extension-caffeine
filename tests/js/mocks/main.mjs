import { Actor } from './actor.mjs';
import { PACKAGE_VERSION } from './config.mjs';
import { clock } from './glib.mjs';
import Shell from './shell.mjs';
import { Signals } from './signals.mjs';
import { idleMonitor, policy } from './system.mjs';

export let actionMode = Shell.ActionMode.NORMAL;

export function setActionMode(mode) {
    actionMode = mode;
}

// The status area: privacy icons, external icons, then GNOME's own icons.
// GNOME fills it at login, before or after the extensions start.
const VISIBLE = ['network', 'volumeOutput', 'system'];
export const quickSettings = {
    reset({ ready = true } = {}) {
        this._indicators = new Actor({ name: 'indicators' });
        this._brightness = undefined;
        this.items = [];
        this.closed = [];
        this.menu = { close: animation => this.closed.push(animation) };
        if (ready) this.finishLogin();
    },
    finishLogin() {
        const create = name => new Actor({ name, visible: VISIBLE.includes(name) });
        for (const [index, name] of ['remoteAccess', 'camera', 'volumeInput', 'location'].entries()) {
            this._indicators.insert_child_at_index(create(name), index);
        }
        this._brightness = create('brightness');
        this._indicators.add_child(this._brightness);
        for (const name of ['nightLight', 'network', 'darkMode', 'volumeOutput', 'system']) {
            this._indicators.add_child(create(name));
        }
    },
    addExternalIndicator(indicator) {
        this._indicators.insert_child_below(indicator, this._brightness ?? null);
        this.items.push(...indicator.quickSettingsItems);
    },
    find(name) {
        return this._indicators.get_children().find(actor => actor.name === name);
    },
    // Names of the visible icons from left to right
    order() {
        return this._indicators.get_children().filter(actor => actor.visible)
            .map(actor => actor.name ?? 'caffeine');
    }
};

export const panel = { statusArea: { quickSettings } };

class SessionMode extends Signals {
    reset() {
        this._handlers = new Map();
        this.isLocked = false;
        this.allowSettings = true;
    }

    // Switching the mode reports twice
    setLocked(isLocked) {
        this.isLocked = isLocked;
        this.allowSettings = !isLocked;
        this.emit('updated');
        this.emit('updated');
    }
}
export const sessionMode = new SessionMode();

// Every lock is recorded with its time and who asked for it
export const screenShield = {
    reset() {
        this.locks = [];
        this.working = true;
        idleMonitor.onSystemLock = () => this._lock('gnome');
    },
    lock() {
        this._lock('caffeine');
    },
    _lock(by) {
        if (sessionMode.isLocked || policy.get('disable-lock-screen')) return;
        this.locks.push({ by, at: clock.now(), worked: this.working });
        if (this.working) sessionMode.setLocked(true);
    },
    // Unlocking takes input
    unlock() {
        idleMonitor.input();
        sessionMode.setLocked(false);
    }
};

const HIDE_AFTER_MS = 1500;
export const osdWindowManager = {
    reset() {
        this.messages = [];
        this.visibleUntil = 0;
    },
    show(monitor, icon, label, level, maxLevel) {
        if (parseInt(PACKAGE_VERSION) >= 49) throw new Error('show() is for GNOME 48 and earlier');
        if (monitor !== -1) throw new Error('Not on all monitors');
        this._show(icon, label, level, maxLevel);
    },
    showAll(icon, label, level, maxLevel) {
        if (parseInt(PACKAGE_VERSION) < 49) throw new Error('showAll() is for GNOME 49 and later');
        this._show(icon, label, level, maxLevel);
    },
    _show(icon, label, level, maxLevel) {
        if (maxLevel !== 1) throw new Error('Unexpected maximum level');
        this.messages.push({ icon, label, level, at: clock.now() });
        this.visibleUntil = clock.now() + HIDE_AFTER_MS;
    },
    hideAll() {
        this.visibleUntil = 0;
    },
    get visibleLabel() {
        return clock.now() < this.visibleUntil ? this.messages.at(-1).label : null;
    },
    get labels() {
        return this.messages.map(message => message.label);
    }
};

export const wm = {
    reset() {
        this.keybindings = new Map();
        this.failing = false;
    },
    addKeybinding(name, settings, _flags, _modes, handler) {
        if (this.failing) throw new Error('No keybindings');
        settings.get_strv(name);
        this.keybindings.set(name, handler);
    },
    removeKeybinding(name) {
        this.keybindings.delete(name);
    }
};

// Only Dash to Panel's state matters; state 1 is ACTIVE
class ExtensionManager extends Signals {
    reset() {
        this._handlers = new Map();
        this.extensions = new Map();
    }

    lookup(uuid) {
        return this.extensions.get(uuid);
    }

    set(uuid, extension) {
        this.extensions.set(uuid, { uuid, ...extension });
        this.emit('extension-state-changed', this.extensions.get(uuid));
    }
}
export const extensionManager = new ExtensionManager();

export function resetShell(options) {
    actionMode = Shell.ActionMode.NORMAL;
    quickSettings.reset(options);
    for (const part of [sessionMode, screenShield, osdWindowManager, wm, extensionManager]) part.reset();
}
resetShell();
