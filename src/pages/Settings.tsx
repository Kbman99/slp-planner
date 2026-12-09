import { useCallback, useEffect, useRef, useState } from 'react';
import { useDialogs } from '../components/Dialog';
import { Card, Page } from '../components/Page';
import { NumberInput, TextInput } from '../components/cells';
import { defaultSettings, emptyData, normalizeData } from '../lib/defaults';
import { todayISO } from '../lib/dates';
import { importFromXlsx } from '../lib/importXlsx';
import { useStore, type BackupStatus, type UpdateState } from '../lib/store';
import { useAppLock } from '../components/AppLock';
import type { AppData, DropdownLists, Palette, Settings as SettingsT } from '../lib/types';

const PALETTE_LABELS: [keyof Palette, string][] = [
  ['purple', 'Purple'],
  ['pink', 'Pink'],
  ['green', 'Green'],
  ['yellow', 'Yellow'],
  ['red', 'Red'],
  ['offWhite', 'Off-white'],
  ['blue', 'Blue'],
  ['orange', 'Orange'],
];

const LIST_GROUPS: { tab: string; lists: [keyof DropdownLists, string][] }[] = [
  {
    tab: 'Caseload tab',
    lists: [
      ['grade', 'Grade'],
      ['meetingType', 'Meeting type'],
      ['perPeriod', 'Per period'],
      ['eligibility', 'Eligibility category'],
      ['goalAreas', 'Goal areas'],
    ],
  },
  { tab: 'IEP meetings tab', lists: [['iepStatus', 'Status']] },
  {
    tab: 'Caseload evals tab',
    lists: [
      ['evalStatus', 'Status'],
      ['caseloadEvalReason', 'Reason for eval'],
      ['areasOfConcern', 'Areas of concern'],
    ],
  },
  { tab: 'Contact logs', lists: [['contactType', 'Contact type']] },
  { tab: 'Initial evals tab', lists: [['initialEvalReason', 'Reason for eval']] },
];

function ListEditor({ items, onChange }: { items: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const addItem = () => {
    const v = draft.trim();
    if (!v || items.includes(v)) return;
    onChange([...items, v]);
    setDraft('');
  };
  return (
    <div className="list-editor">
      {items.map((it, i) => (
        <div className="list-item" key={`${i}-${it}`}>
          <TextInput
            value={it}
            onCommit={(v) => {
              const t = v.trim();
              if (t && t !== it) onChange(items.map((x, k) => (k === i ? t : x)));
            }}
          />
          <button type="button" className="icon-btn" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
            ▲
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Move down"
            disabled={i === items.length - 1}
            onClick={() => move(i, 1)}
          >
            ▼
          </button>
          <button
            type="button"
            className="icon-btn del"
            title="Delete"
            onClick={() => onChange(items.filter((_, k) => k !== i))}
          >
            ✕
          </button>
        </div>
      ))}
      <div className="list-item">
        <input
          className="cell-input"
          placeholder="Add an option…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addItem()}
        />
        <button type="button" className="btn btn-small" onClick={addItem}>
          Add
        </button>
      </div>
    </div>
  );
}

/** Browser fallback for window.desktop.openFile. */
function pickFile(input: HTMLInputElement | null, accept: string): Promise<{ name: string; bytes: ArrayBuffer } | null> {
  // Promise.withResolvers is not in this project's TS lib target.
  return new Promise((resolve) => {
    if (!input) return resolve(null);
    input.accept = accept;
    input.value = '';
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      void f.arrayBuffer().then((bytes) => resolve({ name: f.name, bytes }));
    };
    input.click();
  });
}

