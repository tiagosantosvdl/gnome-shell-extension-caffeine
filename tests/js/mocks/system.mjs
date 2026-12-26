// The programs around GNOME Shell that Caffeine works with, on the test clock:
// the lock policy, Mutter's idle monitor, GNOME Session, the Night Light
// service and media players. Each follows the behaviour of GNOME 50.
import { clock } from './glib.mjs';
import { Signals } from './signals.mjs';

const IDLE = 8;
const LATENCY_MS = 1;

const POLICY = {
    'org.gnome.desktop.session': { 'idle-delay': 500 },
    'org.gnome.desktop.screensaver': { 'lock-enabled': true, 'lock-delay': 30 },
    'org.gnome.desktop.lockdown': { 'disable-lock-screen': false }
};

class PolicySettings extends Signals {
    constructor(values) {
        super();
        this.values = { ...values };
    }

    _get(key, type) {
        if (typeof this.values[key] !== type) throw new Error(`No ${type} key ${key}`);
        return this.values[key];
    }

    get_uint(key) {
        return this._get(key, 'number');
    }

    get_boolean(key) {
        return this._get(key, 'boolean');
    }
}

export const policy = {
    reset() {
        this.schemas = Object.fromEntries(Object.entries(POLICY)
            .map(([schema, values]) => [schema, new PolicySettings(values)]));
    },
    find(key) {
        return Object.values(this.schemas).find(settings => key in settings.values);
    },
    get(key) {
        return this.find(key).values[key];
    },
    set(key, value) {
        this.find(key).values[key] = value;
        this.find(key).emit(`changed::${key}`);
    },
    // `dconf update` reports every key, also without a new value
    notifyAll() {
        for (const settings of Object.values(this.schemas)) {
            for (const key of Object.keys(settings.values)) settings.emit(`changed::${key}`);
        }
    }
};

// Mutter restarts the idle time when the inhibitors change and none of them
// blocks idle. Only real input calls the user-active watches, once each.
export const idleMonitor = {
    reset() {
        this.lastEvent = clock.now();
        this.inhibited = false;
        this.watches = new Map();
        this.nextWatch = 0;
        this.shellTimer = null;
        this.onSystemLock = () => {};
        this._waitForIdle();
    },
    get_idletime() {
        return Math.floor(clock.now() - this.lastEvent);
    },
    add_user_active_watch(callback) {
        this.nextWatch += 1;
        this.watches.set(this.nextWatch, callback);
        return this.nextWatch;
    },
    remove_watch(id) {
        if (!this.watches.delete(id)) throw new Error(`Unknown watch ${id}`);
    },
    input() {
        this.lastEvent = clock.now();
        this._waitForIdle();
        for (const [id, callback] of [...this.watches]) {
            callback();
            this.watches.delete(id);
        }
    },
    inhibitorsChanged(flags) {
        this.inhibited = (flags & IDLE) !== 0;
        if (!this.inhibited) this.lastEvent = clock.now();
        // A session that is already idle stays so until there is input
        if (!this.sessionIdle) this._waitForIdle();
    },
    // GNOME Shell's own lock: idle for idle-delay, then lock-delay
    _waitForIdle() {
        clock.cancel(this.shellTimer);
        this.sessionIdle = false;
        const idleDelay = policy.get('idle-delay') * 1000;
        if (this.inhibited || idleDelay === 0) return;
        this.shellTimer = clock.after(this.lastEvent + idleDelay - clock.now(), () => {
            this.sessionIdle = true;
            if (!policy.get('lock-enabled')) return;
            this.shellTimer = clock.after(Math.max(10, policy.get('lock-delay')) * 1000,
                () => this.onSystemLock());
        });
    }
};

// GNOME Session. Requests take LATENCY_MS, or wait for deliver() after hold().
export const sessionManager = {
    reset() {
        this.inhibitors = new Map();
        this.nextCookie = 100;
        this.calls = [];
        this.held = null;
        this.failing = new Set();
        this.flags = 0;
    },
    hold() {
        this.held = [];
    },
    deliver() {
        const held = this.held ?? [];
        this.held = null;
        for (const request of held) request();
    },
    call(name, path, iface, method, parameters, replyType, flags, timeout, cancellable, callback) {
        if (name !== 'org.gnome.SessionManager') throw new Error(`No service ${name}`);
        const args = parameters.deepUnpack();
        this.calls.push(method);
        const request = () => {
            let result;
            try {
                result = { value: this._handle(method, args) };
            } catch (error) {
                result = { error };
            }
            callback(this, result);
        };
        if (this.held) this.held.push(request);
        else clock.after(LATENCY_MS, request);
    },
    call_finish({ value, error }) {
        if (error) throw error;
        return { deepUnpack: () => value };
    },
    _handle(method, args) {
        if (this.failing.has(method)) throw new Error(`${method} refused`);
        switch (method) {
        case 'Inhibit':
            return [this.inhibit(args[0], args[3])];
        case 'Uninhibit':
            this.uninhibit(args[0]);
            return [];
        case 'IsInhibited':
            return [(this.flags & args[0]) !== 0];
        default:
            throw new Error(`Unknown method ${method}`);
        }
    },
    inhibit(app, flags) {
        this.nextCookie += 1;
        this.inhibitors.set(this.nextCookie, { app, flags });
        this._update();
        return this.nextCookie;
    },
    uninhibit(cookie) {
        if (!this.inhibitors.delete(cookie)) throw new Error(`Unknown cookie ${cookie}`);
        this._update();
    },
    _update() {
        const flags = [...this.inhibitors.values()].reduce((all, one) => all | one.flags, 0);
        if (flags !== this.flags) {
            this.flags = flags;
            idleMonitor.inhibitorsChanged(flags);
        }
    },
    // Flags of every inhibitor that Caffeine holds
    caffeine() {
        return [...this.inhibitors.values()]
            .filter(({ app }) => app === 'caffeine-gnome-extension').map(({ flags }) => flags);
    }
};

