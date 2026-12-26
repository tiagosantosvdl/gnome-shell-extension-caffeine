import { Signals } from './signals.mjs';
import { color, players, policy, sessionManager } from './system.mjs';

// Dash to Panel's settings, seen through the schema in its own directory
class DashToPanelSettings extends Signals {
    reset() {
        this.values = { 'status-icon-padding': -1, 'panel-positions': '{}' };
        this._handlers = new Map();
    }

    get_int(key) {
        return this.values[key];
    }

    set(key, value) {
        this.values[key] = value;
        this.emit(`changed::${key}`);
    }
}
export const dashToPanelSettings = new DashToPanelSettings();
dashToPanelSettings.reset();

const DTP_SCHEMA = 'org.gnome.shell.extensions.dash-to-panel';
const schemaSource = {
    lookup: id => (id === DTP_SCHEMA ? { has_key: key => key in dashToPanelSettings.values } : null)
};

class Settings {
    constructor({ schema_id: id, settings_schema: schema }) {
        if (schema) return dashToPanelSettings;
        if (!policy.schemas[id]) throw new Error(`No schema ${id}`);
        return policy.schemas[id];
    }
}

const PROXIES = {
    'org.gnome.SettingsDaemon.Color': (_name, callback) => color.createProxy(callback),
    'org.freedesktop.DBus': (_name, callback) => players.createBusProxy(callback),
    'org.mpris.MediaPlayer2.Player': (name, callback) => players.createProxy(name, callback)
};

export default {
    Settings,
    SettingsSchemaSource: {
        get_default: () => ({ lookup: () => null }),
        new_from_directory: () => schemaSource
    },
    DBus: { session: sessionManager },
    DBusCallFlags: { NONE: 0 },
    DBusProxy: {
        makeProxyWrapper(xml) {
            const [, name] = xml.match(/<interface name="([^"]+)"/);
            const create = PROXIES[name];
            if (!create) throw new Error(`No service for ${name}`);
            return function (_bus, busName, _path, callback) {
                return create(busName, callback);
            };
        }
    },
    ThemedIcon: { new: name => ({ name }) },
    icon_new_for_string: file => ({ file })
};
