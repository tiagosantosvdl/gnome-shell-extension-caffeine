// The screen locks after the idle time of the lock policy, whatever Caffeine
// does: 500 s idle-delay + 30 s lock-delay after the last input.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    IDLE, Main, SUSPEND, clock, idleMonitor, logIn, minutes, players, policy, seconds, sessionManager
} from './desktop.mjs';

const LOCK = 530;
const WARNING = 'Screen locks soon';

// Locked exactly once, at most 2 s from the expected time
function assertLocked(desktop, expected = LOCK, by = null) {
    const { locks } = desktop;
    assert.equal(locks.length, 1, `locks: ${JSON.stringify(locks)}`);
    assert.ok(Math.abs(locks[0].after - expected) <= 2, `locked after ${locks[0].after} s`);
    if (by) assert.equal(locks[0].by, by);
}

function loginAndEnable(values) {
    const desktop = logIn(values);
    desktop.click();
    return desktop;
}

test('the simulated desktop locks on its own without Caffeine', () => {
    const desktop = logIn();
    clock.advance(minutes(20));
    assertLocked(desktop, LOCK, 'gnome');
});

test('an active Caffeine locks after the time of the policy', () => {
    const desktop = loginAndEnable();
    clock.advance(minutes(20));
    assertLocked(desktop, LOCK, 'caffeine');
});

test('the time counts from the last input', () => {
    const desktop = loginAndEnable();
    clock.advance(seconds(400));
    desktop.input();
    clock.advance(seconds(500));
    assert.deepEqual(desktop.locks, []);
    clock.advance(minutes(20));
    assertLocked(desktop);
});

test('continuous use never locks', () => {
    const desktop = loginAndEnable();
    for (let minute = 0; minute < 120; minute += 1) {
        clock.advance(minutes(1));
        desktop.input();
    }
    assert.equal(Main.screenShield.locks.length, 0);
    assert.deepEqual(Main.osdWindowManager.labels.filter(label => label === WARNING), []);
});

test('switching off and on does not extend the time', () => {
    for (const interval of [10, 50, 200, 525]) {
        const desktop = loginAndEnable();
        for (let time = 0; time < 700; time += interval) {
            clock.advance(seconds(interval));
            if (!Main.sessionMode.isLocked) {
                desktop.command(false);
                desktop.command(true);
            }
        }
        assertLocked(desktop);
    }
});

test('switching on or off a moment before the lock does not extend the time', () => {
    for (const on of [true, false]) {
        const desktop = logIn();
        if (!on) desktop.click();
        clock.advance(seconds(LOCK - 5));
        desktop.command(on);
        clock.advance(minutes(20));
        assertLocked(desktop);
    }
});

test('a media player that starts and stops does not extend the time', () => {
    const desktop = logIn({ 'enable-mpris': true });
    for (let time = 0; time < 700; time += 70) {
        players.play();
        clock.advance(seconds(35));
        players.pause();
        clock.advance(seconds(35));
    }
    assertLocked(desktop);
});

test('changing whether the screen may turn off does not extend the time', () => {
    const desktop = loginAndEnable();
    for (let time = 0; time < 700; time += 100) {
        clock.advance(seconds(50));
        desktop.settings.set('screen-blank', 'always');
        clock.advance(seconds(50));
        desktop.settings.set('screen-blank', 'never');
    }
    assertLocked(desktop);
});

test('writing the same policy again does not extend the time', () => {
    const desktop = loginAndEnable();
    // Often enough to happen during the warning too
    for (let time = 0; time < 700; time += 5) {
        clock.advance(seconds(5));
        policy.notifyAll();
        desktop.settings.notifyAll();
    }
    assertLocked(desktop);
});

test('a new policy applies from the last input', () => {
    for (const [idleDelay, expected] of [[300, 330], [900, 930]]) {
        const desktop = loginAndEnable();
        clock.advance(seconds(200));
        policy.set('idle-delay', idleDelay);
        clock.advance(minutes(30));
        assertLocked(desktop, expected);
    }
});

test('a stricter policy than the time already idle locks after the warning', () => {
    const desktop = loginAndEnable();
    clock.advance(seconds(400));
    policy.set('idle-delay', 60);
    clock.advance(minutes(10));
    assert.equal(desktop.locks.length, 1);
    assert.ok(desktop.locks[0].after <= 415, `locked after ${desktop.locks[0].after} s`);
});

test('GNOME waits at least 10 seconds after the idle time, and so does Caffeine', () => {
    const desktop = loginAndEnable();
    policy.set('lock-delay', 0);
    clock.advance(minutes(20));
    assertLocked(desktop, 510);
});

test('after switching off, the time still counts from the last input', () => {
    const desktop = loginAndEnable();
    clock.advance(seconds(300));
    desktop.command(false);
    assert.deepEqual(sessionManager.caffeine(), []);
    clock.advance(minutes(20));
    assertLocked(desktop);
});

test('the time applies when Caffeine lets the screen turn off', () => {
    const desktop = logIn({ 'screen-blank': 'always' });
    // Switched on without input, which restarts the idle time of the system
    clock.advance(seconds(300));
    desktop.command(true);
    assert.deepEqual(sessionManager.caffeine(), [SUSPEND]);
    clock.advance(minutes(20));
    assertLocked(desktop, LOCK, 'caffeine');
});

