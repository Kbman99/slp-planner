// Shared preload stand-in for window.desktop in Electron test drivers (runs with sandbox: false).
const fs = require('node:fs');
const path = require('node:path');

module.exports = function desktopStub(dir, overrides = {}) {
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  const none = async () => {};
  const base = {
    load: async () => data,
    apply: none,
    replaceAll: none,
    appVersion: async () => '0.0.0',
    isDev: async () => false,
    backupStatus: none,
    lock: { status: async () => ({ enabled: false, unlocked: true }) },
    updates: { state: async () => ({ status: 'idle' }), check: none, install: none, onState: () => () => {} },
    telemetry: {
      consent: async () => ({ value: false, changed: false }),
      setConsent: none,
      track() {},
      pending: async () => ({ counts: {}, sessionSteps: [] }),
    },
    report: { diagnostics: async () => ({}), names() {}, lastCrash: async () => '', send: none },
  };
  const extra = typeof overrides === 'function' ? overrides(data, none) : overrides;
  return {
    ...base,
    ...extra,
    lock: { ...base.lock, ...extra?.lock },
    updates: { ...base.updates, ...extra?.updates },
    telemetry: { ...base.telemetry, ...extra?.telemetry },
    report: { ...base.report, ...extra?.report },
  };
};
