// Minimal stand-in for the `vscode` module, enough for the unit tests.
// Settings live in globalThis.__config as { 'section.key': value }.
const path = require('path');
const config = (globalThis.__config = globalThis.__config || {});

class EventEmitter {
  constructor() {
    this.listeners = [];
    this.event = (fn) => (this.listeners.push(fn), { dispose: () => {} });
  }
  fire(v) {
    this.listeners.forEach((fn) => fn(v));
  }
  dispose() {}
}

class Uri {
  constructor(p) {
    this.fsPath = p;
  }
  static file(p) {
    return new Uri(p);
  }
  static joinPath(u, ...parts) {
    return new Uri(path.join(u.fsPath, ...parts));
  }
}

module.exports = {
  EventEmitter,
  Uri,
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  workspace: {
    getConfiguration: (section) => ({
      get: (key, dflt) => (`${section}.${key}` in config ? config[`${section}.${key}`] : dflt),
      inspect: (key) => ({ globalValue: config[`${section}.${key}`] }),
      update: async (key, value) => {
        if (value === undefined) delete config[`${section}.${key}`];
        else config[`${section}.${key}`] = value;
      },
    }),
  },
  extensions: { getExtension: () => undefined },
};
