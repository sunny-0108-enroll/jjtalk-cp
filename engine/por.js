/* ============================================================================
   engine/por.js — 구매요청 단계 판재 소요량 자동 산정 (발명신고서 구성 A1~A5, C1·C2)
   - A1 도면 인식·전개 형상 : CATALOG(사전 추출 결과)에서 조각 생성
   - A2 절단 방식·재질·두께(·지정 제조사) 그룹핑, 절단 방식별 여유
   - A3 신뢰등급(A/B/C)과 선택적 확인 : C 치수를 ±범위로 흔들어 장수 변화 → 범위 표시
   - A4 판재 구성(표준/커스텀/혼합) 비교 → 구매요청 라인 생성
   - C1 코일 공급 범위 그룹 → 스트립 수요(폭·길이·수량) 변환
   ========================================================================== */
(function (global) {
  'use strict';
  const N = () => global.Nest, C = () => global.Coil;
  const CUT = { laser: { label: '레이저', gap: 8 }, waterjet: { label: '워터젯', gap: 10 }, plasma: { label: '플라즈마', gap: 15 }, gas: { label: '가스', gap: 20 } };
  const PAL = ['#1B5FE0', '#3D82FF', '#0E9F6E', '#D9A400', '#8A6FD0', '#E07A2F', '#2F4A6B', '#C2607A'];
  const matColor = (() => { const m = {}; return k => (m[k] = m[k] || PAL[Object.keys(m).length % PAL.length]); })();

  function defaultCut(mat, t) { const ss = N().isSS(mat); if (ss) return t <= 6 ? 'laser' : 'plasma'; return t >= 14 ? 'gas' : 'plasma'; }
  function coilEligible(mat, t) { return N().isSS(mat) ? t >= 3 && t <= 8.99 : t >= 1.6 && t <= 6; }
  function levelOf(d) { return /DXF 변환 성공/.test(d.status || '') ? 3 : /PDF|이미지|실패/.test(d.status || '') ? 2 : 2; }

  /* A1. 조각 생성 */
  function buildPieces(drawings, ids) {
    const out = []; let n = 0;
    for (const d of drawings) { if (ids && !ids.includes(d.id)) continue; const lvl = levelOf(d);
      for (const it of d.items) it.parts.forEach((pt, pi) => { const base = N().genPoly(pt.kind, pt.p); for (let q = 0; q < pt.qty; q++) { n++; out.push({ uid: 'p' + n, id: (it.name.replace(/[^A-Z0-9]/gi, '').slice(0, 5) || 'P') + '-' + String(n).padStart(2, '0'), name: it.name + (pt.label ? ' · ' + pt.label : ''), item: it.name, bom: it.bom, dwg: d.id, sheet: d.sheet, project: d.project, mat: it.mat, t: it.t, cls: N().clsOf(it.mat), kind: pt.kind, p: pt.p, base, conf: it.conf || 'B', src: it.src || '', note: it.note || '', level: lvl, color: matColor(it.mat), area: N().area(base) }); } }); }
    return out;
  }

  /* A2. 그룹핑 */
  // settings: { cut:{ [mat|t]: 'plasma' }, maker:{ [mat|t]: 'POSCO' }, edge:10 }
  function group(pieces, settings = {}) {
    const g = {};
    for (const p of pieces) { const base = p.mat + '|' + p.t; const cut = (settings.cut || {})[base] || defaultCut(p.mat, p.t); const maker = (settings.maker || {})[base] || ''; const key = [cut, p.mat, p.t, maker].join('|');
      const o = g[key] = g[key] || { key, base, cut, cutLabel: CUT[cut].label, gap: CUT[cut].gap, mat: p.mat, t: p.t, cls: p.cls, maker, pieces: [], area: 0, kg: 0, conf: { A: 0, B: 0, C: 0 }, coil: coilEligible(p.mat, p.t), route: (settings.route || {})[base] || (coilEligible(p.mat, p.t) ? 'both' : 'plate'), level: 3 };
      o.pieces.push(p); o.area += p.area; o.kg += p.area * p.t * (C() ? C().DENS(p.mat) : 7.85) * 1e-6; o.conf[p.conf] = (o.conf[p.conf] || 0) + 1; o.level = Math.min(o.level, p.level); }
    return Object.values(g).sort((a, b) => a.cls.localeCompare(b.cls) || a.mat.localeCompare(b.mat) || b.t - a.t);
  }

  /* A4. 그룹별 시뮬레이션 (표준/커스텀/혼합) */
  function simulateGroup(grp, opt) {
    const base = { plates: opt.plates, gap: grp.gap, edge: opt.edge ?? 10, maxL: opt.maxL || 12000, maxW: opt.maxW, opt6: opt.opt6 };
    const r = {}; for (const mode of ['std', 'custom', 'mix']) r[mode] = N().simulate(grp.pieces, { ...base, mode });
    const pick = opt.prefer && r[opt.prefer] ? opt.prefer : 'mix';
    return { std: r.std, custom: r.custom, mix: r.mix, pick, best: r[pick] };
  }

  /* A3. C등급 민감도 → 수량 범위 */
  function sensitivity(grp, opt, pct = 0.1) {
    const cs = grp.pieces.filter(p => p.conf === 'C'); if (!cs.length) return { range: null, affects: [] };
    const scale = (pieces, k) => pieces.map(p => p.conf === 'C' ? { ...p, base: p.base.map(([x, y]) => [x * k, y * k]) } : p);
    const mode = opt.prefer || 'mix'; const o = { plates: opt.plates, gap: grp.gap, edge: opt.edge ?? 10, maxL: opt.maxL || 12000, maxW: opt.maxW, mode };
    const lo = N().simulate(scale(grp.pieces, 1 - pct), o).stats, mid = N().simulate(grp.pieces, o).stats, hi = N().simulate(scale(grp.pieces, 1 + pct), o).stats;
    const min = Math.min(lo.n, mid.n, hi.n), max = Math.max(lo.n, mid.n, hi.n);
    const kgMin = Math.min(lo.kg, mid.kg, hi.kg), kgMax = Math.max(lo.kg, mid.kg, hi.kg); const kgVar = kgMax - kgMin > 0.03 * Math.max(1, mid.kg);
    const items = [...new Set(cs.map(p => p.item))];
    return { range: min !== max ? [min, max] : null, kgRange: kgVar ? [Math.round(kgMin), Math.round(kgMax)] : null, affects: (min !== max || kgVar) ? items : [], tested: pct, cItems: items, hold: min !== max };
  }

  /* A4. 구매요청 라인 생성 */
  function lines(groups, sims, sens, opt = {}) {
    const out = []; let n = 0;
    for (const g of groups) { const s = sims[g.key], z = sens[g.key] || {}; const res = s.best; const sizes = {}; for (const p of res.plates) { const k = `${p.W}×${p.L}|${p.kind}`; sizes[k] = sizes[k] || { W: p.W, L: p.L, kind: p.kind, n: 0, kg: 0 }; sizes[k].n++; sizes[k].kg += p.L * p.W * p.t * (C() ? C().DENS(p.mat) : 7.85) * 1e-6; }
      const confRank = g.conf.C ? 'C' : g.conf.B ? 'B' : 'A';
      if (g.route !== 'coil') for (const sz of Object.values(sizes)) { n++; out.push({ id: 'PL-' + String(n).padStart(2, '0'), type: 'PLATE', group: g.key, mat: g.mat, t: g.t, cut: g.cutLabel, size: `${sz.W} × ${sz.L}`, W: sz.W, L: sz.L, kind: sz.kind, qty: sz.n, qtyRange: z.range && Object.keys(sizes).length === 1 ? z.range : null, kgRange: z.kgRange && Object.keys(sizes).length === 1 ? z.kgRange : null, kg: Math.round(sz.kg), maker: g.maker || '-', level: g.level, conf: confRank, basis: [...new Set(g.pieces.map(p => p.item))], hold: !!(z.range), pieces: g.pieces.length, util: res.stats.util }); }
      if (g.route !== 'plate' && g.coil) { const strips = C().stripsFromPieces(g.pieces, { maker: g.maker || null }); for (const st of strips) { n++; out.push({ id: 'CL-' + String(n).padStart(2, '0'), type: 'COIL', group: g.key, mat: g.mat, t: g.t, cut: g.cutLabel, size: `${st.w} × ${st.len}`, w: st.w, len: st.len, qty: st.qty, qtyRange: null, kg: Math.round(C().kgOf(st.w, st.len, g.t, g.mat) * st.qty), maker: g.maker || '-', level: g.level, conf: st.grade, basis: [...new Set(g.pieces.filter(p => st.pieces.includes(p.uid)).map(p => p.item))], hold: false, pieces: st.qty, note: st.note, strip: st }); } }
    }
    return out;
  }

  /* C2. 판재 vs 코일 실질 비용 비교 (견적 결과를 받아 라인별 집계) */
  function compare(linesArr, plateQuotes, coilQuotes) {
    // plateQuotes: {supplier, unitKg:{'mat|t':원}, freight, leadDays}  coilQuotes: [{center, quote:Coil.quote 결과, orders}]
    const byGroup = {};
    for (const l of linesArr) { const g = byGroup[l.group] = byGroup[l.group] || { group: l.group, mat: l.mat, t: l.t, plate: [], coil: [] }; (l.type === 'PLATE' ? g.plate : g.coil).push(l); }
    const rows = [];
    for (const g of Object.values(byGroup)) { const plateKg = g.plate.reduce((s, l) => s + l.kg, 0); const plateOpts = (plateQuotes || []).map(q => { const u = q.unitKg[g.mat + '|' + g.t] || q.unitKg[g.mat] || (N().isSS(g.mat) ? 5500 : 1300); const fr = Math.min(q.freight || 150000, Math.max(30000, plateKg * (q.freightPerKg || 50))); return { name: q.supplier, amount: Math.round(plateKg * u + fr), lead: q.leadDays, kind: 'plate', kg: plateKg, unit: u, freight: fr }; });
      const coilOpts = (coilQuotes || []).filter(c => c.group === g.group).map(c => ({ name: c.center, amount: c.quote.total, lead: c.quote.leadDays, kind: 'coil', kg: c.res.stats.demandKg, unit: c.quote.perKg, loss: c.res.stats.lossRate, remnant: c.res.stats.remnantUsed, shortage: c.res.shortages.length }));
      const all = [...plateOpts, ...coilOpts].filter(o => o.amount > 0).sort((a, b) => a.amount - b.amount);
      rows.push({ ...g, plateKg, options: all, best: all[0] || null, saving: all.length > 1 ? all[all.length - 1].amount - all[0].amount : 0 }); }
    return rows;
  }

  global.Por = { CUT, defaultCut, coilEligible, buildPieces, group, simulateGroup, sensitivity, lines, compare, matColor };
})(typeof window !== 'undefined' ? window : globalThis);
