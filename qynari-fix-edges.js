// Perbaikan koneksi hilang "The Last Arisan" (segment A23-A31 + A05/A06).
// Tempel SEKALI di konsol DevTools pada tab editor Qynari yang sudah login:
//   https://qynari.com/editor/3a47dd1a-ebae-4783-a488-a15defa081c4
// Skrip ini hanya bicara ke Supabase proyek Qynari dengan sesi login Bos Bao
// sendiri (persis panggilan editor), mengunduh backup JSON dulu, memvalidasi
// seluruh pemetaan SEBELUM PATCH pertama, lalu PATCH satu per satu dan
// berhenti bila ada error/ambiguitas. Token & apikey tidak pernah ditampilkan.
(async () => {
  'use strict';

  const STORY_ID = '3a47dd1a-ebae-4783-a488-a15defa081c4';
  const SUPABASE = 'https://xvhfxcilhvxbjtxtubgo.supabase.co';
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:auto 8px 8px 8px;z-index:999999;background:#111;color:#0f0;font:12px monospace;padding:10px;border-radius:8px;max-height:45vh;overflow:auto;white-space:pre-wrap';
  box.textContent = '[fix-edges] mulai...\n';
  document.body.appendChild(box);
  const log = (...a) => { console.log('[fix-edges]', ...a); box.textContent += a.join(' ') + '\n'; box.scrollTop = box.scrollHeight; };
  const stop = (msg) => { throw new Error(msg); };

  // --- 0. Pastikan kita di tab editor cerita yang benar ---
  if (!location.pathname.includes(STORY_ID)) {
    stop('URL tab ini bukan editor cerita The Last Arisan. Buka tab editornya dulu, lalu tempel ulang.');
  }

  // --- 1. Sesi login dari localStorage (token tidak ditampilkan) ---
  let accessToken = null;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!/^sb-.*-auth-token$/.test(k || '')) continue;
    try {
      const v = JSON.parse(localStorage.getItem(k));
      accessToken =
        v?.access_token ||
        v?.currentSession?.access_token ||
        v?.session?.access_token ||
        null;
    } catch (e) { /* abaikan entri rusak */ }
    if (accessToken) break;
  }
  if (!accessToken) stop('Sesi login Supabase tidak ditemukan di localStorage. Pastikan tab editor sudah login sebagai Bos Bao.');

  // --- 2. Apikey publishable dicari dari bundle JS halaman (tidak di-hardcode) ---
  let apiKey = null;
  const scriptUrls = [...document.querySelectorAll('script[src]')].map((s) => s.src);
  for (const url of scriptUrls) {
    if (apiKey) break;
    try {
      const text = await (await fetch(url)).text();
      const m = text.match(/sb_publishable_[A-Za-z0-9_-]+/);
      if (m) apiKey = m[0];
    } catch (e) { /* lanjut ke bundle berikutnya */ }
  }
  if (!apiKey) stop('Apikey publishable tidak ditemukan di bundle halaman. Muat ulang tab editor lalu coba lagi.');
  log('Sesi + apikey ditemukan (nilai tidak ditampilkan).');

  // --- Helper REST PostgREST ---
  const headers = {
    apikey: apiKey,
    Authorization: 'Bearer ' + accessToken,
    'Content-Type': 'application/json',
  };
  async function getAll(table) {
    const res = await fetch(
      `${SUPABASE}/rest/v1/${table}?story_id=eq.${STORY_ID}&select=*`,
      { headers }
    );
    if (!res.ok) stop(`GET ${table} gagal: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
  async function patchRow(table, id, body) {
    const res = await fetch(`${SUPABASE}/rest/v1/${table}?id=eq.${id}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) stop(`PATCH ${table} ${id} gagal: HTTP ${res.status} ${text.slice(0, 200)}`);
    let rows = [];
    try { rows = JSON.parse(text); } catch (e) { /* biarkan kosong */ }
    return rows[0] || null;
  }

  // --- 3. Ambil data + backup JSON otomatis ---
  const [nodes, intents, conditions, variables] = await Promise.all([
    getAll('nodes'),
    getAll('node_intents'),
    getAll('node_conditions'),
    getAll('story_variables'),
  ]);
  log(`Terambil: ${nodes.length} nodes, ${intents.length} intents, ${conditions.length} conditions, ${variables.length} variables.`);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const blob = new Blob(
    [JSON.stringify({ story_id: STORY_ID, exported_at: new Date().toISOString(), nodes, intents, conditions, variables }, null, 2)],
    { type: 'application/json' }
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `qynari-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  log('Backup JSON diunduh. Jangan hapus file itu sampai graph terverifikasi.');

  // --- 4. Pemetaan node ---
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const codeOf = (n) => {
    const m = String(n?.title || '').match(/\b([A-E]\d{2})\b/);
    return m ? m[1] : null;
  };
  const sceneByCode = new Map();
  for (const n of nodes) {
    const c = codeOf(n);
    if (c && n.node_type !== 'show_options' && n.node_type !== 'mutation') {
      if (sceneByCode.has(c)) stop(`Kode node ${c} dobel di canvas — pemetaan ambigu, STOP sebelum PATCH.`);
      sceneByCode.set(c, n);
    }
  }
  const need = (code) => sceneByCode.get(code) || stop(`Node berkode ${code} tidak ditemukan. STOP.`);
  const intentsOf = (nodeId) =>
    intents.filter((i) => i.node_id === nodeId)
      .sort((x, y) => (x.sort_order ?? 0) - (y.sort_order ?? 0) || String(x.created_at).localeCompare(String(y.created_at)));
  const norm = (s) => String(s || '').toLowerCase();
  const mutationsOf = (n) => (Array.isArray(n?.type_data?.mutations) ? n.type_data.mutations : []);
  // Cocokkan satu mutasi: op 'set' (=), 'add' (+), 'subtract' (-); toleran variasi nama operasi editor.
  const hasMut = (n, key, kind, value) =>
    mutationsOf(n).some((m) => {
      if (m.variable_key !== key) return false;
      const op = norm(m.operation);
      const v = Number(m.value);
      if (kind === 'set') return (op === 'set' || op === 'assign' || op === '=') && v === value;
      if (kind === 'add') return (op === 'add' || op === '+' || op === 'increment') && v === value;
      if (kind === 'subtract') return ((op === 'subtract' || op === '-' || op === 'decrement') && v === value) ||
        ((op === 'add' || op === '+') && v === -value);
      return false;
    });
  const mutationNodes = nodes.filter((n) => n.node_type === 'mutation');
  const byCreated = (x, y) => String(x.created_at).localeCompare(String(y.created_at));

  // Options milik sebuah scene: scene.next_node_id -> node show_options.
  function optionsOfScene(code) {
    const scene = need(code);
    const opt = byId.get(scene.next_node_id);
    if (!opt || opt.node_type !== 'show_options') {
      stop(`Scene ${code} tidak menunjuk node Options (next_node_id kosong/bukan Options). STOP.`);
    }
    return opt;
  }
  function intentByLabel(optNode, needle, ctx) {
    const hits = intentsOf(optNode.id).filter((i) => norm(i.intent_label).includes(needle));
    if (hits.length !== 1) stop(`${ctx}: intent berlabel "${needle}" ditemukan ${hits.length} (harus tepat 1). STOP.`);
    return hits[0];
  }

  // Rencana PATCH dikumpulkan & divalidasi dulu; belum ada yang dikirim.
  const plan = []; // {table, id, field, targetId, desc}
  function planPatch(table, row, field, targetNode, desc) {
    const current = row[field];
    if (current === targetNode.id) { log(`Sudah tersambung, lewati: ${desc}`); return; }
    if (current) {
      stop(`${desc}: kolom ${field} sudah terisi node lain (${byId.get(current)?.title || current}). Tidak menimpa — STOP, periksa manual.`);
    }
    plan.push({ table, id: row.id, field, targetId: targetNode.id, desc });
  }

  // (a) Mutation A27 yang dituju intent Options A27 tapi next kosong -> A28.
  {
    const opt = optionsOfScene('A27');
    const a28 = need('A28');
    let found = 0;
    for (const intent of intentsOf(opt.id)) {
      const mut = byId.get(intent.target_node_id);
      if (mut && mut.node_type === 'mutation' && !mut.next_node_id) {
        planPatch('nodes', mut, 'next_node_id', a28,
          `Mutation A27 (dari intent "${intent.intent_label}") -> A28`);
        found++;
      }
    }
    if (!found) log('Mutation A27: tidak ada yang next-nya kosong (mungkin sudah diperbaiki).');
  }

  // (b) Intent Options A28: Rahman/Split/Draw -> Mutation pot1=3/4/5.
  {
    const opt = optionsOfScene('A28');
    const cases = [
      ['rahman', 3, 'Rahman'],
      ['split', 4, 'Split'],
      ['draw', 5, 'Draw'],
    ];
    for (const [needle, pot, label] of cases) {
      const intent = intentByLabel(opt, needle, 'Options A28');
      const cands = mutationNodes.filter((n) => hasMut(n, 'pot1', 'set', pot));
      if (cands.length !== 1) stop(`Mutation pot1=${pot} ditemukan ${cands.length} (harus tepat 1). STOP.`);
      planPatch('node_intents', intent, 'target_node_id', cands[0],
        `Intent A28 "${label}" -> Mutation pot1=${pot}`);
    }
    // (c) Mutation pot1=1 -> A29, pot1=2 -> A30.
    for (const [pot, code] of [[1, 'A29'], [2, 'A30']]) {
      const cands = mutationNodes.filter((n) => hasMut(n, 'pot1', 'set', pot));
      if (cands.length !== 1) stop(`Mutation pot1=${pot} ditemukan ${cands.length} (harus tepat 1). STOP.`);
      planPatch('nodes', cands[0], 'next_node_id', need(code),
        `Mutation pot1=${pot} -> ${code}`);
    }
  }

  // (d) Options Cover milik A29/A30/A31 + baris Cover -> Mutation-nya.
  // Label Cover tiap scene beda pasangan, jadi set labelnya unik:
  //   A29: Cover Dimas + Cover Pak Rahman + Cover no one
  //   A30: Cover Bu Lastri + Cover Pak Rahman + Cover no one
  //   A31: Cover Bu Lastri + Cover Dimas + Cover no one
  const coverSpec = {
    A29: ['dimas', 'rahman'],
    A30: ['lastri', 'rahman'],
    A31: ['lastri', 'dimas'],
  };
  const claimedTargets = new Set(intents.map((i) => i.target_node_id).filter(Boolean));
  const coverOptions = {};
  for (const code of ['A29', 'A30', 'A31']) {
    const scene = need(code);
    let opt = byId.get(scene.next_node_id);
    if (opt && opt.node_type === 'show_options') {
      coverOptions[code] = opt;
    } else if (!scene.next_node_id) {
      // Cari Options yang belum dituju node mana pun + set label Cover persis milik scene ini.
      const targeted = new Set(nodes.map((n) => n.next_node_id).filter(Boolean));
      const want = coverSpec[code];
      const cands = nodes.filter((n) => {
        if (n.node_type !== 'show_options' || targeted.has(n.id)) return false;
        const labels = intentsOf(n.id).map((i) => norm(i.intent_label));
        return labels.length === 3 &&
          want.every((w) => labels.some((l) => l.includes('cover') && l.includes(w))) &&
          labels.some((l) => l.includes('cover no one'));
      }).sort(byCreated);
      log(`Pemetaan Options ${code}: ${cands.length} kandidat belum tertuju dengan set label Cover ${want.join('+')}.`);
      if (cands.length !== 1) {
        stop(`Options Cover ${code} ambigu (${cands.length} kandidat). STOP sebelum PATCH — laporkan log ini.`);
      }
      coverOptions[code] = cands[0];
      planPatch('nodes', scene, 'next_node_id', cands[0], `${code}.next -> Options Cover ${code}`);
    } else {
      stop(`${code}.next menunjuk node bukan Options. STOP.`);
    }
    // Verifikasi set label Options terpilih memang milik scene ini.
    const labels = intentsOf(coverOptions[code].id).map((i) => norm(i.intent_label));
    const want = coverSpec[code];
    const ok = labels.length === 3 &&
      want.every((w) => labels.some((l) => l.includes('cover') && l.includes(w))) &&
      labels.some((l) => l.includes('cover no one'));
    if (!ok) stop(`Options yang terpetakan ke ${code} labelnya tidak cocok: ${JSON.stringify(labels)}. STOP.`);
    log(`Options ${code} terpetakan: [${intentsOf(coverOptions[code].id).map((i) => i.intent_label).join(' | ')}]`);
  }

  // Baris Cover -> Mutation. Mutation helped=2 & trust-3 ada kembarannya antar
  // scene (fungsinya identik), jadi ambil kandidat yang belum dituju intent
  // mana pun, urut created_at, mengikuti urutan A29 -> A30 -> A31.
  const helpedKey = { lastri: 'lastri_helped', dimas: 'dimas_helped', rahman: 'rahman_helped' };
  function claimMutation(pred, desc) {
    const cands = mutationNodes.filter((n) => !claimedTargets.has(n.id) && pred(n)).sort(byCreated);
    if (!cands.length) stop(`${desc}: tidak ada Mutation kandidat yang belum tertuju. STOP.`);
    claimedTargets.add(cands[0].id);
    return cands[0];
  }
  for (const code of ['A29', 'A30', 'A31']) {
    for (const intent of intentsOf(coverOptions[code].id)) {
      const label = norm(intent.intent_label);
      if (intent.target_node_id) { log(`Sudah tersambung, lewati: Cover ${code} "${intent.intent_label}"`); continue; }
      let mut, desc;
      if (label.includes('cover no one')) {
        // Mutation persis satu baris trust-3 (tanpa mutasi lain).
        mut = claimMutation(
          (n) => mutationsOf(n).length === 1 && hasMut(n, 'trust', 'subtract', 3),
          `Cover ${code} no one`);
        desc = `Cover ${code} "Cover no one" -> Mutation trust-3`;
      } else {
        const who = Object.keys(helpedKey).find((w) => label.includes(w));
        if (!who) stop(`Label Cover ${code} tidak dikenali: "${intent.intent_label}". STOP.`);
        mut = claimMutation(
          (n) => hasMut(n, 'cash', 'subtract', 12) &&
                 hasMut(n, 'rent_at_risk', 'set', 1) &&
                 hasMut(n, helpedKey[who], 'set', 2) &&
                 hasMut(n, 'trust', 'add', 3),
          `Cover ${code} ${who}`);
        desc = `Cover ${code} "${intent.intent_label}" -> Mutation cash-12/rent_at_risk/${helpedKey[who]}=2/trust+3`;
      }
      planPatch('node_intents', intent, 'target_node_id', mut, desc);
    }
  }

  // (e) Intent Judge Options A06 -> Mutation trust-4 yang next-nya A08.
  {
    const opt = optionsOfScene('A06');
    const intent = intentByLabel(opt, 'judge', 'Options A06');
    const a08 = need('A08');
    const cands = mutationNodes.filter(
      (n) => mutationsOf(n).length === 1 && hasMut(n, 'trust', 'subtract', 4) && n.next_node_id === a08.id
    );
    if (cands.length !== 1) stop(`Mutation trust-4 -> A08 ditemukan ${cands.length} (harus tepat 1). STOP.`);
    planPatch('node_intents', intent, 'target_node_id', cands[0],
      'Intent Judge A06 -> Mutation trust-4 (next A08)');
  }

  // (f) Condition Branch A05 listened_last=2 -> A17.
  {
    const a05 = need('A05');
    const rows = conditions.filter((c) => c.node_id === a05.id);
    const hits = rows.filter((c) => {
      const s = JSON.stringify(c.clauses || '');
      return s.includes('listened_last') && /(^|[^0-9])2([^0-9]|$)/.test(s);
    });
    if (hits.length !== 1) stop(`Baris Branch A05 listened_last=2 ditemukan ${hits.length} (harus tepat 1). STOP.`);
    planPatch('node_conditions', hits[0], 'target_node_id', need('A17'),
      'Branch A05 listened_last=2 -> A17');
  }

  // --- 5. Hitung edge, tampilkan rencana, lalu PATCH satu per satu ---
  const countEdges = (ns, is, cs) =>
    ns.filter((n) => n.next_node_id).length +
    is.filter((i) => i.target_node_id).length +
    cs.filter((c) => c.target_node_id).length;
  const before = countEdges(nodes, intents, conditions);
  log(`Edge sebelum: ${before}. Rencana PATCH: ${plan.length} koneksi.`);
  plan.forEach((p, i) => log(`  ${i + 1}. ${p.desc}`));
  if (!plan.length) { log('Tidak ada yang perlu di-PATCH. Selesai — reload halaman editor.'); return; }

  let done = 0;
  for (const p of plan) {
    const row = await patchRow(p.table, p.id, { [p.field]: p.targetId });
    if (row && row[p.field] !== p.targetId) {
      stop(`PATCH terverifikasi gagal untuk: ${p.desc} (respons tidak cocok). Berhenti di ${done}/${plan.length}.`);
    }
    done++;
    log(`OK ${done}/${plan.length}: ${p.desc}`);
  }

  // --- 6. Verifikasi ulang dari server ---
  const [n2, i2, c2] = await Promise.all([getAll('nodes'), getAll('node_intents'), getAll('node_conditions')]);
  const after = countEdges(n2, i2, c2);
  log(`SELESAI. Edge sebelum ${before} -> sesudah ${after} (naik ${after - before}, rencana ${plan.length}).`);
  log('Sekarang RELOAD halaman editor (F5) dan periksa kanvas segment A23-A31.');
})().catch((e) => { console.error('[fix-edges] BERHENTI:', e.message); const b = document.querySelector('div[style*="z-index: 999999"]'); if (b) b.textContent += '[fix-edges] BERHENTI: ' + e.message + '\n'; alert('[fix-edges] BERHENTI: ' + e.message); });
