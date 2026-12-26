// Applications, fullscreen windows and media players that keep Caffeine on.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import Shell from './mocks/shell.mjs';
import {
    IDLE, Main, SUSPEND, clock, logIn, minutes, players, seconds, sessionManager, windows
} from './desktop.mjs';

function settle(ms = 5) {
    clock.advance(ms);
}

function assertOn(desktop, isOn, message) {
    settle();
    assert.equal(desktop.isOn, isOn, message);
    assert.equal(sessionManager.caffeine().length, isOn ? 1 : 0, message);
}

function loginWithApps(mode, apps = ['editor'], values = {}) {
    return logIn({ 'inhibit-apps': apps.map(app => `${app}.desktop`), 'trigger-apps-mode': mode, ...values });
}

test('a running application', () => {
    const desktop = loginWithApps('on-running', ['editor', 'browser']);
    assertOn(desktop, false);
    windows.start('player');
    assertOn(desktop, false);
    windows.start('editor');
    assertOn(desktop, true);
    assert.equal(desktop.toggle.subtitle, 'editor');
    assert.equal(desktop.settings.get('user-enabled'), false);
    windows.start('browser');
    windows.quit('editor');
    assertOn(desktop, true);
    assert.equal(desktop.toggle.subtitle, 'browser');
    windows.quit('browser');
    assertOn(desktop, false);
});

test('an application that already runs at login', () => {
    const desktop = logIn({ 'inhibit-apps': ['editor.desktop'] }, { before: () => windows.start('editor') });
    assertOn(desktop, true);
});

test('an application with the focus', () => {
    const desktop = loginWithApps('on-focus');
    windows.start('editor');
    windows.start('browser');
    assertOn(desktop, false);
    windows.focus('editor');
    assertOn(desktop, true);
    windows.focus('browser');
    assertOn(desktop, false);
});

test('a window without an application ends the focus', () => {
    const desktop = loginWithApps('on-focus');
    windows.start('editor');
    windows.focus('editor');
    windows.focusUnknown();
    assertOn(desktop, false);
});

test('a moment without focus between two windows changes nothing', () => {
    const desktop = loginWithApps('on-focus', ['editor', 'browser']);
    windows.start('editor');
    windows.start('browser');
    windows.focus('editor');
    settle();
    const calls = sessionManager.calls.length;
    windows.focus(null);
    settle(300);
    windows.focus('browser');
    assertOn(desktop, true);
    assert.equal(sessionManager.calls.length, calls);
});

test('without any focus Caffeine goes off after a second', () => {
    const desktop = loginWithApps('on-focus');
    windows.start('editor');
    windows.focus('editor');
    windows.focus(null);
    assertOn(desktop, true);
    settle(seconds(1.1));
    assertOn(desktop, false);
});

test('a dialog of the desktop does not end the focus', () => {
    const desktop = loginWithApps('on-focus');
    windows.start('editor');
    windows.focus('editor');
    settle();
    Main.setActionMode(Shell.ActionMode.SYSTEM_MODAL);
    windows.focus(null);
    settle(seconds(30));
    assertOn(desktop, true);
    Main.setActionMode(Shell.ActionMode.NORMAL);
    windows.focus('editor');
    assertOn(desktop, true);
});

test('the lock screen does not end the focus', () => {
    const desktop = loginWithApps('on-focus');
    windows.start('editor');
    windows.focus('editor');
    settle();
    Main.sessionMode.setLocked(true);
    windows.focus(null);
    settle(minutes(5));
    assertOn(desktop, true);
    windows.quit('editor');
    assertOn(desktop, false);
});

test('an application on the current workspace', () => {
    const desktop = loginWithApps('on-active-workspace');
    windows.start('editor');
    assertOn(desktop, true);
    windows.switchWorkspace('second');
    assertOn(desktop, false);
    windows.switchWorkspace('first');
    assertOn(desktop, true);
});

