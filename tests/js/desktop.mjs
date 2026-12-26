// A simulated desktop with Caffeine. logIn() starts a new GNOME Shell process
// and enables the extension; tests then act as the user and look at what the
// user or the system would see.
import * as Main from './mocks/main.mjs';
import { clock } from './mocks/glib.mjs';
import { windows } from './mocks/shell.mjs';
import { color, idleMonitor, players, policy, resetSystem, sessionManager } from './mocks/system.mjs';
import { dashToPanelSettings } from './mocks/gio.mjs';
import { FakeSettings } from './fake-settings.mjs';

const { default: CaffeineExtension } = await import('../../caffeine@patapon.info/extension.js');
const { sessionState } = await import('../../caffeine@patapon.info/sessionState.js');
const newSession = structuredClone(sessionState);

export { Main, clock, color, idleMonitor, players, policy, sessionManager, windows };

export const SUSPEND = 4;
export const IDLE = 8;
export const seconds = count => count * 1000;
export const minutes = count => count * 60_000;

class Desktop {
    constructor(values) {
        this.settings = new FakeSettings(values);
        this.lastInput = clock.now();
    }

    // The user moves the mouse or presses a key
    input() {
        this.lastInput = clock.now();
        idleMonitor.input();
    }

    enable() {
        this.extension = new CaffeineExtension();
        this.extension.testSettings = this.settings;
        this.extension.enable();
    }

    disable() {
        this.extension.disable();
        this.extension = null;
    }

    // GNOME Shell disables and enables extensions when another one changes
    rebase() {
        this.disable();
        this.enable();
        clock.advance(5);
    }

    // Time passes while the user works, so nothing locks
    work(ms) {
        const end = clock.now() + ms;
        while (clock.now() < end) {
            this.input();
            clock.advance(Math.min(60_000, end - clock.now()));
        }
    }

    get _indicator() {
        return this.extension._caffeineIndicator;
    }

    get toggle() {
        return this._indicator.quickSettingsItems[0];
    }

    get icon() {
        return this._indicator._indicator;
    }

    // What the panel and the menu show
    get isOn() {
        return this.toggle.checked;
    }

    get timerText() {
        const label = this._indicator._timerLabel;
        return label.visible ? label.text : null;
    }

    get durations() {
        return this.toggle.menu.get_children()[0].get_children();
    }

    get selected() {
        return this.durations.filter(item => item.ornament === 2).map(item => item.label);
    }

    click() {
        this.input();
        this.toggle.emit('clicked');
        clock.advance(5);
    }

    // Choose a duration in the menu
    choose(label) {
        this.input();
        this.durations.find(item => item.label === label).emit('activate');
        clock.advance(5);
    }

    openPreferences() {
        this.input();
        this.toggle.menu.get_children().at(-1).emit('activate');
    }

    pressShortcut() {
        this.input();
        Main.wm.keybindings.get('toggle-shortcut')();
        clock.advance(5);
    }

    // `gsettings set` or a script, without input
    command(on) {
        this.settings.set('cli-toggle', on);
        clock.advance(5);
    }

    unlock() {
        this.lastInput = clock.now();
        Main.screenShield.unlock();
        clock.advance(5);
    }

    // Every lock since the last input: who locked and after how many seconds
    get locks() {
        return Main.screenShield.locks.filter(({ at }) => at >= this.lastInput)
            .map(({ by, at }) => ({ by, after: (at - this.lastInput) / 1000 }));
    }
}

let desktop = null;

export function logIn(values = {}, { ready = true, night, paused, gsd = true, before = () => {} } = {}) {
    // End the session of the previous test
    if (desktop?.extension) desktop.disable();
    clock.reset();
    resetSystem();
    color.reset({ running: gsd, night, paused });
    windows.reset();
    Main.resetShell({ ready });
    dashToPanelSettings.reset();
    Object.assign(sessionState, structuredClone(newSession));
    before();
    desktop = new Desktop(values);
    desktop.enable();
    clock.advance(5);
    return desktop;
}

// Everything the extension left behind; empty after disable()
export function leftovers() {
    const names = {
        timeouts: clock.pending().filter(name => name !== 'system'),
        watches: [...idleMonitor.watches.keys()],
        inhibitors: sessionManager.caffeine(),
        keybindings: [...Main.wm.keybindings.keys()],
        icons: Main.quickSettings._indicators.get_children().filter(actor => !actor.name).length,
        settings: desktop.settings.handlerCount(),
        policy: Object.values(policy.schemas).reduce((sum, one) => sum + one.handlerCount(), 0),
        windows: windows.handlerCount(),
        sessionMode: Main.sessionMode.handlerCount(),
        statusArea: Main.quickSettings._indicators.handlerCount(),
        extensions: Main.extensionManager.handlerCount(),
        nightLight: color.proxies.reduce((sum, proxy) => sum + proxy.handlerCount(), 0),
        players: players.watchers.size + players.proxies.reduce((sum, proxy) => sum + proxy.handlerCount(), 0)
    };
    return Object.fromEntries(Object.entries(names)
        .filter(([, left]) => (Array.isArray(left) ? left.length : left) !== 0));
}
