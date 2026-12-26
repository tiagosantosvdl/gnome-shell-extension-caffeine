// The icon in the panel: its place between the other icons, when it is shown,
// and the messages.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import Clutter from './mocks/clutter.mjs';
import { Actor } from './mocks/actor.mjs';
import { ScrollEvent } from './scroll-event.mjs';
import {
    Main, clock, logIn, minutes, seconds, windows
} from './desktop.mjs';

const SHOWN = { 'show-indicator': 'always' };
// The icons that GNOME shows, from left to right
const GNOME = ['network', 'volumeOutput', 'system'];
const { quickSettings } = Main;

function at(position) {
    return GNOME.toSpliced(position, 0, 'caffeine');
}

function order() {
    clock.advance(5);
    return quickSettings.order();
}

function addIcon(name) {
    quickSettings.addExternalIndicator(Object.assign(new Actor({ name }), { quickSettingsItems: [] }));
}

function savedSettings(desktop) {
    return Object.fromEntries(['indicator-position', 'indicator-position-index', 'indicator-position-max']
        .map(key => [key, desktop.settings.get(key)]));
}

test('the preferences can place the icon between any two icons', () => {
    const desktop = logIn(SHOWN);
    assert.deepEqual(order(), at(0));
    assert.equal(desktop.settings.get('indicator-position-max'), 3);
    for (const position of [1, 2, 3, 2, 1, 0]) {
        desktop.settings.set('indicator-position', position);
        assert.deepEqual(order(), at(position), `position ${position}`);
    }
});

test('the place is the same after the next login, whichever starts first', () => {
    for (const position of [0, 1, 2, 3]) {
        const before = logIn(SHOWN);
        before.settings.set('indicator-position', position);
        const saved = savedSettings(before);
        for (const ready of [true, false]) {
            const desktop = logIn({ ...SHOWN, ...saved }, { ready });
            if (!ready) quickSettings.finishLogin();
            assert.deepEqual(order(), at(position), `position ${position}, ready ${ready}`);
            assert.deepEqual(savedSettings(desktop), saved);
        }
    }
});

test('the place is the same after disabling and enabling', () => {
    const desktop = logIn(SHOWN);
    desktop.settings.set('indicator-position', 2);
    desktop.rebase();
    assert.deepEqual(order(), at(2));
});

test('icons that other extensions add and remove do not move it for good', () => {
    const desktop = logIn(SHOWN);
    desktop.settings.set('indicator-position', 1);
    addIcon('other');
    clock.advance(5);
    assert.equal(desktop.settings.get('indicator-position-max'), 4);
    quickSettings._indicators.remove_child(quickSettings.find('other'));
    assert.deepEqual(order(), at(1));
    assert.equal(desktop.settings.get('indicator-position'), 1);
    assert.equal(desktop.settings.get('indicator-position-max'), 3);
});

test('a group of new icons moves it once', () => {
    logIn(SHOWN);
    const indicators = quickSettings._indicators;
    let moves = 0;
    const move = indicators.set_child_at_index;
    indicators.set_child_at_index = function (...args) {
        moves += 1;
        move.apply(this, args);
    };
    for (let i = 0; i < 10; i += 1) addIcon(`other ${i}`);
    clock.advance(5);
    assert.equal(moves, 1);
});

test('the icon is shown as configured', () => {
    for (const [value, off, on] of [
        ['only-active', false, true], ['always', true, true], ['never', false, false]
    ]) {
        const desktop = logIn({ 'show-indicator': value, 'countdown-timer': 900 });
        assert.equal(order().includes('caffeine'), off, value);
        desktop.click();
        assert.equal(order().includes('caffeine'), on, value);
        assert.equal(Boolean(desktop.timerText), on, value);
        desktop.click();
        assert.equal(order().includes('caffeine'), off, value);
    }
});

