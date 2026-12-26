// What differs between GNOME versions. Every version needs its own test file,
// because the extension reads the version when it is loaded.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import Clutter from './mocks/clutter.mjs';
import { PopupAnimation } from './mocks/boxpointer.mjs';
import { setVersion } from './mocks/config.mjs';
import { ScrollEvent } from './scroll-event.mjs';

export async function testVersion(version) {
    setVersion(version);
    const { Main, clock, leftovers, logIn } = await import('./desktop.mjs');
    const { quickSettings } = Main;
    const major = parseInt(version);
    const { UP, DOWN } = Clutter.ScrollDirection;

    // Scrolls one step on the icon
    function scroll(desktop, direction, inverted = false) {
        if (major >= 51) {
            const [controller] = desktop.icon.actions;
            controller.emit('scroll', null, null, 0, direction === UP ? -1 : 1);
        } else {
            const result = desktop.icon.emit('scroll-event', new ScrollEvent(direction, inverted));
            assert.equal(result, Clutter.EVENT_STOP);
        }
    }

    test(`GNOME ${version}: messages`, () => {
        const desktop = logIn();
        desktop.click();
        desktop.click();
        assert.deepEqual(Main.osdWindowManager.labels, ['Caffeine enabled', 'Caffeine disabled']);
    });

    test(`GNOME ${version}: scrolling on the icon`, () => {
        const desktop = logIn({ 'show-indicator': 'always' });
        scroll(desktop, UP);
        assert.equal(desktop.isOn, true);
        scroll(desktop, UP);
        assert.equal(desktop.isOn, true);
        scroll(desktop, DOWN);
        assert.equal(desktop.isOn, false);
        if (major < 49) {
            // Reports no natural scrolling
            scroll(desktop, UP, true);
            assert.equal(desktop.isOn, true);
        }
    });

    test(`GNOME ${version}: the place in the panel after login`, () => {
        const values = { 'show-indicator': 'always', 'indicator-position': 2 };
        const before = logIn({ ...values, 'indicator-position': 0 });
        before.settings.set('indicator-position', 2);
        const index = before.settings.get('indicator-position-index');
        logIn({ ...values, 'indicator-position-index': index }, { ready: false });
        quickSettings.finishLogin();
        clock.advance(5);
        assert.deepEqual(quickSettings.order(), ['network', 'volumeOutput', 'caffeine', 'system']);
    });

    test(`GNOME ${version}: opening the preferences closes the menu`, () => {
        const desktop = logIn();
        desktop.openPreferences();
        assert.equal(desktop.extension.preferencesOpened, 1);
        assert.deepEqual(quickSettings.closed, [major >= 51 ? { fadeOnly: true } : PopupAnimation.FADE]);
    });

    test(`GNOME ${version}: disabling leaves nothing behind`, () => {
        const desktop = logIn({ 'enable-mpris': true, 'inhibit-apps': ['editor.desktop'], 'countdown-timer': 900 });
        desktop.click();
        clock.advance(5);
        desktop.disable();
        clock.advance(5);
        assert.deepEqual(leftovers(), {});
    });
}
