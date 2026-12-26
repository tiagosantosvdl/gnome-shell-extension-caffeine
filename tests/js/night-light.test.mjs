// Caffeine pauses Night Light while it is active, when that is configured. It
// uses "Disable until tomorrow", which the user can also choose.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    Main, clock, color, logIn, minutes, seconds, windows
} from './desktop.mjs';

const ALWAYS = { 'nightlight-control': 'always' };

test('Night Light pauses with Caffeine and resumes after it', () => {
    const desktop = logIn(ALWAYS);
    assert.equal(color.paused, false);
    desktop.click();
    assert.equal(color.paused, true);
    assert.equal(Main.osdWindowManager.labels.at(-1), 'Caffeine enabled. Night Light paused');
    desktop.click();
    assert.equal(color.paused, false);
    assert.equal(Main.osdWindowManager.labels.at(-1), 'Caffeine disabled. Night Light resumed');
});

test('Night Light is left alone when it is not configured', () => {
    const desktop = logIn();
    desktop.click();
    desktop.click();
    assert.deepEqual(color.writes, []);
    assert.deepEqual(Main.osdWindowManager.labels, ['Caffeine enabled', 'Caffeine disabled']);
});

test('it can pause only for applications', () => {
    const desktop = logIn({ 'nightlight-control': 'for-apps', 'inhibit-apps': ['editor.desktop'] });
    desktop.click();
    assert.equal(color.paused, false);
    windows.start('editor');
    clock.advance(5);
    assert.equal(color.paused, true);
    windows.quit('editor');
    clock.advance(5);
    assert.equal(color.paused, false);
    assert.equal(desktop.isOn, true);
});

test('a pause that the user chose stays after Caffeine', () => {
    const desktop = logIn(ALWAYS, { paused: true });
    desktop.click();
    desktop.click();
    desktop.disable();
    clock.advance(5);
    assert.equal(color.paused, true);
    assert.deepEqual(color.writes, []);
});

test('the user can resume Night Light while Caffeine is active', () => {
    const desktop = logIn(ALWAYS);
    desktop.click();
    color.change({ DisabledUntilTomorrow: false });
    clock.advance(minutes(5));
    assert.equal(color.paused, false);
    // A pause that the user chooses after that is not Caffeine's to end
    color.change({ DisabledUntilTomorrow: true });
    desktop.click();
    clock.advance(seconds(5));
    assert.equal(color.paused, true);
});

test('after sunrise Night Light stays paused for the next evening', () => {
    const desktop = logIn(ALWAYS);
    desktop.click();
    color.sunrise();
    clock.advance(seconds(5));
    color.sunset();
    clock.advance(seconds(5));
    assert.equal(desktop.isOn, true);
    assert.equal(color.paused, true);
    desktop.click();
    assert.equal(color.paused, false);
});

test('changing the setting applies at once', () => {
    const desktop = logIn();
    desktop.click();
    desktop.settings.set('nightlight-control', 'always');
    clock.advance(5);
    assert.equal(color.paused, true);
    desktop.settings.set('nightlight-control', 'never');
    clock.advance(5);
    assert.equal(color.paused, false);
});

test('disabling the extension resumes Night Light', () => {
    const desktop = logIn(ALWAYS);
    desktop.click();
    desktop.disable();
    clock.advance(5);
    assert.equal(color.paused, false);
});

test('disabling and enabling keeps it paused and can still end the pause', () => {
    const desktop = logIn(ALWAYS);
    desktop.click();
    desktop.rebase();
    clock.advance(seconds(5));
    assert.equal(color.paused, true);
    desktop.click();
    clock.advance(seconds(5));
    assert.equal(color.paused, false);
});

test('disabling and enabling does not pause it again after the user resumed it', () => {
    const desktop = logIn(ALWAYS);
    desktop.click();
    color.change({ DisabledUntilTomorrow: false });
    clock.advance(seconds(5));
    for (let i = 0; i < 3; i += 1) {
        desktop.rebase();
        clock.advance(seconds(5));
        assert.equal(desktop.isOn, true);
        assert.equal(color.paused, false);
    }
    // It is paused again with the next use of Caffeine
    desktop.click();
    assert.equal(color.paused, false);
    desktop.click();
    assert.equal(color.paused, true);
});

test('disabling and enabling a moment after the user resumed it does not pause it again', () => {
    for (const wait of [0, 500, 1500, 1999]) {
        const desktop = logIn(ALWAYS);
        desktop.click();
        color.change({ DisabledUntilTomorrow: false });
        clock.advance(wait);
        desktop.rebase();
        clock.advance(seconds(5));
        assert.equal(desktop.isOn, true);
        assert.equal(color.paused, false, `after ${wait} ms`);
    }
});

test('disabling and enabling a moment after sunrise keeps the pause for the next evening', () => {
    const desktop = logIn(ALWAYS);
    desktop.click();
    color.sunrise();
    clock.advance(500);
    desktop.rebase();
    color.sunset();
    clock.advance(seconds(5));
    assert.equal(color.paused, true);
});

test('a pause that ended while the extension was disabled is not remembered', () => {
    const desktop = logIn(ALWAYS);
    desktop.click();
    color.change({ DisabledUntilTomorrow: false });
    clock.advance(seconds(5));
    desktop.disable();
    desktop.settings.set('nightlight-control', 'never');
    desktop.enable();
    clock.advance(seconds(5));
    desktop.settings.set('nightlight-control', 'always');
    clock.advance(seconds(5));
    assert.equal(color.paused, true);
});

test('a service that starts after login gets the pause', () => {
    const desktop = logIn({ ...ALWAYS, 'restore-state': true, 'user-enabled': true }, { gsd: false });
    clock.advance(seconds(5));
    assert.deepEqual(color.writes, []);
    color.start();
    clock.advance(seconds(5));
    assert.equal(color.paused, true);
    desktop.click();
    assert.equal(color.paused, false);
});

test('nothing is written while the service is gone', () => {
    const desktop = logIn(ALWAYS);
    desktop.click();
    color.stop();
    desktop.click();
    desktop.click();
    clock.advance(seconds(5));
    assert.equal(desktop.isOn, true);
    color.start();
    clock.advance(seconds(5));
    assert.equal(color.paused, true);
});

test('Night Light that does not answer does not stop Caffeine', t => {
    t.mock.method(console, 'error', () => {});
    const desktop = logIn(ALWAYS, { before: () => { color.unavailable = true; } });
    desktop.click();
    assert.equal(desktop.isOn, true);
    desktop.click();
    assert.equal(desktop.isOn, false);
});

test('writing the settings again does not write to Night Light', () => {
    const desktop = logIn(ALWAYS);
    desktop.click();
    const { length } = color.writes;
    for (let i = 0; i < 5; i += 1) {
        desktop.settings.notifyAll();
        clock.advance(seconds(1));
    }
    assert.equal(color.writes.length, length);
});
