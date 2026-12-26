// Switching by hand, the timer, and what survives when GNOME Shell disables
// and enables the extension.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    IDLE, Main, clock, logIn, minutes, players, seconds, sessionManager, windows
} from './desktop.mjs';

const DURATIONS = ['15 minutes', '30 minutes', '1 hour ', 'Infinite'];

function assertOn(desktop, isOn, message) {
    assert.equal(desktop.isOn, isOn, message);
    assert.deepEqual(sessionManager.caffeine(), isOn ? [IDLE] : [], message);
    assert.equal(desktop.settings.get('cli-toggle'), isOn, message);
}

// The timer text, allowing for the second that is running
function assertTimer(desktop, expected) {
    const [min, sec] = desktop.timerText.split(':').map(Number);
    const difference = expected - (min * 60 + sec);
    assert.ok(Math.abs(difference) <= 1, `${desktop.timerText} instead of ${expected} s`);
}

test('a click switches on and off', () => {
    const desktop = logIn();
    assertOn(desktop, false);
    desktop.click();
    assertOn(desktop, true);
    assert.equal(desktop.settings.get('user-enabled'), true);
    desktop.click();
    assertOn(desktop, false);
    assert.equal(desktop.settings.get('user-enabled'), false);
});

test('the shortcut and the cli-toggle key switch too', () => {
    const desktop = logIn();
    desktop.pressShortcut();
    assertOn(desktop, true);
    desktop.command(false);
    assertOn(desktop, false);
    desktop.command(true);
    assertOn(desktop, true);
    desktop.pressShortcut();
    assertOn(desktop, false);
});

test('login restores the manual state only when that is configured', () => {
    for (const [restore, enabled, expected] of [
        [true, true, true], [true, false, false], [false, true, false], [false, false, false]
    ]) {
        const desktop = logIn({ 'restore-state': restore, 'user-enabled': enabled, 'cli-toggle': true });
        assertOn(desktop, expected, `restore ${restore}, enabled ${enabled}`);
        assert.equal(desktop.settings.get('user-enabled'), expected);
    }
});

test('a restored state starts with the full timer', () => {
    const desktop = logIn({ 'restore-state': true, 'user-enabled': true, 'countdown-timer': 900 });
    assertTimer(desktop, 900);
    clock.advance(minutes(16));
    assertOn(desktop, false);
});

test('the menu lists the durations and the selected one', () => {
    const desktop = logIn({ 'countdown-timer': 1800 });
    assert.deepEqual(desktop.durations.map(item => item.label), DURATIONS);
    assert.deepEqual(desktop.selected, ['30 minutes']);
    desktop.settings.set('duration-timer-list', [60, 5400, 7260, 7320, 36000]);
    assert.deepEqual(desktop.durations.map(item => item.label),
        ['1 minute', '1 hour 30 minutes', '2 hours 1 minute', '2 hours 2 minutes', '10 hours ', 'Infinite']);
});

test('choosing a duration switches on for that time', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    assertOn(desktop, true);
    assert.deepEqual(desktop.selected, ['15 minutes']);
    assertTimer(desktop, 900);
    desktop.work(minutes(10));
    assertTimer(desktop, 300);
    desktop.work(minutes(5) - seconds(2));
    assertOn(desktop, true);
    clock.advance(seconds(3));
    assertOn(desktop, false);
    assert.equal(desktop.settings.get('user-enabled'), false);
    assert.equal(desktop.timerText, null);
});

test('choosing the same duration again restarts the timer', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    desktop.work(minutes(10));
    desktop.choose('15 minutes');
    assertTimer(desktop, 900);
});

test('choosing Infinite ends the timer and stays on', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    desktop.choose('Infinite');
    assert.equal(desktop.timerText, null);
    desktop.work(minutes(30));
    assertOn(desktop, true);
});

