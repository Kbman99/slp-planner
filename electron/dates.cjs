// Local-date formatting shared by Electron main, db, and telemetry ('YYYY-MM-DD' in local time).

function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

module.exports = { localDate };