test('changing the list or the mode applies at once', () => {
    const desktop = loginWithApps('on-running', []);
    windows.start('editor');
    windows.start('browser');
    windows.focus('browser');
    assertOn(desktop, false);
    desktop.settings.set('inhibit-apps', ['editor.desktop']);
    assertOn(desktop, true);
    desktop.settings.set('trigger-apps-mode', 'on-focus');
    assertOn(desktop, false);
    windows.focus('editor');
    assertOn(desktop, true);
    desktop.settings.set('inhibit-apps', []);
    assertOn(desktop, false);
});

test('without applications to watch, windows are not followed', () => {
    for (const mode of ['on-running', 'on-focus', 'on-active-workspace']) {
        loginWithApps(mode, []);
        // Only fullscreen windows
        assert.equal(windows.handlerCount(), 1, mode);
    }
});

test('a fullscreen window on any monitor', () => {
    for (const monitor of [0, 1]) {
        const desktop = logIn();
        windows.setFullscreen(true, monitor);
        assertOn(desktop, true);
        windows.setFullscreen(false, monitor);
        assertOn(desktop, false);
    }
});

test('fullscreen can be switched off and on in the settings', () => {
    const desktop = logIn({ 'enable-fullscreen': false });
    windows.setFullscreen(true);
    assertOn(desktop, false);
    desktop.settings.set('enable-fullscreen', true);
    assertOn(desktop, true);
    desktop.settings.set('enable-fullscreen', false);
    assertOn(desktop, false);
});

test('a media player', () => {
    const desktop = logIn({ 'enable-mpris': true });
    players.pause();
    assertOn(desktop, false);
    players.play();
    assertOn(desktop, true);
    players.play('second');
    players.pause();
    assertOn(desktop, true);
    players.quit('second');
    assertOn(desktop, false);
});

test('a change of one media player does not read the others', () => {
    const desktop = logIn({ 'enable-mpris': true });
    for (let i = 0; i < 50; i++) players.pause(`player${i}`);
    settle();
    assert.equal(players.proxies.length, 50);
    let reads = 0;
    for (const proxy of players.proxies) {
        let status = proxy.PlaybackStatus;
        Object.defineProperty(proxy, 'PlaybackStatus', {
            get() {
                reads += 1;
                return status;
            },
            set(value) {
                status = value;
            }
        });
    }
    players.play('player0');
    assertOn(desktop, true);
    players.pause('player0');
    assertOn(desktop, false);
    players.quit('player1');
    players.play('new');
    settle();
    assertOn(desktop, true);
    assert.ok(reads <= 4, `${reads} reads`);
});

test('a media player that leaves before it has answered', () => {
    const desktop = logIn({ 'enable-mpris': true });
    players.play();
    players.quit();
    settle();
    assertOn(desktop, false);
    // The answer to the first request arrives when the player is back, paused
    players.play();
    players.quit();
    players.pause();
    settle();
    assertOn(desktop, false);
    players.play();
    assertOn(desktop, true);
});

test('a program that takes over the name of a media player', () => {
    const desktop = logIn({ 'enable-mpris': true });
    players.play();
    assertOn(desktop, true);
    const calls = sessionManager.calls.length;
    const messages = Main.osdWindowManager.messages.length;
    players.takeOver('music', 'Playing');
    assertOn(desktop, true);
    assert.equal(sessionManager.calls.length, calls);
    assert.equal(Main.osdWindowManager.messages.length, messages);

    players.takeOver('music', 'Paused');
    assertOn(desktop, false);
    players.play();
    assertOn(desktop, true);
    players.takeOver('music');
    assertOn(desktop, false);

    // Switched off by hand while a player plays
    players.play();
    settle();
    desktop.click();
    players.takeOver('music', 'Playing');
    assertOn(desktop, false);
});

