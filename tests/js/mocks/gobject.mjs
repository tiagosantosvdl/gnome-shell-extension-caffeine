import { Signals } from './signals.mjs';

class GObjectBase extends Signals {
    constructor(...args) {
        super();
        this._init(...args);
    }

    _init() {}
}

export default {
    TYPE_BOOLEAN: 'boolean',
    Object: GObjectBase,
    registerClass: (...args) => args.at(-1)
};
