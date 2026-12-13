import { api, state, activeApp, navigate } from '../api.js?v=2';
import {
  icon,
  esc,
  fmtBytes,
  fmtDate,
  toast,
  modal,
  confirmDialog,
  promptDialog,
} from '../ui.js';
import { pageHead, noAppState, appPill, joinPath, parentPath, currentApp } from './common.js?v=2';
import { openImportIntoApp, openExtractArchive } from '../import.js?v=2';

const ARCHIVE_RE = /\.(zip|tar\.gz|tgz|tar)$/i;

export async function mount(root) {
  const app = await currentApp(root);
  if (!app) return null;

  let dir = state.pendingDir || '';
  let pendingFile = state.pendingFile || '';
  state.pendingDir = '';
  state.pendingFile = '';
  // Mode pilih (multi-select): ketukan baris memilih, bukan membuka.
  let selecting = false;
  const selected = new Set();

  async function load() {
    let data;
    try {
      data = await api(`/api/apps/${encodeURIComponent(app.slug)}/files?path=${encodeURIComponent(dir)}`);
    } catch (err) {
      toast(err.message, 'err');
      dir = '';
      selecting = false;
      selected.clear();
      data = await api(`/api/apps/${encodeURIComponent(app.slug)}/files?path=`);
    }
    render(data);
  }

  function syncSelectionUI(data) {
    const allPaths = (data?.entries || []).map((f) => joinPath(data.path, f.name));
    const allSel = allPaths.length > 0 && allPaths.every((p) => selected.has(p));
    root.querySelectorAll('[data-select]').forEach((cb) => {
      cb.checked = selected.has(cb.dataset.select);
    });
    root.querySelectorAll('tr[data-path]').forEach((tr) => {
      tr.classList.toggle('row-selected', selected.has(tr.dataset.path));
    });
    const countEl = root.querySelector('#selCount');
    if (countEl) countEl.textContent = `${selected.size} terpilih`;
    const delBtn = root.querySelector('#selDelete');
    if (delBtn) {
      delBtn.disabled = !selected.size;
      delBtn.innerHTML = `${icon('trash')} Hapus${selected.size ? ` (${selected.size})` : ''}`;
    }
    const allBox = root.querySelector('#selAllBox');
    if (allBox) {
      allBox.checked = allSel;
      allBox.indeterminate = !allSel && selected.size > 0;
    }
  }

  function toggleSelect(path) {
    if (selected.has(path)) selected.delete(path);
    else selected.add(path);
  }

  function breadcrumb(path) {
    const parts = path ? path.split('/') : [];
    return `<div class="breadcrumb" id="crumb">
      <button data-crumb="">${esc(app.name)}</button>
      ${parts
        .map((p, i) => {
          const target = parts.slice(0, i + 1).join('/');
          return `${icon('chevron', 'width:12px;height:12px')}<button data-crumb="${esc(target)}">${esc(p)}</button>`;
        })
        .join('')}
    </div>`;
  }

  function rows(data) {
    if (!data.entries.length) {
      return `<tr><td colspan="${selecting ? 5 : 4}"><div class="empty" style="padding:32px">${icon('folder', 'width:24px;height:24px')}<p>Folder ini kosong.</p></div></td></tr>`;
    }
    return data.entries
      .map((f) => {
        const path = joinPath(data.path, f.name);
        const isDir = f.type === 'dir';
        const isArchive = !isDir && ARCHIVE_RE.test(f.name);
        const checked = selected.has(path);
        return `<tr data-path="${esc(path)}" class="${checked ? 'row-selected' : ''}">
          ${selecting ? `<td class="selcol"><label class="selcheck"><input type="checkbox" data-select="${esc(path)}" aria-label="Pilih ${esc(f.name)}"${checked ? ' checked' : ''}></label></td>` : ''}
          <td><div class="namecell">${icon(isDir ? 'folder' : isArchive ? 'archive' : 'file')}<button data-open="${esc(path)}" data-type="${f.type}" style="background:none;border:0;padding:0;text-align:left;font-weight:500;color:inherit">${esc(f.name)}</button></div></td>
          <td class="muted nowrap" data-label="Ukuran">${isDir ? '—' : fmtBytes(f.size)}</td>
          <td class="muted nowrap" data-label="Diubah">${fmtDate(f.mtime)}</td>
          <td class="right-align nowrap row-actions">
            ${isDir ? `<button class="ib" style="width:34px;height:34px" data-open="${esc(path)}" data-type="dir" title="Buka" aria-label="Buka">${icon('folder')}</button>` : `<button class="ib" style="width:34px;height:34px" data-edit="${esc(path)}" title="Edit" aria-label="Edit">${icon('edit')}</button>`}
            ${isArchive ? `<button class="ib" style="width:34px;height:34px" data-extract="${esc(path)}" data-name="${esc(f.name)}" title="Ekstrak" aria-label="Ekstrak">${icon('archive')}</button>` : ''}
            ${!isDir ? `<button class="ib" style="width:34px;height:34px" data-download="${esc(path)}" title="Unduh" aria-label="Unduh">${icon('download')}</button>` : ''}
            <button class="ib" style="width:34px;height:34px" data-rename="${esc(path)}" data-name="${esc(f.name)}" title="Ubah nama" aria-label="Ubah nama">${icon('sort')}</button>
            <button class="ib" style="width:34px;height:34px" data-delete="${esc(path)}" data-name="${esc(f.name)}" data-type="${f.type}" title="Hapus" aria-label="Hapus">${icon('trash')}</button>
          </td>
        </tr>`;
      })
      .join('');
  }

  function render(data) {
    root.innerHTML = `
      ${pageHead({
        title: 'File',
        desc: `Kelola file dan folder milik <b>${esc(app.name)}</b> langsung di disk.`,
        pill: appPill(app),
        actions: `<button class="btn" id="btnUpload">${icon('upload')} Upload</button><button class="btn" id="btnImportZip">${icon('archive')} Import ZIP</button><button class="btn" id="btnNewFile">${icon('plus')} File baru</button><button class="btn dk" id="btnNewFolder">${icon('folder')} Folder baru</button>`,
      })}
      <section class="card${selecting ? ' selecting' : ''}" id="fileCard">
        <div class="row between wrap" style="margin-bottom:12px">
          ${breadcrumb(data.path)}
          <div class="row">
            <span class="tiny muted">${data.entries.length} item · ${fmtBytes(data.entries.reduce((n, e) => n + (e.type === 'file' ? e.size : 0), 0))}</span>
            ${!selecting && data.entries.length ? `<button class="btn sm" id="btnSelectMode">${icon('check')} Pilih</button>` : ''}
            <button class="ib" id="btnRefresh" style="width:36px;height:36px" title="Muat ulang" aria-label="Muat ulang">${icon('refresh')}</button>
          </div>
        </div>
        ${
          selecting
            ? `<div class="selbar" role="toolbar" aria-label="Mode pilih file">
                <button class="ib" id="selCancel" title="Batalkan pilihan" aria-label="Batalkan pilihan">${icon('x')}</button>
                <b id="selCount">${selected.size} terpilih</b>
                <button class="btn sm" id="selAll">Pilih semua</button>
                <button class="btn sm danger" id="selDelete"${selected.size ? '' : ' disabled'}>${icon('trash')} Hapus${selected.size ? ` (${selected.size})` : ''}</button>
              </div>`
            : ''
        }
        <div class="table-wrap">
          <table class="tbl">
            <thead><tr>${selecting ? `<th class="selcol"><label class="selcheck"><input type="checkbox" id="selAllBox" aria-label="Pilih semua"></label></th>` : ''}<th>Nama</th><th>Ukuran</th><th>Diubah</th><th></th></tr></thead>
            <tbody>${rows(data)}</tbody>
          </table>
        </div>
      </section>`;
    bind(data);
    if (pendingFile) {
      const file = pendingFile;
      pendingFile = '';
      openEditor(file);
    }
  }

  function bind(data) {
    root.querySelectorAll('[data-crumb]').forEach((b) => {
      b.addEventListener('click', () => {
        dir = b.dataset.crumb;
        selecting = false;
        selected.clear();
        load();
      });
    });
    root.querySelectorAll('[data-open]').forEach((b) => {
      b.addEventListener('click', () => {
        if (selecting) {
          toggleSelect(b.dataset.open);
          syncSelectionUI(data);
          return;
        }
        if (b.dataset.type === 'dir') {
          dir = b.dataset.open;
          load();
        } else {
          openEditor(b.dataset.open);
        }
      });
    });
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openEditor(b.dataset.edit)));
    root.querySelectorAll('[data-extract]').forEach((b) => {
      b.addEventListener('click', () => openExtractArchive(app, b.dataset.extract, { onDone: load }));
    });
    root.querySelectorAll('[data-download]').forEach((b) => {
      b.addEventListener('click', () => {
        window.location.href = `/api/apps/${app.slug}/files/download?path=${encodeURIComponent(b.dataset.download)}`;
      });
    });
    root.querySelectorAll('[data-rename]').forEach((b) => {
      b.addEventListener('click', async () => {
        const name = await promptDialog({
          title: 'Ubah nama',
          label: 'Nama baru',
          value: b.dataset.name,
          okLabel: 'Ubah nama',
        });
        if (!name || name === b.dataset.name) return;
        const from = b.dataset.rename;
        const to = joinPath(parentPath(from), name);
        try {
          await api(`/api/apps/${app.slug}/files/rename`, { method: 'POST', body: { from, to } });
          toast('Nama diubah', 'ok');
          load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
    root.querySelectorAll('[data-delete]').forEach((b) => {
      b.addEventListener('click', async () => {
        const ok = await confirmDialog(
          `Hapus ${b.dataset.type === 'dir' ? 'folder' : 'file'} "${b.dataset.name}"? Tindakan ini tidak dapat dibatalkan.`,
          { title: 'Hapus', danger: true, okLabel: 'Hapus' }
        );
        if (!ok) return;
        try {
          await api(`/api/apps/${app.slug}/files?path=${encodeURIComponent(b.dataset.delete)}`, { method: 'DELETE' });
          toast('Dihapus', 'ok');
          load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
    // --- Mode pilih (multi-select) ---
    root.querySelector('#btnSelectMode')?.addEventListener('click', () => {
      selecting = true;
      selected.clear();
      render(data);
    });
    root.querySelector('#selCancel')?.addEventListener('click', () => {
      selecting = false;
      selected.clear();
      render(data);
    });
    root.querySelector('#selAll')?.addEventListener('click', () => {
      data.entries.forEach((f) => selected.add(joinPath(data.path, f.name)));
      syncSelectionUI(data);
    });
    root.querySelector('#selAllBox')?.addEventListener('change', (e) => {
      data.entries.forEach((f) => {
        const p = joinPath(data.path, f.name);
        if (e.currentTarget.checked) selected.add(p);
        else selected.delete(p);
      });
      syncSelectionUI(data);
    });
    root.querySelectorAll('[data-select]').forEach((cb) =>
      cb.addEventListener('change', () => {
        if (cb.checked) selected.add(cb.dataset.select);
        else selected.delete(cb.dataset.select);
        syncSelectionUI(data);
      })
    );
    root.querySelectorAll('tr[data-path]').forEach((tr) =>
      tr.addEventListener('click', (e) => {
        if (!selecting) return;
        if (e.target.closest('input') || e.target.closest('[data-open]') || e.target.closest('.row-actions')) return;
        toggleSelect(tr.dataset.path);
        syncSelectionUI(data);
      })
    );
    root.querySelector('#selDelete')?.addEventListener('click', async () => {
      const paths = [...selected];
      if (!paths.length) return;
      const byPath = new Map(data.entries.map((f) => [joinPath(data.path, f.name), f]));
      const dirCount = paths.filter((p) => byPath.get(p)?.type === 'dir').length;
      const names = paths.map((p) => byPath.get(p)?.name || p.split('/').pop());
      const preview = names.slice(0, 8).join(', ') + (names.length > 8 ? `, dan ${names.length - 8} item lainnya` : '');
      const ok = await confirmDialog(
        `Hapus ${paths.length} item${dirCount ? ` (${dirCount} folder beserta isinya)` : ''}: ${preview}. Tindakan ini tidak dapat dibatalkan.`,
        { title: 'Hapus banyak item', danger: true, okLabel: 'Hapus' }
      );
      if (!ok) return;
      let res;
      try {
        res = await api(`/api/apps/${app.slug}/files/bulk-delete`, { method: 'POST', body: { paths } });
      } catch (err) {
        toast(err.message, 'err');
        return;
      }
      const failed = res.failed || [];
      if (failed.length) {
        selecting = true;
        selected.clear();
        failed.forEach((f) => selected.add(f.path));
        toast(`${res.deleted.length} item dihapus, ${failed.length} gagal: ${failed[0].path} — ${failed[0].error}`, 'err');
      } else {
        selecting = false;
        selected.clear();
        toast(`${res.deleted.length} item dihapus`, 'ok');
      }
      load();
    });
    root.querySelector('#btnRefresh')?.addEventListener('click', load);
    root.querySelector('#btnNewFile')?.addEventListener('click', async () => {
      const name = await promptDialog({
        title: 'File baru',
        label: 'Nama file',
        placeholder: 'contoh: config.js',
        okLabel: 'Buat file',
      });
      if (!name) return;
      try {
        const path = joinPath(dir, name.trim());
        await api(`/api/apps/${app.slug}/files`, { method: 'PUT', body: { path, content: '' } });
        toast('File dibuat', 'ok');
        await load();
        openEditor(path);
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    root.querySelector('#btnNewFolder')?.addEventListener('click', async () => {
      const name = await promptDialog({
        title: 'Folder baru',
        label: 'Nama folder',
        placeholder: 'contoh: assets',
        okLabel: 'Buat folder',
      });
      if (!name) return;
      try {
        await api(`/api/apps/${app.slug}/files/mkdir`, {
          method: 'POST',
          body: { path: joinPath(dir, name.trim()) },
        });
        toast('Folder dibuat', 'ok');
        load();
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    root.querySelector('#btnImportZip')?.addEventListener('click', () => {
      openImportIntoApp(app, { path: dir, onDone: load });
    });
    const card = root.querySelector('#fileCard');
    if (card) {
      card.addEventListener('dragover', (ev) => {
        if (!ev.dataTransfer?.types?.includes('Files')) return;
        ev.preventDefault();
        card.classList.add('dropping');
      });
      card.addEventListener('dragleave', (ev) => {
        if (card.contains(ev.relatedTarget)) return;
        card.classList.remove('dropping');
      });
      card.addEventListener('drop', (ev) => {
        if (!ev.dataTransfer?.files?.length) return;
        ev.preventDefault();
        card.classList.remove('dropping');
        const file = ev.dataTransfer.files[0];
        if (ev.dataTransfer.files.length === 1 && ARCHIVE_RE.test(file.name)) {
          openImportIntoApp(app, { path: dir, file, onDone: load });
        } else {
          toast('Lepaskan satu file ZIP/TAR.GZ untuk import.', 'err');
        }
      });
    }
    root.querySelector('#btnUpload')?.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.addEventListener('change', async () => {
        if (!input.files?.length) return;
        const fd = new FormData();
        for (const f of input.files) fd.append('file', f, f.name);
        try {
          const res = await fetch(`/api/apps/${app.slug}/files/upload?path=${encodeURIComponent(dir)}`, {
            method: 'POST',
            headers: { 'x-csrf-token': state.csrf },
            body: fd,
          });
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || 'Upload gagal');
          toast(`${input.files.length} file diunggah`, 'ok');
          load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
      input.click();
    });
  }

  async function openEditor(path) {
    let file;
    try {
      file = await api(`/api/apps/${app.slug}/files/read?path=${encodeURIComponent(path)}`);
    } catch (err) {
      toast(err.message, 'err');
      return;
    }
    const body = document.createElement('div');
    body.innerHTML = `
      <div class="row between wrap" style="margin-bottom:10px">
        <span class="mono small">${esc(file.path)}</span>
        <span class="tiny muted">${fmtBytes(file.size)} · ${fmtDate(file.mtime)}</span>
      </div>
      ${
        file.binary
          ? '<div class="banner">File biner tidak dapat diedit di sini. Gunakan tombol unduh.</div>'
          : `<textarea class="editor" id="editorArea" spellcheck="false">${esc(file.content)}</textarea>`
      }`;
    const m = modal({
      title: 'Editor file',
      body,
      wide: true,
      footer: [
        { label: 'Tutup' },
        {
          label: 'Unduh',
          onClick: ({ close }) => {
            close();
            window.location.href = `/api/apps/${app.slug}/files/download?path=${encodeURIComponent(path)}`;
          },
        },
        ...(file.binary
          ? []
          : [
              {
                label: 'Simpan',
                cls: 'dk',
                onClick: async ({ button }) => {
                  const content = body.querySelector('#editorArea').value;
                  try {
                    button.disabled = true;
                    button.textContent = 'Menyimpan…';
                    await api(`/api/apps/${app.slug}/files`, { method: 'PUT', body: { path, content } });
                    toast('File disimpan', 'ok');
                    load();
                  } catch (err) {
                    toast(err.message, 'err');
                    button.disabled = false;
                    button.textContent = 'Simpan';
                    return false;
                  }
                },
              },
            ]),
      ],
    });
    const area = body.querySelector('#editorArea');
    if (area) {
      area.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 's') {
          e.preventDefault();
          m.footer.querySelector('.btn.dk')?.click();
        }
        if (e.key === 'Tab') {
          e.preventDefault();
          const start = area.selectionStart;
          area.value = `${area.value.slice(0, start)}  ${area.value.slice(area.selectionEnd)}`;
          area.selectionStart = area.selectionEnd = start + 2;
        }
      });
      area.focus();
    }
  }

  await load();
  return null;
}
