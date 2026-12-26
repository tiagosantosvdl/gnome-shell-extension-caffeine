// GLib with a clock that moves only when a test calls clock.advance().
let monotonic = 5_000_000;
let real = 1_800_000_000_000;
let timers = new Map();
let nextId = 0;

function add(delay, callback, priority = 0) {
    nextId += 1;
    timers.set(nextId, { delay, callback, priority, order: nextId, due: monotonic + delay });
    return nextId;
}

function moveTo(time) {
    if (time > monotonic) {
        real += time - monotonic;
        monotonic = time;
    }
}

export const clock = {
    now: () => monotonic,
    pending: () => [...timers.values()].map(({ name }) => name ?? 'unnamed'),
    // Let time pass; a source repeats while its callback returns true.
    advance(ms) {
        const end = monotonic + ms;
        for (;;) {
            const [next] = [...timers.entries()]
                .filter(([, timer]) => timer.due <= end)
                .sort(([, a], [, b]) => a.due - b.due || a.priority - b.priority || a.order - b.order);
            if (!next) break;
            const [id, timer] = next;
            moveTo(timer.due);
            const again = timer.callback() === true;
            if (!again) timers.delete(id);
            else if (timers.has(id)) timer.due = monotonic + Math.max(1, timer.delay);
        }
        moveTo(end);
    },
    // Asleep: the wall clock continues, the monotonic clock and timeouts stop.
    suspend(ms) {
        real += ms;
    },
    changeWallClock(ms) {
        real += ms;
    },
    reset() {
        timers = new Map();
    },
    // For the simulated system; not visible in pending().
    after(ms, callback) {
        const id = add(ms, callback, -1);
        timers.get(id).name = 'system';
        return id;
    },
    cancel: id => timers.delete(id)
};

export class Variant {
    constructor(type, value) {
        this.type = type;
        this.value = value;
    }

    deepUnpack() {
        return structuredClone(this.value);
    }

    get_boolean() {
        return this.value;
    }
}

export default {
    MAXINT32: 2147483647,
    PRIORITY_DEFAULT: 0,
    PRIORITY_DEFAULT_IDLE: 200,
    SOURCE_REMOVE: false,
    SOURCE_CONTINUE: true,
    Variant,
    VariantType: class VariantType {
        constructor(type) {
            this.type = type;
        }
    },
    Source: {
        remove(id) {
            if (!timers.delete(id)) throw new Error(`Source ID ${id} was not found`);
        },
        set_name_by_id(id, name) {
            if (!timers.has(id)) throw new Error(`Source ID ${id} was not found`);
            timers.get(id).name = name;
        }
    },
    timeout_add(priority, delay, callback) {
        if (!Number.isInteger(delay) || delay < 0 || delay > 0xffffffff) throw new Error(`Invalid delay ${delay}`);
        return add(delay, callback, priority);
    },
    // Whole seconds, at most one second late.
    timeout_add_seconds: (priority, seconds, callback) => add(seconds * 1000, callback, priority),
    idle_add: (priority, callback) => add(0, callback, priority),
    get_monotonic_time: () => Math.round(monotonic * 1000),
    get_real_time: () => Math.round(real * 1000)
};
