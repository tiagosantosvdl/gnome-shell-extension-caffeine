import Clutter from './mocks/clutter.mjs';

export class ScrollEvent {
    constructor(direction, inverted = false) {
        this._direction = direction;
        this._flags = inverted ? Clutter.ScrollFlags.INVERTED : Clutter.ScrollFlags.NONE;
    }

    get_scroll_direction() {
        return this._direction;
    }

    get_scroll_flags() {
        return this._flags;
    }
}
