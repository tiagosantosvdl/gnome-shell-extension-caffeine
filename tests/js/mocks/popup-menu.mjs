import { Actor } from './actor.mjs';

export const Ornament = { NONE: 0, DOT: 1, CHECK: 2, HIDDEN: 3 };

export class PopupMenuBase extends Actor {
    addMenuItem(item) {
        this.add_child(item);
    }

    removeAll() {
        for (const item of this.get_children()) item.destroy();
    }

    addAction(label, callback) {
        const item = new PopupImageMenuItem(label, null);
        item.connect('activate', callback);
        this.addMenuItem(item);
        return item;
    }
}

export class PopupMenuSection extends PopupMenuBase {}
export class PopupSeparatorMenuItem extends Actor {}

export class PopupImageMenuItem extends Actor {
    _init(label, icon) {
        super._init({ label, icon, ornament: Ornament.NONE });
    }

    setOrnament(ornament) {
        this._assertAlive();
        this.ornament = ornament;
    }
}
