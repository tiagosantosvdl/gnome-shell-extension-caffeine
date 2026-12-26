// Disabling leaves nothing behind, from every state, and also after an error
// while enabling.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    IDLE, Main, clock, color, idleMonitor, leftovers, logIn, minutes, players, seconds, sessionManager, windows
} from './desktop.mjs';

const EVERYTHING = {
    'countdown-timer': 1800,
    'enable-mpris': true,
    'inhibit-apps': ['editor.desktop'],
    'nightlight-control': 'always',
    'show-indicator': 'always',
    'toggle-shortcut': ['<Super>c'],
    'trigger-apps-mode': 'on-focus'
};

const STATES = {
    off: () => {},
    on: desktop => desktop.click(),
    'on, first request open': desktop => {
        sessionManager.hold();
        desktop.click();
    },
    'timer and every trigger': desktop => {
        desktop.choose('15 minutes');
        players.play();
        windows.start('editor');
        windows.focus('editor');
        windows.setFullscreen(true);
        clock.advance(seconds(3));
    },
    'the focus just gone': desktop => {
        desktop.click();
        windows.start('editor');
        windows.focus('editor');
        windows.focus(null);
    },
    'message before the lock': desktop => {
        desktop.click();
        desktop.input();
        clock.advance(seconds(525));
    },
    locked: desktop => {
        desktop.click();
        clock.advance(minutes(10));
    },
    'after sunrise': desktop => {
        desktop.click();
        color.sunrise();
    },
    'new icons in the panel': () => {
        Main.quickSettings.finishLogin();
    },
    'setting written again': desktop => desktop.settings.notifyAll()
};

for (const [name, prepare] of Object.entries(STATES)) {
    test(`disabling leaves nothing behind: ${name}`, () => {
        const desktop = logIn(EVERYTHING, { ready: name !== 'new icons in the panel' });
        prepare(desktop);
        desktop.disable();
        // GNOME Session answers a moment later
        const { inhibitors, ...rest } = leftovers();
        assert.deepEqual(rest, {});
        assert.ok((inhibitors ?? []).length <= 1);
        sessionManager.deliver();
        clock.advance(5);
        assert.deepEqual(leftovers(), {});
        assert.equal(Main.osdWindowManager.visibleLabel?.startsWith('Screen locks') ?? false, false);

        // Nothing wakes up later
        const writes = desktop.settings.writes.length;
        clock.advance(minutes(60));
        idleMonitor.input();
        clock.advance(minutes(1));
        assert.deepEqual(leftovers(), {});
        assert.equal(desktop.settings.writes.length, writes);
    });
}

test('disabling twice is safe', () => {
    const desktop = logIn();
    const { extension } = desktop;
    desktop.disable();
    extension.disable();
    assert.deepEqual(leftovers(), {});
});

test('an error while enabling is reported and leaves nothing behind', () => {
    const desktop = logIn(EVERYTHING);
    desktop.disable();
    clock.advance(5);
    Main.wm.failing = true;
    assert.throws(() => desktop.enable(), /No keybindings/);
    clock.advance(5);
    assert.deepEqual(leftovers(), {});
    // GNOME disables an extension that failed as well
    desktop.extension.disable();
    assert.deepEqual(leftovers(), {});

    Main.wm.failing = false;
    desktop.enable();
    desktop.click();
    clock.advance(5);
    assert.equal(desktop.isOn, true);
    assert.deepEqual(sessionManager.caffeine(), [IDLE]);
});

test('twenty times off and on leaves one of everything', () => {
    const desktop = logIn(EVERYTHING);
    desktop.click();
    clock.advance(5);
    const count = () => [
        desktop.settings.handlerCount(), Main.sessionMode.handlerCount(), windows.handlerCount(),
        idleMonitor.watches.size, clock.pending().length, sessionManager.caffeine().length,
        Main.quickSettings.order().length, players.watchers.size
    ];
    clock.advance(seconds(5));
    const once = count();
    for (let i = 0; i < 20; i += 1) desktop.rebase();
    clock.advance(seconds(5));
    assert.deepEqual(count(), once);
});
