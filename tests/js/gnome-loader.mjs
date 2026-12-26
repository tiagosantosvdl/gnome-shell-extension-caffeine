// Module hooks: GNOME imports resolve to mocks; extension sources load as ES modules.
const SHELL = 'resource:///org/gnome/shell';
const MOCKS = {
    'gi://Clutter': 'clutter.mjs',
    'gi://GLib': 'glib.mjs',
    'gi://GObject': 'gobject.mjs',
    'gi://Gio': 'gio.mjs',
    'gi://Meta': 'meta.mjs',
    'gi://Shell': 'shell.mjs',
    'gi://St': 'st.mjs',
    [`${SHELL}/extensions/extension.js`]: 'extension.mjs',
    [`${SHELL}/misc/config.js`]: 'config.mjs',
    [`${SHELL}/ui/boxpointer.js`]: 'boxpointer.mjs',
    [`${SHELL}/ui/main.js`]: 'main.mjs',
    [`${SHELL}/ui/popupMenu.js`]: 'popup-menu.mjs',
    [`${SHELL}/ui/quickSettings.js`]: 'quick-settings.mjs'
};

export function resolve(specifier, context, next) {
    if (specifier.startsWith('gi://') || specifier.startsWith('resource://')) {
        const file = MOCKS[specifier];
        if (!file) throw new Error(`No mock for ${specifier}`);
        return { url: new URL(`./mocks/${file}`, import.meta.url).href, shortCircuit: true };
    }
    return next(specifier, context);
}

export function load(url, context, next) {
    if (decodeURIComponent(url).includes('/caffeine@patapon.info/') && url.endsWith('.js')) {
        return next(url, { ...context, format: 'module' });
    }
    return next(url, context);
}
