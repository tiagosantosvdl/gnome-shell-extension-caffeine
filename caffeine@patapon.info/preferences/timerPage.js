// Modified by Tiago Santos since 2026-12-22 (see NOTICE).
/*
   This file is part of Caffeine (gnome-shell-extension-caffeine).

   Caffeine is free software: you can redistribute it and/or modify it under the terms of
   the GNU General Public License as published by the Free Software Foundation, either
   version 3 of the License, or (at your option) any later version.

   Caffeine is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
   without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
   See the GNU General Public License for more details.

   You should have received a copy of the GNU General Public License along with Caffeine.
   If not, see <https://www.gnu.org/licenses/>.

   Copyright 2024 Pakaoraki

   // From https://gitlab.com/skrewball/openweather/-/blob/master/src/prefs.js
*/
/* exported TimerPage */
'use strict';

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const TIMERS_DURATION = [
    ['05', '10', '30'],
    ['10', '20', '45'],
    ['15', '30', '60'],
    ['20', '40', '75'],
    ['30', '50', '80']
];
const MINUTE = 60;
const MAX_DURATION = 359940; // = 99 Hours, 59 minutes

export var TimerPage = GObject.registerClass(
class CaffeineTimerPage extends Adw.PreferencesPage {
    _init(settings, settingsKey) {
        super._init({
            title: _('Timer'),
            icon_name: 'stopwatch-symbolic',
            name: 'TimerPage'
        });
        this._settings = settings;
        this._settingsKey = settingsKey;
        this._isApplyingPreset = false;

        // Timer group
        // --------------
        const timerGroup = new Adw.PreferencesGroup({
            title: _('Preset durations')
        });

        // Slider
        const durationIndex = this._settings.get_int(this._settingsKey.DURATION_TIMER_INDEX);
        this.timerOptionRow = new Adw.ActionRow({
            title: _('Durations'),
            activatable: true
        });

        const adjustSliderTimer = new Gtk.Adjustment({
            lower: 0,
            upper: 4,
            step_increment: 1,
            page_increment: 1,
            value: durationIndex
        });

        this.sliderTimer = new Gtk.Scale({
            valign: 'center',
            hexpand: true,
            width_request: '200px',
            round_digits: false,
            draw_value: false,
            orientation: 'horizontal',
            digits: 0,
            adjustment: adjustSliderTimer
        });
        for (let index = 0; index < 5; index++) {
            this.sliderTimer.add_mark(index, Gtk.PositionType.BOTTOM, null);
        }
        this.timerOptionRow.add_suffix(this.sliderTimer);

        // Add elements
        timerGroup.add(this.timerOptionRow);
        this.add(timerGroup);

        // Custom value group
        // --------------
        this.resetCustomTimerButton = new Gtk.Button({
            icon_name: 'view-refresh-symbolic',
            valign: Gtk.Align.CENTER,
            hexpand: false,
            vexpand: false
        });

        const customDurationGroup = new Adw.PreferencesGroup({
            title: _('Custom durations'),
            header_suffix: this.resetCustomTimerButton
        });

        // Custom value Adw.spinRow
        const variantDuration = this._settings.get_value(this._settingsKey.DURATION_TIMER_LIST);
        const durationValues = variantDuration.deepUnpack();
        const [shortValue, mediumValue, longValue] = this._getPreset(durationIndex)
            .map((preset, index) => durationValues[index] ?? preset);
        this.shortTimerSelector = this.timerSpinRow(_('Short timer'), shortValue);
        this.mediumTimerSelector = this.timerSpinRow(_('Medium timer'), mediumValue);
        this.longTimerSelector = this.timerSpinRow(_('Long timer'), longValue);
        this._selectors = [this.shortTimerSelector, this.mediumTimerSelector, this.longTimerSelector];

        // Enable / Disable Custom value
        this.enableCustomTimerRow = new Adw.SwitchRow({
            title: _('Enable custom values'),
            subtitle: _('Select custom value for each duration'),
            active: this._settings.get_boolean(this._settingsKey.USE_CUSTOM_DURATION)
        });

        // Add elements
        customDurationGroup.add(this.enableCustomTimerRow);
        customDurationGroup.add(this.shortTimerSelector);
        customDurationGroup.add(this.mediumTimerSelector);
        customDurationGroup.add(this.longTimerSelector);
        this.add(customDurationGroup);

        // Init
        this._showPresetName(durationIndex);
        this._activeCustomvalue();
        this._updateLimits();
        this._updateResetButtonState();

        // Bind signals
        // --------------
        this.enableCustomTimerRow.connect('notify::active', (widget) => {
            this._settings.set_boolean(this._settingsKey.USE_CUSTOM_DURATION, widget.get_active());
            this._activeCustomvalue();
            if (!widget.active) {
                this._applyPreset();
            }
        });
        this.sliderTimer.connect('value-changed', () => this._updateTimerDuration());
        this.resetCustomTimerButton.connect('clicked', () => this._applyPreset());
        for (const [index, selector] of this._selectors.entries()) {
            selector.connect('notify::value', () => {
                if (!this._isApplyingPreset) {
                    this._saveDurations([index]);
                }
            });
        }
    }

    // The three durations of a preset in seconds
    _getPreset(index) {
        return TIMERS_DURATION[index].map((minutes) => parseInt(minutes) * 60);
    }

    _getPresetIndex() {
        return Math.round(this.sliderTimer.get_value());
    }

    _isCustomValueSet() {
        const preset = this._getPreset(this._getPresetIndex());
        return this._selectors.some((selector, index) => selector.get_value() !== preset[index]);
    }

    _showPresetName(index) {
        this.timerOptionRow.set_subtitle(_('Set to ') +
            TIMERS_DURATION[index].join(', ') + _(' minutes'));
    }

    _updateTimerDuration() {
        const index = this._getPresetIndex();
        this._showPresetName(index);
        if (this._settings.get_int(this._settingsKey.DURATION_TIMER_INDEX) !== index) {
            this._settings.set_int(this._settingsKey.DURATION_TIMER_INDEX, index);
        }
        if (!this._settings.get_boolean(this._settingsKey.USE_CUSTOM_DURATION)) {
            this._applyPreset();
        }
    }

    // Show the selected preset and save it with one write
    _applyPreset() {
        this._isApplyingPreset = true;
        for (const [index, duration] of this._getPreset(this._getPresetIndex()).entries()) {
            // The limits still belong to the previous durations
            const { adjustment } = this._selectors[index];
            adjustment.lower = MINUTE;
            adjustment.upper = MAX_DURATION;
            this._selectors[index].set_value(duration);
        }
        this._isApplyingPreset = false;
        this._saveDurations([0, 1, 2]);
    }

    // Write the shown value of these selectors, and leave the others as saved
    _saveDurations(indexes) {
        const saved = this._settings.get_value(this._settingsKey.DURATION_TIMER_LIST).deepUnpack();
        const durations = [...saved];
        for (const [index, selector] of this._selectors.entries()) {
            if (indexes.includes(index) || durations[index] === undefined) {
                durations[index] = selector.get_value();
            }
        }
        if (JSON.stringify(durations) !== JSON.stringify(saved)) {
            this._settings.set_value(this._settingsKey.DURATION_TIMER_LIST,
                new GLib.Variant('ai', durations));
        }
        this._updateLimits();
        this._updateResetButtonState();
    }

    // Each duration stays between the previous and the next one
    _updateLimits() {
        for (const [index, { adjustment }] of this._selectors.entries()) {
            const previous = this._selectors[index - 1]?.get_value() ?? 0;
            const next = this._selectors[index + 1]?.get_value() ?? MAX_DURATION + MINUTE;
            adjustment.lower = Math.floor(previous / MINUTE) * MINUTE + MINUTE;
            adjustment.upper = Math.ceil(next / MINUTE) * MINUTE - MINUTE;
        }
    }

    _updateResetButtonState() {
        this.resetCustomTimerButton.visible = this._isCustomValueSet();
    }

    _activeCustomvalue() {
        const isCustom = this._settings.get_boolean(this._settingsKey.USE_CUSTOM_DURATION);
        this.timerOptionRow.set_sensitive(!isCustom);
        for (const selector of this._selectors) {
            selector.set_sensitive(isCustom);
        }
    }

    timerSpinRow(name, value) {
        /*
        * Tweak Adw.SpinRow
        *
        *     For some reasons, the output of the Gtk.Text from SpinRow can't be
        * modified using 'set_text()' without a bug with single increment.
        * Similar problem to this one:
        * https://stackoverflow.com/questions/61753800/formatting-gtk-spinbuttons-output-does-not-work-for-single-mouse-clicks
        *
        *     The workaround is to create a new separate Gtk.Entry to display HH:MM:SS
        * and hide the original Gtk.Text.
        */

        // Create the SpinRow
        const spinRowAdjustment = new Gtk.Adjustment({
            lower: MINUTE,
            upper: MAX_DURATION,
            step_increment: MINUTE,
            page_increment: 960,
            value
        });

        const spinRow = new Adw.SpinRow({
            title: name,
            climb_rate: 0,
            adjustment: spinRowAdjustment,
            snap_to_ticks: true
        });

        // Create new Entry
        const timeEntry = new Gtk.Entry({
            editable: true,
            hexpand: true,
            halign: Gtk.Align.END,
            max_width_chars: 8,
            max_length: 8,
            margin_top: 8,
            margin_bottom: 8,
            has_frame: false
        });

        // Get the Gtk.SpinButton and Gtk.Text
        const childWidget = spinRow.get_last_child();
        const boxWidget = childWidget.get_last_child();
        const spinButtonWidget = boxWidget.get_first_child();
        const spinButtonText = spinButtonWidget.get_first_child();

        // Hide the current text input
        spinButtonText.visible = false;

        // Add the new text input an re-order properly the widget component
        spinRow.remove(spinButtonWidget);
        spinButtonWidget.set_property('halign', Gtk.Align.END);
        spinButtonWidget.set_property('hexpand', false);
        spinRow.add_suffix(timeEntry);
        spinRow.add_suffix(spinButtonWidget);

        // Display duration value as HH:MM:SS
        const showValue = () => {
            const currentValue = spinRow.get_value();
            const hours = Math.floor(currentValue / 3600);
            const minutes = Math.floor((currentValue % 3600) / 60);
            const seconds = Math.floor(currentValue % 60);
            const newText = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
            if (timeEntry.get_text() !== newText) {
                timeEntry.set_text(newText);
            }
        };
        spinRow.connect('output', showValue);
        showValue();

        // Update value when the new text entry is complete. An unfinished or
        // invalid duration returns to the current value.
        const applyText = () => {
            const match = timeEntry.get_text().trim().match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})$/);
            if (match !== null) {
                const [hh, mm, ss] = match.slice(1).map(Number);
                spinRow.set_value(hh * 3600 + mm * 60 + ss);
            }
            showValue();
        };
        const focusController = new Gtk.EventControllerFocus();
        focusController.connect('leave', applyText);
        timeEntry.add_controller(focusController);
        timeEntry.connect('activate', applyText);
        // The window can close while the entry has the focus
        timeEntry.connect('unmap', applyText);
        return spinRow;
    }
});
