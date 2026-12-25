// Cain's Jawbone case file: state lives in localStorage (key cj-casefile-v1), synced to Supabase (cains.casefiles) when signed in.
(async () => {
  let PAGES;
  try {
    PAGES = await (await fetch('pages.json')).json();
    if (!Array.isArray(PAGES) || !PAGES.length) throw new Error('empty');
  } catch (e) {
    document.querySelector('main').innerHTML =
      '<p style="padding:24px">Couldn\u2019t load pages.json. Serve this folder over HTTP (opening index.html straight from disk won\u2019t work).</p>';
    return;
  }
  const N = PAGES.length,
    CW = 2400,
    CH = 1600,
    KEY = 'cj-casefile-v1';
  const $ = (s) => document.querySelector(s);
  const esc = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (c) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[c],
    );
  const uid = () => Math.random().toString(36).slice(2, 9);
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const mobile = () => matchMedia('(max-width:899px)').matches;
  const fresh = () => ({
    tags: {},
    notes: {},
    read: {},
    boards: [{ id: uid(), name: 'Main board', items: [] }],
    active: 0,
    order: range(1, N),
    sure: {},
    ledger: Array.from({ length: 6 }, () => ({ v: '', m: '', p: '', n: '' })),
    caseNotes: '',
    zoom: 1,
    view: 'board',
    next: {},
    open: ['all'],
    q: '',
    whole: false,
    folders: [],
    marks: {},
  });
  const valid = (s) =>
    s &&
    Array.isArray(s.boards) &&
    s.boards.length &&
    Array.isArray(s.order) &&
    s.order.length === N &&
    Array.isArray(s.ledger);
  let S = null;
  try {
    S = JSON.parse(localStorage.getItem(KEY));
  } catch (e) {}
  const adopt = (s) => {
    s = valid(s) ? Object.assign(fresh(), s) : fresh();
    if (s.active >= s.boards.length) s.active = 0;
    if (!s.next || typeof s.next !== 'object') s.next = {};
    if (!Array.isArray(s.folders)) s.folders = [];
    if (!s.marks || typeof s.marks !== 'object') s.marks = {};
    return s;
  };
  S = adopt(S);
  // Supabase sign-in and cloud sync; declared here because save() uses them
  const CFG = window.CJ_CONFIG || {},
    SYNC_KEY = 'cj-sync-v1';
  let sb = null,
    user = null,
    pushT = null,
    pushing = false,
    applying = false,
    paused = false,
    syncErr = false,
    edits = 0,
    meta = {}; // { uid, at: cloud updated_at last seen, dirty: local edits not yet uploaded }
  try {
    meta = JSON.parse(localStorage.getItem(SYNC_KEY)) || {};
  } catch (e) {}
  let saveT;
  const flush = () => {
    clearTimeout(saveT);
    S.open = [...openF];
    try {
      localStorage.setItem(KEY, JSON.stringify(S));
    } catch (e) {}
  };
  const save = () => {
    clearTimeout(saveT);
    saveT = setTimeout(flush, 250);
    renderStats();
    cloudQueue();
  };
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
  });

  const openF = new Set(S.open);
  let searchRes = null,
    cur = null;

  const allTags = () =>
    [...new Set(Object.values(S.tags).flat())].sort((a, b) =>
      a.localeCompare(b),
    );
  const hue = (t) => {
    let h = 7;
    for (const c of t) h = (h * 31 + c.charCodeAt(0)) % 360;
    return h;
  };
  const chip = (t, x) =>
    `<span class="tag" style="--h:${hue(t)}">${esc(t)}${x ? `<button data-untag="${esc(t)}" aria-label="Remove tag ${esc(t)}">×</button>` : ''}</span>`;
  const chips = (p) => (S.tags[p] || []).map((t) => chip(t)).join('');
  const first = (p, n = 70) => {
    const t = PAGES[p - 1].replace(/\n/g, ' ');
    return t.length > n ? t.slice(0, n).trimEnd() + '…' : t;
  };
  function body(t, r, p, focusable) {
    // user highlights [s,e,note] + search hits; newlines kept, rendered with pre-wrap
    const n = t.length,
      ri = new Int16Array(n).fill(-1),
      sr = new Uint8Array(n),
      marks = (p && S.marks[p]) || [];
    marks.forEach(([s, e], k) => {
      for (let i = s; i < e && i < n; i++) ri[i] = k;
    });
    if (r)
      for (const m of t.matchAll(r)) {
        if (!m[0]) break;
        for (let i = m.index; i < m.index + m[0].length; i++) sr[i] = 1;
      }
    let out = '';
    const stop = new Set();
    for (let i = 0, j; i < n; i = j) {
      j = i;
      while (j < n && ri[j] === ri[i] && sr[j] === sr[i]) j++;
      const seg = esc(t.slice(i, j)),
        k = ri[i],
        note = k >= 0 ? marks[k][2] : '';
      out +=
        k >= 0 || sr[i]
          ? `<mark class="${k >= 0 ? 'hl' : ''}${note ? ' hn' : ''}${sr[i] ? ' sr' : ''}"${k >= 0 ? ` data-k="${k}"` : ''}${note ? ` title="${esc(note)}"` : ''}${focusable && k >= 0 && !stop.has(k) && stop.add(k) ? ` tabindex="0" role="button" aria-label="Highlight: ${esc(t.slice(marks[k][0], marks[k][1]))}${note ? '. Note: ' + esc(note) : ''}"` : ''}>${seg}</mark>`
          : seg;
    }
    return out;
  }
  function rx(q, whole) {
    const e = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’]/g, "['’]");
    return new RegExp(whole ? `(?<![\\w’'])${e}(?![\\w’'])` : e, 'gi');
  }
  function hl(t, r) {
    if (!r) return esc(t);
    let out = '',
      last = 0;
    for (const m of t.matchAll(r)) {
      if (!m[0]) break;
      out += esc(t.slice(last, m.index)) + '<mark>' + esc(m[0]) + '</mark>';
      last = m.index + m[0].length;
    }
    return out + esc(t.slice(last));
  }
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => (t.hidden = true), 2200);
  }

  /* ---------- modal ---------- */
  function modal({
    title,
    text = '',
    input,
    ok = 'OK',
    cancel = 'Cancel',
    danger,
    plain,
    extra = '',
    left = '',
    after = '',
  }) {
    return new Promise((res) => {
      $('#dlg').innerHTML =
        `<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${input !== undefined ? `<input id="mIn" value="${esc(input)}">` : ''}${extra}
      <div class="acts">${left}<button class="btn" data-m="0">${esc(cancel)}</button>${ok ? `<button class="btn${plain ? '' : ' red'}" data-m="1">${esc(ok)}</button>` : ''}</div>${after}`;
      $('#modal').hidden = false;
      const inp = $('#mIn');
      if (inp) {
        inp.focus();
        inp.select();
      }
      const done = (v) => {
        $('#modal').hidden = true;
        $('#dlg').onclick = null;
        $('#dlg').onkeydown = null;
        res(v);
      };
      $('#dlg').onclick = (e) => {
        const b = e.target.closest('[data-m]');
        if (b)
          done(
            b.dataset.m === '1'
              ? inp
                ? inp.value.trim()
                : true
              : b.dataset.m === '0'
                ? null
                : b.dataset.m,
          );
      };
      $('#dlg').onkeydown = (e) => {
        if (e.key === 'Enter' && inp) done(inp.value.trim());
        if (e.key === 'Escape') done(null);
      };
    });
  }

  /* ---------- stats ---------- */
  function renderStats() {
    const r = Object.values(S.read).filter(Boolean).length,
      s = Object.values(S.sure).filter(Boolean).length;
    $('#stats').textContent =
      `Read ${r}/${N} · Sure ${s}/${N} · Locks ${Object.keys(S.next).length}`;
  }

  /* ---------- cabinet ---------- */
  function folderList() {
    const f = [];
    if (searchRes)
      f.push({
        k: 'search',
        g: 'Search',
        label: `“${searchRes.q}”`,
        sub: `${searchRes.hits.length} pages · ${searchRes.total} hits`,
        pages: searchRes.hits.map((h) => h.p),
      });
    f.push({
      k: 'all',
      g: 'Folders',
      label: 'All pages',
      sub: `${N} pages`,
      pages: range(1, N),
    });
    for (const fo of S.folders)
      f.push({
        k: 'f:' + fo.id,
        g: 'Folders',
        fid: fo.id,
        label: fo.name,
        sub: `${fo.pages.length} pages`,
        pages: fo.pages,
      });
    for (const t of allTags()) {
      const pages = range(1, N).filter((p) => (S.tags[p] || []).includes(t));
      f.push({
        k: 't:' + t,
        g: 'By tag',
        tag: t,
        label: t,
        sub: `${pages.length} pages`,
        pages,
      });
    }
    return f;
  }
  const folderOf = (id) => S.folders.find((f) => f.id === id);
  function fileIn(fid, p) {
    const f = folderOf(fid);
    if (!f) return;
    if (!f.pages.includes(p)) {
      f.pages.push(p);
      save();
      toast(`Page ${p} filed in ${f.name}`);
    }
  }
  function unfile(fid, p) {
    const f = folderOf(fid);
    if (!f) return;
    f.pages = f.pages.filter((x) => x !== p);
    save();
  }
  async function newFolder(p) {
    const n = await modal({
      title: 'New folder',
      input: `Folder ${S.folders.length + 1}`,
      ok: 'Create',
    });
    if (!n) return null;
    const f = { id: uid(), name: n.slice(0, 40), pages: [] };
    S.folders.push(f);
    openF.add('f:' + f.id);
    if (p) fileIn(f.id, p);
    save();
    renderFolders();
    return f;
  }
  function card(p, hit, fid) {
    return `<div class="card${S.read[p] ? ' read' : ''}" draggable="true" data-card="${p}"><button class="copen" data-open="${p}"><b>p.${p}</b>${hit ? hit.snip : esc(first(p))}</button>
    <div class="cfoot">${chips(p)}${hit ? `<em>${hit.count}×</em>` : ''}${fid ? `<button class="unf" data-unfile="${fid}" data-p="${p}">Remove</button>` : ''}<button class="pin" data-pin="${p}">Pin</button></div></div>`;
  }
  function renderFolders() {
    let h = '',
      grp = '';
    for (const f of folderList()) {
      if (f.g !== grp) {
        grp = f.g;
        h += `<h3 class="grp">${grp === 'Search' ? 'Search results<button id="clearS">Clear</button>' : grp === 'Folders' ? 'Folders<button id="newF">+ New folder</button>' : grp}</h3>`;
      }
      const open = openF.has(f.k) || f.k === 'search';
      const read = f.pages.filter((p) => S.read[p]).length;
      h += `<div class="folder${f.tag ? ' tagged' : ''}${f.k === 'search' ? ' search' : ''}"${f.tag ? ` style="--h:${hue(f.tag)}"` : ''}${f.fid ? ` data-fid="${f.fid}"` : ''}>
      <button class="ftab" data-folder="${esc(f.k)}" aria-expanded="${open}"><span class="fname">${esc(f.label)}</span><span class="fsub">${esc(f.sub)}${f.pages.length ? ` · ${read} read` : ''}</span></button>
      ${open ? `<div class="fbody">${f.fid ? `<div class="fact"><button data-renf="${f.fid}">Rename</button><button data-delf="${f.fid}">Delete folder</button></div>` : ''}${f.pages.length ? f.pages.map((p) => card(p, f.k === 'search' ? searchRes.hits.find((x) => x.p === p) : null, f.fid)).join('') : `<p class="empty">${f.fid ? 'Empty. Drag a page card here, or file pages from the page reader.' : 'Empty folder.'}</p>`}</div>` : ''}</div>`;
    }
    if (!allTags().length)
      h += `<h3 class="grp">By tag</h3><p class="hint">Tag a page and a folder for that tag appears here.</p>`;
    $('#folders').innerHTML = h;
  }
  $('#folders').addEventListener('click', (e) => {
    const t = e.target;
    if (t.id === 'clearS') return clearSearch();
    const f = t.closest('[data-folder]');
    if (f) {
      const k = f.dataset.folder;
      openF.has(k) ? openF.delete(k) : openF.add(k);
      save();
      renderFolders();
      return;
    }
    const o = t.closest('[data-open]');
    if (o) return openPage(+o.dataset.open);
    const p = t.closest('[data-pin]');
    if (p) return pin(+p.dataset.pin);
    if (t.id === 'newF') return newFolder();
    const uf = t.closest('[data-unfile]');
    if (uf) {
      unfile(uf.dataset.unfile, +uf.dataset.p);
      renderFolders();
      return;
    }
    const rn = t.closest('[data-renf]');
    if (rn) {
      const fo = folderOf(rn.dataset.renf);
      modal({ title: 'Rename folder', input: fo.name, ok: 'Rename' }).then(
        (n) => {
          if (n) {
            fo.name = n.slice(0, 40);
            save();
            renderFolders();
          }
        },
      );
      return;
    }
    const df = t.closest('[data-delf]');
    if (df) {
      const fo = folderOf(df.dataset.delf);
      modal({
        title: `Delete “${fo.name}”?`,
        text: 'Only the folder is removed. Pages, tags and notes stay.',
        ok: 'Delete',
        danger: 1,
      }).then((ok) => {
        if (ok) {
          S.folders = S.folders.filter((x) => x !== fo);
          save();
          renderFolders();
        }
      });
    }
  });
  $('#folders').addEventListener('dragover', (e) => {
    const f = e.target.closest('[data-fid]');
    if (!f || !isPage(e)) return;
    e.preventDefault();
    f.classList.add('drop');
  });
  $('#folders').addEventListener('dragleave', (e) => {
    const f = e.target.closest('[data-fid]');
    if (f && !f.contains(e.relatedTarget)) f.classList.remove('drop');
  });
  $('#folders').addEventListener('drop', (e) => {
    const f = e.target.closest('[data-fid]');
    if (!f || !isPage(e)) return;
    e.preventDefault();
    fileIn(f.dataset.fid, +e.dataTransfer.getData('text/x-cj-page'));
    renderFolders();
  });

  /* ---------- search ---------- */
  function doSearch(init) {
    const q = $('#q').value.trim();
    S.q = q;
    S.whole = $('#whole').checked;
    save();
    if (!q) {
      searchRes = null;
      renderFolders();
      if (S.view === 'seq') renderSeq();
      return;
    }
    const r = rx(q, $('#whole').checked),
      hits = [];
    let total = 0;
    PAGES.forEach((t, i) => {
      const m = [...t.matchAll(r)].filter((x) => x[0]);
      if (!m.length) return;
      total += m.length;
      const at = m[0].index,
        s = Math.max(0, at - 40),
        e = Math.min(t.length, at + m[0][0].length + 50);
      hits.push({
        p: i + 1,
        count: m.length,
        snip:
          (s ? '…' : '') +
          hl(t.slice(s, e).replace(/\n/g, ' '), r) +
          (e < t.length ? '…' : ''),
      });
    });
    searchRes = { q, hits, total, r };
    openF.add('search');
    renderFolders();
    $('#files').scrollTop = 0;
    if (S.view === 'seq') renderSeq();
    else if (mobile() && init !== true) setView('files');
  }
  function clearSearch() {
    searchRes = null;
    $('#q').value = '';
    S.q = '';
    save();
    renderFolders();
    if (S.view === 'seq') renderSeq();
  }
  $('#searchF').addEventListener('submit', (e) => {
    e.preventDefault();
    doSearch();
  });
  let qT;
  $('#q').addEventListener('input', () => {
    clearTimeout(qT);
    qT = setTimeout(() => doSearch(), 300);
  });
  $('#whole').addEventListener('change', () => doSearch());

  /* ---------- reader ---------- */
  function openPage(p) {
    cur = p;
    S.read[p] = true;
    save();
    renderReader();
    $('#reader').hidden = false;
    renderFolders();
  }
  // Floating toolbar under selected page text (phones put their own copy menu above it).
  let selBarT = 0,
    selBarHold = false;
  function selBarSoon() {
    cancelAnimationFrame(selBarT);
    selBarT = requestAnimationFrame(placeSelBar);
  }
  function placeSelBar() {
    const bar = $('#selBar');
    if (selBarHold) return;
    if ($('#reader').hidden || $('#hlPop') || !selInPage()) {
      bar.hidden = true;
      return;
    }
    const rects = [...getSelection().getRangeAt(0).getClientRects()].filter(
      (r) => r.width || r.height,
    );
    if (!rects.length) {
      bar.hidden = true;
      return;
    }
    const first = rects[0],
      last = rects[rects.length - 1];
    bar.hidden = false;
    const w = bar.offsetWidth,
      h = bar.offsetHeight;
    let top = last.bottom + 12;
    if (top + h > innerHeight - 8) top = Math.max(8, first.top - h - 12);
    const cx = (last.left + last.right) / 2;
    bar.style.left =
      Math.max(8, Math.min(innerWidth - w - 8, cx - w / 2)) + 'px';
    bar.style.top = top + 'px';
  }
  // keep the selection (desktop) and keep the bar in place until the tap's click lands (touch)
  $('#selBar').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    selBarHold = true;
  });
  $('#selBar').addEventListener('click', (e) => {
    selBarHold = false;
    const b = e.target.closest('[data-sel]');
    $('#selBar').hidden = true;
    if (!b) return;
    const act = b.dataset.sel;
    if (act === 'hl') return addMark();
    if (act === 'look') lookSelection();
    else quoteSelection();
    getSelection().removeAllRanges();
  });
  addEventListener('pointerup', () => {
    if (selBarHold) setTimeout(() => (selBarHold = false), 400);
  });
  $('#reader').addEventListener('scroll', selBarSoon);
  addEventListener('resize', selBarSoon);
  function closeReader() {
    $('#selBar').hidden = true;
    $('#reader').hidden = true;
    cur = null;
    refresh();
  }
  function renderReader() {
    const p = cur,
      tags = S.tags[p] || [],
      pos = S.order.indexOf(p) + 1;
    const pv = prevOf(p);
    const on = S.boards
      .filter((b) => b.items.some((i) => i.page === p))
      .map((b) => esc(b.name));
    $('#sheet').innerHTML = `
    <header class="shead"><button class="navb" data-nav="-1" aria-label="Previous page">‹</button><h2>Page ${p}</h2><button class="navb" data-nav="1" aria-label="Next page">›</button>
      <span class="stamp" title="Your position in the sequence">#${pos}${S.sure[p] ? ' sure' : ''}</span><button class="close" data-close>Close</button></header>
    <div class="tbody"><div class="typed" id="typed">${body(PAGES[p - 1], searchRes && searchRes.r, p, true)}</div><aside class="margin" id="margin" aria-label="Highlight notes"></aside></div>
    <div class="hlbar"><span>Select words to highlight them, look them up or pin a quote. Tap a highlight to edit it.</span><span class="keys">Keys: <kbd>Enter</kbd> highlight, <kbd>D</kbd> look up, <kbd>Q</kbd> pin quote.</span>${(S.marks[p] || []).length ? `<button class="ul" id="hlClear">Clear highlights</button>` : ''}</div>
    ${hlNotes(p)}
    <div class="meta">
      <div class="tags">${tags.map((t) => chip(t, 1)).join('')}<form id="tagF"><input id="tagIn" list="tagList" placeholder="Add a tag, press Enter" aria-label="Add tag"></form></div>
      <div class="links">
        <div>${pv != null ? `Locked to previous: <button class="lk" data-open="${pv}">p.${pv}</button> <button class="ul" data-unlink="${pv}">unlock</button>` : `<form data-linkf="before">Lock to previous page <input type="number" min="1" max="${N}" aria-label="Page this comes after"> <button class="btn">Lock</button></form>`}</div>
        <div>${S.next[p] ? `Locked to next: <button class="lk" data-open="${S.next[p]}">p.${S.next[p]}</button> <button class="ul" data-unlink="${p}">unlock</button>` : `<form data-linkf="after">Lock to next page <input type="number" min="1" max="${N}" aria-label="Page this comes before"> <button class="btn">Lock</button></form>`}</div>
      </div>
      <div class="row">${S.folders
        .filter((f) => f.pages.includes(p))
        .map(
          (f) =>
            `<span class="tag" style="--h:40">${esc(f.name)}<button data-unfile="${f.id}" data-p="${p}" aria-label="Remove from ${esc(f.name)}">×</button></span>`,
        )
        .join('')}
        <select id="fileSel" aria-label="File in folder"><option value="">File in folder…</option>${S.folders
          .filter((f) => !f.pages.includes(p))
          .map((f) => `<option value="${f.id}">${esc(f.name)}</option>`)
          .join('')}<option value="__new">New folder…</option></select></div>
      <label>Margin notes<textarea id="pnote" rows="3" placeholder="Who is speaking? Where, and when?">${esc(S.notes[p] || '')}</textarea></label>
      <div class="row"><select id="pinSel" aria-label="Board">${S.boards.map((b, i) => `<option value="${i}"${i === S.active ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
        <button class="btn" id="pinBtn">Pin to board</button>${on.length ? `<span>Already on: ${on.join(', ')}</span>` : ''}</div>
    </div>`;
    $('#tagList').innerHTML = allTags()
      .map((t) => `<option value="${esc(t)}">`)
      .join('');
    requestAnimationFrame(layoutMargin);
  }
  $('#sheet').addEventListener('click', (e) => {
    const t = e.target;
    if ($('#hlPop') && !t.closest('#hlPop') && !t.closest('mark.hl, [data-hl]'))
      closePop();
    if (t.closest('[data-close]')) return closeReader();
    const n = t.closest('[data-nav]');
    if (n) return openPage(((cur - 1 + +n.dataset.nav + N) % N) + 1);
    const u = t.closest('[data-untag]');
    if (u) {
      S.tags[cur] = (S.tags[cur] || []).filter((x) => x !== u.dataset.untag);
      if (!S.tags[cur].length) delete S.tags[cur];
      save();
      renderReader();
      renderFolders();
      return;
    }
    const uf = t.closest('[data-unfile]');
    if (uf) {
      unfile(uf.dataset.unfile, cur);
      renderReader();
      renderFolders();
      return;
    }
    if (t.id === 'hlQuote') {
      const m = S.marks[cur][popK];
      return pinQuote(cur, m[0], m[1]);
    }
    if (t.id === 'hlLook') {
      const m = S.marks[cur][popK];
      closePop();
      return lookUp(PAGES[cur - 1].slice(m[0], m[1]), {
        p: cur,
        s: m[0],
        e: m[1],
      });
    }
    if (t.id === 'hlClear') {
      const n = (S.marks[cur] || []).filter((m) => m[2]).length;
      modal({
        title: 'Clear all highlights on this page?',
        text: n
          ? `${n} highlight note${n > 1 ? 's' : ''} will be deleted too.`
          : '',
        ok: 'Clear',
        danger: 1,
      }).then((ok) => {
        if (ok) {
          delete S.marks[cur];
          save();
          renderReader();
        }
      });
      return;
    }
    const mk = t.closest('#typed mark.hl, [data-hl]');
    if (mk && getSelection().isCollapsed)
      return openPop(+(mk.dataset.k ?? mk.dataset.hl));
    if (t.id === 'hlDone') return closePop(e.detail === 0);
    if (t.id === 'hlDel') {
      S.marks[cur].splice(popK, 1);
      if (!S.marks[cur].length) delete S.marks[cur];
      popK = -1;
      save();
      renderReader();
      return;
    }
    const ul = t.closest('[data-unlink]');
    if (ul) {
      unlink(+ul.dataset.unlink);
      renderReader();
      return;
    }
    const lk = t.closest('.lk[data-open]');
    if (lk) return openPage(+lk.dataset.open);
    if (t.id === 'pinBtn') {
      pin(cur, +$('#pinSel').value);
      renderReader();
    }
  });
  $('#sheet').addEventListener('submit', (e) => {
    e.preventDefault();
    const lf = e.target.dataset.linkf;
    if (lf) {
      const v = parseInt(e.target.querySelector('input').value, 10);
      const err = lf === 'before' ? link(v, cur) : link(cur, v);
      if (err) toast(err);
      else toast('Locked');
      renderReader();
      return;
    }
    const v = $('#tagIn').value.trim().slice(0, 40);
    if (!v) return;
    const list = S.tags[cur] || (S.tags[cur] = []);
    if (!list.includes(v)) list.push(v);
    save();
    renderReader();
    renderFolders();
    $('#tagIn').focus();
  });
  $('#sheet').addEventListener('change', async (e) => {
    if (e.target.id !== 'fileSel') return;
    const v = e.target.value;
    if (!v) return;
    if (v === '__new') await newFolder(cur);
    else fileIn(v, cur);
    renderReader();
    renderFolders();
  });
  // highlights: remember the last selection inside the page text (taps on mobile can clear it before the button fires)
  let lastSel = null;
  document.addEventListener('selectionchange', () => {
    selBarSoon();
    const s = getSelection(),
      box = document.getElementById('typed');
    if (!box || !s.rangeCount || s.isCollapsed) return;
    const r = s.getRangeAt(0);
    if (!box.contains(r.startContainer) || !box.contains(r.endContainer))
      return;
    const pre = document.createRange();
    pre.selectNodeContents(box);
    pre.setEnd(r.startContainer, r.startOffset);
    const a = pre.toString().length;
    lastSel = { p: cur, s: a, e: a + r.toString().length };
  });
  function selInPage() {
    const s = getSelection(),
      box = document.getElementById('typed');
    return (
      box &&
      s.rangeCount &&
      !s.isCollapsed &&
      box.contains(s.getRangeAt(0).startContainer) &&
      box.contains(s.getRangeAt(0).endContainer)
    );
  }
  function addRange(p, s, e) {
    // add a highlight on page p (merging overlaps); returns its index or -1
    const t = PAGES[p - 1];
    while (s < e && /\s/.test(t[s])) s++;
    while (e > s && /\s/.test(t[e - 1])) e--;
    if (e <= s) return -1;
    const list = [...(S.marks[p] || []), [s, e, '']].sort(
        (x, y) => x[0] - y[0],
      ),
      out = [];
    for (const m of list) {
      const l = out[out.length - 1];
      if (l && m[0] <= l[1]) {
        l[1] = Math.max(l[1], m[1]);
        l[2] = [l[2], m[2]].filter(Boolean).join(' / ');
      } else out.push([m[0], m[1], m[2] || '']);
    }
    S.marks[p] = out;
    save();
    return out.findIndex((m) => s >= m[0] && s < m[1]);
  }
  function addMark() {
    if (!lastSel || lastSel.p !== cur || lastSel.e <= lastSel.s)
      return toast('Select some words on the page first');
    const k = addRange(cur, lastSel.s, lastSel.e);
    if (k < 0) return;
    lastSel = null;
    getSelection().removeAllRanges();
    renderReader();
    openPop(k, true);
  }
  function quoteSelection() {
    if (!lastSel || lastSel.p !== cur || lastSel.e <= lastSel.s)
      return toast('Select some words on the page first');
    pinQuote(cur, lastSel.s, lastSel.e);
  }
  function lookSelection() {
    if (!lastSel || lastSel.p !== cur || lastSel.e <= lastSel.s)
      return toast('Select a word or phrase on the page first');
    const { s, e } = lastSel;
    lookUp(PAGES[cur - 1].slice(s, e), { p: cur, s, e });
  }

  /* ---------- dictionary (Wiktionary REST API; needs a connection) ---------- */
  const dictCache = new Map();
  let dictCtx = null,
    dictSeq = 0,
    dictDefs = [];
  // Rate limiting: after a 429 (or 503 "too busy"), pause all new requests until busyUntil.
  // Retry-After is read when the server exposes it to the page; otherwise wait 60 s, doubling on repeats (max 10 min).
  let busyUntil = 0,
    busyWait = 60;
  class Busy extends Error {}
  const busyLeft = () =>
    Math.max(0, Math.ceil((busyUntil - Date.now()) / 1000));
  const cleanTerm = (s) =>
    s
      .replace(/[’‘]/g, "'")
      .replace(/[“”"]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
      .slice(0, 80);
  const wikiTitle = (t) => encodeURIComponent(t.replace(/ /g, '_'));
  async function fetchDef(term) {
    // exactly one request per uncached term, always lower-case
    const t = term.toLowerCase();
    if (dictCache.has(t)) {
      const d = dictCache.get(t);
      return d ? { t, d } : null;
    }
    if (busyLeft()) throw new Busy();
    const r = await fetch(
      `https://en.wiktionary.org/api/rest_v1/page/definition/${wikiTitle(t)}`,
    );
    if (r.status === 429 || r.status === 503) {
      const ra = parseInt(r.headers.get('Retry-After') || '', 10);
      busyUntil = Date.now() + 1000 * (ra > 0 ? ra : busyWait);
      busyWait = Math.min(600, busyWait * 2);
      throw new Busy();
    }
    busyWait = 60;
    if (r.status === 404) {
      dictCache.set(t, null);
      return null;
    }
    if (!r.ok)
      throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
    const d = await r.json();
    dictCache.set(t, d);
    return { t, d };
  }
  function rich(html) {
    // Wiktionary HTML -> escaped text; wiki links become in-panel lookups
    const doc = new DOMParser().parseFromString(
      `<body>${html}</body>`,
      'text/html',
    );
    const walk = (n) =>
      [...n.childNodes]
        .map((c) => {
          if (c.nodeType === 3) return esc(c.textContent);
          if (
            c.nodeType !== 1 ||
            /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(c.tagName)
          )
            return '';
          const href = c.tagName === 'A' ? c.getAttribute('href') || '' : '';
          if (href.startsWith('/wiki/') || href.startsWith('./')) {
            const target = decodeURIComponent(
              href.replace(/^(\/wiki\/|\.\/)/, '').split('#')[0],
            ).replace(/_/g, ' ');
            if (target && !target.includes(':'))
              return `<button class="dlink" data-look="${esc(target)}">${walk(c)}</button>`;
          }
          return walk(c);
        })
        .join('');
    return walk(doc.body);
  }
  const plain = (html) => {
    const b = new DOMParser().parseFromString(
      `<body>${html}</body>`,
      'text/html',
    ).body;
    b.querySelectorAll('script,style,template,noscript').forEach((x) =>
      x.remove(),
    );
    return b.textContent.replace(/\s+/g, ' ').trim();
  };
  function renderDict(term, res, err) {
    dictDefs = [];
    let h = `<h3 class="dterm">${esc(res ? res.t : term)}</h3>`;
    if (window.CJ_DICT_MOCK)
      h += `<p class="dmock">Preview with sample data. Test responses: test 404, test 429, test 429 noheader, test 503, test 500, test offline.</p>`;
    if (err === 'busy') {
      const s = busyLeft();
      h += `<p class="dmsg">The dictionary is busy right now. Try again in ${s > 90 ? `about ${Math.ceil(s / 60)} minutes` : `${s || 1} seconds`}.</p>`;
    } else if (typeof err === 'number')
      h += `<p class="dmsg">The dictionary is having trouble right now. Try again later.</p>`;
    else if (err)
      h += `<p class="dmsg">Couldn't reach the dictionary. Check your connection and try again.</p>`;
    else if (!res)
      h += `<p class="dmsg">No dictionary entry for “${esc(term)}”. It may be a name, a quotation or an allusion, so try the web.</p>`;
    else {
      const langs = Object.keys(res.d).sort(
        (a, b) => (b === 'en') - (a === 'en'),
      );
      for (const l of langs) {
        const entries = (res.d[l] || []).filter((en) =>
          (en.definitions || []).some((d) => plain(d.definition || '')),
        );
        if (!entries.length) continue;
        const other = l !== 'en';
        if (other)
          h += `<details class="dlang"><summary>${esc(entries[0].language || l)}</summary>`;
        for (const en of entries) {
          h += `<div class="dpos">${esc(en.partOfSpeech || '')}</div><ol class="ddefs">`;
          for (const d of en.definitions) {
            const txt = plain(d.definition || '');
            if (!txt) continue;
            dictDefs.push(`(${(en.partOfSpeech || '').toLowerCase()}) ${txt}`);
            h += `<li><span>${rich(d.definition)}</span>${(d.examples || [])
              .slice(0, 1)
              .map((x) => `<div class="dex">${rich(x)}</div>`)
              .join(
                '',
              )}${dictCtx ? `<button class="dsave" data-i="${dictDefs.length - 1}">Add to note</button>` : ''}</li>`;
          }
          h += '</ol>';
        }
        if (other) h += '</details>';
      }
    }
    const q = res ? res.t : term;
    if (res)
      h += `<p class="dcredit">Source: <a href="https://en.wiktionary.org/wiki/${wikiTitle(q)}" target="_blank" rel="noopener">Wiktionary</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a></p>`;
    h += `<div class="dlinks">${res ? `<a href="https://en.wiktionary.org/wiki/${wikiTitle(q)}" target="_blank" rel="noopener">Full entry</a>` : ''}<a href="https://www.google.com/search?q=${encodeURIComponent(term)}" target="_blank" rel="noopener">Search the web</a></div>`;
    $('#dictBody').innerHTML = h;
    $('#dictBody').scrollTop = 0;
  }
  async function lookUp(raw, ctx) {
    if (ctx !== undefined) dictCtx = ctx;
    const term = cleanTerm(raw || '');
    $('#dict').hidden = false;
    $('#dictQ').value = term;
    const to = $('#dictTo');
    to.hidden = !dictCtx;
    if (dictCtx)
      to.textContent = `Definitions you add go to the note on “${cleanTerm(PAGES[dictCtx.p - 1].slice(dictCtx.s, dictCtx.e))}”, page ${dictCtx.p}.`;
    if (!term) {
      $('#dictBody').innerHTML = '<p class="dmsg">Type a word or phrase.</p>';
      $('#dictQ').focus();
      return;
    }
    $('#dictBody').innerHTML =
      `<h3 class="dterm">${esc(term)}</h3><p class="dmsg">Looking up…</p>`;
    const my = ++dictSeq;
    let res = null,
      err = false;
    try {
      res = await fetchDef(term);
    } catch (e) {
      err = e instanceof Busy ? 'busy' : e.status || true;
    }
    if (my === dictSeq) renderDict(term, res, err);
  }
  function closeDict() {
    $('#dict').hidden = true;
    dictCtx = null;
    dictSeq++;
  }
  function saveDef(i) {
    const c = dictCtx,
      text = dictDefs[i];
    if (!c || !text) return;
    let k = (S.marks[c.p] || []).findIndex((m) => c.s >= m[0] && c.s < m[1]);
    if (k < 0) k = addRange(c.p, c.s, c.e);
    if (k < 0) return;
    const m = S.marks[c.p][k];
    m[2] = m[2] ? m[2] + '\n' + text : text;
    save();
    if (cur === c.p && !$('#reader').hidden) renderReader();
    toast('Added to the highlight note');
  }
  $('#dict').addEventListener('click', (e) => {
    const t = e.target;
    if (t.id === 'dictX') return closeDict();
    const l = t.closest('[data-look]');
    if (l) return lookUp(l.dataset.look);
    const s = t.closest('.dsave');
    if (s) {
      saveDef(+s.dataset.i);
      s.textContent = 'Added';
      s.disabled = true;
    }
  });
  $('#dictF').addEventListener('submit', (e) => {
    e.preventDefault();
    lookUp($('#dictQ').value);
  });
  $('#dict').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeDict();
    }
  });
  $('#defineBtn').addEventListener('click', () => lookUp($('#q').value, null));
  function hlNotes(p) {
    const t = PAGES[p - 1],
      m = (S.marks[p] || []).map((x, k) => [x, k]).filter(([x]) => x[2]);
    return m.length
      ? `<ul class="hnotes">${m.map(([x, k]) => `<li><button data-hl="${k}">“${esc(t.slice(x[0], x[1]))}”</button> ${esc(x[2])}</li>`).join('')}</ul>`
      : '';
  }
  let popK = -1;
  function openPop(k, isNew, kbd) {
    const m = (S.marks[cur] || [])[k];
    if (!m) return;
    closePop();
    popK = k;
    const el = document.querySelector(`#typed mark[data-k="${k}"]`),
      sh = $('#sheet');
    const sr = sh.getBoundingClientRect(),
      r = el ? el.getBoundingClientRect() : sr;
    const pop = document.createElement('div');
    pop.id = 'hlPop';
    pop.className = 'hlpop';
    pop.innerHTML = `<div class="q">“${esc(PAGES[cur - 1].slice(m[0], m[1]))}”</div><textarea id="hlNote" rows="3" placeholder="Note, e.g. a definition or who this refers to" aria-label="Highlight note">${esc(m[2] || '')}</textarea><div class="acts"><button class="ul" id="hlDel">Remove highlight</button><button class="ul" id="hlLook">Look up</button><button class="ul" id="hlQuote">Pin quote</button><button class="btn" id="hlDone">Done</button></div>`;
    sh.querySelector('.tbody').after(pop);
    const w = pop.offsetWidth;
    pop.style.top = r.bottom - sr.top + 8 + 'px';
    pop.style.left =
      Math.max(8, Math.min(sr.width - w - 8, r.left - sr.left)) + 'px';
    if (kbd || (isNew && matchMedia('(pointer: fine)').matches))
      $('#hlNote').focus({ preventScroll: true }); // no auto-focus on touch: avoids popping the keyboard
    if (el) el.scrollIntoView({ block: 'center' });
    pop.scrollIntoView({ block: 'nearest' });
  }
  // wide screens: notes sit in a right-hand margin, each aligned with its highlight (pushed down if they'd overlap)
  const wide = () => matchMedia('(min-width:1200px)').matches;
  function layoutMargin() {
    const m = $('#margin');
    if (!m || cur == null) return;
    if (!wide()) {
      m.innerHTML = '';
      return;
    }
    const t = PAGES[cur - 1],
      marks = S.marks[cur] || [];
    const items = marks
      .map((x, k) => ({
        x,
        k,
        el: document.querySelector(`#typed mark[data-k="${k}"]`),
      }))
      .filter((i) => i.x[2] && i.el)
      .map((i) => ({ ...i, top: i.el.offsetTop }))
      .sort((a, b) => a.top - b.top || a.x[0] - b.x[0]);
    m.innerHTML = items
      .map(
        (i) =>
          `<button class="mnote" data-hl="${i.k}"><b>“${esc(t.slice(i.x[0], i.x[1]))}”</b><span>${esc(i.x[2])}</span></button>`,
      )
      .join('');
    let y = 0;
    [...m.children].forEach((c, n) => {
      const top = Math.max(items[n].top - 4, y);
      c.style.top = top + 'px';
      y = top + c.offsetHeight + 8;
    });
    m.style.minHeight = y + 'px';
  }
  addEventListener('resize', () => {
    if (!$('#reader').hidden) layoutMargin();
  });
  if (document.fonts)
    document.fonts.ready.then(() => {
      if (!$('#reader').hidden) layoutMargin();
    });
  $('#sheet').addEventListener('mouseover', (e) => {
    const c = e.target.closest('.mnote, #typed mark.hl');
    document
      .querySelectorAll('#sheet .on')
      .forEach((x) => x.classList.remove('on'));
    if (!c) return;
    const k = c.dataset.hl ?? c.dataset.k;
    document
      .querySelectorAll(`#typed mark[data-k="${k}"], .mnote[data-hl="${k}"]`)
      .forEach((x) => x.classList.add('on'));
  });
  function closePop(refocus) {
    const p = $('#hlPop');
    if (!p) return;
    const k = popK;
    p.remove();
    popK = -1;
    renderReader();
    if (refocus) {
      const m = document.querySelector(`#typed mark[data-k="${k}"][tabindex]`);
      if (m) m.focus({ preventScroll: true });
    }
  }
  $('#sheet').addEventListener('input', (e) => {
    if (e.target.id === 'hlNote' && popK >= 0) {
      S.marks[cur][popK][2] = e.target.value;
      save();
      layoutMargin();
    }
  });
  $('#sheet').addEventListener('input', (e) => {
    if (e.target.id === 'pnote') {
      const v = e.target.value;
      v ? (S.notes[cur] = v) : delete S.notes[cur];
      save();
    }
  });
  $('#reader').addEventListener('click', (e) => {
    if (e.target.id === 'reader') closeReader();
  });

  /* ---------- boards ---------- */
  const board = () => S.boards[S.active];
  const topZ = () => Math.max(1, ...board().items.map((i) => i.z || 1));
  function pin(p, bi = S.active, at, extra) {
    const b = S.boards[bi],
      w = $('#corkWrap'),
      z = S.zoom,
      j = () => Math.random() * 80 - 40;
    const x = Math.round(
      Math.min(
        CW - 280,
        Math.max(
          0,
          at ? at.x : (w.scrollLeft + w.clientWidth / 2) / z - 135 + j(),
        ),
      ),
    );
    const y = Math.round(
      Math.min(
        CH - 300,
        Math.max(
          0,
          at ? at.y : (w.scrollTop + w.clientHeight / 2) / z - 140 + j(),
        ),
      ),
    );
    b.items.push({
      id: uid(),
      type: 'page',
      page: p,
      x,
      y,
      z: Math.max(1, ...b.items.map((i) => i.z || 1)) + 1,
      ...extra,
    });
    save();
    if (bi === S.active) renderBoard();
    toast(`${extra ? 'Quote from page' : 'Page'} ${p} pinned to ${b.name}`);
  }
  function pinQuote(p, s, e) {
    // a quote is a page item limited to text offsets [s, e)
    const t = PAGES[p - 1];
    while (s < e && /\s/.test(t[s])) s++;
    while (e > s && /\s/.test(t[e - 1])) e--;
    if (e <= s) return toast('Select some words on the page first');
    pin(p, S.active, null, { type: 'quote', s, e });
  }
  function itemHTML(it) {
    const pos = `left:${it.x}px;top:${it.y}px;z-index:${it.z || 1}`;
    const tack = `<button class="tack" data-tack="${it.id}" title="Drag to another item to connect with string" aria-label="Connect with string"></button>`;
    if (it.type === 'quote')
      return `<div class="it qt" data-id="${it.id}" style="${pos}"><div class="grip">${tack}<b>p.${it.page}</b><button data-open="${it.page}">Open</button><button class="rm" data-rm="${it.id}" aria-label="Remove quote">×</button></div><blockquote class="qtext">“${esc(PAGES[it.page - 1].slice(it.s, it.e))}”</blockquote></div>`;
    if (it.type === 'page')
      return `<div class="it pg" data-id="${it.id}" style="${pos}"><div class="grip">${tack}<b>p.${it.page}</b>${chips(it.page)}<button data-open="${it.page}">Open</button><button class="rm" data-rm="${it.id}" aria-label="Unpin page">×</button></div><div class="ptext">${body(PAGES[it.page - 1], null, it.page)}</div></div>`;
    return `<div class="it note c${it.color || 0}" data-id="${it.id}" style="${pos}"><div class="grip">${tack}<button data-color="${it.id}">Colour</button><button class="rm" data-rm="${it.id}" aria-label="Remove note">×</button></div><textarea data-note="${it.id}"${it.w ? ` style="width:${it.w}px;height:${it.h}px"` : ''} placeholder="Write a clue…" aria-label="Sticky note">${esc(it.text || '')}</textarea></div>`;
  }
  function renderBoard() {
    $('#boardTabs').innerHTML = S.boards
      .map(
        (b, i) =>
          `<button class="btab${i === S.active ? ' on' : ''}" data-board="${i}">${esc(b.name)} <small>${b.items.length}</small></button>`,
      )
      .join('');
    const b = board();
    if (!Array.isArray(b.links)) b.links = [];
    $('#cork').innerHTML =
      `<svg id="strings" class="strings" width="${CW}" height="${CH}" aria-hidden="true"></svg><svg id="pullLayer" class="strings pulllayer" width="${CW}" height="${CH}" aria-hidden="true"></svg><button id="linkDel" class="linkdel" hidden>Remove link</button>` +
      (b.items.length
        ? b.items.map(itemHTML).join('')
        : `<div class="corkempty"><h2>The case</h2><p>One hundred pages, printed out of order. Six people are murdered; six people do the murdering. Put the pages back in sequence and name them all.</p><p>Drag a page from the cabinet onto the cork, or press <b>Pin</b>. Add sticky notes for your theories. Drag anything by its top edge, and drag a red pin onto another item to connect them with string. Everything you do is kept in this browser.</p></div>`);
    $('#delBoard').disabled = S.boards.length < 2;
    applyZoom();
    if (linkFrom) {
      const src = $('#cork').querySelector(`.it[data-id="${linkFrom}"]`);
      if (src) src.classList.add('linksrc');
      else endLinkMode();
    }
    drawLinks();
  }
  function applyZoom() {
    const z = S.zoom;
    $('#cork').style.transform = `scale(${z})`;
    $('#sizer').style.width = CW * z + 'px';
    $('#sizer').style.height = CH * z + 'px';
    $('#zv').textContent = Math.round(z * 100) + '%';
  }
  document.querySelector('.boardbar').addEventListener('click', async (e) => {
    const t = e.target;
    const bt = t.closest('[data-board]');
    if (bt) {
      S.active = +bt.dataset.board;
      save();
      renderBoard();
      return;
    }
    const zb = t.closest('[data-zoom]');
    if (zb) {
      S.zoom = Math.min(
        1.5,
        Math.max(0.3, Math.round((S.zoom + 0.1 * zb.dataset.zoom) * 10) / 10),
      );
      save();
      applyZoom();
      return;
    }
    if (t.id === 'newBoard') {
      const n = await modal({
        title: 'New cork board',
        input: `Board ${S.boards.length + 1}`,
        ok: 'Create',
      });
      if (n) {
        S.boards.push({ id: uid(), name: n.slice(0, 40), items: [] });
        S.active = S.boards.length - 1;
        save();
        renderBoard();
      }
    }
    if (t.id === 'renBoard') {
      const n = await modal({
        title: 'Rename board',
        input: board().name,
        ok: 'Rename',
      });
      if (n) {
        board().name = n.slice(0, 40);
        save();
        renderBoard();
      }
    }
    if (t.id === 'delBoard' && S.boards.length > 1) {
      const ok = await modal({
        title: `Delete “${board().name}”?`,
        text: `Its ${board().items.length} pinned items will be removed. Pages stay in the cabinet.`,
        ok: 'Delete',
        danger: 1,
      });
      if (ok) {
        S.boards.splice(S.active, 1);
        S.active = 0;
        save();
        renderBoard();
      }
    }
    if (t.id === 'addNote') {
      const w = $('#corkWrap'),
        z = S.zoom;
      board().items.push({
        id: uid(),
        type: 'note',
        text: '',
        color: board().items.filter((i) => i.type === 'note').length % 4,
        x: Math.max(20, (w.scrollLeft + w.clientWidth / 2) / z - 105),
        y: Math.max(20, (w.scrollTop + w.clientHeight / 2) / z - 90),
        z: topZ() + 1,
      });
      save();
      renderBoard();
      const ta = [...document.querySelectorAll('#cork textarea')].pop();
      if (ta) ta.focus({ preventScroll: true });
    }
  });
  $('#folders').addEventListener('dragstart', (e) => {
    const c = e.target.closest('[data-card]');
    if (!c) return;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('text/x-cj-page', c.dataset.card);
  });
  const isPage = (e) => [...e.dataTransfer.types].includes('text/x-cj-page');
  $('#corkWrap').addEventListener('dragover', (e) => {
    if (!isPage(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    $('#corkWrap').classList.add('dropping');
  });
  $('#corkWrap').addEventListener('dragleave', (e) => {
    if (!$('#corkWrap').contains(e.relatedTarget))
      $('#corkWrap').classList.remove('dropping');
  });
  $('#corkWrap').addEventListener('drop', (e) => {
    $('#corkWrap').classList.remove('dropping');
    if (!isPage(e)) return;
    e.preventDefault();
    const p = +e.dataTransfer.getData('text/x-cj-page'),
      r = $('#cork').getBoundingClientRect(),
      z = S.zoom;
    if (p >= 1 && p <= N)
      pin(p, S.active, {
        x: (e.clientX - r.left) / z - 135,
        y: (e.clientY - r.top) / z - 14,
      });
  });
  const findItem = (id) => board().items.find((i) => i.id === id);
  /* ---------- strings between board items ---------- */
  let linkFrom = null,
    selLink = null;
  function anchor(id) {
    // the item's tack, in board coordinates
    const it = findItem(id),
      el = $('#cork').querySelector(`.it[data-id="${id}"]`);
    return it && el ? { x: it.x + el.offsetWidth / 2, y: it.y + 2 } : null;
  }
  function drawLinks() {
    const svg = $('#strings');
    if (!svg) return;
    const del = $('#linkDel');
    del.hidden = true;
    svg.innerHTML = (board().links || [])
      .map((l) => {
        const a = anchor(l.a),
          b = anchor(l.b);
        if (!a || !b) return '';
        const cx = (a.x + b.x) / 2,
          cy =
            (a.y + b.y) / 2 +
            Math.min(90, Math.hypot(b.x - a.x, b.y - a.y) * 0.12); // a little slack
        const d = `M${a.x},${a.y} Q${cx},${cy} ${b.x},${b.y}`;
        if (l.id === selLink) {
          del.hidden = false;
          del.style.left = (a.x + 2 * cx + b.x) / 4 + 'px';
          del.style.top = (a.y + 2 * cy + b.y) / 4 + 'px';
        }
        return `<g class="str${l.id === selLink ? ' sel' : ''}" data-link-id="${l.id}"><path class="hit" d="${d}"/><path class="line" d="${d}"/></g>`;
      })
      .join('');
  }
  function startLinkMode(id) {
    endLinkMode();
    linkFrom = id;
    selLink = null;
    const it = findItem(id),
      el = $('#cork').querySelector(`.it[data-id="${id}"]`);
    if (el) el.classList.add('linksrc');
    const what =
      it.type === 'note'
        ? 'this note'
        : it.type === 'quote'
          ? `the quote from p.${it.page}`
          : `p.${it.page}`;
    const h = $('#linkHint');
    h.textContent = `Connecting ${what}: tap another page, quote or note. Esc to cancel.`;
    h.hidden = false;
    drawLinks();
  }
  function endLinkMode() {
    linkFrom = null;
    $('#linkHint').hidden = true;
    document
      .querySelectorAll('#cork .linksrc')
      .forEach((x) => x.classList.remove('linksrc'));
  }
  function addLink(a, b) {
    const L = board().links || (board().links = []);
    if (L.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a)))
      return toast('Already connected');
    L.push({ id: uid(), a, b });
    save();
    drawLinks();
  }
  function removeLink(id) {
    board().links = (board().links || []).filter((l) => l.id !== id);
    selLink = null;
    save();
    drawLinks();
  }
  $('#cork').addEventListener('click', (e) => {
    const t = e.target;
    if (swallowClick) {
      swallowClick = false;
      if (t.closest('[data-tack]')) return;
    } // the click that ends a pin press
    if (linkFrom) {
      // second click of a connection
      const el = t.closest('.it'),
        from = linkFrom;
      endLinkMode();
      if (el && el.dataset.id !== from) addLink(from, el.dataset.id);
      return;
    }
    if (t.id === 'linkDel') return removeLink(selLink);
    const g = t.closest('[data-link-id]');
    if (g) {
      selLink = g.dataset.linkId;
      return drawLinks();
    }
    if (selLink) {
      selLink = null;
      drawLinks();
    }
    const tk = t.closest('[data-tack]');
    if (tk) return startLinkMode(tk.dataset.tack); // tap or keyboard on a pin
    const o = t.closest('[data-open]');
    if (o) return openPage(+o.dataset.open);
    const r = t.closest('[data-rm]');
    if (r) {
      board().items = board().items.filter((i) => i.id !== r.dataset.rm);
      board().links = (board().links || []).filter(
        (l) => l.a !== r.dataset.rm && l.b !== r.dataset.rm,
      );
      save();
      renderBoard();
      return;
    }
    const c = t.closest('[data-color]');
    if (c) {
      const it = findItem(c.dataset.color);
      it.color = ((it.color || 0) + 1) % 4;
      save();
      renderBoard();
    }
  });
  $('#cork').addEventListener('input', (e) => {
    const id = e.target.dataset.note;
    if (id) {
      findItem(id).text = e.target.value;
      save();
    }
  });
  let drag = null,
    pull = null,
    swallowClick = false;
  const boardPt = (e) => {
    const r = $('#cork').getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / S.zoom,
      y: (e.clientY - r.top) / S.zoom,
    };
  };
  const itemAt = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    return el && el.closest('#cork .it');
  };
  function clearPull() {
    const tmp = document.getElementById('pullStr');
    if (tmp) tmp.remove();
    document
      .querySelectorAll('#cork .linktarget, #cork .linksrc')
      .forEach((x) => x.classList.remove('linktarget', 'linksrc'));
    pull = null;
  }
  $('#cork').addEventListener('pointerdown', (e) => {
    // press a pin: drag to another item to connect
    swallowClick = false;
    const tk = e.target.closest('[data-tack]');
    if (!tk) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (linkFrom) return; // a tap-to-connect is in progress; the click handler finishes it
    tk.setPointerCapture(e.pointerId);
    pull = {
      from: tk.dataset.tack,
      sx: e.clientX,
      sy: e.clientY,
      moved: false,
    };
  });
  // Dragging near the board's edge scrolls it, so far-away cards can be reached (strings and card moves).
  let edgePt = null,
    edgeOn = false;
  function edgeWatch(e) {
    edgePt = { clientX: e.clientX, clientY: e.clientY };
    if (!edgeOn) {
      edgeOn = true;
      requestAnimationFrame(edgeTick);
    }
  }
  function edgeTick() {
    if (!edgePt || (!(pull && pull.moved) && !drag)) {
      edgeOn = false;
      edgePt = null;
      return;
    }
    const w = $('#corkWrap'),
      r = w.getBoundingClientRect(),
      m = 48,
      sp = 12;
    const dx =
      edgePt.clientX < r.left + m ? -sp : edgePt.clientX > r.right - m ? sp : 0;
    const dy =
      edgePt.clientY < r.top + m ? -sp : edgePt.clientY > r.bottom - m ? sp : 0;
    if (dx || dy) {
      const l = w.scrollLeft,
        tp = w.scrollTop;
      w.scrollLeft += dx;
      w.scrollTop += dy;
      if (w.scrollLeft !== l || w.scrollTop !== tp) {
        if (pull) pullTo(edgePt);
        else if (drag) dragTo(edgePt);
      }
    }
    requestAnimationFrame(edgeTick);
  }
  $('#cork').addEventListener('pointermove', (e) => {
    if (!pull) return;
    if (!pull.moved && Math.hypot(e.clientX - pull.sx, e.clientY - pull.sy) < 6)
      return;
    edgeWatch(e);
    pullTo(e);
  });
  function pullTo(e) {
    if (!pull.moved) {
      pull.moved = true;
      selLink = null;
      drawLinks();
      const s = $('#cork').querySelector(`.it[data-id="${pull.from}"]`);
      if (s) s.classList.add('linksrc');
    }
    const a = anchor(pull.from),
      p = boardPt(e);
    if (!a) return;
    let tmp = document.getElementById('pullStr');
    if (!tmp) {
      tmp = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      tmp.id = 'pullStr';
      tmp.setAttribute('class', 'line pull');
      $('#pullLayer').appendChild(tmp);
    }
    tmp.setAttribute('d', `M${a.x},${a.y} L${p.x},${p.y}`);
    const over = itemAt(e);
    document
      .querySelectorAll('#cork .linktarget')
      .forEach((x) => x !== over && x.classList.remove('linktarget'));
    if (over && over.dataset.id !== pull.from) over.classList.add('linktarget');
  }
  $('#cork').addEventListener('pointerup', (e) => {
    if (!pull) return;
    const { from, moved } = pull,
      over = itemAt(e);
    clearPull();
    swallowClick = true;
    if (!moved) return startLinkMode(from); // a tap: pick the other end next
    if (over && over.dataset.id !== from) addLink(from, over.dataset.id);
  });
  $('#cork').addEventListener('pointercancel', () => {
    if (pull) clearPull();
  });
  $('#cork').addEventListener('pointerdown', (e) => {
    const g = e.target.closest('.grip');
    if (!g || e.target.closest('button')) return;
    const el = g.parentElement,
      it = findItem(el.dataset.id);
    if (!it) return;
    it.z = topZ() + 1;
    el.style.zIndex = it.z;
    const w = $('#corkWrap');
    drag = {
      el,
      it,
      sx: e.clientX,
      sy: e.clientY,
      ox: it.x,
      oy: it.y,
      sl: w.scrollLeft,
      st: w.scrollTop,
    };
    el.classList.add('dragging');
    g.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  $('#cork').addEventListener('pointermove', (e) => {
    if (drag) {
      edgeWatch(e);
      dragTo(e);
    }
  });
  function dragTo(e) {
    const z = S.zoom,
      d = drag,
      w = $('#corkWrap');
    d.it.x = Math.round(
      Math.min(
        CW - 80,
        Math.max(0, d.ox + (e.clientX - d.sx + w.scrollLeft - d.sl) / z),
      ),
    );
    d.it.y = Math.round(
      Math.min(
        CH - 60,
        Math.max(0, d.oy + (e.clientY - d.sy + w.scrollTop - d.st) / z),
      ),
    );
    d.el.style.left = d.it.x + 'px';
    d.el.style.top = d.it.y + 'px';
    drawLinks();
  }
  const noteSize = (e) => {
    const ta = e.target;
    if (ta.tagName !== 'TEXTAREA' || !ta.dataset.note) return;
    const it = findItem(ta.dataset.note);
    if (it && (it.w !== ta.offsetWidth || it.h !== ta.offsetHeight)) {
      it.w = ta.offsetWidth;
      it.h = ta.offsetHeight;
      save();
      drawLinks();
    }
  };
  $('#cork').addEventListener('pointerup', noteSize);
  const endDrag = () => {
    if (!drag) return;
    drag.el.classList.remove('dragging');
    drag = null;
    save();
  };
  $('#cork').addEventListener('pointerup', endDrag);
  $('#cork').addEventListener('pointercancel', endDrag);

  /* ---------- sequence & locks ---------- */
  // S.next[a] = b means page b is locked to come immediately after page a.
  const prevOf = (b) => {
    for (const a in S.next) if (S.next[a] === b) return +a;
    return null;
  };
  function chainOf(p) {
    let h = p,
      g,
      guard = 0;
    while ((g = prevOf(h)) != null && guard++ < N) h = g;
    const c = [h];
    while (S.next[c[c.length - 1]] && c.length <= N)
      c.push(S.next[c[c.length - 1]]);
    return c;
  }
  function normalize() {
    // keep every locked chain contiguous, anchored where its earliest page sits
    const seen = new Set(),
      out = [];
    for (const p of S.order) {
      if (seen.has(p)) continue;
      const c = chainOf(p);
      c.forEach((x) => seen.add(x));
      out.push(...c);
    }
    S.order = out;
  }
  function link(a, b) {
    if (!(a >= 1 && a <= N && b >= 1 && b <= N))
      return 'Enter a page number from 1 to 100.';
    if (a === b) return 'A page can’t follow itself.';
    if (S.next[a] === b) return '';
    if (S.next[a])
      return `Page ${a} is already followed by page ${S.next[a]}. Unlock that first.`;
    const pb = prevOf(b);
    if (pb != null)
      return `Page ${b} already comes after page ${pb}. Unlock that first.`;
    if (chainOf(b).includes(a)) return 'That would make a loop.';
    const cb = chainOf(b);
    S.order = S.order.filter((x) => !cb.includes(x));
    S.order.splice(S.order.indexOf(a) + 1, 0, ...cb);
    S.next[a] = b;
    save();
    return '';
  }
  function unlink(a) {
    delete S.next[a];
    save();
  }
  function moveBlock(p, to) {
    // to = desired index of the block's first page
    const c = chainOf(p),
      o = S.order.filter((x) => !c.includes(x));
    let t = Math.max(0, Math.min(o.length, to));
    while (t > 0 && t < o.length && S.next[o[t - 1]] === o[t]) t++;
    o.splice(t, 0, ...c);
    S.order = o;
    save();
    renderSeq();
    const li = $('#seqList').children[S.order.indexOf(c[0])];
    if (li) li.scrollIntoView({ block: 'nearest' });
  }
  function step(p, d) {
    const c = chainOf(p),
      h = S.order.indexOf(c[0]),
      e = h + c.length - 1;
    if (d < 0 && h > 0) moveBlock(p, h - chainOf(S.order[h - 1]).length);
    if (d > 0 && e < N - 1) moveBlock(p, h + chainOf(S.order[e + 1]).length);
  }
  function renderSeq() {
    const locks = Object.keys(S.next).length;
    const hit = (p) => searchRes && searchRes.hits.find((h) => h.p === p);
    $('#seqList').innerHTML = S.order
      .map((p, i) => {
        const h = hit(p);
        if (searchRes && !h) return '';
        const pr = S.order[i - 1],
          nx = S.order[i + 1],
          lp = prevOf(p) != null,
          ln = !!S.next[p],
          inChain = lp || ln;
        return `<li draggable="true" data-p="${p}" class="${S.sure[p] ? 'sure' : ''}${inChain ? ' chain' : ''}${S.next[p] ? ' joined' : ''}">
    <span class="pos" title="Position in your sequence">#${i + 1}</span>
    <button class="sp" data-open="${p}"><b>p.${p}</b> ${h ? h.snip : esc(first(p, 110))}${chips(p)}</button>
    <div class="ctl"><button data-mv="${p}" data-d="-1" aria-label="Move page ${p} up">↑</button><button data-mv="${p}" data-d="1" aria-label="Move page ${p} down">↓</button>
    <input type="number" min="1" max="${N}" value="${i + 1}" data-to="${p}" aria-label="Position of page ${p}"><label><input type="checkbox" data-sure="${p}"${S.sure[p] ? ' checked' : ''}>sure</label></div>
    <div class="locks">${pr ? `<button class="lockb${lp ? ' on' : ''}" data-lk="prev" data-p="${p}" data-o="${pr}">${lp ? `↑ Locked to previous (p.${pr}) · unlock` : `↑ Lock to previous (p.${pr})`}</button>` : ''}${nx ? `<button class="lockb${ln ? ' on' : ''}" data-lk="next" data-p="${p}" data-o="${nx}">${ln ? `↓ Locked to next (p.${nx}) · unlock` : `↓ Lock to next (p.${nx})`}</button>` : ''}</div></li>`;
      })
      .join('');
    $('#seqStat').textContent =
      `${Object.values(S.sure).filter(Boolean).length} of ${N} marked sure · ${locks} lock${locks === 1 ? '' : 's'}.`;
    $('#seqFilter').hidden = !searchRes;
    if (searchRes)
      $('#seqFilterTxt').textContent =
        `Showing ${searchRes.hits.length} pages containing “${searchRes.q}”. Positions and moves still apply to the full sequence.`;
  }
  $('#seqList').addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    if (o) return openPage(+o.dataset.open);
    const m = e.target.closest('[data-mv]');
    if (m) return step(+m.dataset.mv, +m.dataset.d);
    const l = e.target.closest('[data-lk]');
    if (l) {
      const p = +l.dataset.p,
        o = +l.dataset.o,
        prev = l.dataset.lk === 'prev';
      if (prev && prevOf(p) != null) unlink(prevOf(p));
      else if (!prev && S.next[p]) unlink(p);
      else {
        const err = prev ? link(o, p) : link(p, o);
        if (err) toast(err);
      }
      renderSeq();
    }
  });
  $('#seqList').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.to) {
      const v = parseInt(t.value, 10),
        p = +t.dataset.to;
      if (v >= 1 && v <= N)
        moveBlock(
          p,
          v - 1 - (S.order.indexOf(p) - S.order.indexOf(chainOf(p)[0])),
        );
      else t.value = S.order.indexOf(p) + 1;
    }
    if (t.dataset.sure) {
      const p = +t.dataset.sure;
      t.checked ? (S.sure[p] = true) : delete S.sure[p];
      save();
      renderSeq();
    }
  });
  let dragP = null;
  $('#seqList').addEventListener('dragstart', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    dragP = +li.dataset.p;
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', String(dragP));
    } catch (x) {}
  });
  $('#seqList').addEventListener('dragover', (e) => {
    const li = e.target.closest('li');
    if (!li || dragP == null) return;
    e.preventDefault();
    document
      .querySelectorAll('#seqList .over')
      .forEach((x) => x.classList.remove('over'));
    li.classList.add('over');
  });
  $('#seqList').addEventListener('drop', (e) => {
    const li = e.target.closest('li');
    if (!li || dragP == null) return;
    e.preventDefault();
    const q = +li.dataset.p,
      c = chainOf(dragP);
    if (!c.includes(q)) {
      const o = S.order.filter((x) => !c.includes(x));
      moveBlock(dragP, o.indexOf(q));
    }
    dragP = null;
  });
  $('#seqList').addEventListener('dragend', () => {
    dragP = null;
    document
      .querySelectorAll('#seqList .over')
      .forEach((x) => x.classList.remove('over'));
  });
  $('#seqClear').addEventListener('click', clearSearch);
  $('#seqReset').addEventListener('click', async () => {
    if (
      await modal({
        title: 'Reset the sequence?',
        text: 'Pages go back to book order (locked pairs stay together) and “sure” ticks are cleared.',
        ok: 'Reset',
        danger: 1,
      })
    ) {
      S.order = range(1, N);
      S.sure = {};
      normalize();
      save();
      renderSeq();
    }
  });
  $('#seqUnlock').addEventListener('click', async () => {
    if (
      await modal({
        title: 'Remove every lock?',
        text: 'Pages keep their current positions.',
        ok: 'Unlock all',
        danger: 1,
      })
    ) {
      S.next = {};
      save();
      renderSeq();
    }
  });

  /* ---------- ledger ---------- */
  function renderLedger() {
    $('#lgrid').innerHTML = S.ledger
      .map(
        (r, i) => `<div class="lrow"><span class="n">${i + 1}</span>
    <label>Victim<input data-l="${i}.v" value="${esc(r.v)}" autocomplete="off"></label>
    <label>Murderer<input data-l="${i}.m" value="${esc(r.m)}" autocomplete="off"></label>
    <label>Key pages<input data-l="${i}.p" value="${esc(r.p)}" placeholder="e.g. 12, 47" autocomplete="off"></label>
    <textarea class="wide" data-l="${i}.n" placeholder="How, where, and the clue that gave it away" aria-label="Notes for murder ${i + 1}">${esc(r.n)}</textarea></div>`,
      )
      .join('');
    $('#caseNotes').value = S.caseNotes;
    $('#ledgerBox').open = !!S.ledgerOpen;
    ledSum();
  }
  function ledSum() {
    const n = S.ledger.filter((r) => r.v.trim() && r.m.trim()).length;
    $('#ledSum').textContent = `${n} of 6 named`;
  }
  $('#lgrid').addEventListener('input', (e) => {
    const k = e.target.dataset.l;
    if (!k) return;
    const [i, f] = k.split('.');
    S.ledger[i][f] = e.target.value;
    save();
    ledSum();
  });
  $('#caseNotes').addEventListener('input', (e) => {
    S.caseNotes = e.target.value;
    save();
  });

  /* ---------- save / load ---------- */
  async function saveDialog() {
    const json = JSON.stringify(S);
    const extra = `<p style="font-size:14px">Your work saves automatically in this browser. To move it to another device, copy the case file below and paste it there.</p><textarea id="mJson" aria-label="Case file JSON">${esc(json)}</textarea>
    <div class="acts" style="justify-content:flex-start"><button class="btn" id="mCopy">Copy</button><button class="btn" id="mLoad">Load pasted case</button><button class="btn" id="mWipe">Start over</button></div>`;
    const p = modal({ title: 'Save & load', extra, ok: 'Done' });
    $('#mCopy').onclick = async () => {
      try {
        if (window.CJAndroid) CJAndroid.copy($('#mJson').value);
        else await navigator.clipboard.writeText($('#mJson').value);
        toast('Copied');
      } catch (e) {
        $('#mJson').select();
        toast('Select all and copy');
      }
    };
    $('#mLoad').onclick = () => {
      try {
        const s = JSON.parse($('#mJson').value);
        if (!valid(s)) throw 0;
        S = Object.assign(fresh(), s);
        save();
        $('#modal').hidden = true;
        refreshAll();
        toast('Case loaded');
      } catch (e) {
        toast('That isn’t a valid case file');
      }
    };
    $('#mWipe').onclick = () => {
      $('#mJson').value = JSON.stringify(fresh());
      toast('Fresh file pasted. Press Load to confirm.');
    };
    await p;
  }

  /* ---------- cloud sync (cains.casefiles: user_id, data, created_at, updated_at) ---------- */
  const putMeta = () => {
    try {
      localStorage.setItem(SYNC_KEY, JSON.stringify(meta));
    } catch (e) {}
  };
  // the cloud copy this device last synced with: the common ancestor for a three-way merge
  const BASE_KEY = 'cj-sync-base';
  const putBase = (uid, data) => {
    try {
      localStorage.setItem(BASE_KEY, JSON.stringify({ uid, data }));
    } catch (e) {}
  };
  const getBase = (uid) => {
    try {
      const b = JSON.parse(localStorage.getItem(BASE_KEY));
      return b && b.uid === uid && valid(b.data) ? b.data : null;
    } catch (e) {
      return null;
    }
  };

  /* ---------- merging two copies of a case ---------- */
  // Each piece (a page's notes, a board item, a ledger cell...) is taken from whichever side changed it.
  // A piece changed differently on both sides is a conflict. With no common ancestor, an empty piece counts as unchanged.
  const CONTENT = ['tags', 'notes', 'read', 'sure', 'marks', 'boards', 'folders', 'ledger', 'caseNotes', 'order', 'next'];
  const PAGE_KEYS = ['tags', 'notes', 'read', 'sure', 'marks'];
  const J = (v) =>
    JSON.stringify(v === undefined ? null : v, (k, x) =>
      x && typeof x === 'object' && !Array.isArray(x)
        ? Object.fromEntries(
            Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
          )
        : x,
    ); // keys sorted: the database (jsonb) reorders them
  const blank = (v) =>
    v === undefined ||
    v === null ||
    v === '' ||
    v === false ||
    (typeof v === 'object' && !Object.keys(v).length);
  const same = (a, b) => (blank(a) && blank(b)) || J(a) === J(b);
  const sameContent = (a, b) => CONTENT.every((k) => same(a[k], b[k]));
  const keysOf = (...os) => [
    ...new Set(os.flatMap((o) => Object.keys(o || {}))),
  ];
  const seqOf = (s) =>
    (s.order && s.order.some((p, i) => p !== i + 1)) ||
    Object.keys(s.next || {}).length
      ? { order: s.order, next: s.next || {} }
      : undefined;
  const ledgerOf = (s) =>
    (s.ledger || []).some((r) => r.v || r.m || r.p || r.n)
      ? s.ledger
      : undefined;
  const pageOf = (s, p) => {
    const v = PAGE_KEYS.map((k) => (s[k] || {})[p]);
    return v.every(blank) ? undefined : v.map((x) => (blank(x) ? null : x));
  };
  function mergeCases(base, l, r) {
    const conf = new Set(),
      noBase = !base;
    base = base || {};
    const pick = (b, x, y, label) => {
      if (same(x, y)) return x;
      if (same(x, b)) return y;
      if (same(y, b)) return x;
      conf.add(label);
      return x;
    };
    // set merge: keep what either side added, drop what either side removed
    const union = (b = [], x = [], y = []) => {
      const out = [];
      for (const v of [...x, ...y])
        if (
          !out.includes(v) &&
          ((x.includes(v) && y.includes(v)) || !b.includes(v))
        )
          out.push(v);
      return out;
    };
    // lists of objects with ids: added, deleted or edited per object
    const list = (b = [], x = [], y = [], both, label) => {
      const bi = new Map(b.map((o) => [o.id, o])),
        xi = new Map(x.map((o) => [o.id, o])),
        yi = new Map(y.map((o) => [o.id, o])),
        out = [];
      for (const o of [...x, ...y.filter((o) => !xi.has(o.id))]) {
        const B = bi.get(o.id),
          X = xi.get(o.id),
          Y = yi.get(o.id);
        const v = X && Y ? both(B, X, Y) : pick(B, X, Y, label(o));
        if (v) out.push(v);
      }
      return out;
    };
    // highlights [start, end, note]: matched by range; overlapping highlights from the two sides are a conflict
    const marks = (b = [], x = [], y = [], p) => {
      const wrap = (a) => a.map((h) => ({ id: h[0] + ',' + h[1], h }));
      const got = list(
        wrap(b),
        wrap(x),
        wrap(y),
        (B, X, Y) => ({
          id: X.id,
          h: [X.h[0], X.h[1], pick(B && B.h[2], X.h[2], Y.h[2], 'p.' + p) || ''],
        }),
        () => 'p.' + p,
      )
        .map((o) => o.h)
        .sort((a, c) => a[0] - c[0]);
      got.forEach((h, i) => {
        if (i && h[0] < got[i - 1][1]) conf.add('p.' + p);
      });
      return got;
    };
    const m = { ...l }; // view settings (zoom, open folders...) stay this device's
    for (const k of PAGE_KEYS) {
      const out = {};
      for (const p of keysOf(base[k], l[k], r[k])) {
        const args = [(base[k] || {})[p], (l[k] || {})[p], (r[k] || {})[p]];
        const v =
          k === 'tags'
            ? union(...args)
            : k === 'marks'
              ? marks(...args, p)
              : pick(...args, 'p.' + p);
        if (!blank(v)) out[p] = v;
      }
      m[k] = out;
    }
    const sq = pick(seqOf(base), seqOf(l), seqOf(r), 'page order');
    m.order = sq ? sq.order : range(1, N);
    m.next = sq ? sq.next : {};
    m.caseNotes =
      pick(base.caseNotes, l.caseNotes, r.caseNotes, 'case notes') || '';
    m.ledger = Array.from(
      { length: Math.max(l.ledger.length, r.ledger.length) },
      (_, i) => {
        const row = {};
        for (const f of ['v', 'm', 'p', 'n'])
          row[f] =
            pick(
              ((base.ledger || [])[i] || {})[f],
              (l.ledger[i] || {})[f],
              (r.ledger[i] || {})[f],
              'ledger',
            ) || '';
        return row;
      },
    );
    const folderL = (o) => `folder “${o.name}”`;
    m.folders = list(
      base.folders,
      l.folders,
      r.folders,
      (B = {}, X, Y) => ({
        ...X,
        name: pick(B.name, X.name, Y.name, folderL(X)),
        pages: union(B.pages, X.pages, Y.pages),
      }),
      folderL,
    );
    // every new case starts with its own "Main board": with no common ancestor, pair the two first boards
    let rb = r.boards;
    const l0 = l.boards[0],
      r0 = rb[0];
    if (
      noBase &&
      l0 &&
      r0 &&
      l0.id !== r0.id &&
      !rb.some((b) => b.id === l0.id) &&
      !l.boards.some((b) => b.id === r0.id)
    )
      rb = [{ ...r0, id: l0.id }, ...rb.slice(1)];
    const boardL = (o) => `board “${o.name}”`;
    m.boards = list(
      base.boards,
      l.boards,
      rb,
      (B = {}, X, Y) => {
        const lab = boardL(X),
          one = (b, x, y) => pick(b, x, y, lab),
          items = list(B.items, X.items, Y.items, one, () => lab),
          ids = new Set(items.map((i) => i.id));
        const out = { ...X, name: pick(B.name, X.name, Y.name, lab), items };
        if (X.links || Y.links)
          out.links = list(B.links, X.links, Y.links, one, () => lab).filter(
            (k) => ids.has(k.a) && ids.has(k.b),
          );
        return out;
      },
      boardL,
    );
    if (!m.boards.length) m.boards = fresh().boards;
    const act = l.boards[l.active]
      ? m.boards.findIndex((b) => b.id === l.boards[l.active].id)
      : 0;
    m.active = act > 0 ? act : 0;
    // what each side changed that the other doesn't have, for the conflict dialog
    const pages = keysOf(...PAGE_KEYS.flatMap((k) => [l[k], r[k]]))
      .map(Number)
      .sort((a, b) => a - b);
    const side = (x, y) => ({
      pages: pages.filter(
        (p) =>
          !same(pageOf(x, p), pageOf(base, p)) &&
          !same(pageOf(x, p), pageOf(y, p)),
      ),
      boards: x.boards
        .filter(
          (b) =>
            !y.boards.some((o) => o.id === b.id) &&
            !(base.boards || []).some((o) => o.id === b.id),
        )
        .map((b) => b.name),
      other: [
        ['page order', seqOf],
        ['ledger', ledgerOf],
        ['case notes', (s) => s.caseNotes],
        ['folders', (s) => s.folders],
      ]
        .filter(([, f]) => !same(f(x), f(base)) && !same(f(x), f(y)))
        .map(([n]) => n),
    });
    const rr = { ...r, boards: rb };
    return {
      data: m,
      conflicts: [...conf],
      mine: side(l, rr),
      cloud: side(rr, l),
    };
  }
  function cloudQueue() {
    if (applying) return;
    edits++;
    if (!meta.dirty) {
      meta.dirty = true;
      putMeta();
    }
    if (!user || paused) return;
    clearTimeout(pushT);
    pushT = setTimeout(push, 2000);
  }
  async function push() {
    clearTimeout(pushT);
    if (!user || paused) return;
    if (pushing) {
      pushT = setTimeout(push, 1000);
      return;
    }
    pushing = true;
    flush();
    const snap = edits,
      data = JSON.parse(JSON.stringify(S)),
      uid = user.id;
    let moved = false;
    try {
      // update only if the cloud copy is still the one we last saw; otherwise another device saved
      const q =
        meta.uid === uid && meta.at
          ? sb
              .from('casefiles')
              .update({ data })
              .eq('user_id', uid)
              .eq('updated_at', meta.at)
          : sb.from('casefiles').insert({ user_id: uid, data });
      const { data: rows, error } = await q.select('updated_at');
      if (error && error.code !== '23505') throw error;
      if (!rows || !rows.length) moved = true;
      else {
        meta = { uid, at: rows[0].updated_at, dirty: edits !== snap };
        putMeta();
        putBase(uid, data);
        syncErr = false;
        if (meta.dirty) pushT = setTimeout(push, 2000);
      }
    } catch (e) {
      console.warn('cloud save failed', e);
      syncErr = true;
      pushT = setTimeout(push, 30000);
    }
    pushing = false;
    if (moved) reconcile();
  }
  function applyData(data, at, dirty) {
    applying = true;
    S = adopt(data);
    openF.clear();
    S.open.forEach((k) => openF.add(k));
    flush();
    refreshAll();
    applying = false;
    meta = { uid: user.id, at, dirty };
    putMeta();
  }
  function applyRemote(row) {
    putBase(user.id, row.data);
    applyData(row.data, row.updated_at, false);
  }
  async function reconcile() {
    if (!user || pushing || paused) return;
    const uid = user.id;
    const { data: row, error } = await sb
      .from('casefiles')
      .select('data, updated_at')
      .eq('user_id', uid)
      .maybeSingle();
    if (!user || user.id !== uid) return;
    if (error) {
      console.warn('cloud load failed', error);
      syncErr = true;
      return;
    }
    syncErr = false;
    const mine = meta.uid === uid;
    if (!row || !valid(row.data)) {
      // nothing usable in the cloud yet: upload this device's copy
      meta = { uid, at: row ? row.updated_at : null, dirty: true };
      putMeta();
      return push();
    }
    if (mine && row.updated_at === meta.at) {
      if (meta.dirty) push();
      return;
    }
    if (mine && !meta.dirty) return applyRemote(row);
    flush();
    const local = JSON.parse(JSON.stringify(S)),
      mg = mergeCases(getBase(uid), local, row.data);
    if (!mg.conflicts.length) {
      // combine quietly: no conflicts, or one side empty
      putBase(uid, row.data);
      const dirty = !sameContent(mg.data, row.data);
      if (sameContent(mg.data, local)) {
        meta = { uid, at: row.updated_at, dirty };
        putMeta();
      } else applyData(mg.data, row.updated_at, dirty);
      if (dirty) push();
      return;
    }
    paused = true;
    if (!$('#modal').hidden)
      return toast('Sync paused. Open Account to choose a copy.');
    const more = (a, n, f) =>
      a.slice(0, n).map(f).join(', ') +
      (a.length > n ? ` and ${a.length - n} more` : '');
    const changes = (s) => {
      const li = [];
      if (s.pages.length)
        li.push(`Pages updated: ${more(s.pages, 30, (p) => 'p.' + p)}`);
      if (s.boards.length)
        li.push(`Boards created: ${more(s.boards, 10, (n) => `“${n}”`)}`);
      if (s.other.length) li.push(`Also changed: ${s.other.join(', ')}`);
      return li.length
        ? `<ul>${li.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`
        : '<p>Nothing else.</p>';
    };
    const r = await modal({
      title: 'Two versions of your case',
      text: 'This device and your cloud copy were changed in ways that can’t be combined. Which one should be kept? The other is replaced.',
      extra: `<div class="mgcols"><div><h4>This device</h4>${changes(mg.mine)}</div><div><h4>Cloud copy</h4>${changes(mg.cloud)}</div></div><p class="mgboth">Changed differently on both: ${esc(more(mg.conflicts, 15, (c) => c))}</p>`,
      left: `<button class="btn" data-m="keep" style="margin-right:auto">Keep this device’s</button>`,
      ok: 'Use cloud copy',
      cancel: 'Decide later',
    });
    if (!user || user.id !== uid) return;
    paused = false;
    if (r === true) {
      applyRemote(row);
      toast('Loaded your case from the cloud');
    } else if (r === 'keep') {
      meta = { uid, at: row.updated_at, dirty: true };
      putMeta();
      push();
    } else {
      paused = true;
      toast('Sync paused. Open Account to choose a copy.');
    }
  }

  /* ---------- sign in (Supabase auth) ---------- */
  const provLabel = (p) =>
    ({
      github: 'GitHub',
      gitlab: 'GitLab',
      azure: 'Microsoft',
      linkedin_oidc: 'LinkedIn',
    })[p] || p.charAt(0).toUpperCase() + p.slice(1);
  function renderAcct() {
    const b = $('#acctBtn');
    b.querySelector('.lbl').textContent = user ? 'Account' : 'Sign in';
    b.setAttribute('aria-label', user ? 'Account' : 'Sign in');
    b.title = user ? `Signed in as ${user.email || 'you'}` : 'Sign in';
  }
  async function signIn(provider) {
    flush();
    if (provider === 'google' && CFG.googleClientId) return googleRedirect();
    const { error } = await sb.auth.signInWithOAuth({
      provider,
      options: { redirectTo: location.origin + location.pathname },
    });
    if (error) toast('Sign-in failed: ' + error.message);
  }
  // Google sign-in straight to Google (no Supabase redirect), so Google's account picker names this site.
  // Google returns an ID token in the URL fragment; Supabase checks it with signInWithIdToken.
  const rand = () =>
    [...crypto.getRandomValues(new Uint8Array(16))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  const sha256 = async (s) =>
    [
      ...new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)),
      ),
    ]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  async function googleRedirect() {
    const nonce = rand(),
      state = rand();
    sessionStorage.setItem('cj-google', JSON.stringify({ nonce, state }));
    const q = new URLSearchParams({
      client_id: CFG.googleClientId,
      redirect_uri: location.origin + location.pathname,
      response_type: 'id_token',
      scope: 'openid email profile',
      nonce: await sha256(nonce),
      state,
      prompt: 'select_account',
    });
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q);
  }
  async function googleReturn() {
    const h = new URLSearchParams(location.hash.slice(1));
    if (!h.has('id_token') && !h.has('error')) return;
    history.replaceState(null, '', location.pathname + location.search);
    const saved = JSON.parse(sessionStorage.getItem('cj-google') || '{}');
    sessionStorage.removeItem('cj-google');
    if (h.has('error')) {
      if (h.get('error') !== 'access_denied')
        toast('Sign-in failed: ' + h.get('error'));
      return;
    }
    if (!saved.state || h.get('state') !== saved.state)
      return toast('Sign-in failed: please try again.');
    const { error } = await sb.auth.signInWithIdToken({
      provider: 'google',
      token: h.get('id_token'),
      nonce: saved.nonce,
    });
    if (error) toast('Sign-in failed: ' + error.message);
  }
  async function accountDialog() {
    if (user && paused) {
      paused = false;
      return reconcile();
    }
    if (!user) {
      const provs = Array.isArray(CFG.providers) ? CFG.providers : ['google'];
      if (provs.length === 1) return signIn(provs[0]);
      const pr = modal({
        title: 'Sign in',
        extra: `<div class="acts" style="justify-content:flex-start;flex-wrap:wrap">${provs
          .map(
            (p) =>
              `<button class="btn" data-prov="${esc(p)}">Continue with ${esc(provLabel(p))}</button>`,
          )
          .join('')}</div>`,
        ok: null,
        cancel: 'Close',
      });
      $('#dlg')
        .querySelectorAll('[data-prov]')
        .forEach((b) => (b.onclick = () => signIn(b.dataset.prov)));
      return pr;
    }
    const r = await modal({
      title: 'Account',
      text: `Signed in as ${user.email || 'you'}. ${
        syncErr
          ? 'Couldn’t reach the cloud. Your case is saved in this browser and will sync when it can.'
          : 'Your case file is synced to the cloud.'
      }`,
      ok: 'Sign out',
      plain: true,
      cancel: 'Close',
      after: `<div class="dzone"><button data-m="delete">Delete account</button></div>`,
    });
    if (r === 'delete') return deleteAccount();
    if (!r) return;
    if (meta.dirty) await push();
    const { error } = await sb.auth.signOut();
    toast(error ? 'Sign-out failed: ' + error.message : 'Signed out');
  }
  async function deleteAccount() {
    const ok = await modal({
      title: 'Delete account?',
      text: `This permanently deletes the account ${user.email || ''} and all of its cloud data. It can’t be undone. The case file saved in this browser is kept.`,
      ok: 'Delete account',
      danger: true,
    });
    if (!ok) return;
    const { error } = await sb.functions.invoke('delete-account', {
      method: 'POST',
    });
    if (error) return toast('Couldn’t delete the account. Try again later.');
    await sb.auth.signOut({ scope: 'local' });
    meta = { dirty: true };
    putMeta();
    toast('Account deleted');
  }
  function loadScript(src) {
    return new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = fail;
      document.head.appendChild(s);
    });
  }
  async function initAuth() {
    if (!CFG.supabaseUrl || !CFG.supabaseAnonKey || window.CJAndroid) return;
    try {
      await loadScript(
        'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js',
      );
    } catch (e) {
      return; // offline: no sign-in
    }
    sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
      auth: { flowType: 'pkce' },
      db: { schema: 'cains' },
    });
    $('#acctBtn').hidden = false;
    $('#acctBtn').addEventListener('click', accountDialog);
    renderAcct();
    $('#intro .fine').textContent =
      'Saved in this browser. Sign in to sync it across your devices.';
    sb.auth.onAuthStateChange((ev, session) => {
      const u = session ? session.user : null;
      if ((u && u.id) === (user && user.id)) return;
      user = u;
      clearTimeout(pushT);
      paused = syncErr = false;
      renderAcct();
      if (user) setTimeout(reconcile); // don't await Supabase calls inside this callback
    });
    googleReturn();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && user) reconcile();
    });
    addEventListener('online', () => {
      if (user && meta.dirty) push();
    });
  }
  initAuth();

  /* ---------- views ---------- */
  function setView(v) {
    if (v === 'ledger' || v === 'save') v = 'seq';
    if (v === 'files' && !mobile()) v = 'board';
    S.view = v;
    document.body.dataset.view = v;
    save();
    document
      .querySelectorAll('#tabs button')
      .forEach((b) => b.setAttribute('aria-current', b.dataset.v === v));
    refresh();
  }
  function refresh() {
    const v = S.view;
    if (v === 'board' || v === 'files') renderBoard();
    if (v === 'seq') {
      renderSeq();
      renderLedger();
    }
    renderFolders();
  }
  function refreshAll() {
    renderFolders();
    renderBoard();
    renderSeq();
    renderLedger();
    renderStats();
    setView(S.view);
  }
  $('#saveBtn').addEventListener('click', saveDialog);
  let introFrom = null;
  function showIntro() {
    introFrom = document.activeElement;
    $('#intro').hidden = false;
    $('#intro').scrollTop = 0;
    $('#introGo').focus({ preventScroll: true });
  }
  function hideIntro() {
    $('#intro').hidden = true;
    if (!S.introSeen) {
      S.introSeen = true;
      save();
    }
    if (introFrom && introFrom.focus) introFrom.focus();
  }
  $('#aboutBtn').addEventListener('click', showIntro);
  {
    // build stamp from version.js (written by tools/stamp-version.sh during the Vercel build)
    const B = window.CJ_BUILD || {},
      sha = String(B.sha || ''),
      short = esc(sha.slice(0, 7));
    $('#buildInfo').innerHTML = !sha
      ? 'Development build'
      : /^https:\/\/github\.com\//.test(B.repo || '')
        ? `Build <a href="${esc(B.repo)}/commit/${esc(sha)}" target="_blank" rel="noopener">${short}</a>`
        : `Build ${short}`;
  }
  $('#introGo').addEventListener('click', hideIntro);
  $('#intro').addEventListener('click', (e) => {
    if (e.target.id === 'intro') hideIntro();
  });
  $('#intro').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      hideIntro();
    }
  });
  function showSearch(on) {
    $('#searchF').hidden = !on;
    $('#searchBtn').setAttribute('aria-expanded', on);
    if (on) $('#q').focus();
    else if (searchRes || $('#q').value) clearSearch();
  }
  $('#searchBtn').addEventListener('click', () =>
    showSearch($('#searchF').hidden),
  );
  $('#searchX').addEventListener('click', () => showSearch(false));
  $('#q').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') showSearch(false);
  });
  document.addEventListener('keydown', (e) => {
    if (!$('#reader').hidden || !$('#modal').hidden) return;
    if (e.key === 'Escape' && pull) {
      clearPull();
      swallowClick = true;
      return;
    } // also ignore the release that follows
    if (e.key === 'Escape' && linkFrom) {
      endLinkMode();
      return;
    }
    if (e.key === 'Escape' && selLink) {
      selLink = null;
      drawLinks();
      return;
    }
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      selLink &&
      !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)
    ) {
      e.preventDefault();
      removeLink(selLink);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (
      e.key === '/' &&
      $('#reader').hidden &&
      $('#modal').hidden &&
      !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)
    ) {
      e.preventDefault();
      showSearch(true);
    }
  });
  $('#ledgerBox').addEventListener('toggle', (e) => {
    S.ledgerOpen = e.target.open;
    save();
  });
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (b) setView(b.dataset.v);
  });
  document.addEventListener('keydown', (e) => {
    if ($('#reader').hidden) return;
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    const a = document.activeElement;
    if (e.key === 'Escape') {
      if (!$('#dict').hidden) closeDict();
      else if ($('#hlPop')) closePop(true);
      else closeReader();
    } else if (
      (e.key === 'q' || e.key === 'Q') &&
      !typing &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      selInPage()
    ) {
      e.preventDefault();
      quoteSelection();
    } else if (
      (e.key === 'd' || e.key === 'D') &&
      !typing &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      selInPage()
    ) {
      e.preventDefault();
      lookSelection();
    } else if (e.key === 'Enter' && !typing && !e.shiftKey && selInPage()) {
      e.preventDefault();
      addMark();
    } else if (
      (e.key === 'Enter' || e.key === ' ') &&
      a.matches &&
      a.matches('#typed mark[data-k]')
    ) {
      e.preventDefault();
      openPop(+a.dataset.k, false, true);
    } else if (!typing && e.key === 'ArrowLeft')
      openPage(((cur - 2 + N) % N) + 1);
    else if (!typing && e.key === 'ArrowRight') openPage((cur % N) + 1);
  });

  $('#q').value = S.q || '';
  $('#whole').checked = !!S.whole;
  refreshAll();
  if (!S.introSeen) showIntro();

  // Easter egg: type "goingastray" anywhere.
  let eggBuf = '',
    eggFrom = null;
  function confetti() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const c = document.createElement('canvas'),
      x = c.getContext('2d'),
      dpr = devicePixelRatio || 1,
      W = innerWidth,
      H = innerHeight,
      cols = ['#b3261e', '#e2c690', '#f4ecd8', '#b4875a', '#2f6f4f', '#3a5a8c'];
    c.id = 'confetti';
    c.width = W * dpr;
    c.height = H * dpr;
    x.scale(dpr, dpr);
    document.body.append(c);
    const P = Array.from({ length: 160 }, () => ({
      x: W / 2 + (Math.random() - 0.5) * W * 0.3,
      y: H * 0.35,
      vx: (Math.random() - 0.5) * 14,
      vy: -Math.random() * 14 - 4,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 4,
      c: cols[(Math.random() * cols.length) | 0],
    }));
    const t0 = performance.now();
    (function frame(t) {
      x.clearRect(0, 0, W, H);
      for (const p of P) {
        p.vy += 0.35;
        p.vx *= 0.99;
        p.x += p.vx;
        p.y += p.vy;
        p.r += p.vr;
        x.save();
        x.translate(p.x, p.y);
        x.rotate(p.r);
        x.fillStyle = p.c;
        x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        x.restore();
      }
      if (t - t0 < 4000) requestAnimationFrame(frame);
      else c.remove();
    })(t0);
  }
  function showEgg() {
    eggFrom = document.activeElement;
    $('#egg .eggvid').innerHTML =
      '<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="YouTube video" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>';
    $('#egg').hidden = false;
    $('#eggX').focus({ preventScroll: true });
    confetti();
  }
  function hideEgg() {
    $('#egg').hidden = true;
    $('#egg .eggvid').innerHTML = '';
    if (eggFrom && eggFrom.focus) eggFrom.focus();
  }
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
      eggBuf = (eggBuf + e.key.toLowerCase()).slice(-11);
      if (eggBuf === 'goingastray' && $('#egg').hidden) {
        eggBuf = '';
        showEgg();
      }
    },
    true,
  );
  $('#eggX').addEventListener('click', hideEgg);
  $('#egg').addEventListener('click', (e) => {
    if (e.target.id === 'egg') hideEgg();
  });
  $('#egg').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      hideEgg();
    }
  });

  // Hooks for the Android app shell (harmless in a browser).
  window.cjFlush = flush;
  window.cjBack = () => {
    // returns true if the back press was handled in-app
    if (!$('#egg').hidden) {
      hideEgg();
      return true;
    }
    if (!$('#intro').hidden) {
      hideIntro();
      return true;
    }
    if (!$('#dict').hidden) {
      closeDict();
      return true;
    }
    if (linkFrom) {
      endLinkMode();
      return true;
    }
    if (!$('#modal').hidden) {
      const c = $('#dlg [data-m="0"]');
      if (c) c.click();
      else $('#modal').hidden = true;
      return true;
    }
    if ($('#hlPop')) {
      closePop();
      return true;
    }
    if (!$('#reader').hidden) {
      closeReader();
      return true;
    }
    if (!$('#searchF').hidden) {
      showSearch(false);
      return true;
    }
    if (S.view !== 'board') {
      setView('board');
      return true;
    }
    return false;
  };
  if (S.q) {
    $('#searchF').hidden = false;
    $('#searchBtn').setAttribute('aria-expanded', true);
    doSearch(true);
  }
})();
