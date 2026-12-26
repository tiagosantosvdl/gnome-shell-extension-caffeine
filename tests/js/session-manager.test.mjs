// Requests to GNOME Session never block the Shell. Answers can be late or
// negative, and Caffeine never leaves more than one inhibitor behind.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    IDLE, SUSPEND, clock, logIn, seconds, sessionManager
} from './desktop.mjs';

function deliver() {
    sessionManager.deliver();
    clock.advance(10);
}

test('the icon follows a click before the answer', () => {
    const desktop = logIn();
    sessionManager.hold();
    desktop.click();
    assert.equal(desktop.isOn, true);
    deliver();
    assert.equal(desktop.isOn, true);
    assert.deepEqual(sessionManager.caffeine(), [IDLE]);
});

test('switching several times before the answer ends in the last state', () => {
    for (let clicks = 1; clicks <= 6; clicks += 1) {
        const desktop = logIn();
        sessionManager.hold();
        for (let i = 0; i < clicks; i += 1) desktop.click();
        deliver();
        const isOn = clicks % 2 === 1;
        assert.equal(desktop.isOn, isOn);
        assert.deepEqual(sessionManager.caffeine(), isOn ? [IDLE] : [], `${clicks} clicks`);
    }
});

test('a changed setting before the answer applies', () => {
    const desktop = logIn();
    sessionManager.hold();
    desktop.click();
    desktop.settings.set('screen-blank', 'always');
    deliver();
    assert.deepEqual(sessionManager.caffeine(), [SUSPEND]);
});

test('an answer after disabling is released', () => {
    const desktop = logIn();
    sessionManager.hold();
    desktop.click();
    desktop.disable();
    deliver();
    assert.deepEqual(sessionManager.caffeine(), []);
});

test('an answer after disabling and enabling does not add a second inhibitor', () => {
    const desktop = logIn();
    sessionManager.hold();
    desktop.click();
    desktop.rebase();
    deliver();
    assert.equal(desktop.isOn, true);
    assert.deepEqual(sessionManager.caffeine(), [IDLE]);
});

test('changing the kind of inhibitor leaves no gap', () => {
    const desktop = logIn();
    desktop.click();
    const counts = [];
    const update = sessionManager._update;
    sessionManager._update = function () {
        counts.push(this.caffeine().length);
        update.call(this);
    };
    desktop.settings.set('screen-blank', 'always');
    clock.advance(10);
    sessionManager._update = update;
    assert.deepEqual(counts, [2, 1]);
});

test('a refused request shows Caffeine as off, and a click tries again', t => {
    t.mock.method(console, 'error', () => {});
    const desktop = logIn();
    sessionManager.failing.add('Inhibit');
    desktop.click();
    clock.advance(seconds(60));
    assert.equal(desktop.isOn, false);
    assert.equal(desktop.settings.get('cli-toggle'), false);
    assert.equal(sessionManager.calls.filter(call => call === 'Inhibit').length, 1);
    assert.equal(console.error.mock.callCount(), 1);

    sessionManager.failing.clear();
    desktop.click();
    clock.advance(10);
    if (!desktop.isOn) desktop.click();
    assert.equal(desktop.isOn, true);
    assert.deepEqual(sessionManager.caffeine(), [IDLE]);
});

test('a refused change keeps the inhibitor that works', t => {
    t.mock.method(console, 'error', () => {});
    const desktop = logIn();
    desktop.click();
    sessionManager.failing.add('Inhibit');
    desktop.settings.set('screen-blank', 'always');
    clock.advance(seconds(5));
    assert.equal(sessionManager.caffeine().length, 1);
    sessionManager.failing.clear();
    desktop.click();
    clock.advance(10);
    assert.deepEqual(sessionManager.caffeine(), []);
});
