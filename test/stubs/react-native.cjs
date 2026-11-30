// Minimal react-native surface for Node tests of the non-UI modules.
// NativeModules is mutable: a test installs / removes a fake native module.
// NativeEventEmitter delivers what a test sends with `emitNativeEvent`.
const listeners = new Map();

class NativeEventEmitter {
  addListener(name, listener) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(listener);
    return { remove: () => listeners.get(name)?.delete(listener) };
  }
}

module.exports = {
  Platform: {
    OS: 'ios',
    Version: '17.0',
    select: (spec) => (spec && ('ios' in spec ? spec.ios : spec.default)),
  },
  NativeModules: {},
  NativeEventEmitter,
  /** Test helper: what the native side would send on the device event emitter. */
  emitNativeEvent(name, payload) {
    for (const listener of [...(listeners.get(name) ?? [])]) listener(payload);
  },
  nativeListenerCount(name) {
    return listeners.get(name)?.size ?? 0;
  },
};
