import { Actor } from './actor.mjs';
import { Signals } from './signals.mjs';

export default {
    Icon: class extends Actor {},
    Label: class extends Actor {
        _init(props) {
            super._init(props);
            Signals.property(this, 'text', '');
        }
    },
    // The icons of Caffeine are not in the theme
    IconTheme: class {
        has_icon() {
            return false;
        }
    }
};
