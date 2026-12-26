// Memory-backed Gio.Settings with the keys, types and defaults of the real
// schema. A write that changes nothing is recorded but not reported, like in
// GNOME. notifyAll() is a `dconf update`: every key is reported, none changes.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

import { Signals } from './mocks/signals.mjs';

const XML = readFileSync(new URL('../../caffeine@patapon.info/schemas/' +
    'org.gnome.shell.extensions.caffeine.gschema.xml', import.meta.url), 'utf8');

function attribute(tag, name) {
    return tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
}

const ENUMS = new Map([...XML.matchAll(/<enum\b([^>]*)>([\s\S]*?)<\/enum>/g)]
    .map(([, tag, body]) => [attribute(tag, 'id'), new Map([...body.matchAll(/<value\b([^>]*)\/>/g)]
        .map(([, value]) => [attribute(value, 'nick'), Number(attribute(value, 'value'))]))]));

const KEYS = new Map([...XML.matchAll(/<key\b([^>]*)>([\s\S]*?)<\/key>/g)].map(([, tag, body]) => {
    const text = body.match(/<default>([\s\S]*?)<\/default>/)[1]
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/, '$1').trim().replaceAll("'", '"');
    const names = ENUMS.get(attribute(tag, 'enum'));
    const value = JSON.parse(text);
    return [attribute(tag, 'name'), names
        ? { type: 'enum', names, value: names.get(value) }
        : { type: attribute(tag, 'type'), value }];
}));

const CHECKS = {
    b: value => typeof value === 'boolean',
    i: Number.isInteger,
    enum: Number.isInteger,
    as: value => Array.isArray(value) && value.every(one => typeof one === 'string'),
    ai: value => Array.isArray(value) && value.every(Number.isInteger)
};

export class FakeSettings extends Signals {
    constructor(values = {}) {
        super();
        this.values = new Map([...KEYS].map(([key, { value }]) => [key, value]));
        this.writes = [];
        for (const [key, value] of Object.entries(values)) this.values.set(key, this._convert(key, value));
    }

    // Tests name enum values by their nick
    _convert(key, value) {
        const { type, names } = KEYS.get(key) ?? {};
        const converted = type === 'enum' && typeof value === 'string' ? names.get(value) : value;
        if (!type || !CHECKS[type](converted)) throw new Error(`Invalid ${key}: ${value}`);
        return converted;
    }

    _read(key, type) {
        if (KEYS.get(key)?.type !== type) throw new Error(`No ${type} key ${key}`);
        return structuredClone(this.values.get(key));
    }

    // A change by the user or another program
    set(key, value) {
        const converted = this._convert(key, value);
        if (isDeepStrictEqual(converted, this.values.get(key))) return;
        this.values.set(key, structuredClone(converted));
        this.emit(`changed::${key}`, key);
    }

    get(key) {
        return this.values.get(key);
    }

    _write(key, type, value) {
        this._read(key, type);
        this.writes.push(key);
        this.set(key, value);
    }

    notifyAll() {
        for (const key of this.values.keys()) this.emit(`changed::${key}`, key);
    }

    get_boolean = key => this._read(key, 'b');
    get_int = key => this._read(key, 'i');
    get_enum = key => this._read(key, 'enum');
    get_strv = key => this._read(key, 'as');
    get_value = key => ({ deepUnpack: () => structuredClone(this.values.get(key)) });
    set_boolean = (key, value) => this._write(key, 'b', value);
    set_int = (key, value) => this._write(key, 'i', value);
}
