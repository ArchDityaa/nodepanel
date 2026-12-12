import { api, state, activeApp } from '../api.js?v=2';
import { icon, esc, fmtBytes, fmtDate, toast, promptDialog, confirmDialog } from '../ui.js';
import { pageHead, noAppState, appPill, currentApp } from './common.js?v=2';

export async function mount(root) {
  const app = await currentApp(root);
  if (!app) return null;

  let databases = [];
  let selected = '';
  let tables = [];
  let result = null;
  let activeTable = '';

  async function loadList(selectLast = false) {
    const data = await api(`/api/apps/${app.slug}/databases`);
    databases = data.databases || [];
    if (!databases.length) {
      selected = '';
    } else if (!databases.some((d) => d.path === selected)) {
      selected = databases[databases.length - 1].path;
    }
    await loadSchema();
    render();
  }

  async function loadSchema() {
    if (!selected) {
      tables = [];
      return;
    }
    try {
      const data = await api(`/api/apps/${app.slug}/databases/schema?file=${encodeURIComponent(selected)}`);
      tables = data.tables || [];
    } catch {
      tables = [];
    }
  }

  function render() {
    const db = databases.find((d) => d.path === selected);
    root.innerHTML = `
      ${pageHead({
        title: 'Database',
        desc: `Jelajahi tabel dan jalankan query SQLite milik <b>${esc(app.name)}</b>.`,
        pill: appPill(app),
        actions: `<button class="btn" id="btnRefresh">${icon('refresh')} Muat ulang</button><button class="btn dk" id="btnNewDb">${icon('plus')} Buat database</button>`,
      })}
      <section class="grid2">
        <div class="card">
          <div class="ch"><h2>File database</h2><span class="tiny muted">${databases.length}</span></div>
          ${
            databases.length
              ? databases
                  .map(
                    (d) => `<button class="schema-item ${d.path === selected ? 'on' : ''}" data-db="${esc(d.path)}">
                      ${icon('database')}<span style="flex:1;min-width:0;text-align:left"><b style="display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis">${esc(d.name)}</b><small class="muted" style="font-size:12px">${fmtBytes(d.size)} · ${fmtDate(d.mtime)}</small></span>
                    </button>`
                  )
                  .join('')
              : '<p class="small muted" style="margin:6px 0">Belum ada file .db / .sqlite di folder aplikasi.</p>'
          }
        </div>
        <div class="card">
          <div class="ch"><h2>Struktur</h2><span class="tiny muted">${db ? esc(db.name) : '—'}</span></div>
          ${
            db
              ? tables.length
                ? tables
                    .map(
                      (t) => `<button class="schema-item ${t.name === activeTable ? 'on' : ''}" data-table="${esc(t.name)}">
                        ${icon(t.type === 'view' ? 'eye' : 'layers')}<span style="flex:1;text-align:left">${esc(t.name)}</span><span class="tag off">${esc(t.type)}</span>
                      </button>`
                    )
                    .join('')
                : '<p class="small muted" style="margin:6px 0">Database belum memiliki tabel.</p>'
              : '<p class="small muted" style="margin:6px 0">Pilih database terlebih dahulu.</p>'
          }
        </div>
      </section>
      <section class="card">
        <div class="ch"><h2>SQL</h2><span class="tiny muted">Ctrl + Enter untuk menjalankan</span></div>
        <textarea class="in mono" id="sqlArea" rows="5" spellcheck="false" placeholder="SELECT * FROM nama_tabel LIMIT 100;" ${db ? '' : 'disabled'}>${esc(
          activeTable ? `SELECT * FROM "${activeTable}" LIMIT 100;` : ''
        )}</textarea>
        <div class="row" style="margin-top:12px;flex-wrap:wrap">
          <button class="btn dk" id="btnRun" ${db ? '' : 'disabled'}>${icon('play')} Jalankan query</button>
          <button class="btn" id="btnExplain" ${db ? '' : 'disabled'}>${icon('info')} Cek tabel</button>
          <span class="tiny muted">${db ? 'Database dipakai aplikasi secara langsung — hati-hati saat menulis.' : 'Buat atau pilih database untuk mulai.'}</span>
        </div>
      </section>
      <section class="card" id="resultCard">
        <div class="ch"><h2>Hasil</h2><span class="tiny muted">${result ? (result.read ? `${result.rows.length} baris` : result.message || 'Selesai') : 'Belum ada query'}</span></div>
        <div id="resultBody">${resultHtml()}</div>
      </section>`;
    bind();
  }

  function resultHtml() {
    if (!result) return '<p class="small muted" style="margin:6px 0">Jalankan query untuk melihat hasil di sini.</p>';
    if (!result.read) {
      return `<div class="banner">${icon('check')} <span class="grow">${esc(result.message || 'Query dieksekusi.')}${result.changes !== null && result.changes !== undefined ? ` · ${result.changes} baris terpengaruh` : ''}</span></div>`;
    }
    if (!result.columns.length) return '<p class="small muted" style="margin:6px 0">Query tidak mengembalikan kolom.</p>';
    return `<div class="table-wrap wrap-data" style="max-height:420px"><table class="tbl"><thead><tr>${result.columns
      .map((c) => `<th>${esc(c)}</th>`)
      .join('')}</tr></thead><tbody>${result.rows
      .map(
        (r) =>
          `<tr>${r
            .map((v) => `<td class="code-result">${v === null ? '<span class="muted">NULL</span>' : esc(typeof v === 'object' ? JSON.stringify(v) : v)}</td>`)
            .join('')}</tr>`
      )
      .join('')}</tbody></table></div>`;
  }

  function updateResultUi() {
    const card = root.querySelector('#resultCard');
    if (!card) return;
    card.querySelector('.tiny.muted').textContent = result
      ? result.read
        ? `${result.rows.length} baris`
        : result.message || 'Selesai'
      : 'Belum ada query';
    const body = card.querySelector('#resultBody');
    body.innerHTML = resultHtml();
  }

  async function run(sql) {
    if (!selected) return;
    try {
      const data = await api(`/api/apps/${app.slug}/databases/query`, {
        method: 'POST',
        body: { file: selected, sql: sql || root.querySelector('#sqlArea').value },
      });
      result = data;
      if (!data.read) {
        await loadSchema();
        render();
      } else updateResultUi();
      toast(data.read ? `${data.rows.length} baris dikembalikan` : 'Query dieksekusi', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function bind() {
    root.querySelector('#btnRefresh')?.addEventListener('click', () => loadList());
    root.querySelectorAll('[data-db]').forEach((b) => {
      b.addEventListener('click', async () => {
        selected = b.dataset.db;
        activeTable = '';
        result = null;
        await loadSchema();
        render();
      });
    });
    root.querySelectorAll('[data-table]').forEach((b) => {
      b.addEventListener('click', () => {
        activeTable = b.dataset.table;
        result = null;
        render();
        root.querySelector('#sqlArea')?.focus();
      });
    });
    root.querySelector('#btnRun')?.addEventListener('click', () => run());
    root.querySelector('#btnExplain')?.addEventListener('click', async () => {
      if (!selected) return;
      try {
        await run('SELECT name, type FROM sqlite_master WHERE type IN (\'table\',\'view\') ORDER BY name;');
      } catch {}
    });
    const area = root.querySelector('#sqlArea');
    area?.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        run();
      }
    });
    root.querySelector('#btnNewDb')?.addEventListener('click', async () => {
      const name = await promptDialog({
        title: 'Buat database SQLite',
        label: 'Nama file',
        value: 'data.db',
        hint: 'File akan dibuat di folder aplikasi. Ekstensi .db, .sqlite, atau .sqlite3.',
        okLabel: 'Buat',
      });
      if (!name) return;
      if (!/\.(db|sqlite|sqlite3)$/i.test(name.trim())) {
        toast('Gunakan ekstensi .db, .sqlite, atau .sqlite3', 'err');
        return;
      }
      try {
        await api(`/api/apps/${app.slug}/files`, { method: 'PUT', body: { path: name.trim(), content: '' } });
        selected = name.trim();
        await loadList();
        toast('Database dibuat', 'ok');
      } catch (err) {
        toast(err.message, 'err');
      }
    });
  }

  await loadList();
  return null;
}
