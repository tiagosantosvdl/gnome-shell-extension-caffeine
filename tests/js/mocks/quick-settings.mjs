import { Actor } from './actor.mjs';
import { PopupMenuBase } from './popup-menu.mjs';
import { Signals } from './signals.mjs';
import St from './st.mjs';

class QuickToggleMenu extends PopupMenuBase {
    _init() {
        super._init();
        this._settingsActions = {};
        this.header = null;
    }

    setHeader(icon, title, subtitle = '') {
        this._assertAlive();
        this.header = { icon, title, subtitle };
    }
}

export class QuickMenuToggle extends Actor {
    _init(props) {
        super._init(props);
        this.menu = new QuickToggleMenu();
        this.subtitle = null;
        this.gicon = null;
        Signals.property(this, 'checked', false);
    }

    destroy() {
        this.menu.destroy();
        super.destroy();
    }
}

export class SystemIndicator extends Actor {
    _init() {
        super._init({ visible: false });
        this.quickSettingsItems = [];
    }

    _addIndicator() {
        const icon = new St.Icon({ gicon: null, reactive: false });
        this.add_child(icon);
        const sync = () => {
            this.visible = this.get_children().some(child => child.visible);
        };
        icon.connect('notify::visible', sync);
        sync();
        return icon;
    }
}
