// `fixedWidth` selects must look and work exactly like ordinary ones; only the browser's layout work differs.
// Drives both in an invisible Electron window, with the app's own styles and invented choices.
import path from 'node:path';
import { test } from 'node:test';
import { electronSkip, repoRoot, runElectron } from './electronRunner.mjs';

const src = (file) => JSON.stringify(path.join(repoRoot, 'src', file).replaceAll('\\', '/'));

const entry = `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Select, toOpts } from ${src('components/cells.tsx')};
import ${src('styles.css')};
window.saves = [];
const OPTIONS = [...toOpts(['Present', 'Makeup', 'Student Absent', 'School Event']), { value: 'long', label: 'A choice much longer than its column is wide, '.repeat(4) }];
function Field({ id, first, fixedWidth }) {
  const [value, setValue] = useState(first);
  return <Select id={id} ariaLabel={id} value={value} options={OPTIONS} fixedWidth={fixedWidth} onCommit={(v) => { window.saves.push([id, v]); setValue(v); }} />;
}
const Table = ({ kind }) => (
  <table className="grid" style={{ minWidth: 0 }}>
    <thead><tr><th style={{ width: 130, minWidth: 130 }}>Attendance</th></tr></thead>
    <tbody>{['Present', 'Present', '', 'Retired choice'].map((first, i) => <tr key={i}><td><Field id={kind + '-' + i} first={first} fixedWidth={kind === 'fixed'} /></td></tr>)}</tbody>
  </table>
);
createRoot(document.getElementById('root')).render(<div className="app" style={{ display: 'block' }}><Table kind="plain" /><Table kind="fixed" /></div>);
`;

test('a fixed-width select keeps the size, choices, keyboard and first click of an ordinary one', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  await runElectron(t, 'selectFixedWidth', {
    envVar: 'SLP_SELECT_TEST_DIR',
    prefix: 'slp-select-',
    harness: { code: entry },
  });
});