// org.gnome.SettingsDaemon.Color
class ColorProxy extends Signals {
    constructor() {
        super();
        this.g_name_owner = null;
        this.cache = {};
    }

    load() {
        this.g_name_owner = color.running ? ':1.20' : null;
        this.cache = color.running ? { ...color.properties } : {};
    }

    get NightLightActive() {
        return this.cache.NightLightActive ?? null;
    }

    get DisabledUntilTomorrow() {
        return this.cache.DisabledUntilTomorrow ?? null;
    }

    // The client sees its own value at once, the service a moment later
    set DisabledUntilTomorrow(value) {
        this.cache.DisabledUntilTomorrow = value;
        clock.after(LATENCY_MS, () => color.write(value));
    }
}

export const color = {
    reset({ running = true, night = true, paused = false } = {}) {
        this.running = running;
        this.properties = { DisabledUntilTomorrow: paused, NightLightActive: night };
        this.proxies = [];
        this.writes = [];
        this.unavailable = false;
    },
    get paused() {
        return this.properties.DisabledUntilTomorrow;
    },
    createProxy(callback) {
        const proxy = new ColorProxy();
        clock.after(LATENCY_MS, () => {
            if (this.unavailable) {
                callback(null, new Error('No proxy'));
                return;
            }
            proxy.load();
            this.proxies.push(proxy);
            callback(proxy, null);
        });
        return proxy;
    },
    write(value) {
        if (!this.running) throw new Error('Night Light was changed without its service');
        this.writes.push(value);
        this.change({ DisabledUntilTomorrow: value });
    },
    // Only real changes are reported
    change(values) {
        const changed = Object.fromEntries(Object.entries(values)
            .filter(([name, value]) => this.properties[name] !== value));
        if (Object.keys(changed).length === 0) return;
        Object.assign(this.properties, changed);
        for (const proxy of this.proxies) {
            Object.assign(proxy.cache, changed);
            proxy.emit('g-properties-changed', {
                lookup_value: name => (name in changed ? { get_boolean: () => changed[name] } : null)
            });
        }
    },
    // The service resets a pause when the sun rises
    sunrise() {
        this.change({ DisabledUntilTomorrow: false });
        this.change({ NightLightActive: false });
    },
    sunset() {
        this.change({ NightLightActive: true });
    },
    start({ night = true, paused = false } = {}) {
        this.running = true;
        this.properties = { DisabledUntilTomorrow: paused, NightLightActive: night };
        this._ownerChanged();
    },
    stop() {
        this.running = false;
        this._ownerChanged();
    },
    _ownerChanged() {
        for (const proxy of this.proxies) {
            proxy.load();
            proxy.emit('notify::g-name-owner');
        }
    }
};

// Media players on the session bus: a name and a playback status
class PlayerProxy extends Signals {
    constructor(name, callback) {
        super();
        this.name = name;
        this.PlaybackStatus = null;
        clock.after(LATENCY_MS, () => {
            this.PlaybackStatus = players.status.get(name) ?? null;
            players.proxies.push(this);
            callback(this, null);
        });
    }
}

export const players = {
    reset() {
        this.status = new Map();
        this.proxies = [];
        this.watchers = new Map();
        this.nextWatcher = 0;
    },
    createProxy(name, callback) {
        return new PlayerProxy(name, callback);
    },
    createBusProxy(callback) {
        clock.after(LATENCY_MS, () => callback(null, null));
        return {
            ListNamesSync: () => [['org.gnome.Shell', ...this.status.keys()]],
            connectSignal: (_name, handler) => {
                this.nextWatcher += 1;
                this.watchers.set(this.nextWatcher, handler);
                return this.nextWatcher;
            },
            disconnectSignal: id => {
                if (!this.watchers.delete(id)) throw new Error(`Unknown handler ${id}`);
            }
        };
    },
    set(player, status) {
        const name = `org.mpris.MediaPlayer2.${player}`;
        const isNew = !this.status.has(name);
        this.status.set(name, status);
        if (isNew) this._ownerChanged(name, '', ':1.30');
        for (const proxy of this.proxies.filter(p => p.name === name)) {
            proxy.PlaybackStatus = status;
            proxy.emit('g-properties-changed');
        }
    },
    play(player = 'music') {
        this.set(player, 'Playing');
    },
    pause(player = 'music') {
        this.set(player, 'Paused');
    },
    quit(player = 'music') {
        const name = `org.mpris.MediaPlayer2.${player}`;
        this.status.delete(name);
        this.proxies = this.proxies.filter(proxy => proxy.name !== name);
        this._ownerChanged(name, ':1.30', '');
    },
    // Without a status, the new owner does not answer
    takeOver(player, status = null) {
        const name = `org.mpris.MediaPlayer2.${player}`;
        this.status.set(name, status);
        this._ownerChanged(name, ':1.30', ':1.31');
        clock.after(LATENCY_MS, () => {
            for (const proxy of this.proxies.filter(p => p.name === name)) {
                proxy.PlaybackStatus = status;
                if (status !== null) proxy.emit('g-properties-changed');
                proxy.emit('notify::g-name-owner');
            }
        });
    },
    _ownerChanged(...change) {
        for (const handler of [...this.watchers.values()]) handler(null, null, change);
    }
};

export function resetSystem() {
    policy.reset();
    sessionManager.reset();
    idleMonitor.reset();
    color.reset();
    players.reset();
}
resetSystem();