test('a timer that ends does not extend the time', () => {
    const desktop = logIn({ 'duration-timer-list': [300], 'countdown-timer': 300 });
    desktop.click();
    clock.advance(minutes(20));
    assert.equal(desktop.isOn, false);
    assertLocked(desktop);
});

test('disabling and enabling the extension does not extend the time', () => {
    const desktop = loginAndEnable();
    for (let time = 0; time < 700; time += 100) {
        clock.advance(seconds(100));
        desktop.rebase();
    }
    assertLocked(desktop);
});

test('another program can keep the screen unlocked once Caffeine is off', () => {
    const desktop = loginAndEnable();
    const call = sessionManager.inhibit('video-call', IDLE);
    clock.advance(seconds(100));
    desktop.command(false);
    clock.advance(minutes(60));
    assert.deepEqual(desktop.locks, []);
    assert.ok(!Main.osdWindowManager.labels.includes(WARNING));
    // GNOME counts again when that program is done
    sessionManager.uninhibit(call);
    clock.advance(minutes(20));
    assert.equal(desktop.locks.length, 1);
});

test('without idle lock in the policy Caffeine never locks', () => {
    for (const [key, value] of [['idle-delay', 0], ['lock-enabled', false], ['disable-lock-screen', true]]) {
        const desktop = logIn();
        policy.set(key, value);
        desktop.click();
        clock.advance(minutes(60));
        desktop.command(false);
        desktop.command(true);
        clock.advance(minutes(60));
        assert.deepEqual(desktop.locks, [], key);
        assert.ok(!Main.osdWindowManager.labels.includes(WARNING), key);
    }
});

test('the policy can be switched on while Caffeine is active', () => {
    const desktop = logIn();
    policy.set('lock-enabled', false);
    desktop.click();
    clock.advance(seconds(100));
    policy.set('lock-enabled', true);
    clock.advance(minutes(20));
    assertLocked(desktop);
});

test('a message announces the lock 10 seconds ahead', () => {
    const desktop = loginAndEnable({ 'show-notifications': false });
    clock.advance(seconds(LOCK - 15));
    assert.equal(Main.osdWindowManager.visibleLabel, null);
    clock.advance(seconds(7));
    assert.equal(Main.osdWindowManager.visibleLabel, WARNING);
    clock.advance(seconds(5));
    assert.equal(Main.osdWindowManager.visibleLabel, WARNING);
    clock.advance(seconds(10));
    assertLocked(desktop);
    assert.equal(Main.osdWindowManager.visibleLabel, null);
});

test('input during the message cancels the lock', () => {
    const desktop = loginAndEnable();
    clock.advance(seconds(LOCK - 4));
    assert.equal(Main.osdWindowManager.visibleLabel, WARNING);
    desktop.input();
    assert.equal(Main.osdWindowManager.visibleLabel, null);
    clock.advance(seconds(500));
    assert.deepEqual(desktop.locks, []);
    clock.advance(seconds(60));
    assertLocked(desktop);
});

test('unlocking counts as input', () => {
    const desktop = loginAndEnable();
    clock.advance(minutes(10));
    assertLocked(desktop);
    clock.advance(minutes(60));
    desktop.unlock();
    clock.advance(seconds(500));
    assert.deepEqual(desktop.locks, []);
    clock.advance(minutes(5));
    assertLocked(desktop);
});

test('GNOME Shell can disable and enable the extension while it locks and unlocks', () => {
    // At once, or a moment after the extensions have heard of the lock
    for (const delay of [0, 10]) {
        let desktop = null;
        let wasLocked = false;
        let cycles = 0;
        // The Shell connects before every extension
        const before = () => Main.sessionMode.connect('updated', () => {
            if (wasLocked === Main.sessionMode.isLocked) return;
            wasLocked = Main.sessionMode.isLocked;
            cycles += 1;
            desktop.disable();
            if (delay === 0) desktop.enable();
            else clock.after(delay, () => desktop.enable());
        });
        desktop = logIn({}, { before });
        desktop.click();
        clock.advance(minutes(20));
        assertLocked(desktop, LOCK, 'caffeine');
        assert.equal(desktop.isOn, true);
        assert.deepEqual(sessionManager.caffeine(), [SUSPEND]);

        desktop.unlock();
        clock.advance(seconds(1));
        assert.equal(desktop.isOn, true);
        assert.deepEqual(sessionManager.caffeine(), [IDLE]);
        clock.advance(minutes(20));
        assertLocked(desktop, LOCK, 'caffeine');
        assert.equal(cycles, 3);
    }
});

test('nothing locks again while the screen is locked', () => {
    const desktop = loginAndEnable();
    clock.advance(minutes(180));
    assertLocked(desktop);
    assert.equal(Main.osdWindowManager.messages.filter(({ at }) => at > Main.screenShield.locks[0].at).length, 0);
});

test('a lock that fails is tried again', () => {
    const desktop = loginAndEnable();
    Main.screenShield.working = false;
    clock.advance(minutes(9));
    assert.equal(desktop.locks.length, 1);
    Main.screenShield.working = true;
    clock.advance(minutes(1));
    assert.equal(desktop.locks.length, 2);
    assert.equal(Main.sessionMode.isLocked, true);
});

test('only input is watched for, once at a time', () => {
    const desktop = loginAndEnable();
    for (let i = 0; i < 20; i += 1) {
        clock.advance(seconds(20));
        desktop.input();
        desktop.command(false);
        desktop.command(true);
    }
    assert.ok(idleMonitor.watches.size <= 1);
});
