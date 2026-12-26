import { Signals } from './signals.mjs';

export default {
    ActorAlign: { CENTER: 3 },
    EVENT_PROPAGATE: false,
    EVENT_STOP: true,
    ScrollDirection: { UP: 0, DOWN: 1, LEFT: 2, RIGHT: 3, SMOOTH: 4 },
    ScrollFlags: { NONE: 0, INVERTED: 1 },
    ScrollControllerFlags: { DISCRETE: 1, SCROLL_VERTICAL: 2, PHYSICAL_DIRECTION: 4 },
    ScrollController: class extends Signals {
        constructor(props) {
            super();
            Object.assign(this, props);
        }
    }
};
