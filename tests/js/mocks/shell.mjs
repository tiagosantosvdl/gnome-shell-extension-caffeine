import { Signals } from './signals.mjs';
import { idleMonitor } from './system.mjs';

const AppState = { STOPPED: 0, STARTING: 1, RUNNING: 2 };
const ActionMode = {
    NONE: 0, NORMAL: 1, OVERVIEW: 2, LOCK_SCREEN: 4, UNLOCK_SCREEN: 8, LOGIN_SCREEN: 16,
    SYSTEM_MODAL: 32, LOOKING_GLASS: 64, POPUP: 128, ALL: -1
};

class App {
    constructor(id) {
        this.id = id;
        this.state = AppState.STOPPED;
        this.workspaces = new Set();
    }

    get_id() {
        return this.id;
    }

    get_name() {
        return this.id.replace('.desktop', '');
    }

    get_state() {
        return this.state;
    }

    is_on_workspace(workspace) {
        return this.workspaces.has(workspace);
    }
}

class AppSystem extends Signals {
    get_running() {
        return [...this.apps.values()].filter(app => app.state === AppState.RUNNING);
    }

    lookup_app(id) {
        return this.apps.get(id) ?? null;
    }
}

const appSystem = new AppSystem();
const windowTracker = { focus_app: null };
const display = new Signals();
const workspaceManager = new Signals();
workspaceManager.get_active_workspace = () => windows.workspace;
display.get_n_monitors = () => 2;
display.get_monitor_in_fullscreen = index => windows.fullscreen.has(index);

// Applications and windows, as the user changes them
export const windows = {
    reset() {
        for (const object of [appSystem, display, workspaceManager]) object._handlers = new Map();
        appSystem.apps = new Map();
        for (const name of ['editor', 'browser', 'player']) {
            appSystem.apps.set(`${name}.desktop`, new App(`${name}.desktop`));
        }
        Signals.property(display, 'focus_window', null);
        windowTracker.focus_app = null;
        this.workspace = 'first';
        this.fullscreen = new Set();
    },
    start(name) {
        const app = appSystem.lookup_app(`${name}.desktop`);
        app.state = AppState.RUNNING;
        app.workspaces.add(this.workspace);
        appSystem.emit('app-state-changed', app);
    },
    quit(name) {
        const app = appSystem.lookup_app(`${name}.desktop`);
        app.state = AppState.STOPPED;
        app.workspaces.clear();
        appSystem.emit('app-state-changed', app);
        if (windowTracker.focus_app === app) this.focus(null);
    },
    // A name focuses a window of that application, null leaves no focus
    focus(name) {
        windowTracker.focus_app = name === null ? null : appSystem.lookup_app(`${name}.desktop`);
        display.focus_window = name === null ? null : { name };
    },
    // A window that belongs to no application
    focusUnknown() {
        windowTracker.focus_app = null;
        display.focus_window = { name: 'unknown' };
    },
    switchWorkspace(name) {
        this.workspace = name;
        workspaceManager.emit('workspace-switched');
    },
    setFullscreen(isFullscreen, monitor = 1) {
        if (isFullscreen) this.fullscreen.add(monitor);
        else this.fullscreen.delete(monitor);
        display.emit('in-fullscreen-changed');
    },
    handlerCount: () => appSystem.handlerCount() + display.handlerCount() + workspaceManager.handlerCount()
};
windows.reset();

// `global` is the global object in Node
Object.assign(globalThis, {
    display,
    workspace_manager: workspaceManager,
    backend: { get_core_idle_monitor: () => idleMonitor }
});

export default {
    ActionMode,
    AppState,
    AppSystem: { get_default: () => appSystem },
    WindowTracker: { get_default: () => windowTracker }
};