export default function Settings() {
  const { data, setSettings, replaceAll } = useStore();
  const { confirm, password } = useDialogs();
  const s = data.settings;
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string>('');
  const [report, setReport] = useState<string[]>([]);
  const [eraseText, setEraseText] = useState('');
  const [sheetUrl, setSheetUrl] = useState('');
  const [importMsg, setImportMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof SettingsT>(k: K, v: SettingsT[K]) => setSettings((p) => ({ ...p, [k]: v }));

  const openFile = (ext: string) =>
    window.desktop ? window.desktop.openFile([ext]) : pickFile(fileRef.current, `.${ext}`);

  const exportBackup = async () => {
    const name = `slp-planner-backup-${todayISO()}.json`;
    const text = JSON.stringify(data, null, 2);
    if (window.desktop) {
      if (await window.desktop.saveFile(name, text)) setMsg(`✅ Backup saved (${name}).`);
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    setMsg(`✅ Backup downloaded (${name}).`);
  };

  const restore = async () => {
    const f = await openFile('json');
    if (!f) return;
    let text = new TextDecoder().decode(f.bytes);
    let parsed: Partial<AppData> & { slpPlanner?: string };
    try {
      parsed = JSON.parse(text);
      if (parsed.slpPlanner === 'encrypted-backup') {
        // Saved while the app lock was on: needs the password it was made with.
        const pw = await password({
          title: 'This backup is password-protected',
          message: 'Enter the app-lock password that was in use when the backup was made.',
          confirmLabel: 'Open backup',
        });
        if (!pw) return;
        const plain = await window.desktop?.lock.openBackup(text, pw);
        if (!plain) {
          setMsg('❌ Wrong password for that backup.');
          return;
        }
        text = plain;
        parsed = JSON.parse(text);
      }
    } catch (e) {
      setMsg(`❌ ${f.name} is not a valid backup: ${e}`);
      return;
    }
    if (!(await confirm({ title: `Restore from ${f.name}?`, message: 'This replaces ALL current data with the backup.', confirmLabel: 'Restore', danger: true }))) return;
    await replaceAll(normalizeData(parsed));
    setMsg(`✅ Restored from ${f.name}.`);
  };

  /** Import a spreadsheet laid out like the original SLP planner Google Sheet. */
  const importSheet = async (name: string, bytes: ArrayBuffer) => {
    let result: { data: AppData; report: string[] };
    try {
      result = importFromXlsx(bytes, s);
    } catch (e) {
      setImportMsg(`❌ Could not read ${name}: ${e}`);
      return;
    }
    setReport(result.report);
    if (
      !(await confirm({
        title: `Import from ${name}?`,
        message: `${result.report.join('\n')}\n\nThis replaces ALL current data.`,
        confirmLabel: 'Import',
        danger: true,
      }))
    ) {
      setImportMsg('Import cancelled.');
      return;
    }
    await replaceAll(result.data);
    setImportMsg(`✅ Imported ${name}.`);
  };

  const importXlsx = async () => {
    const f = await openFile('xlsx');
    if (f) await importSheet(f.name, f.bytes);
  };

  const importLink = async () => {
    if (!window.desktop || !sheetUrl.trim()) return;
    setBusy(true);
    setImportMsg('Downloading the sheet from Google…');
    try {
      const f = await window.desktop.downloadSheet(sheetUrl.trim());
      setImportMsg('');
      await importSheet(f.name, f.bytes);
    } catch (e) {
      setImportMsg(`❌ ${String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, '')}`);
    } finally {
      setBusy(false);
    }
  };

  const erase = async () => {
    await replaceAll(emptyData());
    setEraseText('');
    setReport([]);
    setMsg('🧹 All data erased.');
  };

  return (
    <Page title="Customize & Backup" icon="⚙️">
      <input ref={fileRef} type="file" hidden />
      <div className="cards">
        <Card title="🎨 Colors" color="var(--pink)">
          <div className="field theme-pick">
            <span>Appearance</span>
            <div className="seg" role="radiogroup">
              {(
                [
                  ['light', '☀️ Light'],
                  ['dark', '🌙 Dark'],
                  ['system', '💻 Match computer'],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={s.theme === v}
                  className={s.theme === v ? 'on' : ''}
                  onClick={() => set('theme', v)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="palette-grid">
            {PALETTE_LABELS.map(([k, label]) => (
              <label className="field" key={k}>
                <span>{label}</span>
                <input
                  type="color"
                  value={s.palette[k]}
                  onChange={(e) => set('palette', { ...s.palette, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <button type="button" className="btn" onClick={() => set('palette', defaultSettings().palette)}>
            Reset colors
          </button>
        </Card>

        <Card title="📅 Day counts" color="var(--blue)">
          <label className="field">
            <span>Days from consent to initial eval due</span>
            <NumberInput value={s.initialEvalDays} onCommit={(v) => set('initialEvalDays', v ?? 0)} />
          </label>
          <label className="field">
            <span>Days from consent to caseload eval IEP due</span>
            <NumberInput value={s.caseloadEvalDays} onCommit={(v) => set('caseloadEvalDays', v ?? 0)} />
          </label>
          <label className="field">
            <span>Days from initial eval due to initial IEP due</span>
            <NumberInput value={s.initialIepDays} onCommit={(v) => set('initialIepDays', v ?? 0)} />
          </label>
        </Card>

        <Card title="💾 Backup" color="var(--green)">
          <div className="settings-actions">
            <button type="button" className="btn btn-primary" onClick={exportBackup}>
              Export backup (.json)
            </button>
            <button type="button" className="btn" onClick={restore}>
              Restore from backup
            </button>
            {window.desktop && (
              <button type="button" className="btn" onClick={() => void window.desktop?.openDataFolder()}>
                Open data folder
              </button>
            )}
          </div>
          {msg && <p>{msg}</p>}
          {s.backupFolder === '' && window.desktop && (
            <p className="muted">Tip: turn on automatic backups below so there's always a recent copy.</p>
          )}
        </Card>

        <Card title="📥 Import from the Google Sheet planner" color="var(--orange)">
          <p className="muted">
            Brings in everything from a spreadsheet laid out like the original SLP planner sheet: caseload, IEP meetings,
            evals, dismissals, progress reports, contacts, staff, goals, sessions, availability, dropdown lists and
            colors. It replaces the current data.
          </p>
          {window.desktop && (
            <div className="import-link">
              <label className="field">
                <span>Google Sheets link</span>
                <input
                  type="url"
                  placeholder="https://docs.google.com/spreadsheets/d/…"
                  value={sheetUrl}
                  onChange={(e) => setSheetUrl(e.target.value)}
                />
              </label>
              <button type="button" className="btn btn-primary" disabled={!sheetUrl.trim() || busy} onClick={importLink}>
                {busy ? 'Downloading…' : 'Import from link'}
              </button>
              <p className="muted">
                The link works when the sheet is shared as “Anyone with the link can view”. For a private sheet, use
                File → Download → Microsoft Excel (.xlsx) in Google Sheets and import the file:
              </p>
            </div>
          )}
          <div className="settings-actions">
            <button type="button" className="btn" onClick={importXlsx}>
              Import .xlsx file…
            </button>
          </div>
          {importMsg && <p>{importMsg}</p>}
          {report.length > 0 && (
            <ul className="import-report">
              {report.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </Card>

        {window.desktop && <LockCard />}
        {window.desktop && <AboutCard />}

        {window.desktop && <FolderBackupCard />}

        <Card title="🧨 Start over" color="var(--red)">
          <p className="muted">Erases every student, log and setting. Type ERASE to confirm.</p>
          <div className="row">
            <input className="cell-input" value={eraseText} onChange={(e) => setEraseText(e.target.value)} />
            <button
              type="button"
              className="btn"
              disabled={eraseText !== 'ERASE'}
              onClick={() => void erase()}
            >
              Erase all data
            </button>
          </div>
        </Card>
      </div>

      <h2>📋 Dropdown lists</h2>
      <div className="cards">
        {LIST_GROUPS.flatMap((g) =>
          g.lists.map(([key, label]) => (
            <Card key={key} title={`${g.tab}: ${label}`} color="var(--purple)">
              <ListEditor
                items={s.lists[key]}
                onChange={(v) => setSettings((p) => ({ ...p, lists: { ...p.lists, [key]: v } }))}
              />
            </Card>
          )),
        )}
      </div>
    </Page>
  );
}

/** Daily automatic backups into a chosen folder — a Google Drive / OneDrive / iCloud folder puts them off the computer. */
function FolderBackupCard() {
  const { data, setSettings } = useStore();
  const desktop = window.desktop!;
  const folder = data.settings.backupFolder;
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [msg, setMsg] = useState('');

  const refresh = useCallback(() => {
    if (folder) desktop.backupStatus(folder).then(setStatus, () => setStatus(null));
    else setStatus(null);
  }, [desktop, folder]);
  useEffect(refresh, [refresh]);

  const setFolder = (backupFolder: string) => setSettings((s) => ({ ...s, backupFolder }));
  const choose = async () => {
    const f = await desktop.chooseBackupFolder();
    if (f) setFolder(f);
  };
  const backupNow = async () => {
    try {
      const r = await desktop.writeBackup(folder, JSON.stringify(data));
      setMsg(`✅ Saved ${r.name}`);
    } catch (e) {
      setMsg(`❌ ${e}`);
    }
    refresh();
  };

  return (
    <Card title="☁️ Automatic backups" color="var(--purple)">
      <p className="muted">
        Once a day the app saves a full backup file into this folder and keeps the last 30. Choose a folder inside{' '}
        <b>Google Drive</b> (with the Google Drive for desktop app), OneDrive or iCloud Drive and the backups are copied off
        this computer automatically. Check your district's rules on where student information may be stored.
      </p>
      {folder ? (
        <>
          <p className="backup-folder" title={folder}>
            📁 {folder}
          </p>
          <p className={status && !status.ok ? 'backup-warn' : 'muted'}>
            {status === null
              ? 'Checking…'
              : !status.ok
                ? "⚠️ Can't find this folder. Is Google Drive (or your sync app) running?"
                : status.latest
                  ? `Last backup: ${new Date(status.latest.time).toLocaleString()}`
                  : 'No backups here yet.'}
          </p>
          <div className="settings-actions">
            <button type="button" className="btn btn-primary" onClick={backupNow} disabled={!status?.ok}>
              Back up now
            </button>
            <button type="button" className="btn" onClick={() => void desktop.openBackupFolder(folder)} disabled={!status?.ok}>
              Open folder
            </button>
            <button type="button" className="btn" onClick={choose}>
              Change folder…
            </button>
            <button type="button" className="btn btn-danger" onClick={() => setFolder('')}>
              Turn off
            </button>
          </div>
        </>
      ) : (
        <div className="settings-actions">
          <button type="button" className="btn btn-primary" onClick={choose}>
            Choose backup folder…
          </button>
        </div>
      )}
      {msg && <p>{msg}</p>}
    </Card>
  );
}

const MIN_PASSWORD = 6;

/** App lock: password on start + data encrypted on disk. */
function LockCard() {
  const { data, setSettings, flushNow } = useStore();
  const { confirm, password, alert } = useDialogs();
  const { enabled, lockNow, refresh } = useAppLock();
  const desktop = window.desktop!;
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [changing, setChanging] = useState(false);
  const [cur, setCur] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const mismatch = pw2 !== '' && pw1 !== pw2;
  const valid = pw1.length >= MIN_PASSWORD && pw1 === pw2;
  const reset = () => {
    setPw1('');
    setPw2('');
    setCur('');
    setChanging(false);
  };

  const turnOn = async () => {
    const ok = await confirm({
      title: 'Turn on the app lock?',
      message:
        "The app will ask for this password every time it opens, and all data is encrypted on this computer.\n\nIf the password is forgotten, the data CANNOT be recovered — not even by you or me. Write it down somewhere safe and keep backups.\n\nBackup files made from now on are protected with the same password.",
      confirmLabel: 'Turn on lock',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await flushNow();
      await desktop.lock.enable(pw1);
      await refresh();
      reset();
      setMsg('🔒 The lock is on. Your data is encrypted.');
    } catch (e) {
      setMsg(`❌ ${e}`);
    } finally {
      setBusy(false);
    }
  };

  const change = async () => {
    setBusy(true);
    try {
      await flushNow();
      if (await desktop.lock.change(cur, pw1)) {
        reset();
        setMsg('✅ Password changed.');
      } else setMsg('❌ The current password is not right.');
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    const pw = await password({
      title: 'Turn off the app lock?',
      message: 'Enter the password. The data will be stored without encryption again.',
      confirmLabel: 'Turn off lock',
    });
    if (!pw) return;
    setBusy(true);
    try {
      await flushNow();
      if (await desktop.lock.disable(pw)) {
        await refresh();
        setMsg('🔓 The lock is off.');
      } else await alert({ title: 'Wrong password', message: 'The lock is still on.' });
    } finally {
      setBusy(false);
    }
  };

  const pwFields = (
    <>
      <label className="field">
        <span>{changing ? 'New password' : 'Password'}</span>
        <input type="password" autoComplete="new-password" value={pw1} onChange={(e) => setPw1(e.target.value)} />
      </label>
      <label className="field">
        <span>Type it again</span>
        <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      </label>
      {pw1 !== '' && pw1.length < MIN_PASSWORD && <p className="muted">At least {MIN_PASSWORD} characters.</p>}
      {mismatch && <p className="backup-warn">The passwords don't match.</p>}
    </>
  );

  return (
    <Card title="🔐 App lock" color="var(--purple)">
      {!enabled ? (
        <>
          <p className="muted">
            Ask for a password when the app opens and keep the data encrypted on this computer — recommended for
            student records, especially on a shared or school laptop.
          </p>
          <div className="lock-form">{pwFields}</div>
          <div className="settings-actions">
            <button type="button" className="btn btn-primary" disabled={!valid || busy} onClick={turnOn}>
              Turn on lock
            </button>
          </div>
        </>
      ) : (
        <>
          <p>🔒 On — data is encrypted and the app asks for the password when it opens.</p>
          <label className="field">
            <span>Lock automatically after</span>
            <select
              value={data.settings.autoLockMinutes}
              onChange={(e) => setSettings((s) => ({ ...s, autoLockMinutes: Number(e.target.value) }))}
            >
              <option value={5}>5 minutes idle</option>
              <option value={15}>15 minutes idle</option>
              <option value={30}>30 minutes idle</option>
              <option value={60}>1 hour idle</option>
              <option value={0}>Never (only when the app opens)</option>
            </select>
          </label>
          {changing ? (
            <div className="lock-form">
              <label className="field">
                <span>Current password</span>
                <input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
              </label>
              {pwFields}
              <div className="settings-actions">
                <button type="button" className="btn" onClick={reset}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" disabled={!valid || !cur || busy} onClick={change}>
                  Change password
                </button>
              </div>
            </div>
          ) : (
            <div className="settings-actions">
              <button type="button" className="btn btn-primary" onClick={() => void lockNow()}>
                Lock now
              </button>
              <button type="button" className="btn" onClick={() => setChanging(true)}>
                Change password
              </button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={turnOff}>
                Turn off
              </button>
            </div>
          )}
        </>
      )}
      {msg && <p>{msg}</p>}
    </Card>
  );
}

/** App version and automatic updates. */
function AboutCard() {
  const desktop = window.desktop!;
  const [version, setVersion] = useState('');
  const [st, setSt] = useState<UpdateState | null>(null);
  useEffect(() => {
    desktop.appVersion().then(setVersion);
    desktop.updates.state().then(setSt);
    return desktop.updates.onState((s) => setSt((prev) => ({ ...prev, ...s })));
  }, [desktop]);

  const line =
    !st || st.supported === false
      ? 'Automatic updates work in the installed app (not in development or the portable .exe).'
      : st.status === 'checking'
        ? 'Checking for updates…'
        : st.status === 'downloading'
          ? `Downloading version ${st.version}…`
          : st.status === 'ready'
            ? `Version ${st.version} is ready — it installs when you restart.`
            : st.status === 'error'
              ? `Couldn't check for updates (${st.error.slice(0, 120)}).`
              : st.status === 'current'
                ? "You're on the latest version."
                : 'Updates are checked automatically every few hours.';

  return (
    <Card title="✨ About & updates" color="var(--blue)">
      <p>
        <b>SLP Planner</b> {version && `version ${version}`}
      </p>
      <p className="muted">{line}</p>
      <div className="settings-actions">
        {st?.supported !== false && st?.status !== 'ready' && (
          <button type="button" className="btn" disabled={st?.status === 'checking' || st?.status === 'downloading'} onClick={() => void desktop.updates.check()}>
            Check for updates
          </button>
        )}
        {st?.status === 'ready' && (
          <button type="button" className="btn btn-primary" onClick={() => void desktop.updates.install()}>
            Restart to update
          </button>
        )}
      </div>
    </Card>
  );
}
