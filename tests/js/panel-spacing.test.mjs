// Dash to Panel can set the space around the icons in the panel. The icon and
// the timer then use its value; otherwise they keep their own style.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dashToPanelSettings } from './mocks/gio.mjs';
import { Main, leftovers, logIn } from './desktop.mjs';

const UUID = 'dash-to-panel@tiagosantosvdl.github.io';
const ACTIVE = 1;
const INACTIVE = 2;
const dir = { get_child: () => ({ query_exists: () => true, get_path: () => '/schemas' }) };

function setDashToPanel(state) {
    Main.extensionManager.set(UUID, { state, dir });
}

function logInWith(padding, state) {
    const desktop = logIn({ 'show-indicator': 'always', 'countdown-timer': 900 }, {
        before: () => {
            dashToPanelSettings.set('status-icon-padding', padding);
            if (state) setDashToPanel(state);
        }
    });
    desktop.click();
    return desktop;
}

function styles({ _indicator: box, icon }) {
    return [icon.style, box._timerLabel.style, box.style];
}

const OWN = [null, null, null];
const SPACED = ['padding: 0; margin: 0 2px 0 4px;', 'padding: 0; margin: 0 4px 0 2px;', 'spacing: 0;'];

test('the own style without Dash to Panel or without its setting', () => {
    assert.deepEqual(styles(logInWith(4)), OWN);
    assert.deepEqual(styles(logInWith(4, INACTIVE)), OWN);
    assert.deepEqual(styles(logInWith(-1, ACTIVE)), OWN);
});

test('the space from Dash to Panel, following its changes', () => {
    const desktop = logInWith(4, ACTIVE);
    assert.deepEqual(styles(desktop), SPACED);
    dashToPanelSettings.set('status-icon-padding', -1);
    assert.deepEqual(styles(desktop), OWN);
    dashToPanelSettings.set('status-icon-padding', 4);
    assert.deepEqual(styles(desktop), SPACED);
    setDashToPanel(INACTIVE);
    assert.deepEqual(styles(desktop), OWN);
    setDashToPanel(ACTIVE);
    assert.deepEqual(styles(desktop), SPACED);
});

test('the icon alone has the full space on both sides', () => {
    const desktop = logInWith(4, ACTIVE);
    desktop.click();
    assert.equal(desktop.icon.style, 'padding: 0; margin: 0 4px 0 4px;');
    desktop.click();
    assert.deepEqual(styles(desktop), SPACED);
});

test('Dash to Panel is told to leave the icon alone', () => {
    assert.ok(logInWith(4, ACTIVE)._indicator.has_style_class_name('dtp-spacing-managed'));
});

test('disabling stops following Dash to Panel', () => {
    const desktop = logInWith(4, ACTIVE);
    desktop.disable();
    assert.equal(dashToPanelSettings.handlerCount(), 0);
    assert.equal(leftovers().extensions, undefined);
});
