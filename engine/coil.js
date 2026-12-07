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
    return { id: raw.id, channel: raw.channel || 'manual', buyer: raw.buyer || f.buyer || '', mat: f.mat, t: f.t, w: f.w, len: f.len, qty: qmin, qtyMax: qmax, due: f.due, maker: f.maker || null, proc: f.proc || (f.len ? '정척' : '슬리팅'), grade: f.grade || raw.grade || 'H', note: f.note || raw.note || '', origin: raw.origin || null, missing, question: missing.length ? `주문 ${raw.id}: ${missing.map(k => ({ mat: '재질', t: '두께', w: '폭', len: '길이', qty: '수량' })[k]).join('·')} 확인 부탁드립니다.` : null, raw };
  }

  /* ---------- C1. 구성 A 조각 → 스트립 수요 ---------- */
  function stripsFromPieces(pieces, opt = {}) {
    // 코일 경로: 전개 조각의 포락 치수를 (폭=짧은 변, 길이=긴 변) 으로 환산. 10mm 올림.
    const out = {}; for (const p of pieces) { const b = global.Nest ? global.Nest.bbox(p.base) : null; if (!b) continue; const w = r10(Math.min(b.w, b.h) + (opt.wAllow || 0)), len = r10(Math.max(b.w, b.h) + (opt.lAllow || 0)); const k = [p.mat, p.t, w, len].join('|'); const o = out[k] = out[k] || { mat: p.mat, t: p.t, w, len, qty: 0, pieces: [], grade: 'A', nonRect: 0 }; o.qty++; o.pieces.push(p.uid); if (p.conf && p.conf > o.grade) o.grade = p.conf; if (p.kind && p.kind !== 'rect') o.nonRect++; }
    return Object.values(out).map((o, i) => ({ id: 'C1-' + String(i + 1).padStart(2, '0'), channel: 'drawing', ...o, qtyMax: o.qty, proc: '정척', due: opt.due || null, maker: opt.maker || null, note: o.nonRect ? `비사각 ${o.nonRect}개 포락 환산` : '' }));
  }

  /* ---------- B3. 재고 기반 폭·길이 조합 ---------- */
  // orders: 표준 주문 (같은 mat/t 끼리 자동 그룹). inventory: [{id,mat,t,width,kg,kind:'master'|'remnant',maker,heat,defects:[[from,to]],reserved,age}]
  // equip: {minSlit, knives, edgeTrim, speed(m/min)}  opt: {useMax:boolean, maker:string|null, preferRemnant:true, minRemnant}
  function combine(orders, inventory, equip, opt = {}) {
    equip = Object.assign({ minSlit: 50, knives: 12, edgeTrim: 10, speed: 60 }, equip || {});
    const groups = {}; for (const o of orders) { if (o.missing && o.missing.length) continue; (groups[o.mat + '|' + o.t] = groups[o.mat + '|' + o.t] || []).push(o); }
    const patterns = [], used = {}, shortages = [], newRemnants = [], scrapKg = { v: 0 }; let widthLossKg = 0, usedKg = 0, demandKg = 0, cuts = 0;
    for (const key in groups) {
      const [mat, t] = key.split('|'); const tt = +t; const gos = groups[key];
      // 스트립 수요: 폭별 필요 총 길이 (mm)
      const dem = {}; for (const o of gos) { const q = opt.useMax ? (o.qtyMax || o.qty) : o.qty; const need = o.len * q; dem[o.w] = dem[o.w] || { w: o.w, need: 0, orders: [] }; dem[o.w].need += need; dem[o.w].orders.push(o.id); demandKg += kgOf(o.w, o.len, tt, mat) * q; }
      // 후보 코일: 같은 재질·두께, 예약 안 됨, 지정 제조사 조건
      let coils = inventory.filter(c => c.mat === mat && +c.t === tt && !c.reserved && c.kg > 0 && (!opt.maker || !gos.some(o => o.maker) || c.maker === (gos.find(o => o.maker) || {}).maker));
      const needMaker = gos.find(o => o.maker); if (needMaker) coils = coils.filter(c => c.maker === needMaker.maker);
      // 잔재 우선 → 오래된 것 우선 → 폭 좁은 것 우선 (모재는 넓은 것부터 큰 수요에)
      coils.sort((a, b) => (a.kind === 'remnant' ? 0 : 1) - (b.kind === 'remnant' ? 0 : 1) || (b.age || 0) - (a.age || 0) || a.width - b.width);
      let guard = 0;
      while (guard++ < 200 && Object.values(dem).some(d => d.need > 1)) {
        let best = null;
        for (const c of coils) { if (used[c.id]) continue; const avail = c.width - 2 * equip.edgeTrim; const lenAvail = c.kg / (DENS(mat) * tt * c.width * 1e-6); // mm
          // 탐욕 폭 조합: 수요 길이가 큰 폭을 1차로 폭을 채우고(사용률 우선), 나머지 폭은 1차 런 길이에 맞는 횟수만 추가
          const fullW = Object.values(dem).find(d => d.need > 1 && Math.abs(d.w - c.width) <= 2 * equip.edgeTrim); // 풀폭 주문은 트림 없이 그대로
          const ws = Object.values(dem).filter(d => d.need > 1 && d.w <= avail).sort((a, b) => b.need - a.need);
          if (!ws.length && !fullW) continue;
          const pat = []; let rem = avail; const cnt = {};
          if (fullW) { pat.push(fullW.w); cnt[fullW.w] = 1; rem = 0; }
          else { const d1 = ws[0]; const t1 = Math.max(1, Math.min(Math.floor(avail / d1.w), equip.knives - 1)); for (let i = 0; i < t1; i++) { pat.push(d1.w); rem -= d1.w; } cnt[d1.w] = t1;
            const run1 = Math.min(lenAvail, d1.need / t1);
            for (const d of ws.slice(1)) { let times = Math.min(Math.floor(rem / d.w), Math.max(1, Math.ceil(d.need / run1)), equip.knives - 1 - pat.length); for (let i = 0; i < times; i++) { pat.push(d.w); rem -= d.w; } if (times) cnt[d.w] = times; if (pat.length >= equip.knives - 1) break; } }
          if (!pat.length) continue;
          const run = Math.max(100, Math.min(lenAvail, Math.max(...Object.keys(cnt).map(w => dem[w].need / cnt[w]))));
          const overLen = Object.keys(cnt).reduce((s, w) => s + Math.max(0, run * cnt[w] - dem[w].need) * (+w), 0); // 과생산(스트립 잔재) 면적
          const usedW = pat.reduce((s, w) => s + w, 0); const lossW = c.width - usedW; const useRatio = usedW / c.width;
          const served = pat.reduce((s, w) => s + Math.min(run, dem[w].need / cnt[w]), 0) * 1; // 길이 환산 서비스량
          const score = useRatio * 100 + (c.kind === 'remnant' ? 25 + Math.min(10, (c.age || 0) / 30) : 0) + Math.min(served / 1e5, 10) - (rem >= equip.minSlit && rem < (opt.minRemnant || 150) ? 15 : 0);
          if (!best || score > best.score) best = { c, pat, run, lossW, rem, score, lenAvail, cnt, overLen };
        }
        if (!best) break;
        const { c, pat, run, lossW, rem, lenAvail, cnt, overLen } = best; used[c.id] = true;
        for (const w of new Set(pat)) dem[w].need = Math.max(0, dem[w].need - run * cnt[w]);
        const runKg = kgOf(c.width, run, tt, mat); const lossKg = kgOf(lossW, run, tt, mat); const leftLen = lenAvail - run;
        usedKg += runKg - lossKg; widthLossKg += lossKg; cuts += pat.length + 1;
        const remn = []; if (leftLen > 500) { const rk = kgOf(c.width, leftLen, tt, mat); remn.push({ fromCoil: c.id, mat, t: tt, width: c.width, kg: rk, kind: 'remnant', note: '길이 잔여' });
          if (!c.virtual) coils.push({ ...c, id: c.id + '·잔여', kg: rk, kind: c.kind === 'remnant' ? 'remnant' : 'master', virtual: true, parent: c.id }); } // 같은 런에서 길이 잔여분 재사용
        if (rem >= (opt.minRemnant || 150) && run > 500) remn.push({ fromCoil: c.id, mat, t: tt, width: rem, kg: kgOf(rem, run, tt, mat), kind: 'remnant', note: '폭 잔여 스트립' }); else if (rem > 0) scrapKg.v += kgOf(rem, run, tt, mat);
        if (overLen > 0) { const okg = overLen * tt * DENS(mat) * 1e-6; if (okg > 5) remn.push({ fromCoil: c.id, mat, t: tt, width: 0, kg: okg, kind: 'strip', note: '과생산 스트립' }); }
        newRemnants.push(...remn);
        patterns.push({ coil: c, mat, t: tt, widths: pat, counts: cnt, run: Math.round(run), runKg: Math.round(runKg), lossW, lossKg: Math.round(lossKg), useRatio: (c.width - lossW) / c.width, remnants: remn, minutes: Math.round(run / 1000 / equip.speed + pat.length * 1.5) });
      }
      for (const d of Object.values(dem)) if (d.need > 1) shortages.push({ mat, t: tt, w: d.w, needLen: Math.round(d.need), kg: Math.round(kgOf(d.w, d.need, tt, mat)), orders: d.orders });
    }
    const minutes = patterns.reduce((s, p) => s + p.minutes, 0);
    const lead = shortages.length ? (opt.inboundDays || 14) : Math.max(2, Math.ceil(minutes / 480) + 1);
    return { patterns, shortages, newRemnants, stats: { demandKg: Math.round(demandKg), usedKg: Math.round(usedKg), widthLossKg: Math.round(widthLossKg), scrapKg: Math.round(scrapKg.v), lossRate: usedKg + widthLossKg ? widthLossKg / (usedKg + widthLossKg) : 0, coils: patterns.length, remnantUsed: patterns.filter(p => p.coil.kind === 'remnant').length, cuts, minutes, leadDays: lead, coverage: demandKg ? Math.min(1, usedKg / demandKg) : 0 } };
  }

  /* ---------- B4. 추정 견적 ---------- */
  // policy: {price:{'SUS304|2':4800,...} (원/kg), procPerTon, freight, remnantDiscount(0.1), remnantCredit(원/kg), margin}
  function quote(res, policy, orders) {
    policy = Object.assign({ procPerTon: 45000, freight: 150000, remnantDiscount: 0.08, remnantCredit: 600, margin: 0.06, shortagePremium: 0.05 }, policy || {});
    let material = 0, remnantSave = 0; const lines = [];
    for (const p of res.patterns) { const key = p.mat + '|' + p.t; const unit = (policy.price && (policy.price[key] || policy.price[p.mat])) || 4500; const kg = p.runKg; const disc = p.coil.kind === 'remnant' ? policy.remnantDiscount : 0; material += kg * unit * (1 - disc); remnantSave += kg * unit * disc; lines.push({ coil: p.coil.id, kind: p.coil.kind, kg, unit, disc, amount: Math.round(kg * unit * (1 - disc)) }); }
    const proc = (res.stats.usedKg + res.stats.widthLossKg) / 1000 * policy.procPerTon;
    const scrapCredit = res.stats.scrapKg * (policy.scrapCredit || 300);
    let shortage = 0; for (const s of res.shortages) { const key = s.mat + '|' + s.t; const unit = (policy.price && (policy.price[key] || policy.price[s.mat])) || 4500; shortage += s.kg * unit * (1 + policy.shortagePremium); }
    const totKgQ = res.patterns.reduce((s, p) => s + p.runKg, 0) + res.shortages.reduce((s, x) => s + x.kg, 0);
    const freight = Math.min(policy.freight, Math.max(policy.minFreight || 30000, totKgQ * (policy.freightPerKg || 60))); // 운송비: 중량 비례, 상한 = 차량 1대
    const subtotal = material + proc + shortage - scrapCredit; const total = Math.round(subtotal * (1 + policy.margin) + freight);
    const perOrder = {}; if (orders) { const totKg = orders.reduce((s, o) => s + kgOf(o.w, o.len, o.t, o.mat) * o.qty, 0) || 1; const common = total - Math.round(material * (1 + policy.margin)); // 가공·운송·부족·마진 등 공통분은 중량 비례
      for (const o of orders) { const kg = kgOf(o.w, o.len, o.t, o.mat) * o.qty; const unit = (policy.price && (policy.price[o.mat + '|' + o.t] || policy.price[o.mat])) || 4500; const amount = Math.round(kg * unit * (1 + policy.margin) + common * kg / totKg); perOrder[o.id] = { kg: Math.round(kg), amount, unit: Math.round(amount / Math.max(1, kg)) }; } }
    return { material: Math.round(material), proc: Math.round(proc), freight: Math.round(freight), shortage: Math.round(shortage), scrapCredit: Math.round(scrapCredit), remnantSave: Math.round(remnantSave), margin: Math.round(subtotal * policy.margin), total, perKg: Math.round(total / Math.max(1, res.stats.demandKg)), leadDays: res.stats.leadDays, lines, perOrder, validDays: policy.validDays || 7 };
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
    const cols = ['#1B5FE0', '#3D82FF', '#6FA0FF', '#2F4A6B', '#8A6FD0', '#0E9F6E'];
    p.widths.forEach((w, i) => { g += `<rect x="${x}" y="8" width="${w * s - 1}" height="${h}" fill="${cols[i % cols.length]}" fill-opacity=".85"/><text x="${x + w * s / 2}" y="${8 + h / 2 + 4}" font-size="10" text-anchor="middle" fill="#fff">${w}</text>`; x += w * s; });
    if (p.lossW > 0) g += `<rect x="${x}" y="8" width="${p.lossW * s}" height="${h}" fill="url(#hatch)"/><text x="${x + p.lossW * s / 2}" y="${8 + h / 2 + 4}" font-size="9" text-anchor="middle" fill="#5C6B82">${p.lossW}</text>`;
    return `<svg viewBox="0 0 ${width} ${h + 30}" width="${width}" style="max-width:100%;height:auto"><defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#8A99B0" stroke-width="2"/></pattern></defs>${g}<text x="5" y="${h + 24}" font-size="10" fill="#5C6B82">${p.coil.id} · ${p.coil.width}폭 ${p.coil.kind === 'remnant' ? '잔재' : '모재'} · 런 ${(p.run / 1000).toFixed(1)}m · 손실 ${(100 * (1 - p.useRatio)).toFixed(1)}%</text></svg>`;
  }

  global.Coil = { normalize, stripsFromPieces, combine, quote, reserve, release, confirm, plan, patternSVG, kgOf, DENS };
})(typeof window !== 'undefined' ? window : globalThis);
