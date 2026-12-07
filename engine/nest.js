/* ============================================================================
   engine/nest.js — 판재 네스팅 엔진 (cp-wf.html 에서 분리한 순수 함수 모듈)
   - 발명신고서 구성 A4 (판재 구성과 배치 시뮬레이션) 담당
   - DOM 의존 없음. window.Nest 로 노출. 구매사 화면·관리자 화면이 공통 호출.
   사용:  Nest.simulate(pieces, { mode:'std'|'custom'|'mix', gap, edge, maxL, maxW:{CS,SS}, plates:CATALOG.plates, opt6 })
          pieces: [{ uid, mat, t, base:[[x,y],...] }]
   ========================================================================== */
(function (global) {
  'use strict';
  const r50 = v => Math.ceil(v / 50) * 50;
  const isSS = m => /240|304|316|S31803|\bSS\b/i.test(m || '');
  const clsOf = m => (isSS(m) ? 'SS' : 'CS');

  /* ---------- geometry ---------- */
  function bbox(pts) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 }; }
  function area(pts) { let a = 0; for (let i = 0, n = pts.length; i < n; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n]; a += x1 * y2 - x2 * y1; } return Math.abs(a) / 2; }
  function rotPts(pts, deg) { const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return pts.map(([x, y]) => [x * c - y * s, x * s + y * c]); }
  function normMin(pts) { const b = bbox(pts); return pts.map(([x, y]) => [x - b.x0, y - b.y0]); }
  function rotNorm(base, deg) { return deg ? normMin(rotPts(base, deg)) : base.map(p => [p[0], p[1]]); }
  function translate(pts, dx, dy) { return pts.map(([x, y]) => [x + dx, y + dy]); }
  function ptInPoly(px, py, poly) { let inside = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (((yi > py) != (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside; } return inside; }
  function segSegDist(p1, p2, p3, p4) {
    const d2 = (a, b) => { const dx = a[0] - b[0], dy = a[1] - b[1]; return dx * dx + dy * dy; };
    const ptSeg = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1]; const l2 = dx * dx + dy * dy; if (l2 === 0) return d2(p, a); let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2; t = Math.max(0, Math.min(1, t)); return d2(p, [a[0] + t * dx, a[1] + t * dy]); };
    const ccw = (a, b, c) => (c[1] - a[1]) * (b[0] - a[0]) > (b[1] - a[1]) * (c[0] - a[0]);
    if (ccw(p1, p3, p4) != ccw(p2, p3, p4) && ccw(p1, p2, p3) != ccw(p1, p2, p4)) return 0;
    return Math.sqrt(Math.min(ptSeg(p1, p3, p4), ptSeg(p2, p3, p4), ptSeg(p3, p1, p2), ptSeg(p4, p1, p2)));
  }
  function polyMinGap(A, B) {
    for (const p of A) if (ptInPoly(p[0], p[1], B)) return 0;
    for (const p of B) if (ptInPoly(p[0], p[1], A)) return 0;
    let m = 1e9;
    for (let i = 0; i < A.length; i++) { const a1 = A[i], a2 = A[(i + 1) % A.length]; for (let j = 0; j < B.length; j++) { const d = segSegDist(a1, a2, B[j], B[(j + 1) % B.length]); if (d < m) m = d; if (m === 0) return 0; } }
    return m;
  }
  /* 전개도형 생성 (rect / circle / segment / sector / poly) */
  function genPoly(kind, p) {
    const PI = Math.PI;
    if (kind === 'rect') return [[0, 0], [p.w, 0], [p.w, p.h], [0, p.h]];
    if (kind === 'circle') { const n = 48, r = p.d / 2; return Array.from({ length: n }, (_, i) => [r + r * Math.cos(2 * PI * i / n), r + r * Math.sin(2 * PI * i / n)]); }
    if (kind === 'segment') { const R = p.d / 2; const th = Math.acos(Math.max(-1, Math.min(1, p.off / R))); const n = 40; const [a0, a1] = p.major ? [th, 2 * PI - th] : [-th, th]; return normMin(Array.from({ length: n + 1 }, (_, i) => [R * Math.cos(a0 + (a1 - a0) * i / n), R * Math.sin(a0 + (a1 - a0) * i / n)])); }
    if (kind === 'sector') { const n = 22; const a0 = (90 - p.deg / 2) * PI / 180, a1 = (90 + p.deg / 2) * PI / 180; const pts = []; for (let i = 0; i <= n; i++) pts.push([p.ro * Math.cos(a0 + (a1 - a0) * i / n), p.ro * Math.sin(a0 + (a1 - a0) * i / n)]); if (p.ri > 1) for (let i = 0; i <= n; i++) pts.push([p.ri * Math.cos(a1 - (a1 - a0) * i / n), p.ri * Math.sin(a1 - (a1 - a0) * i / n)]); else pts.push([0, 0]); return normMin(pts); }
    if (kind === 'poly') return p.pts.map(q => [q[0], q[1]]);
    return [[0, 0], [100, 0], [100, 100], [0, 100]];
  }
  function kindLabel(kind, p) {
    if (kind === 'rect') return '직사각형'; if (kind === 'circle') return '원판'; if (kind === 'segment') return p.off <= 0 ? '반원' : (p.major ? '원호편(대)' : '원호편(소)');
    if (kind === 'sector') return p.deg >= 180 ? '반환형' : '부채꼴'; return '폴리곤';
  }
  function thumbSVG(pts, color, w = 64, h = 40) { const b = bbox(pts); const s = Math.min((w - 6) / Math.max(b.w, 1), (h - 6) / Math.max(b.h, 1)); const ox = (w - b.w * s) / 2, oy = (h - b.h * s) / 2; return `<svg class="thumb" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><polygon points="${pts.map(([x, y]) => `${(ox + (x - b.x0) * s).toFixed(1)},${(oy + (b.h - (y - b.y0)) * s).toFixed(1)}`).join(' ')}" fill="${color}" fill-opacity=".85" stroke="#16335C" stroke-width=".8"/></svg>`; }

  /* ---------- 표준 판재 옵션 ---------- */
  function stdOptions(plates, cls, t, opt6) { const c = plates[cls]; for (const r of c.ranges) { if (t >= r.tmin && t <= r.tmax) { let sizes = [...(r.sizes || [])]; if (opt6 && r.optional && t >= (r.optmin || 0)) sizes = sizes.concat(r.optional); return { sizes, coil: r.coil || [], wfix: r.wfix || [], note: r.note }; } } return { sizes: [], coil: [], wfix: [], note: '범위 외' }; }

  /* ---------- BLF / shelf ---------- */
  function blfFind(base, r, others, obb, rotCands, gap, edge) {
    for (const rot of rotCands) { const loc = rotNorm(base, rot); const b = bbox(loc); if (b.w > r.L - 2 * edge + 0.5 || b.h > r.W - 2 * edge + 0.5) continue; const step = Math.max(10, Math.min(gap, 25), Math.min(r.L, r.W) / 120);
      for (let yy = edge; yy + b.h <= r.W - edge + 0.5; yy += step) { for (let xx = edge; xx + b.w <= r.L - edge + 0.5; xx += step) { const cx0 = r.x + xx, cy0 = r.y + yy, cx1 = cx0 + b.w, cy1 = cy0 + b.h; let ok = true, cand = null;
        for (let k = 0; k < others.length; k++) { const ob = obb[k]; if (cx0 > ob.x1 + gap || cx1 < ob.x0 - gap || cy0 > ob.y1 + gap || cy1 < ob.y0 - gap) continue; if (!cand) cand = translate(loc, r.x + xx, r.y + yy); if (polyMinGap(cand, others[k]) < gap - 0.5) { ok = false; break; } }
        if (ok) return { x: xx, y: yy, rot }; } } }
    return null;
  }
  function shelfPack(list, W, maxL, gap, edge) {
    const placed = []; let x = edge, y = edge, shelfH = 0, Lmax = 0; const left = [];
    const items = list.map(it => { const b0 = bbox(it.base); const b9 = bbox(rotNorm(it.base, 90)); return { it, b0, b9, m: Math.min(b0.w, b0.h) }; }).sort((a, b) => b.m - a.m);
    for (const o of items) { let w = o.b0.w, h = o.b0.h, rot = 0; if (w < h) { w = o.b9.w; h = o.b9.h; rot = 90; }
      if (h > W - 2 * edge) { if (o.b0.h <= W - 2 * edge) { w = o.b0.w; h = o.b0.h; rot = 0; } else { left.push(o.it); continue; } }
      let nx = x, ny = y, nsh = shelfH; if (ny + h > W - edge) { nx = x + shelfH + gap; ny = edge; nsh = 0; }
      if (maxL && nx + w + edge > maxL) { left.push(o.it); continue; }
      x = nx; y = ny; shelfH = nsh; placed.push({ uid: o.it.uid, x, y, rot }); y += h + gap; shelfH = Math.max(shelfH, w); Lmax = Math.max(Lmax, x + w); }
    return { placed, L: Lmax + edge, left };
  }
  function simFixed(list, L, W, gap, edge) {
    const plates = []; const placeMap = {}; const over = []; const items = [...list].sort((a, b) => area(b.base) - area(a.base));
    for (const it of items) { let done = false;
      for (let pi = 0; pi < plates.length && !done; pi++) { const pl = plates[pi]; const r = { x: 0, y: 0, L, W }; const f = blfFind(it.base, r, pl.polys, pl.obb, [0, 90], gap, edge); if (f) { const poly = translate(rotNorm(it.base, f.rot), f.x, f.y); pl.polys.push(poly); pl.obb.push(bbox(poly)); placeMap[it.uid] = { pi, x: f.x, y: f.y, rot: f.rot }; done = true; } }
      if (!done) { const r = { x: 0, y: 0, L, W }; const f = blfFind(it.base, r, [], [], [0, 90], gap, edge); if (!f) { over.push(it); continue; } const poly = translate(rotNorm(it.base, f.rot), f.x, f.y); plates.push({ L, W, polys: [poly], obb: [bbox(poly)] }); placeMap[it.uid] = { pi: plates.length - 1, x: f.x, y: f.y, rot: f.rot }; } }
    return { plates: plates.map(p => ({ L, W })), placeMap, over };
  }
  function simShelf(list, W, maxL, gap, edge) {
    let rem = [...list]; const plates = []; const placeMap = {}; let guard = 0;
    while (rem.length && guard++ < 50) { const r = shelfPack(rem, W, maxL, gap, edge); if (!r.placed.length) break; const L = Math.max(r50(r.L), 400); r.placed.forEach(q => placeMap[q.uid] = { pi: plates.length, x: q.x, y: q.y, rot: q.rot }); plates.push({ L, W }); rem = r.left; }
    return { plates, placeMap, over: rem };
  }
  function simCustom1(list, gap, edge, maxL, maxW) { const maxMin = Math.max(...list.map(it => { const b = bbox(it.base); return Math.min(b.w, b.h); })); const cands = [...new Set([Math.max(r50(maxMin + 2 * edge), 400), 1500, 2000, 2438, 3000, maxW])].filter(w => w <= maxW && w >= maxMin + 2 * edge); let best = null; for (const W of cands) { const r = simShelf(list, W, maxL, gap, edge); const A = r.plates.reduce((s, p) => s + p.L * p.W, 0); const sc = r.over.length * 1e12 + A; if (!best || sc < best.sc) best = { ...r, sc }; } return best; }
  function simCustom(list0, gap, edge, maxL, maxW) {
    const tooBig = list0.filter(it => { const b = bbox(it.base); return Math.min(b.w, b.h) + 2 * edge > maxW || Math.max(b.w, b.h) + 2 * edge > maxL; });
    const list = list0.filter(it => !tooBig.includes(it)); if (!list.length) return { plates: [], placeMap: {}, over: tooBig };
    const wrap = r => ({ ...r, over: [...(r.over || []), ...tooBig] });
    const best = simCustom1(list, gap, edge, maxL, maxW); if (!best) return { plates: [], placeMap: {}, over: [...list, ...tooBig] };
    const hs = [...new Set(list.map(it => { const b = bbox(it.base); return Math.min(b.w, b.h); }))].sort((a, b) => b - a); const whole = best.plates.reduce((s, p) => s + p.L * p.W, 0);
    if (whole > 1e6) for (const th of hs.slice(1)) { const big = list.filter(it => { const b = bbox(it.base); return Math.min(b.w, b.h) > th; }), small = list.filter(it => { const b = bbox(it.base); return Math.min(b.w, b.h) <= th; }); if (!big.length || !small.length) continue; const r1 = simCustom1(big, gap, edge, maxL, maxW), r2 = simCustom1(small, gap, edge, maxL, maxW); if (!r1 || !r2) continue; const A = r1.plates.reduce((s, p) => s + p.L * p.W, 0) + r2.plates.reduce((s, p) => s + p.L * p.W, 0); if (A < 0.93 * whole && !r1.over.length && !r2.over.length) { const pm = { ...r1.placeMap }; for (const u in r2.placeMap) pm[u] = { ...r2.placeMap[u], pi: r2.placeMap[u].pi + r1.plates.length }; return wrap({ plates: [...r1.plates, ...r2.plates], placeMap: pm, over: [] }); } }
    return wrap(best);
  }

  /* ---------- 메인: 그룹별 표준/커스텀/혼합 ---------- */
  function simulate(pieces, opt) {
    const gap = opt.gap ?? 15, edge = opt.edge ?? 10, maxL = opt.maxL || 12000, maxWc = opt.maxW || { CS: 3500, SS: 3280 }, plates = opt.plates, mode = opt.mode || 'mix', dens = opt.density || (m => (isSS(m) ? 7.93 : 7.85));
    const g = {}; for (const p of pieces) { (g[p.mat + '|' + p.t] = g[p.mat + '|' + p.t] || []).push(p); }
    const outPlates = [], placeMap = {}, unplaced = [], notes = [], choice = {}; const areaOf = r => r.plates.reduce((s, p) => s + p.L * p.W, 0);
    for (const k in g) { const list = g[k]; const { mat, t } = list[0]; const cls = clsOf(mat); const maxW = maxWc[cls];
      const stdRun = () => { const o = stdOptions(plates, cls, t, opt.opt6); let best = null;
        for (const [W, L] of o.sizes) { const r = simFixed(list, L, W, gap, edge); const sc = r.over.length * 1e12 + areaOf(r); if (!best || sc < best.sc) best = { ...r, sc, kind: 'std', label: `${W}×${L}` }; }
        for (const W of o.coil) { const r = simShelf(list, W, maxL, gap, edge); const sc = r.over.length * 1e12 + areaOf(r); if (!best || sc < best.sc) best = { ...r, sc, kind: 'coil', label: `COIL ${W}폭` }; }
        for (const W of o.wfix) { const r = simShelf(list, W, maxL, gap, edge); const sc = r.over.length * 1e12 + areaOf(r); if (!best || sc < best.sc) best = { ...r, sc, kind: 'wfix', label: `${W}폭 판재(길이주문)` }; }
        const segs = [], nt = []; let rest = list;
        if (best) { segs.push({ r: best, kind: best.kind, label: best.label }); rest = best.over; if (rest.length) nt.push(`${mat} t${t}: ${rest.length}개 조각이 표준 규격(${best.label}) 초과 → 커스텀 보완`); } else nt.push(`${mat} t${t}: 표준 규격 없음(${o.note}) → 커스텀 주문`);
        let over = []; if (rest.length) { const r = simCustom(rest, gap, edge, maxL, maxW); segs.push({ r, kind: 'custom', label: '주문' }); over = r.over; }
        return { segs, notes: nt, over, area: segs.reduce((s, x) => s + areaOf(x.r), 0), n: segs.reduce((s, x) => s + x.r.plates.length, 0) }; };
      const cusRun = () => { const r = simCustom(list, gap, edge, maxL, maxW); return { segs: [{ r, kind: 'custom', label: '주문' }], notes: [], over: r.over, area: areaOf(r), n: r.plates.length }; };
      let pick, how;
      if (mode === 'std') { pick = stdRun(); how = 'std'; } else if (mode === 'custom') { pick = cusRun(); how = 'custom'; }
      else { const a = stdRun(), b = cusRun(); const ua = a.over.length * 1e12 + a.area, ub = b.over.length * 1e12 + b.area; if (ub < ua || (ub === ua && b.n < a.n)) { pick = b; how = 'custom'; } else { pick = a; how = 'std'; } }
      choice[k] = how;
      for (const s of pick.segs) { const base = outPlates.length; s.r.plates.forEach(p => outPlates.push({ L: p.L, W: p.W, t, mat, cls, kind: s.kind, label: s.label, group: k })); for (const u in s.r.placeMap) { placeMap[u] = { ...s.r.placeMap[u], pi: s.r.placeMap[u].pi + base }; } }
      notes.push(...pick.notes); pick.over.forEach(it => unplaced.push(it.uid)); if (pick.over.length) notes.push(`${mat} t${t}: ${pick.over.length}개 조각이 주문 max(${maxW}×${maxL}) 초과`); }
    let plateA = 0, wt = 0, pieceA = 0; for (const p of outPlates) { plateA += p.L * p.W; wt += p.L * p.W * p.t * dens(p.mat) * 1e-6; }
    for (const p of pieces) if (placeMap[p.uid]) pieceA += area(p.base);
    const byGroup = {}; for (const p of outPlates) { const b = byGroup[p.group] = byGroup[p.group] || { n: 0, area: 0, kg: 0, kinds: {}, sizes: {} }; b.n++; b.area += p.L * p.W; b.kg += p.L * p.W * p.t * dens(p.mat) * 1e-6; b.kinds[p.kind] = (b.kinds[p.kind] || 0) + 1; const sz = `${p.W}×${p.L}`; b.sizes[sz] = (b.sizes[sz] || 0) + 1; }
    return { plates: outPlates, placeMap, unplaced, notes, choice, byGroup, stats: { n: outPlates.length, area: plateA, kg: wt, util: plateA ? pieceA / plateA : 0, std: outPlates.filter(p => p.kind === 'std').length, coil: outPlates.filter(p => p.kind === 'coil').length, wfix: outPlates.filter(p => p.kind === 'wfix').length, custom: outPlates.filter(p => p.kind === 'custom').length } };
  }

  /* ---------- 배치 결과 SVG (미니) ---------- */
  function layoutSVG(res, pieces, opts = {}) {
    const W = opts.width || 360, gapPx = 6; const pl = res.plates; if (!pl.length) return '<div class="muted">배치 없음</div>';
    // 긴 변을 가로로 그린다 (폭고정·길이주문 판재는 W > L 이므로 축을 바꿔 표시)
    const dims = pl.map(p => p.W > p.L ? { dx: p.W, dy: p.L, flip: true } : { dx: p.L, dy: p.W, flip: false });
    const maxX = Math.max(...dims.map(d => d.dx)); const totH = dims.reduce((a, d) => a + d.dy, 0); const s = Math.min((W - 8) / maxX, (opts.maxH || 220) / totH * 0.92); let y = 4; const rows = [];
    const byUid = Object.fromEntries(pieces.map(p => [p.uid, p]));
    pl.forEach((p, i) => { const d = dims[i]; const h = d.dy * s; let g = `<rect x="4" y="${y}" width="${d.dx * s}" height="${h}" fill="#F4F7FB" stroke="#C9D8EE"/>`;
      for (const u in res.placeMap) { const m = res.placeMap[u]; if (m.pi !== i) continue; const pc = byUid[u]; if (!pc) continue; const poly = translate(rotNorm(pc.base, m.rot), m.x, m.y); g += `<polygon points="${poly.map(([x, yy]) => d.flip ? `${(4 + yy * s).toFixed(1)},${(y + x * s).toFixed(1)}` : `${(4 + x * s).toFixed(1)},${(y + yy * s).toFixed(1)}`).join(' ')}" fill="${pc.color || '#3D82FF'}" fill-opacity=".75" stroke="#16335C" stroke-width=".6"><title>${pc.name || u}</title></polygon>`; }
      g += `<text x="8" y="${y + 11}" font-size="9" fill="#5C6B82">${i + 1}. ${p.W}×${p.L} ${p.kind}</text>`; rows.push(g); y += h + gapPx; });
    return `<svg viewBox="0 0 ${W} ${y}" width="${W}" style="max-width:100%;height:auto">${rows.join('')}</svg>`;
  }

  global.Nest = { bbox, area, genPoly, kindLabel, thumbSVG, rotNorm, translate, stdOptions, simulate, layoutSVG, clsOf, isSS, r50 };
})(typeof window !== 'undefined' ? window : globalThis);
