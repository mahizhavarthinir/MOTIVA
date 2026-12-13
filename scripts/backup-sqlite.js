const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

async function backupSqliteFiles() {
  const dataDir = path.resolve(__dirname, '../data');
  const backupDir = path.join(dataDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const targets = [
    { src: path.join(dataDir, 'motiva.db'), name: `motiva-${stamp}.db` },
    { src: path.join(dataDir, 'sessions.db'), name: `sessions-${stamp}.db` },
  ];

  const results = [];
  for (const item of targets) {
    if (!fs.existsSync(item.src)) {
      results.push({ file: item.src, skipped: true });
      continue;
    }
    const dest = path.join(backupDir, item.name);
    const srcDb = new Database(item.src, { readonly: true });
    try {
      await srcDb.backup(dest);
    } finally {
      srcDb.close();
    }

    // Verify backup integrity
    const verifyDb = new Database(dest, { readonly: true });
    try {
      const check = verifyDb.pragma('integrity_check', { simple: true });
      if (check !== 'ok') {
        throw new Error(`Integrity check failed for ${dest}: ${check}`);
      }
      const stat = fs.statSync(dest);
      results.push({ src: item.src, dest, size: stat.size, integrity: check });
    } finally {
      verifyDb.close();
    }
  }
  return results;
}

if (require.main === module) {
  backupSqliteFiles()
    .then((res) => {
      console.log('SQLite backup completed and verified:');
      for (const r of res) {
        if (r.skipped) {
          console.log(` - Skipped missing: ${r.file}`);
        } else {
          console.log(` - ${path.basename(r.dest)} (${r.size} bytes, integrity=${r.integrity})`);
        }
      }
    })
    .catch((err) => {
      console.error('SQLite backup failed:', err.message);
      process.exit(1);
    });
}

module.exports = { backupSqliteFiles };
