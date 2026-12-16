/* ============================================================================
   engine/coil.js — 코일센터 재고 기반 폭·길이 조합 엔진 (발명신고서 구성 B3·B4·B5, C3)
   - 코일센터 앱과 자재톡 플랫폼이 같은 엔진을 호출한다 (C3: 엔진 API 분리 구조)
   - 계산 방식: 우선순위 배정 + 탐욕 폭 조합 (휴리스틱). 정수계획법으로 교체 가능.
   API
     Coil.normalize(rawOrder)                     B1 비정형 → 표준 주문 데이터
     Coil.combine(orders, inventory, equip, opt)  B3 재고 기반 폭·길이 조합
     Coil.quote(combineResult, policy)            B4 추정 견적
     Coil.reserve(inventory, combineResult, meta) B4 임시 예약
     Coil.plan(state)                             B5 적정 발주 계획
     Coil.stripsFromPieces(pieces, opt)           C1 구성 A 조각 → 스트립 수요
   ========================================================================== */
(function (global) {
  'use strict';
  const DENS = m => (/304|316|S31803|240/i.test(m || '') ? 7.93 : 7.85);
  const r10 = v => Math.ceil(v / 10) * 10;
  const kgOf = (w, len, t, mat) => w * len * t * DENS(mat) * 1e-6; // mm,mm,mm → kg

  /* ---------- B1. 주문 표준화 ---------- */
  // raw: {channel, text?, fields?} → {mat,t,w,len,qty,due,maker,proc,grade,missing[]}
  function normalize(raw) {
    const f = Object.assign({}, raw.fields || {});
    if (raw.text && !f.w) { // 아주 단순한 텍스트 파서 (데모): "SUS304 2.0T 1219 x 2438 50매 납기 12/20"
      const t = raw.text.replace(/,/g, ' ');
      let mat = (t.match(/(SUS\s?\d{3}L?|A240-\w+|SA240-\w+|SS400|SPCC|SPHC|A36|A283-C|S31803|STS\s?\d{3}L?)/i) || [])[1];
      if (!mat) { const m3 = t.match(/\b(304L?|316L?|430)\b/i); if (m3) mat = 'SUS' + m3[1].toUpperCase(); }
      const th = (t.match(/(\d+(?:\.\d+)?)\s*(?:T|t|mm)\b/) || [])[1];
      const wl = t.match(/(\d{3,4})\s*[x×X\*]\s*(\d{3,5})/);
      const wk = (t.match(/폭\s*(\d{2,4})/) || [])[1], lk = (t.match(/길이\s*(\d{3,5})/) || [])[1];
      const slit = /슬리팅|슬릿/.test(t);
      const qty = (t.match(/(\d+)\s*(?:매|장|EA|ea|pcs)/) || [])[1];
      const kg = (t.match(/(\d+(?:\.\d+)?)\s*(?:톤|ton|t)\b(?!\s*\d)/i) || [])[1];
      const due = (t.match(/납기\s*(\d{1,2}\/\d{1,2})/) || [])[1];
      const maker = (t.match(/(POSCO|포스코|현대제철|동국|세아|OUTOKUMPU|아웃토쿰푸)/i) || [])[1];
      Object.assign(f, { mat: f.mat || mat, t: f.t || (th ? +th : undefined), w: f.w || (wl ? +wl[1] : (wk ? +wk : undefined)), len: f.len || (wl ? +wl[2] : (lk ? +lk : undefined)), qty: f.qty || (qty ? +qty : undefined), due: f.due || due, maker: f.maker || maker });
      if (slit && !f.len && kg && f.w && f.t) { f.proc = '슬리팅'; f.len = Math.round(+kg * 1000 / kgOf(f.w, 1, f.t, f.mat)); f.qty = 1; f.note = `슬리팅 ${kg}톤 → 총 길이 ${(f.len / 1000).toFixed(0)}m`; }
      else if (!f.qty && kg && f.w && f.len && f.t) f.qty = Math.round(+kg * 1000 / kgOf(f.w, f.len, f.t, f.mat));
    }
    if (f.mat) f.mat = String(f.mat).toUpperCase().replace(/^(SUS|STS)\s?/, 'SUS');
    const missing = ['mat', 't', 'w', 'len', 'qty'].filter(k => f[k] == null || f[k] === '');
    const qmin = f.qtyRange ? f.qtyRange[0] : f.qty, qmax = f.qtyRange ? f.qtyRange[1] : f.qty;
    return { id: raw.id, channel: raw.channel || 'manual', buyer: raw.buyer || f.buyer || '', mat: f.mat, t: f.t, w: f.w, len: f.len, qty: qmin, qtyMax: qmax, due: f.due, maker: f.maker || null, proc: f.proc || (f.len ? '정척' : '슬리팅'), procType: f.procType || ((f.proc || (f.len ? '정척' : '슬리팅')) === '슬리팅' ? 'SKELP' : 'SHEET'), split: f.split || 1, pack: f.pack || 'STEEL BAND', storageDays: f.storageDays || 0, orient: f.orient || null, grade: f.grade || raw.grade || 'H', note: f.note || raw.note || '', origin: raw.origin || null, missing, question: missing.length ? `주문 ${raw.id}: ${missing.map(k => ({ mat: '재질', t: '두께', w: '폭', len: '길이', qty: '수량' })[k]).join('·')} 확인 부탁드립니다.` : null, raw };
  }

  /* ---------- C1. 구성 A 조각 → 스트립 수요 ---------- */
  function stripsFromPieces(pieces, opt = {}) {
    // 코일 경로: 전개 조각의 포락 치수를 (폭=짧은 변, 길이=긴 변) 으로 환산. 10mm 올림.
    const out = {}; for (const p of pieces) { const b = global.Nest ? global.Nest.bbox(p.base) : null; if (!b) continue; const w = r10(Math.min(b.w, b.h) + (opt.wAllow || 0)), len = r10(Math.max(b.w, b.h) + (opt.lAllow || 0)); const k = [p.mat, p.t, w, len].join('|'); const o = out[k] = out[k] || { mat: p.mat, t: p.t, w, len, qty: 0, pieces: [], grade: 'A', nonRect: 0 }; o.qty++; o.pieces.push(p.uid); if (p.conf && p.conf > o.grade) o.grade = p.conf; if (p.kind && p.kind !== 'rect') o.nonRect++; }
    return Object.values(out).map((o, i) => ({ id: 'C1-' + String(i + 1).padStart(2, '0'), channel: 'drawing', ...o, qtyMax: o.qty, proc: '정척', due: opt.due || null, maker: opt.maker || null, note: o.nonRect ? `비사각 ${o.nonRect}개 포락 환산` : '' }));
  }

  /* ---------- B3. 재고 기반 폭·길이 조합 ---------- */
  // orders: 표준 주문 (같은 mat/t 끼리 자동 그룹). inventory: [{id,mat,t,width,kg,kind:'master'|'remnant',maker,heat,defects:[[from,to]],reserved,age}]
  // equip: {minSlit, knives, edgeTrim, speed(m/min)}
  // opt: {useMax, orient:'W'|'H'|'auto', minRemnant, inboundDays}
  //   orient W = 폭 기준: 주문 폭(w)을 코일 폭에 나란히 슬리팅, 길이(len)로 정척
  //   orient H = 길이 기준: 주문 길이(len)를 코일 폭 방향으로 놓고 슬리팅, 폭(w)으로 정척 (회전 절단)
  //   orient auto = 재고 코일마다 두 기준을 모두 시도해 사용률이 높은 쪽을 고른다 (주문별 o.orient 로 강제 가능)
  function stripOptions(it, avail, coilWidth, orient, trim) {
    const o = it.o, out = []; const force = o.orient || (o.proc === '슬리팅' ? 'W' : null); const want = force || orient;
    const full = v => Math.abs(v - coilWidth) <= 2 * trim; // 풀폭 주문은 트림 없이
    const skelp = it.unit === 'len'; // SKELP(슬리팅) 주문: 길이 방향 정척 없음, 폭 스트립을 총 길이만큼
    if ((want === 'W' || want === 'auto' || skelp) && (o.w <= avail || full(o.w))) out.push({ it, sw: o.w, cut: skelp ? 0 : o.len, ori: 'W', full: full(o.w), skelp });
    if (!skelp && (want === 'H' || want === 'auto') && o.len !== o.w && (o.len <= avail || full(o.len))) out.push({ it, sw: o.len, cut: o.w, ori: 'H', full: full(o.len), skelp: false });
    return out;
  }
  function combine(orders, inventory, equip, opt = {}) {
    equip = Object.assign({ minSlit: 50, knives: 12, edgeTrim: 10, speed: 60 }, equip || {}); const mode = opt.orient || 'auto'; const mix = mode === 'mix';
    const orient = mix ? 'auto' : mode; const minRem = opt.minRemnant || 150;
    const multi = opt.multi ?? mix;      // 복합: 한 코일을 길이 방향으로 여러 패턴 구간으로 나눠 사용 (잔여 길이 재투입)
    const mixTypes = opt.mixTypes ?? mix; // 복합: 한 패턴 안에 SHEET(정척)와 SKELP(슬리팅) 스트립 혼합 허용
    const groups = {}; for (const o of orders) { if (o.missing && o.missing.length) continue; (groups[o.mat + '|' + o.t] = groups[o.mat + '|' + o.t] || []).push(o); }
    const patterns = [], used = {}, shortages = [], newRemnants = [], scrapKg = { v: 0 }; let widthLossKg = 0, usedKg = 0, demandKg = 0, cuts = 0; const oriCount = { W: 0, H: 0 };
    for (const key in groups) {
      const [mat, t] = key.split('|'); const tt = +t; const gos = groups[key];
      // 수요: 주문별 남은 매수(정척) / 슬리팅 주문은 len = 총 길이, qty 1
      const items = gos.map(o => { const q = opt.useMax ? (o.qtyMax || o.qty) : o.qty; demandKg += kgOf(o.w, o.len, tt, mat) * q; const skelp = o.procType === 'SKELP' || o.proc === '슬리팅'; return skelp ? { o, rem: o.len * q, unit: 'len', kgPer: kgOf(o.w, 1, tt, mat) } : { o, rem: q, unit: 'pcs', kgPer: kgOf(o.w, o.len, tt, mat) }; });
      let coils = inventory.filter(c => c.mat === mat && +c.t === tt && !c.reserved && c.kg > 0);
      const needMaker = gos.find(o => o.maker); if (needMaker) coils = coils.filter(c => c.maker === needMaker.maker);
      coils.sort((a, b) => (a.kind === 'remnant' ? 0 : 1) - (b.kind === 'remnant' ? 0 : 1) || (b.age || 0) - (a.age || 0) || a.width - b.width);
      let guard = 0;
      while (guard++ < 200 && items.some(it => it.rem > 0)) {
        let best = null;
        for (const c of coils) { if (used[c.id]) continue; const avail = c.width - 2 * equip.edgeTrim; const lenAvail = c.kg / (DENS(mat) * tt * c.width * 1e-6); // mm
          const opts = []; for (const it of items) if (it.rem > 0) opts.push(...stripOptions(it, avail, c.width, orient, equip.edgeTrim));
          if (!opts.length) continue;
          // 1차 스트립 후보마다 패턴을 만들고 점수가 가장 높은 패턴 선택 (재고 코일 기준 조합)
          for (const p1 of opts) {
            const strips = []; let remW = p1.full ? 0 : avail; const maxK = equip.knives - 1;
            const t1 = p1.full ? 1 : Math.max(1, Math.min(Math.floor(avail / p1.sw), maxK, p1.skelp ? maxK : p1.it.rem)); // SKELP: 폭을 최대한 채우고 런 길이로 수량 맞춤
            const run = p1.skelp ? Math.max(100, Math.min(lenAvail, Math.ceil(p1.it.rem / t1))) : Math.max(100, Math.min(lenAvail, Math.ceil(p1.it.rem / t1) * p1.cut));
            if (!p1.skelp && run < p1.cut) continue; // 코일 길이가 한 장 길이도 안 됨
            strips.push({ ...p1, times: t1 }); remW -= p1.full ? 0 : t1 * p1.sw; let k = t1;
            const others = opts.filter(x => x !== p1 && x.it !== p1.it && !x.full && (x.skelp || x.cut <= run) && (mixTypes || !!x.skelp === !!p1.skelp)).sort((a, b) => b.it.rem * b.it.kgPer - a.it.rem * a.it.kgPer);
            const taken = new Set([p1.it]);
            for (const x of others) { if (taken.has(x.it) || k >= maxK) continue; const perStrip = x.skelp ? run : Math.floor(run / x.cut); if (perStrip < 1) continue; const times = Math.min(Math.floor(remW / x.sw), maxK - k, Math.max(1, Math.ceil(x.it.rem / perStrip))); if (times < 1) continue; strips.push({ ...x, times }); remW -= times * x.sw; k += times; taken.add(x.it); }
            const usedW = c.width - (p1.full ? 0 : 2 * equip.edgeTrim) - remW; const lossW = c.width - usedW; const useRatio = usedW / c.width;
            // 생산 매수·과생산
            let served = 0, overArea = 0; for (const st of strips) { const pcs = st.skelp ? st.times * run : st.times * Math.floor(run / st.cut); const take = Math.min(pcs, st.it.rem); served += take * st.it.kgPer; overArea += (pcs - take) * st.sw * (st.skelp ? 1 : st.cut); }
            const score = useRatio * 100 + (c.kind === 'remnant' ? 25 + Math.min(10, (c.age || 0) / 30) : 0) + Math.min(served / 300, 12) - (remW >= equip.minSlit && remW < minRem ? 15 : 0) - (overArea > 0 ? Math.min(10, overArea * tt * DENS(mat) * 1e-6 / 50) : 0);
            if (!best || score > best.score) best = { c, strips, run, lossW, remW, score, lenAvail, overArea, useRatio };
          }
        }
        if (!best) break;
        const { c, strips, run, lossW, remW, lenAvail, overArea } = best; used[c.id] = true;
        for (const st of strips) { const pcs = st.skelp ? st.times * run : st.times * Math.floor(run / st.cut); st.pieces = Math.min(pcs, st.it.rem); st.over = pcs - st.pieces; st.it.rem -= st.pieces; oriCount[st.ori] += st.times; }
        const runKg = kgOf(c.width, run, tt, mat); const lossKg = kgOf(lossW, run, tt, mat); const leftLen = lenAvail - run;
        usedKg += runKg - lossKg; widthLossKg += lossKg; cuts += strips.reduce((s, st) => s + st.times, 0) + 1;
        const remn = []; if (leftLen > 500) { const rk = kgOf(c.width, leftLen, tt, mat); remn.push({ fromCoil: c.id, mat, t: tt, width: c.width, kg: rk, kind: 'remnant', note: '길이 잔여' });
          if (multi) coils.push({ ...c, id: (c.parent || c.id) + '·' + ((c.seg || 1) + 1) + '구간', kg: rk, kind: c.kind === 'remnant' ? 'remnant' : 'master', virtual: true, parent: c.parent || c.id, seg: (c.seg || 1) + 1 }); }
        if (remW >= minRem && run > 500) remn.push({ fromCoil: c.id, mat, t: tt, width: remW, kg: kgOf(remW, run, tt, mat), kind: 'remnant', note: '폭 잔여 스트립' }); else if (remW > 0) scrapKg.v += kgOf(remW, run, tt, mat);
        if (overArea > 0) { const okg = overArea * tt * DENS(mat) * 1e-6; if (okg > 5) remn.push({ fromCoil: c.id, mat, t: tt, width: 0, kg: okg, kind: 'strip', note: '과생산 매수' }); }
        newRemnants.push(...remn);
        const widths = []; strips.forEach(st => { for (let i = 0; i < st.times; i++) widths.push(st.sw); });
        patterns.push({ coil: c, parent: c.parent || c.id, seg: c.seg || 1, mat, t: tt, strips: strips.map(st => ({ orderId: st.it.o.id, sw: st.sw, cut: st.cut, ori: st.ori, skelp: !!st.skelp, unit: st.it.unit, times: st.times, pieces: st.pieces, over: st.over, w: st.it.o.w, len: st.it.o.len })), widths, orders: [...new Set(strips.map(st => st.it.o.id))], run: Math.round(run), runKg: Math.round(runKg), lossW: Math.round(lossW), lossKg: Math.round(lossKg), useRatio: (c.width - lossW) / c.width, remnants: remn, minutes: Math.round(run / 1000 / equip.speed + widths.length * 1.5) });
      }
      for (const it of items) if (it.rem > 0) shortages.push({ mat, t: tt, w: it.o.w, len: it.o.len, qty: it.unit === 'len' ? 1 : it.rem, unit: it.unit, remLen: it.unit === 'len' ? Math.round(it.rem) : null, needLen: Math.round(it.unit === 'len' ? it.rem : it.o.len * it.rem), kg: Math.round(it.kgPer * it.rem), orders: [it.o.id] });
    }
    const minutes = patterns.reduce((s, p) => s + p.minutes, 0);
    const lead = shortages.length ? (opt.inboundDays || 14) : Math.max(2, Math.ceil(minutes / 480) + 1);
    // 코일별 수율 (사용 면적 / 사용 길이 × 코일 폭)
    const byCoil = {}; for (const p of patterns) { const b = byCoil[p.parent] = byCoil[p.parent] || { coil: p.parent, width: p.coil.width, mat: p.mat, t: p.t, kind: (p.coil.kind), runs: 0, usedA: 0, totA: 0, segs: 0 }; b.runs += p.run; b.segs++; b.totA += p.run * p.coil.width; b.usedA += p.strips.reduce((a, st) => a + st.sw * (st.skelp ? st.pieces : st.pieces * st.cut), 0); }
    for (const k in byCoil) byCoil[k].yield = byCoil[k].totA ? byCoil[k].usedA / byCoil[k].totA : 0;
    const totA = Object.values(byCoil).reduce((a, b) => a + b.totA, 0), usedA = Object.values(byCoil).reduce((a, b) => a + b.usedA, 0);
    return { orient: mode, multi, mixTypes, byCoil, patterns, shortages, newRemnants, stats: { yield: totA ? usedA / totA : 0, segments: patterns.length, coilsUsed: Object.keys(byCoil).length, demandKg: Math.round(demandKg), usedKg: Math.round(usedKg), widthLossKg: Math.round(widthLossKg), scrapKg: Math.round(scrapKg.v), lossRate: usedKg + widthLossKg ? widthLossKg / (usedKg + widthLossKg) : 0, coils: patterns.length, remnantUsed: patterns.filter(p => p.coil.kind === 'remnant').length, cuts, minutes, leadDays: lead, coverage: demandKg ? Math.min(1, usedKg / demandKg) : 0, oriW: oriCount.W, oriH: oriCount.H } };
  }
  /* 세 기준(W · H · auto)을 같은 재고로 돌려 비교 */
  function compareOrient(orders, inventory, equip, opt = {}) { const out = {}; for (const orient of ['W', 'H', 'auto', 'mix']) out[orient] = combine(orders, JSON.parse(JSON.stringify(inventory)), equip, { ...opt, orient }); return out; }

  /* ---------- 코일 맵: 한 코일(모재)의 폭 × 길이 2D 사용 현황 (복합 절단 시각화) ---------- */
  function coilMapSVG(res, parentId, width = 760) {
    const ps = res.patterns.filter(p => p.parent === parentId).sort((a, b) => a.seg - b.seg); if (!ps.length) return '';
    const cw = ps[0].coil.width; const totalRun = ps.reduce((a, p) => a + p.run, 0); const info = res.byCoil[parentId];
    const H = 150, left = 54, top = 18; const s = (width - left - 10) / totalRun; const sy = H / cw;
    let g = `<rect x="${left}" y="${top}" width="${totalRun * s}" height="${H}" fill="#EEF2F7" stroke="#C9D8EE"/>`; let x = left;
    const colW = ['#1B5FE0', '#3D82FF', '#6FA0FF', '#2F4A6B'], colH = ['#0E9F6E', '#2FB97F', '#5CCB9A', '#1C7A55'], colS = ['#8A6FD0', '#A48FE0', '#7259C2'];
    ps.forEach((p, pi) => { const w = p.run * s; let y = top + (p.coil.width - (p.strips.some(st => st.full) ? p.coil.width : (p.coil.width - 0))) * 0; y = top; let i = 0;
      g += `<rect x="${x}" y="${top}" width="${w}" height="${H}" fill="none" stroke="#16335C" stroke-dasharray="3 2"/><text x="${x + w / 2}" y="${top + H + 14}" font-size="9.5" text-anchor="middle" fill="#5C6B82">${p.seg}구간 · ${(p.run / 1000).toFixed(1)}m · 손실 ${p.lossW}mm</text>`;
      for (const st of p.strips) { for (let k = 0; k < st.times; k++) { const h = st.sw * sy; const col = st.skelp ? colS[i % 3] : st.ori === 'H' ? colH[i % 4] : colW[i % 4];
          g += `<rect x="${x}" y="${y}" width="${w - 0.5}" height="${h - 0.6}" fill="${col}" fill-opacity=".85"/>`;
          if (!st.skelp && st.cut) { const n = Math.max(1, Math.floor(p.run / st.cut)); const step = st.cut * s; if (step > 3) for (let j = 1; j < n && j < 60; j++) g += `<line x1="${x + step * j}" y1="${y}" x2="${x + step * j}" y2="${y + h - 0.6}" stroke="#fff" stroke-opacity=".55"/>`; }
          if (h > 9 && w > 36) g += `<text x="${x + 3}" y="${y + Math.min(h, 12) - 2}" font-size="8" fill="#fff">${st.sw}${st.skelp ? ' SKELP' : (st.ori === 'H' ? ' ↕' : ' ↔') + st.cut}</text>`; y += h; i++; } }
      if (p.lossW > 0) { g += `<rect x="${x}" y="${y}" width="${w - 0.5}" height="${p.lossW * sy}" fill="url(#hatch2)"/>`; }
      x += w; });
    g += `<text x="${left - 4}" y="${top + 10}" font-size="9" text-anchor="end" fill="#5C6B82">${cw}</text><text x="${left - 4}" y="${top + H}" font-size="9" text-anchor="end" fill="#5C6B82">0</text>`;
    return `<svg viewBox="0 0 ${width} ${H + 40}" width="${width}" style="max-width:100%;height:auto"><defs><pattern id="hatch2" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#8A99B0" stroke-width="2"/></pattern></defs><text x="${left}" y="11" font-size="10.5" font-weight="700" fill="#16335C">${parentId} · ${info.mat} t${info.t} · ${cw}폭 ${info.kind === 'remnant' ? '잔재' : '모재'} · 사용 길이 ${(totalRun / 1000).toFixed(1)}m · ${ps.length}구간 · 수율 ${(info.yield * 100).toFixed(1)}%</text>${g}</svg>`;
  }

  /* ---------- B4. 표준가공비 (SteelTrade 가공의뢰 설계서 2022.08 — 가공비 ①~⑦ 구조 차용) ---------- */
  // feeTable: { base:{'SUS':45,'CS-HR':35,'CS-CR':20}, cutExtra:[[5,0],[10,2],[16,5]], splitExtra:5, sketchExtra:3, sideTrim:2,
  //             lenExtra:[[6096,0],[10000,5],[14000,10]], twExtra:3, smallLot:30, smallLotKg:10000, storagePer5d:3, freeStorage:7, feeRate:0.005 }
  const FEE_DEFAULT = { base: { SUS: 45, 'CS-HR': 35, 'CS-CR': 20 }, cutExtra: [[5, 0], [10, 2], [16, 5], [99, 8]], splitExtra: 5, sketchExtra: 3, sideTrim: 2, lenExtra: [[6096, 0], [10000, 5], [14000, 10]], twExtra: 3, smallLot: 30, smallLotKg: 10000, storagePer5d: 3, freeStorage: 7, feeRate: 0.005 };
  function matClass(mat, t) { return /304|316|S31803|240|SUS|STS/i.test(mat) ? 'SUS' : (t <= 3 ? 'CS-CR' : 'CS-HR'); }
  function procFee(res, orders, feeTable) {
    const F = Object.assign({}, FEE_DEFAULT, feeTable || {}); const rows = []; let totalKg = 0, total = 0;
    const step = (tbl, v) => { for (const [lim, fee] of tbl) if (v <= lim) return fee; return tbl[tbl.length - 1][1]; };
    const byId = Object.fromEntries(orders.map(o => [o.id, o]));
    for (const p of res.patterns) {
      const pos = (p.orders || []).map(id => byId[id]).filter(Boolean); const sdays = Math.max(...pos.map(o => o.storageDays || 0), 0); const splitMax = Math.max(...pos.map(o => o.split || 1), 1);
      const kg = p.runKg; const cuts = p.widths.length + 1; const sheetCuts = p.strips.filter(st => st.cut > 0).map(st => st.cut); const sketches = new Set(sheetCuts).size; const maxCut = sheetCuts.length ? Math.max(...sheetCuts) : 0; const skelpOnly = !sheetCuts.length;
      const items = [];
      items.push(['① 재질별 기본 가공비', `${p.mat} (${matClass(p.mat, p.t)})`, F.base[matClass(p.mat, p.t)] || 35]);
      items.push([skelpOnly ? '② SKELP CUTTING EXTRA' : '② CUTTING EXTRA', `CUTTING 수 ${cuts}${skelpOnly ? ' (슬리팅)' : ''}`, step(F.cutExtra, cuts)]);
      if (splitMax > 1) items.push(['② 등분작업 EXTRA', `${splitMax}등분 포장`, F.splitExtra]);
      if (sketches > 1) items.push(['② 스케치사이즈 EXTRA', `사이즈 ${sketches}개 (길이 혼합)`, F.sketchExtra * (sketches - 1)]);
      if (p.t <= 1.4 && p.lossW >= 15) items.push(['③ 사이드 작업 EXTRA', `t${p.t} · LOSS ${p.lossW}mm`, F.sideTrim]);
      const lf = step(F.lenExtra, maxCut); if (lf) items.push(['③ 길이 EXTRA', `최대 정척 길이 ${maxCut}`, lf]);
      if (p.t >= 2.5 && p.t <= 14.4 && p.coil.width >= 1600) items.push(['③ 두께/폭 EXTRA', `t${p.t} · 폭 ${p.coil.width}`, F.twExtra]);
      if (kg < F.smallLotKg) items.push(['④ 소단중 (10톤 미만)', `${Math.round(kg).toLocaleString()} kg`, F.smallLot]);
      if (sdays > F.freeStorage) items.push(['④ 보관료 (7일 초과)', `${sdays}일`, F.storagePer5d * Math.ceil((sdays - F.freeStorage) / 5)]);
      const perKg = items.reduce((s, x) => s + x[2], 0); const amount = Math.round(perKg * kg); totalKg += kg; total += amount;
      rows.push({ coil: p.coil.id, kg, items, perKg, amount, cuts, sketches });
    }
    const fee = Math.round(total * F.feeRate);
    return { rows, totalKg: Math.round(totalKg), subtotal: total, fee, feeRate: F.feeRate, total: total + fee, perKg: totalKg ? Math.round((total + fee) / totalKg) : 0 };
  }

  /* ---------- B4. 추정 견적 ---------- */
  // policy: {price:{'SUS304|2':4800,...} (원/kg), feeTable|procPerTon, freight, remnantDiscount(0.1), remnantCredit(원/kg), margin}
  function quote(res, policy, orders) {
    policy = Object.assign({ procPerTon: 45000, freight: 150000, remnantDiscount: 0.08, remnantCredit: 600, margin: 0.06, shortagePremium: 0.05 }, policy || {});
    let material = 0, remnantSave = 0; const lines = [];
    for (const p of res.patterns) { const key = p.mat + '|' + p.t; const unit = (policy.price && (policy.price[key] || policy.price[p.mat])) || 4500; const kg = p.runKg; const disc = p.coil.kind === 'remnant' ? policy.remnantDiscount : 0; material += kg * unit * (1 - disc); remnantSave += kg * unit * disc; lines.push({ coil: p.coil.id, kind: p.coil.kind, kg, unit, disc, amount: Math.round(kg * unit * (1 - disc)) }); }
    const procDetail = policy.feeTable !== undefined || policy.useFeeTable ? procFee(res, orders || [], policy.feeTable) : null;
    const proc = procDetail ? procDetail.total : (res.stats.usedKg + res.stats.widthLossKg) / 1000 * policy.procPerTon;
    const scrapCredit = res.stats.scrapKg * (policy.scrapCredit || 300);
    let shortage = 0; for (const s of res.shortages) { const key = s.mat + '|' + s.t; const unit = (policy.price && (policy.price[key] || policy.price[s.mat])) || 4500; shortage += s.kg * unit * (1 + policy.shortagePremium); }
    const totKgQ = res.patterns.reduce((s, p) => s + p.runKg, 0) + res.shortages.reduce((s, x) => s + x.kg, 0);
    const freight = Math.min(policy.freight, Math.max(policy.minFreight || 30000, totKgQ * (policy.freightPerKg || 60))); // 운송비: 중량 비례, 상한 = 차량 1대
    const subtotal = material + proc + shortage - scrapCredit; const total = Math.round(subtotal * (1 + policy.margin) + freight);
    const perOrder = {}; if (orders) { const totKg = orders.reduce((s, o) => s + kgOf(o.w, o.len, o.t, o.mat) * o.qty, 0) || 1; const common = total - Math.round(material * (1 + policy.margin)); // 가공·운송·부족·마진 등 공통분은 중량 비례
      for (const o of orders) { const kg = kgOf(o.w, o.len, o.t, o.mat) * o.qty; const unit = (policy.price && (policy.price[o.mat + '|' + o.t] || policy.price[o.mat])) || 4500; const amount = Math.round(kg * unit * (1 + policy.margin) + common * kg / totKg); perOrder[o.id] = { kg: Math.round(kg), amount, unit: Math.round(amount / Math.max(1, kg)) }; } }
    const days = res.stats.leadDays; const done = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
    return { material: Math.round(material), proc: Math.round(proc), procDetail, freight: Math.round(freight), shortage: Math.round(shortage), scrapCredit: Math.round(scrapCredit), remnantSave: Math.round(remnantSave), margin: Math.round(subtotal * policy.margin), total, perKg: Math.round(total / Math.max(1, res.stats.demandKg)), leadDays: days, doneDate: done, lines, perOrder, validDays: policy.validDays || 7 };
  }

  /* ---------- B4. 임시 예약 ---------- */
  function reserve(inventory, res, meta = {}) { const ids = res.patterns.map(p => p.coil.id); for (const c of inventory) if (ids.includes(c.id)) { c.reserved = { quote: meta.quoteId || 'Q', until: meta.until || null, state: meta.state || 'temp' }; } return ids; }
  function release(inventory, quoteId) { for (const c of inventory) if (c.reserved && c.reserved.quote === quoteId) c.reserved = null; }
  function confirm(inventory, quoteId) { for (const c of inventory) if (c.reserved && c.reserved.quote === quoteId) c.reserved.state = 'firm'; }

  /* ---------- B5. 적정 발주 계획 ---------- */
  // state: {confirmed:[orders], pipeline:[{orders, prob}], inventory, inbound:[{mat,t,width,kg,eta}], masterWidths:[1000,1219,1250,1500], moqKg, leadDays}
  function plan(state) {
    const mw = state.masterWidths || [1000, 1219, 1250, 1500]; const moq = state.moqKg || 5000; const out = [];
    const demand = {}; const add = (o, f) => { const k = o.mat + '|' + o.t; const d = demand[k] = demand[k] || { mat: o.mat, t: o.t, kg: 0, widths: {}, firmKg: 0, pipeKg: 0 }; const kg = kgOf(o.w, o.len, o.t, o.mat) * o.qty * f; d.kg += kg; if (f === 1) d.firmKg += kg; else d.pipeKg += kg; d.widths[o.w] = (d.widths[o.w] || 0) + o.len * o.qty * f; };
    for (const o of state.confirmed || []) add(o, 1); for (const p of state.pipeline || []) for (const o of p.orders) add(o, p.prob ?? 0.5);
    for (const k in demand) { const d = demand[k]; const stockKg = (state.inventory || []).filter(c => c.mat === d.mat && +c.t === +d.t && !(c.reserved && c.reserved.state === 'firm')).reduce((s, c) => s + c.kg, 0); const inboundKg = (state.inbound || []).filter(i => i.mat === d.mat && +i.t === +d.t).reduce((s, i) => s + i.kg, 0);
      const shortKg = Math.max(0, d.kg - stockKg - inboundKg);
      // 누적 스트립 폭 분포에 가장 잘 맞는 모재 폭: 각 후보 폭에 폭 조합(탐욕)으로 채웠을 때 손실률 최소
      const ws = Object.entries(d.widths).map(([w, len]) => ({ w: +w, len })).sort((a, b) => b.w - a.w);
      let best = null; for (const W of mw) { const avail = W - 20; let lossLen = 0, totLen = 0; const rem = ws.map(x => ({ ...x })); let guard = 0; while (guard++ < 50 && rem.some(x => x.len > 0)) { let r = avail; const pat = []; for (const x of rem) { while (x.len > 0 && x.w <= r && pat.length < 11) { pat.push(x); r -= x.w; } } if (!pat.length) break; const run = Math.max(...pat.map(x => x.len)); for (const x of pat) x.len = Math.max(0, x.len - run); lossLen += r * run; totLen += W * run; } const loss = totLen ? lossLen / totLen : 1; if (!best || loss < best.loss) best = { W, loss }; }
      const orderKg = shortKg > 0 ? Math.max(moq, Math.ceil(shortKg / 1000) * 1000) : 0;
      const oldRemnants = (state.inventory || []).filter(c => c.mat === d.mat && +c.t === +d.t && c.kind === 'remnant' && (c.age || 0) >= (state.oldAgeDays || 90));
      out.push({ mat: d.mat, t: d.t, demandKg: Math.round(d.kg), firmKg: Math.round(d.firmKg), pipeKg: Math.round(d.pipeKg), stockKg: Math.round(stockKg), inboundKg: Math.round(inboundKg), shortKg: Math.round(shortKg), masterWidth: best ? best.W : mw[0], fitLoss: best ? best.loss : 0, orderKg, when: shortKg > 0 ? `리드타임 ${state.leadDays || 21}일 → 즉시 발주` : '발주 불필요', oldRemnants: oldRemnants.map(c => c.id), widths: d.widths });
    }
    return out.sort((a, b) => b.shortKg - a.shortKg);
  }

  /* ---------- 패턴 SVG ---------- */
  function patternSVG(p, width = 420) {
    const s = (width - 10) / p.coil.width; const h = 56; let x = 5; let g = `<rect x="5" y="8" width="${p.coil.width * s}" height="${h}" fill="#EAF1FB" stroke="#C9D8EE"/>`;
    const colW = ['#1B5FE0', '#3D82FF', '#6FA0FF', '#2F4A6B'], colH = ['#0E9F6E', '#2FB97F', '#5CCB9A', '#1C7A55'];
    const strips = p.strips || p.widths.map(w => ({ sw: w, times: 1, ori: 'W', cut: 0 })); let i = 0;
    for (const st of strips) { for (let k = 0; k < st.times; k++) { const col = st.skelp ? ['#8A6FD0', '#A48FE0', '#7259C2', '#B9A8EA'][i % 4] : st.ori === 'H' ? colH[i % 4] : colW[i % 4]; const wpx = st.sw * s; g += `<rect x="${x}" y="8" width="${wpx - 1}" height="${h}" fill="${col}" fill-opacity=".88"/>`;
      if (st.ori === 'H' && st.cut) { for (let yy = 8; yy < 8 + h; yy += 10) g += `<line x1="${x}" y1="${yy}" x2="${x + wpx - 1}" y2="${yy}" stroke="#fff" stroke-opacity=".35"/>`; } else if (st.cut) { const n = Math.max(1, Math.min(6, Math.round(wpx / 14))); for (let j = 1; j < n; j++) g += `<line x1="${x + wpx * j / n}" y1="8" x2="${x + wpx * j / n}" y2="${8 + h}" stroke="#fff" stroke-opacity=".35"/>`; }
      g += `<text x="${x + wpx / 2}" y="${8 + h / 2 - 2}" font-size="10" text-anchor="middle" fill="#fff" font-weight="700">${st.sw}</text>${st.cut ? `<text x="${x + wpx / 2}" y="${8 + h / 2 + 11}" font-size="8.5" text-anchor="middle" fill="#fff" fill-opacity=".9">${st.ori === 'H' ? '↕' : '↔'} ${st.cut}</text>` : (st.skelp ? `<text x="${x + wpx / 2}" y="${8 + h / 2 + 11}" font-size="8.5" text-anchor="middle" fill="#fff" fill-opacity=".9">SKELP</text>` : '')}`; x += wpx; i++; } }
    if (p.lossW > 0) g += `<rect x="${x}" y="8" width="${p.lossW * s}" height="${h}" fill="url(#hatch)"/><text x="${x + p.lossW * s / 2}" y="${8 + h / 2 + 4}" font-size="9" text-anchor="middle" fill="#5C6B82">${p.lossW}</text>`;
    return `<svg viewBox="0 0 ${width} ${h + 30}" width="${width}" style="max-width:100%;height:auto"><defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#8A99B0" stroke-width="2"/></pattern></defs>${g}<text x="5" y="${h + 24}" font-size="10" fill="#5C6B82">${p.coil.id} · ${p.coil.width}폭 ${p.coil.kind === 'remnant' ? '잔재' : '모재'} · 런 ${(p.run / 1000).toFixed(1)}m · 손실 ${(100 * (1 - p.useRatio)).toFixed(1)}%${p.strips ? ' · ' + p.strips.map(st => st.skelp ? `SKELP ${st.sw}폭 ${(st.pieces / 1000).toFixed(0)}m` : `${st.ori === 'H' ? '길이기준' : '폭기준'} ${st.sw}×${st.cut}×${st.pieces}매`).join(', ') : ''}</text></svg>`;
  }

  global.Coil = { normalize, stripsFromPieces, combine, compareOrient, coilMapSVG, quote, procFee, FEE_DEFAULT, matClass, reserve, release, confirm, plan, patternSVG, kgOf, DENS };
})(typeof window !== 'undefined' ? window : globalThis);