test('switching off ends the timer, switching on starts it in full', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    clock.advance(minutes(5));
    desktop.click();
    assertOn(desktop, false);
    assert.equal(desktop.timerText, null);
    clock.advance(minutes(5));
    desktop.click();
    assertTimer(desktop, 900);
});

test('a duration set while Caffeine is off does not start a timer', () => {
    const desktop = logIn();
    desktop.settings.set('countdown-timer', 900);
    assertOn(desktop, false);
    assert.ok(!clock.pending().includes('[caffeine] countdown'));
    assert.equal(desktop.toggle.subtitle, '15 minutes ');
});

test('a duration set while only an application keeps Caffeine on does not start a timer', () => {
    const desktop = logIn({ 'inhibit-apps': ['editor.desktop'] });
    windows.start('editor');
    clock.advance(5);
    assertOn(desktop, true);
    desktop.settings.set('countdown-timer', 900);
    assert.equal(desktop.timerText, null);
    desktop.work(minutes(20));
    assertOn(desktop, true);
});

test('settings that are written again unchanged leave the timer alone', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    clock.advance(minutes(5));
    const items = desktop.durations;
    desktop.settings.notifyAll();
    clock.advance(5);
    assertTimer(desktop, 600);
    assertOn(desktop, true);
    // Compared one by one: a failed comparison of whole menu items prints
    // every object they refer to, which takes gigabytes of memory
    assert.equal(desktop.durations.length, items.length);
    assert.ok(desktop.durations.every((item, index) => item === items[index]));
});

test('editing another duration leaves the timer alone', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    clock.advance(minutes(5));
    desktop.settings.set('duration-timer-list', [900, 2400, 3600]);
    assertTimer(desktop, 600);
    assert.deepEqual(desktop.selected, ['15 minutes']);
});

test('removing the selected duration selects Infinite', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    desktop.settings.set('duration-timer-list', [600, 1800, 3600]);
    assert.deepEqual(desktop.selected, ['Infinite']);
    assert.equal(desktop.timerText, null);
    assertOn(desktop, true);
});

test('GNOME disabling and enabling the extension keeps the manual state', () => {
    for (const restore of [false, true]) {
        const desktop = logIn({ 'restore-state': restore });
        desktop.click();
        desktop.rebase();
        assertOn(desktop, true);
        desktop.click();
        desktop.rebase();
        assertOn(desktop, false);
    }
});

test('GNOME disabling and enabling the extension keeps the timer', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    for (let i = 0; i < 4; i += 1) {
        clock.advance(minutes(2));
        desktop.rebase();
        assertTimer(desktop, 900 - (i + 1) * 120);
    }
    clock.advance(minutes(7) + seconds(2));
    assertOn(desktop, false);
});

test('a timer that ends while the extension is disabled has ended', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    desktop.disable();
    clock.advance(minutes(16));
    desktop.enable();
    clock.advance(5);
    assertOn(desktop, false);
    assert.equal(desktop.settings.get('user-enabled'), false);
    assert.equal(desktop.timerText, null);
});

test('disabling and enabling shows no message', () => {
    const desktop = logIn();
    desktop.click();
    const { length } = Main.osdWindowManager.messages;
    desktop.rebase();
    clock.advance(seconds(5));
    assert.equal(Main.osdWindowManager.messages.length, length);
});

test('what was switched off by hand stays off after disabling and enabling', () => {
    const desktop = logIn({ 'inhibit-apps': ['editor.desktop'] });
    windows.start('editor');
    clock.advance(5);
    desktop.click();
    assertOn(desktop, false);
    desktop.rebase();
    assertOn(desktop, false);
    windows.quit('editor');
    windows.start('editor');
    clock.advance(5);
    assertOn(desktop, true);
});

test('the timer counts the time that the computer was suspended', () => {
    const desktop = logIn();
    desktop.choose('30 minutes');
    clock.advance(minutes(5));
    clock.suspend(minutes(10));
    clock.advance(seconds(2));
    assertTimer(desktop, 898);
    clock.suspend(minutes(60));
    clock.advance(seconds(2));
    assertOn(desktop, false);
});

