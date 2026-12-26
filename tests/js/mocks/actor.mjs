import { PACKAGE_VERSION } from './config.mjs';
import { Signals } from './signals.mjs';

// The signals are called actor-added and actor-removed before GNOME 46
function childSignal(event) {
    return `${parseInt(PACKAGE_VERSION) >= 46 ? 'child' : 'actor'}-${event}`;
}

// St/Clutter actor with ordered children (first child = leftmost). Calls that
// Clutter answers with a critical warning throw here.
export class Actor extends Signals {
    constructor(...args) {
        super();
        Signals.property(this, 'visible', true);
        this.children = [];
        this._parent = null;
        this.style = null;
        this.styleClasses = new Set();
        this._init(...args);
    }

    _init(props = {}) {
        Object.assign(this, props);
    }

    _assertAlive() {
        if (this.destroyed) throw new Error('Object has been already disposed');
    }

    _insertAt(child, index) {
        this._assertAlive();
        child._assertAlive();
        if (child._parent) throw new Error('The child already has a parent');
        this.children.splice(index < 0 ? this.children.length : index, 0, child);
        child._parent = this;
        this.emit(childSignal('added'), child);
    }

    add_child(child) {
        this._insertAt(child, -1);
    }

    insert_child_at_index(child, index) {
        this._insertAt(child, index);
    }

    // Below a sibling = just before it; below null = first.
    insert_child_below(child, sibling) {
        this._insertAt(child, sibling ? this.children.indexOf(sibling) : 0);
    }

    remove_child(child) {
        if (child._parent !== this) throw new Error('Not a child');
        this.children = this.children.filter(c => c !== child);
        child._parent = null;
        this.emit(childSignal('removed'), child);
    }

    // Moves a child without child-added or child-removed.
    set_child_at_index(child, index) {
        if (child._parent !== this) throw new Error('Not a child');
        this.children = this.children.filter(c => c !== child);
        this.children.splice(index < 0 ? this.children.length : index, 0, child);
    }

    get_children() {
        return [...this.children];
    }

    get_n_children() {
        return this.children.length;
    }

    is_visible() {
        return this.visible;
    }

    add_style_class_name(name) {
        this.styleClasses.add(name);
    }

    has_style_class_name(name) {
        return this.styleClasses.has(name);
    }

    get_style() {
        return this.style;
    }

    set_style(style) {
        this._assertAlive();
        this.style = style;
    }

    add_action(action) {
        this.actions = [...(this.actions ?? []), action];
    }

    get_parent() {
        return this._parent;
    }

    destroy() {
        this._assertAlive();
        this._parent?.remove_child(this);
        this.emit('destroy');
        for (const child of this.children) child.destroy();
        this.destroyed = true;
    }
}