test('changing that setting applies at once', () => {
    const desktop = logIn({ 'countdown-timer': 900 });
    desktop.click();
    desktop.settings.set('show-indicator', 'never');
    assert.ok(!order().includes('caffeine'));
    desktop.settings.set('show-indicator', 'always');
    assert.ok(order().includes('caffeine'));
    desktop.click();
    assert.ok(order().includes('caffeine'));
    desktop.settings.set('show-indicator', 'only-active');
    assert.ok(!order().includes('caffeine'));
});

test('the icon shows the state', () => {
    const desktop = logIn(SHOWN);
    const off = desktop.icon.gicon;
    desktop.click();
    assert.ok(desktop.icon.gicon !== off);
    desktop.click();
    assert.ok(desktop.icon.gicon === off);
});

test('the switch in the menu can be hidden', () => {
    const desktop = logIn({ 'show-toggle': false });
    assert.equal(desktop.toggle.visible, false);
    desktop.settings.set('show-toggle', true);
    assert.equal(desktop.toggle.visible, true);
    desktop.settings.set('show-toggle', false);
    assert.equal(desktop.toggle.visible, false);
});

test('behind the lock screen the switch is hidden, also for a new switch setting', () => {
    const desktop = logIn();
    Main.sessionMode.setLocked(true);
    assert.equal(desktop.toggle.visible, false);
    desktop.settings.notifyAll();
    assert.equal(desktop.toggle.visible, false);
    desktop.unlock();
    assert.equal(desktop.toggle.visible, true);
});

test('messages can be switched off', () => {
    const desktop = logIn({ 'show-notifications': false });
    desktop.click();
    desktop.click();
    assert.deepEqual(Main.osdWindowManager.labels, []);
    desktop.settings.set('show-notifications', true);
    desktop.click();
    assert.deepEqual(Main.osdWindowManager.labels, ['Caffeine enabled']);
});

test('no message covers a fullscreen window', () => {
    logIn();
    windows.setFullscreen(true);
    clock.advance(5);
    assert.deepEqual(Main.osdWindowManager.labels, []);
});

test('login shows a message only when Caffeine is restored', () => {
    logIn({ 'restore-state': true, 'user-enabled': true });
    clock.advance(seconds(5));
    assert.deepEqual(Main.osdWindowManager.labels, ['Caffeine enabled']);
    logIn({ 'restore-state': true });
    clock.advance(seconds(5));
    assert.deepEqual(Main.osdWindowManager.labels, []);
});

test('scrolling on the icon switches and goes no further', () => {
    const desktop = logIn(SHOWN);
    const scroll = (direction, inverted) =>
        desktop.icon.emit('scroll-event', new ScrollEvent(direction, inverted));
    const { UP, DOWN, SMOOTH, LEFT } = Clutter.ScrollDirection;

    assert.equal(scroll(UP), Clutter.EVENT_STOP);
    assert.equal(desktop.isOn, true);
    assert.equal(scroll(UP), Clutter.EVENT_STOP);
    assert.equal(desktop.isOn, true);
    assert.equal(scroll(DOWN), Clutter.EVENT_STOP);
    assert.equal(desktop.isOn, false);
    // Natural scrolling
    assert.equal(scroll(DOWN, true), Clutter.EVENT_STOP);
    assert.equal(desktop.isOn, true);
    assert.equal(scroll(SMOOTH), Clutter.EVENT_STOP);
    assert.equal(desktop.isOn, true);
    assert.equal(scroll(LEFT), Clutter.EVENT_PROPAGATE);
    assert.equal(desktop.isOn, true);
});

test('the menu opens the preferences', () => {
    const desktop = logIn();
    desktop.openPreferences();
    assert.equal(desktop.extension.preferencesOpened, 1);
    assert.equal(quickSettings.closed.length, 1);
});

test('the second hand of the timer does not rearrange the panel', () => {
    const desktop = logIn({ ...SHOWN, 'countdown-timer': 900 });
    desktop.click();
    desktop.settings.writes = [];
    desktop.work(minutes(5));
    assert.deepEqual(desktop.settings.writes, []);
});