test('a clock that is set back does not extend the timer', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    clock.advance(minutes(5));
    clock.changeWallClock(-minutes(120));
    clock.advance(seconds(1));
    assertTimer(desktop, 599);
    clock.advance(minutes(10) + seconds(2));
    assertOn(desktop, false);
});

test('when a timer ends, active triggers keep Caffeine on', () => {
    const triggers = {
        application: [{ 'inhibit-apps': ['editor.desktop'] },
            () => windows.start('editor'), () => windows.quit('editor')],
        media: [{ 'enable-mpris': true }, () => players.play(), () => players.pause()],
        fullscreen: [{}, () => windows.setFullscreen(true), () => windows.setFullscreen(false)]
    };
    for (const [name, [values, start, stop]] of Object.entries(triggers)) {
        const desktop = logIn(values);
        start();
        clock.advance(10);
        assertOn(desktop, true, name);
        desktop.choose('15 minutes');
        desktop.settings.set('duration-timer-list', [900]);
        desktop.work(minutes(16));
        assertOn(desktop, true, name);
        assert.equal(desktop.settings.get('user-enabled'), false, name);
        assert.equal(desktop.timerText, null, name);
        stop();
        clock.advance(seconds(5));
        assertOn(desktop, false, name);
    }
});

test('the timer stays visible when the application that also keeps Caffeine on changes', () => {
    const desktop = logIn({ 'inhibit-apps': ['editor.desktop', 'browser.desktop'], 'trigger-apps-mode': 'on-focus' });
    desktop.choose('15 minutes');
    for (const app of ['editor', 'browser', 'player']) {
        windows.start(app);
        windows.focus(app);
        clock.advance(10);
        assert.match(desktop.timerText ?? '', /^1[45]:/);
        assert.match(desktop.toggle.subtitle ?? '', /^1[45]:/);
    }
});

test('the timer can be hidden from the panel', () => {
    const desktop = logIn();
    desktop.choose('15 minutes');
    desktop.settings.set('show-timer', false);
    assert.equal(desktop.timerText, null);
    assert.match(desktop.toggle.subtitle, /^1[45]:/);
    desktop.settings.set('show-timer', true);
    assert.notEqual(desktop.timerText, null);
    desktop.settings.set('show-indicator', 'never');
    assert.equal(desktop.timerText, null);
});

test('a long timer shows the hours', () => {
    const desktop = logIn();
    desktop.choose('1 hour ');
    assert.match(desktop.timerText, /^(01:00:00|59:59)$/);
});

test('behind the lock screen nothing can be switched by hand', () => {
    for (const on of [false, true]) {
        const desktop = logIn();
        if (on) desktop.click();
        const items = desktop.durations;
        Main.sessionMode.setLocked(true);
        clock.advance(5);
        assert.equal(desktop.toggle.visible, false);
        desktop.click();
        desktop.pressShortcut();
        items[0].emit('activate');
        desktop.icon.emit('scroll-event', { get_scroll_direction: () => (on ? 1 : 0), get_scroll_flags: () => 0 });
        clock.advance(5);
        assert.equal(desktop.isOn, on);
        assert.equal(desktop.settings.get('user-enabled'), on);
        assert.equal(desktop.settings.get('countdown-timer'), 0);
        desktop.unlock();
        assert.equal(desktop.toggle.visible, true);
        assertOn(desktop, on);
    }
});

test('a script can still switch behind the lock screen', () => {
    const desktop = logIn();
    desktop.click();
    Main.sessionMode.setLocked(true);
    desktop.command(false);
    assert.equal(desktop.isOn, false);
    desktop.command(true);
    assert.equal(desktop.isOn, true);
});

test('a timer ends behind the lock screen', () => {
    const desktop = logIn();
    desktop.choose('30 minutes');
    clock.advance(minutes(31));
    assert.equal(Main.sessionMode.isLocked, true);
    assertOn(desktop, false);
});