test('media players are followed only when that is configured', () => {
    const desktop = logIn();
    players.play();
    assertOn(desktop, false);
    assert.equal(players.watchers.size, 0);
    desktop.settings.set('enable-mpris', true);
    assertOn(desktop, true);
    desktop.settings.set('enable-mpris', false);
    assertOn(desktop, false);
    assert.equal(players.watchers.size, 0);
});

test('settings that are written again unchanged do not interrupt anything', () => {
    const desktop = logIn({ 'enable-mpris': true, 'inhibit-apps': ['editor.desktop'] });
    players.play();
    windows.start('editor');
    settle();
    const calls = sessionManager.calls.length;
    const messages = Main.osdWindowManager.messages.length;
    desktop.settings.writes = [];
    desktop.settings.notifyAll();
    settle(seconds(5));
    assertOn(desktop, true);
    assert.equal(sessionManager.calls.length, calls);
    assert.equal(Main.osdWindowManager.messages.length, messages);
    assert.deepEqual(desktop.settings.writes, []);
});

test('disabling and enabling does not interrupt a trigger', () => {
    for (const mode of ['on-running', 'on-focus', 'on-active-workspace']) {
        const desktop = loginWithApps(mode, ['editor'], { 'enable-mpris': true });
        windows.start('editor');
        windows.focus('editor');
        settle();
        desktop.rebase();
        assertOn(desktop, true, mode);
        settle(seconds(5));
        assertOn(desktop, true, mode);
    }
    const desktop = logIn({ 'enable-mpris': true });
    players.play();
    settle();
    const { length } = Main.osdWindowManager.messages;
    desktop.rebase();
    assertOn(desktop, true);
    settle(seconds(5));
    assertOn(desktop, true);
    assert.equal(Main.osdWindowManager.messages.length, length);
});

test('a player that stopped during disabling and enabling ends Caffeine', () => {
    const desktop = logIn({ 'enable-mpris': true });
    players.play();
    settle();
    desktop.disable();
    players.pause();
    desktop.enable();
    settle(seconds(3));
    assertOn(desktop, false);
});

test('switching off by hand ignores the triggers until they end', () => {
    const desktop = logIn({ 'enable-mpris': true });
    players.play();
    settle();
    desktop.click();
    assertOn(desktop, false);
    windows.setFullscreen(true);
    assertOn(desktop, true);
    windows.setFullscreen(false);
    assertOn(desktop, false);
    players.pause();
    players.play();
    assertOn(desktop, true);
});

test('the screen may turn off when that is configured', () => {
    for (const [value, byHand, byApp] of [
        ['never', IDLE, IDLE], ['always', SUSPEND, SUSPEND], ['for-apps', IDLE, SUSPEND]
    ]) {
        const desktop = logIn({ 'screen-blank': value, 'inhibit-apps': ['editor.desktop'] });
        desktop.click();
        assert.deepEqual(sessionManager.caffeine(), [byHand], value);
        windows.start('editor');
        settle();
        assert.deepEqual(sessionManager.caffeine(), [byApp], value);
        windows.quit('editor');
        settle();
        assert.deepEqual(sessionManager.caffeine(), [byHand], value);
    }
});

test('changing that setting applies at once', () => {
    const desktop = logIn();
    desktop.click();
    desktop.settings.set('screen-blank', 'always');
    settle();
    assert.deepEqual(sessionManager.caffeine(), [SUSPEND]);
    desktop.settings.set('screen-blank', 'never');
    settle();
    assert.deepEqual(sessionManager.caffeine(), [IDLE]);
});

test('behind the lock screen the screen turns off, but the computer stays awake', () => {
    const desktop = logIn();
    desktop.click();
    assert.deepEqual(sessionManager.caffeine(), [IDLE]);
    Main.sessionMode.setLocked(true);
    settle();
    assert.deepEqual(sessionManager.caffeine(), [SUSPEND]);
    assert.equal(desktop.isOn, true);
    desktop.unlock();
    assert.deepEqual(sessionManager.caffeine(), [IDLE]);
});
