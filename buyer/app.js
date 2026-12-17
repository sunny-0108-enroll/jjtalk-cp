/* buyer/app.js — 자재톡 구매의뢰 화면 + 도면 기반 판재 산정 (구성 A) + 통합 견적 비교 (C2) */
const $ = s => document.querySelector(s);
const fmt = n => Math.round(n).toLocaleString('ko-KR');
const won = n => '₩' + fmt(n);
const kgF = v => v >= 1000 ? (v / 1000).toFixed(2) + ' t' : Math.round(v) + ' kg';
const GRADE_LEGEND = `<div class="card tight legend-grade" style="margin-top:10px"><div class="row" style="gap:18px;flex-wrap:wrap"><b class="sm" style="color:var(--steel)">치수 근거 등급</b>${[['A','도면 기재값','도면·BOM에 적힌 치수를 그대로 사용'],['B','규칙 · 공식 적용값','전개 규칙(π(ID+t), 경판 블랭크 등)으로 계산'],['C','가정값 · 확인 필요','판독 불가·불일치로 가정 — 장수에 영향 시 수량을 범위로 표시'],['H','사용자 확정','담당자가 확인·입력한 값']].map(([g,l,d])=>`<span class="row" style="gap:6px"><span class="grade ${g}">${g}</span><span class="sm"><b>${l}</b> <span class="muted">${d}</span></span></span>`).join('')}</div></div>`;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200); }
function openDrawer(title, body, foot = '') { $('#dTitle').textContent = title; $('#dBody').innerHTML = body; $('#dFoot').innerHTML = foot; $('#drawer').classList.add('show'); $('#scrim').classList.add('show'); }
function closeDrawer() { $('#drawer').classList.remove('show'); $('#scrim').classList.remove('show'); }

/* ---------------- state ---------------- */
const S = {
  step: 1, projects: new Set(['S-2120']), dwgs: new Set(), settings: { cut: {}, maker: {}, route: {} },
  pieces: [], groups: [], sims: {}, sens: {}, prefer: 'mix', pick: {}, confirmed: {}, lines: [], added: false, analyzed: false,
  opt: { plates: CATALOG.plates, edge: 10, maxL: 12000, maxW: { CS: 3500, SS: 3280 }, opt6: false, pct: 0.15 }, quotes: null, chosen: {},
  baseItems: [
    { no: 1, cat: '미지정', name: 'SHELL', spec: 'A106-B', qty: '1 EA', flag: '확인필요 1' },
    { no: 2, cat: 'PIPE', name: 'PIPE CAP', spec: 'A234-WP8', qty: '2 EA', flag: '확인필요 1' },
    { no: 3, cat: 'GASKET', name: 'DOUBLEMETAL GASKET, FILLER GRAPHITE', spec: '304S.S', qty: '2 EA' },
    { no: 4, cat: 'TUBE', name: 'TUBE SHEET', spec: 'SA-266 Gr.2', qty: '2 EA', flag: '확인필요 1' },
    { no: 5, cat: 'VALVE', name: 'GATE VALVE 2" 150#', spec: 'A216-WCB', qty: '4 EA' },
    { no: 6, cat: 'BOLT', name: 'STUD BOLT & NUT M20×120', spec: 'A193-B7 / A194-2H', qty: '96 SET' }
  ]
};
CATALOG.drawings.filter(d => S.projects.has(d.project)).forEach(d => S.dwgs.add(d.id));
const STEPS = [['도면 · BOM 입력', 'A1 입력 통합'], ['판재 식별', 'A1 BOM 필터'], ['그룹 · 절단방식', 'A2 그룹핑'], ['신뢰등급 · 확인', 'A3 C등급만'], ['판재 구성 비교', 'A4 표준·커스텀·혼합'], ['구매요청 라인', 'A4 → POR · C1 코일']];

/* ---------------- header ---------------- */
function renderHead() {
  $('#porNo').textContent = DATA.por.no; $('#porAvl').textContent = DATA.por.avl;
  $('#porHead').innerHTML = [['구매의뢰회사', DATA.por.buyer], ['구매담당자', DATA.por.pm], ['프로젝트명', DATA.por.project], ['요청 납기일', DATA.por.due], ['납품장소', DATA.por.site], ['구매목적', '수주 공사 자재 납품']].map(([k, v]) => `<div class="f"><small>${k}</small><b>${v}</b></div>`).join('');
}

/* ---------------- tabs ---------------- */
function tab(id) { document.querySelectorAll('.subtabs button[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === id)); document.querySelectorAll('main .view').forEach(v => v.classList.toggle('show', v.id === 'v-' + id)); if (id === 'cp') renderCP(); if (id === 'cmp') renderCmp(); if (id === 'list') renderList(); }

/* ---------------- 탭1 목록 ---------------- */
function renderList() {
  const rows = S.baseItems.map(it => `<div class="item-row"><span class="no">${it.no}</span><span class="pill ${it.cat === '미지정' ? 'gray' : 'blue'}">${it.cat}</span><div class="grow"><div class="nm">${it.name} ${it.flag ? `<span class="pill warn">${it.flag}</span>` : ''}</div><div class="sp">${it.spec}</div></div><b>${it.qty}</b><button class="btn xs ghost">×</button></div>`);
  const added = S.added ? S.lines : [];
  added.forEach((l, i) => rows.push(`<div class="item-row newline"><span class="no">${S.baseItems.length + i + 1}</span><span class="pill ${l.type === 'PLATE' ? 'violet' : 'ok'}">${l.type === 'PLATE' ? '판재 라인' : '코일 라인'}</span><div class="grow"><div class="nm">${l.mat} t${l.t} · ${l.size} ${l.type === 'PLATE' ? `(${l.kind === 'custom' ? '커스텀 주문' : l.kind === 'coil' ? '코일 폭' : l.kind === 'wfix' ? '폭고정 길이주문' : '표준 규격'})` : '(폭 × 길이)'} ${l.hold ? '<span class="pill warn">C등급 확인 보류</span>' : ''}<span class="grade ${l.conf}" style="margin-left:6px">${l.conf}</span></div><div class="sp">절단 ${l.cut} · 제조사 ${l.maker} · 레벨 ${l.level} · 근거: ${l.basis.slice(0, 4).join(', ')}${l.basis.length > 4 ? ' 외' : ''} · ${kgF(l.kg)}</div></div><b>${l.qtyRange ? `${l.qtyRange[0]}~${l.qtyRange[1]}` : l.qty} ${l.type === 'PLATE' ? '장' : 'EA'}</b><button class="btn xs ghost" onclick="tab('cp');go(6)">편집</button></div>`));
  $('#itemList').innerHTML = rows.join('') + (S.added ? '' : `<div class="hint" style="margin-top:6px">아직 판재 산정 라인이 없습니다. <a href="#" onclick="tab('cp');return false">도면 기반 판재 산정</a> 탭에서 생성 후 “구매요청에 담기”를 누르면 여기에 합류합니다.</div>`) + (S.added ? GRADE_LEGEND : '');
  $('#cntList').textContent = S.baseItems.length + added.length;
}

/* ---------------- 탭2 산정 ---------------- */
function go(n) { S.step = n; renderCP(); }
function renderCP() {
  $('#stepper').innerHTML = STEPS.map(([t, s], i) => `<div class="st ${S.step === i + 1 ? 'on' : ''} ${S.step > i + 1 ? 'done' : ''}" onclick="go(${i + 1})"><i>${i + 1}</i><div><b>${t}</b><small>${s}</small></div></div>`).join('');
  const f = [step1, step2, step3, step4, step5, step6][S.step - 1]; $('#cpBody').innerHTML = f();
}
function analyze() {
  S.pieces = Por.buildPieces(CATALOG.drawings, [...S.dwgs]); S.groups = Por.group(S.pieces, S.settings); S.sims = {}; S.sens = {};
  for (const g of S.groups) { S.sims[g.key] = Por.simulateGroup(g, { ...S.opt, prefer: S.pick[g.key] || S.prefer }); S.sens[g.key] = Por.sensitivity(g, { ...S.opt, prefer: S.pick[g.key] || S.prefer }, S.opt.pct); }
  S.lines = Por.lines(S.groups, S.sims, S.sens); S.analyzed = true; S.quotes = null;
}
function step1() {
  const projs = [...new Set(CATALOG.drawings.map(d => d.project))];
  return `<div class="grid g2">
    <div class="card"><h3><span class="ic">${I('drawing')}</span>도면 · BOM 파일</h3>
      <div class="drop"><b>DWG · DXF · PDF · 이미지 · BOM(xlsx)</b> 파일을 끌어다 놓거나 클릭 — 프로토타입은 아래 사전 추출 결과(카탈로그)를 사용합니다<br><span class="sm">벡터 도면 → 치수·도형 직접 해석 · 문자 아웃라인 PDF/이미지 → OCR·VLM · 상세도 축척(dimlfac) 보정 · 치수문자 우선</span></div>
      <div class="row" style="margin-top:10px"><span class="muted sm">입력 경로(기존 프로토타입 4경로 유지):</span><span class="pill blue">Ⓐ 도면 자동 분석</span><span class="pill">Ⓑ 도형 룩업</span><span class="pill">Ⓒ 미확정 값 보완</span><span class="pill">Ⓓ 워크북 그리드</span><a class="sm" href="https://sunny-0108-enroll.github.io/cp-kdm/" target="_blank">cp-kdm 열기 ↗</a></div>
    </div>
    <div class="card"><h3><span class="ic">${I('folder')}</span>프로젝트 · 도면 선택</h3>
      <div class="grid g3">${projs.map(p => { const ds = CATALOG.drawings.filter(d => d.project === p); const on = S.projects.has(p); return `<div class="proj ${on ? 'on' : ''}" onclick="togProj('${p}')"><h4>${p}<span class="pill ${on ? 'blue' : 'gray'}">${on ? '선택' : '-'}</span></h4><ul>${ds.map(d => `<li><span>${d.sheet}</span><span class="${/성공/.test(d.status) ? 'ok' : 'warn'}" style="color:${/성공/.test(d.status) ? 'var(--ok)' : 'var(--warn)'}">${/성공/.test(d.status) ? 'L3 DXF' : 'L2 PDF/비전'}</span></li>`).join('')}</ul></div>`; }).join('')}</div>
      <p class="muted sm" style="margin:10px 0 0">산정 레벨: L1 BOM만(면적÷경험수율, 입찰) · L2 상세도 일부(규칙 전개 + 포락 배치, 자재톡 POR) · L3 도면 완비(형상 네스팅, 발주 직전). 선택된 도면 <b>${S.dwgs.size}장</b>.</p>
    </div></div>
    <div class="foot-bar"><button class="btn primary ai" onclick="analyze();go(2)">AI 분석 → 판재 식별</button></div>`;
}
function togProj(p) { if (S.projects.has(p)) S.projects.delete(p); else S.projects.add(p); S.dwgs = new Set(CATALOG.drawings.filter(d => S.projects.has(d.project)).map(d => d.id)); S.analyzed = false; renderCP(); }
function step2() {
  if (!S.analyzed) analyze();
  const rows = []; for (const d of CATALOG.drawings) { if (!S.dwgs.has(d.id)) continue; for (const b of d.bom) rows.push({ ...b, dwg: d.sheet, proj: d.project }); }
  const pl = rows.filter(r => r.kind === 'PLATE'), ex = rows.length - pl.length;
  return `<div class="grid g4" style="margin-bottom:12px"><div class="kpi"><div class="l">BOM 행</div><div class="v">${rows.length}</div><div class="s">선택 도면 ${S.dwgs.size}장</div></div><div class="kpi ok"><div class="l">판재(PLATE) 항목</div><div class="v">${pl.length}</div><div class="s">tXX 두께 표기 + 판재 재질 규격</div></div><div class="kpi"><div class="l">제외 항목</div><div class="v">${ex}</div><div class="s">파이프·단조·볼트·형강·노즐</div></div><div class="kpi"><div class="l">전개 조각</div><div class="v">${S.pieces.length}</div><div class="s">쉘·경판·콘·넥·패드·링 규칙 전개</div></div></div>
  <div class="card tight"><table class="tbl"><thead><tr><th>도면</th><th>No</th><th>품명</th><th>재질</th><th>규격</th><th class="num">수량</th><th>구분</th><th>판정</th></tr></thead><tbody>${rows.map(r => `<tr style="${r.kind !== 'PLATE' ? 'opacity:.5' : ''}"><td class="mono xs">${r.dwg}</td><td>${r.no}</td><td>${r.name}</td><td>${r.mat}</td><td class="mono">${r.spec || ''}</td><td class="num">${r.qty}</td><td><span class="pill ${r.kind === 'PLATE' ? 'violet' : 'gray'}">${r.kind}</span></td><td class="sm">${r.kind === 'PLATE' ? '<span class="pill ok">판재 → 전개</span>' : '<span class="pill gray">제외 (기존 품목 경로)</span>'}</td></tr>`).join('')}</tbody></table></div>
  <div class="foot-bar"><button class="btn" onclick="go(1)">← 입력</button><button class="btn primary" onclick="go(3)">그룹 · 절단방식 →</button></div>`;
}
function step3() {
  if (!S.analyzed) analyze();
  const makers = ['', 'POSCO', 'OUTOKUMPU', '현대제철', '동국제강'];
  return `<div class="notice" style="margin-bottom:12px">같은 <b>절단 방식 · 재질 · 두께</b>(+ 지정 제조사)끼리 묶고, 절단 방식별 부품 간 여유(레이저 8 · 워터젯 10 · 플라즈마 15 · 가스 20 mm)를 그룹에 적용합니다. 두께가 코일 공급 범위(SS ≤ 9t · CS ≤ 6t)인 그룹은 <b>판재 경로와 코일 경로(C1)</b>를 함께 만듭니다.</div>
  <div class="card tight"><table class="tbl"><thead><tr><th>그룹</th><th>재질</th><th class="num">두께</th><th class="num">조각</th><th class="num">전개 면적</th><th class="num">순중량</th><th>절단 방식</th><th class="num">여유</th><th>지정 제조사</th><th>조달 경로</th><th>등급 분포</th><th>레벨</th></tr></thead><tbody>
  ${S.groups.map((g, i) => `<tr><td class="mono xs">G${i + 1}</td><td><span class="dot" style="background:${Por.matColor(g.mat)}"></span> ${g.mat}</td><td class="num">t${g.t}</td><td class="num">${g.pieces.length}</td><td class="num">${(g.area / 1e6).toFixed(2)} m²</td><td class="num">${kgF(g.kg)}</td>
    <td><select class="sel" style="min-height:28px;padding:2px 6px" onchange="setCut('${g.base}',this.value)">${Object.entries(Por.CUT).map(([k, v]) => `<option value="${k}" ${g.cut === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></td><td class="num">${g.gap} mm</td>
    <td><select class="sel" style="min-height:28px;padding:2px 6px" onchange="setMaker('${g.base}',this.value)">${makers.map(m => `<option value="${m}" ${g.maker === m ? 'selected' : ''}>${m || '지정 없음'}</option>`).join('')}</select></td>
    <td>${g.coil ? `<div class="seg">${[['plate', '판재'], ['both', '둘 다'], ['coil', '코일']].map(([k, l]) => `<button class="${g.route === k ? 'on' : ''}" onclick="setRoute('${g.base}','${k}')">${l}</button>`).join('')}</div>` : '<span class="pill gray">판재만 (코일 범위 외)</span>'}</td>
    <td><span class="grade A">${g.conf.A || 0}</span> <span class="grade B">${g.conf.B || 0}</span> <span class="grade C">${g.conf.C || 0}</span></td><td class="center">L${g.level}</td></tr>`).join('')}</tbody></table></div>
  <div class="foot-bar"><button class="btn" onclick="go(2)">← 판재 식별</button><button class="btn primary" onclick="go(4)">신뢰등급 · 확인 →</button></div>`;
}
function setCut(base, v) { S.settings.cut[base] = v; analyze(); renderCP(); }
function setMaker(base, v) { S.settings.maker[base] = v; analyze(); renderCP(); }
function setRoute(base, v) { S.settings.route[base] = v; analyze(); renderCP(); }
function step4() {
  if (!S.analyzed) analyze();
  const cItems = []; for (const g of S.groups) { const z = S.sens[g.key]; for (const it of z.cItems || []) { const p = g.pieces.find(x => x.item === it && x.conf === 'C'); cItems.push({ g, it, p, affects: z.affects.includes(it), range: z.range, kgRange: z.kgRange, confirmed: !!S.confirmed[it] }); } }
  const q = cItems.filter(c => c.affects && !c.confirmed), pass = cItems.filter(c => !c.affects);
  return `<div class="grid g4" style="margin-bottom:12px"><div class="kpi"><div class="l">C등급(가정값) 항목</div><div class="v">${cItems.length}</div><div class="s">판독 못해 가정한 치수 · 불일치</div></div><div class="kpi warn"><div class="l">확인 큐 (장수·중량 영향)</div><div class="v">${q.length}</div><div class="s">±${Math.round(S.opt.pct * 100)}% 변동 시 결과가 바뀜</div></div><div class="kpi ok"><div class="l">확인 없이 통과</div><div class="v">${pass.length}</div><div class="s">변동시켜도 장수 불변</div></div><div class="kpi"><div class="l">확정(H)</div><div class="v">${cItems.filter(c => c.confirmed).length}</div><div class="s">사용자 확정값 반영</div></div></div>
  <div class="row" style="margin-bottom:10px"><span class="muted sm">민감도 범위</span><div class="seg">${[0.1, 0.15, 0.25].map(p => `<button class="${S.opt.pct === p ? 'on' : ''}" onclick="S.opt.pct=${p};analyze();renderCP()">±${p * 100}%</button>`).join('')}</div><span class="muted sm">· 장수에 영향을 주는 C 항목이 확인되기 전에는 해당 라인의 수량을 <b>범위</b>로 표시하고 확정을 보류합니다(A3).</span></div>
  <div class="grid g2">
    <div><div class="sec-h" style="margin-top:0"><h2>확인 큐 — 사람이 볼 항목만</h2></div>${q.length ? q.map(c => `<div class="confq"><div class="row between"><div><span class="grade C">C</span> <b>${c.it}</b> <span class="muted sm">${c.g.mat} t${c.g.t} · ${c.g.cutLabel}</span></div><span class="pill warn">${c.range ? `장수 ${c.range[0]}~${c.range[1]}` : ''}${c.kgRange ? ` 중량 ${kgF(c.kgRange[0])}~${kgF(c.kgRange[1])}` : ''}</span></div><div class="sm muted" style="margin:4px 0">근거: ${c.p?.src || '-'} ${c.p?.note ? '· ' + c.p.note : ''}</div><div class="row"><input class="in xs" placeholder="가로" id="cw-${c.it.replace(/\W/g, '')}" value="${Math.round(Nest.bbox(c.p.base).w)}"><input class="in xs" placeholder="세로" id="ch-${c.it.replace(/\W/g, '')}" value="${Math.round(Nest.bbox(c.p.base).h)}"><button class="btn sm primary" onclick="confirmItem('${c.it}')">확정 (H)</button><button class="btn sm ghost" onclick="toast('도면 상세도 열기 (데모)')">도면 보기</button></div></div>`).join('') : '<div class="hint">확인이 필요한 항목이 없습니다. 모든 가정값은 장수·중량에 영향을 주지 않습니다.</div>'}</div>
    <div><div class="sec-h" style="margin-top:0"><h2>확인 없이 통과 · 확정 완료</h2></div><table class="tbl"><thead><tr><th>항목</th><th>그룹</th><th>상태</th><th>근거</th></tr></thead><tbody>${[...cItems.filter(c => c.confirmed), ...pass].map(c => `<tr><td><b>${c.it}</b></td><td class="sm">${c.g.mat} t${c.g.t}</td><td>${c.confirmed ? '<span class="grade H">H</span> <span class="sm">확정</span>' : '<span class="pill ok">통과</span>'}</td><td class="sm muted">${(c.p?.src || '').slice(0, 60)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">-</td></tr>'}</tbody></table></div>
  </div>
  ${GRADE_LEGEND}
  <div class="foot-bar"><button class="btn" onclick="go(3)">← 그룹</button><button class="btn primary" onclick="go(5)">판재 구성 비교 →</button></div>`;
}
function confirmItem(it) { const id = it.replace(/\W/g, ''); const w = +$('#cw-' + id).value, h = +$('#ch-' + id).value; for (const p of S.pieces) if (p.item === it && p.conf === 'C') { if (p.kind === 'rect') { p.base = Nest.genPoly('rect', { w, h }); p.area = Nest.area(p.base); } p.conf = 'H'; } S.confirmed[it] = true; for (const d of CATALOG.drawings) for (const i of d.items) if (i.name === it) { i.conf = 'H'; } S.groups = Por.group(S.pieces, S.settings); for (const g of S.groups) { S.sims[g.key] = Por.simulateGroup(g, { ...S.opt, prefer: S.pick[g.key] || S.prefer }); S.sens[g.key] = Por.sensitivity(g, { ...S.opt, prefer: S.pick[g.key] || S.prefer }, S.opt.pct); } S.lines = Por.lines(S.groups, S.sims, S.sens); toast(`${it} 확정값 반영`); renderCP(); }
function step5() {
  if (!S.analyzed) analyze();
  const tot = m => S.groups.reduce((a, g) => { const r = S.sims[g.key][m]; return { n: a.n + r.stats.n, kg: a.kg + r.stats.kg, area: a.area + r.stats.area, pa: a.pa + r.stats.area * r.stats.util }; }, { n: 0, kg: 0, area: 0, pa: 0 });
  const T = { std: tot('std'), custom: tot('custom'), mix: tot('mix') }; const picked = S.groups.reduce((a, g) => { const r = S.sims[g.key][S.pick[g.key] || S.prefer]; return { n: a.n + r.stats.n, kg: a.kg + r.stats.kg }; }, { n: 0, kg: 0 });
  return `<div class="row between" style="margin-bottom:10px"><div class="row"><span class="muted sm">전체 기본 방식</span><div class="seg">${[['std', '표준 판재'], ['custom', '커스텀 주문'], ['mix', '혼합(최적)']].map(([k, l]) => `<button class="${S.prefer === k ? 'on' : ''}" onclick="S.prefer='${k}';S.pick={};analyze();renderCP()">${l}</button>`).join('')}</div><span class="muted sm">· 그룹별로 다른 방식을 고를 수 있습니다</span></div>
    <div class="row"><label class="f" style="margin:0">가장자리 <input class="in xs" value="${S.opt.edge}" onchange="S.opt.edge=+this.value;analyze();renderCP()"></label><label class="f" style="margin:0">운반 maxL <input class="in xs" value="${S.opt.maxL}" onchange="S.opt.maxL=+this.value;analyze();renderCP()"></label><label class="f" style="margin:0"><input type="checkbox" ${S.opt.opt6 ? 'checked' : ''} onchange="S.opt.opt6=this.checked;analyze();renderCP()"> 6T 1829×6096 옵션</label></div></div>
  <div class="grid g4" style="margin-bottom:14px">${[['std', '전부 표준'], ['custom', '전부 커스텀'], ['mix', '전부 혼합']].map(([k, l]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${T[k].n}장</div><div class="s">${kgF(T[k].kg)} · 사용률 ${(100 * T[k].pa / Math.max(1, T[k].area)).toFixed(0)}%</div></div>`).join('')}<div class="kpi ok"><div class="l">현재 선택 (그룹별)</div><div class="v">${picked.n}장</div><div class="s">${kgF(picked.kg)} · 구매요청 라인 기준</div></div></div>
  ${S.groups.map((g, i) => { const s = S.sims[g.key]; const cur = S.pick[g.key] || S.prefer; const sizes = r => Object.entries((Object.values(r.byGroup)[0] || {}).sizes || {}).map(([k, n]) => `${k} ×${n}`).join(', ') || '-'; return `<div class="card tight" style="margin-bottom:10px"><div class="cmp"><div><div class="row"><span class="dot" style="background:${Por.matColor(g.mat)}"></span><b>G${i + 1} ${g.mat} t${g.t}</b><span class="pill">${g.cutLabel} ${g.gap}</span>${g.maker ? `<span class="pill gold">${g.maker}</span>` : ''}${g.route !== 'plate' ? '<span class="pill ok">코일 경로 병행</span>' : ''}</div><div class="sm muted" style="margin:4px 0 6px">조각 ${g.pieces.length} · 순중량 ${kgF(g.kg)} · ${S.sens[g.key].range ? `<span style="color:var(--warn)">C 확인 전 ${S.sens[g.key].range[0]}~${S.sens[g.key].range[1]}장</span>` : '장수 확정 가능'}</div>${Nest.layoutSVG(s[cur], g.pieces, { width: 300 })}</div>
    ${[['std', '표준 판재'], ['custom', '커스텀 주문'], ['mix', '혼합']].map(([k, l]) => { const r = s[k]; return `<div class="opt ${cur === k ? 'on' : ''}" onclick="S.pick['${g.key}']='${k}';S.sims['${g.key}']=Por.simulateGroup(S.groups[${i}],{...S.opt,prefer:'${k}'});S.lines=Por.lines(S.groups,S.sims,S.sens);S.quotes=null;renderCP()">${cur === k ? '<span class="pick">선택</span>' : ''}<div class="t">${l}</div><div class="v">${r.stats.n}장 <span class="sm muted" style="font-weight:600">${kgF(r.stats.kg)}</span></div><div class="bar"><i class="${r.stats.util > .6 ? 'ok' : r.stats.util > .4 ? '' : 'warn'}" style="width:${Math.round(r.stats.util * 100)}%"></i></div><div class="s">사용률 ${(r.stats.util * 100).toFixed(0)}% · ${sizes(r)}${r.unplaced.length ? ` · <span style="color:var(--bad)">미배치 ${r.unplaced.length}</span>` : ''}</div></div>`; }).join('')}</div></div>`; }).join('')}
  <div class="foot-bar"><button class="btn" onclick="go(4)">← 신뢰등급</button><button class="btn primary" onclick="go(6)">구매요청 라인 생성 →</button></div>`;
}
function step6() {
  if (!S.analyzed) analyze();
  const pl = S.lines.filter(l => l.type === 'PLATE'), cl = S.lines.filter(l => l.type === 'COIL');
  const row = l => `<tr class="${l.hold ? 'hold' : ''}"><td class="mono xs">${l.id}</td><td><span class="pill ${l.type === 'PLATE' ? 'violet' : 'ok'}">${l.type === 'PLATE' ? '판재' : '코일'}</span></td><td>${l.mat}</td><td class="num">t${l.t}</td><td>${l.cut}</td><td class="mono">${l.size}${l.type === 'PLATE' ? ` <span class="xs muted">${l.kind}</span>` : ''}</td><td class="num"><b>${l.qtyRange ? `${l.qtyRange[0]}~${l.qtyRange[1]}` : l.qty}</b></td><td class="num">${l.kgRange ? `${kgF(l.kgRange[0])}~${kgF(l.kgRange[1])}` : kgF(l.kg)}</td><td>${l.maker}</td><td class="center">L${l.level}</td><td><span class="grade ${l.conf}">${l.conf}</span></td><td class="sm muted">${l.basis.slice(0, 3).join(', ')}${l.basis.length > 3 ? ` 외 ${l.basis.length - 3}` : ''}${l.note ? ' · ' + l.note : ''}</td><td>${l.hold ? '<span class="pill warn">확인 보류</span>' : '<span class="pill ok">확정 가능</span>'}</td></tr>`;
  const head = `<thead><tr><th>ID</th><th>구분</th><th>재질</th><th class="num">두께</th><th>절단</th><th>규격 (W × L / 폭 × 길이)</th><th class="num">수량·범위</th><th class="num">중량</th><th>제조사</th><th>레벨</th><th>신뢰</th><th>근거 부품</th><th>상태</th></tr></thead>`;
  return `<div class="grid g4" style="margin-bottom:12px"><div class="kpi"><div class="l">판재 라인</div><div class="v">${pl.length}</div><div class="s">${pl.reduce((s, l) => s + (l.qtyRange ? l.qtyRange[1] : l.qty), 0)}장 · ${kgF(pl.reduce((s, l) => s + l.kg, 0))}</div></div><div class="kpi ok"><div class="l">코일 라인 (C1)</div><div class="v">${cl.length}</div><div class="s">${cl.reduce((s, l) => s + l.qty, 0)} EA · ${kgF(cl.reduce((s, l) => s + l.kg, 0))}</div></div><div class="kpi warn"><div class="l">확인 보류 라인</div><div class="v">${S.lines.filter(l => l.hold).length}</div><div class="s">C 확인 전 수량 범위</div></div><div class="kpi"><div class="l">근거 조각</div><div class="v">${S.pieces.length}</div><div class="s">배치 그림 첨부 가능</div></div></div>
  <div class="card tight" style="margin-bottom:10px"><h3><span class="ic">${I('plate')}</span>판재 라인 — 판재 공급사(제철소·유통사·지정 제조사)에 견적</h3><table class="tbl">${head}<tbody>${pl.map(row).join('') || '<tr><td colspan="13" class="muted">없음</td></tr>'}</tbody></table></div>
  <div class="card tight"><h3><span class="ic">${I('strips')}</span>코일 라인 — 전개 포락 치수를 스트립 폭 × 길이 × 수량으로 변환, 입점 코일센터에 견적 (C1)</h3><table class="tbl">${head}<tbody>${cl.map(row).join('') || '<tr><td colspan="13" class="muted">코일 경로 그룹 없음 (③에서 조달 경로를 “둘 다/코일”로)</td></tr>'}</tbody></table><p class="muted sm" style="margin:8px 0 0">같은 그룹이 판재 라인과 코일 라인 양쪽에 있으면 통합 견적 비교에서 <b>실질 비용</b>으로 한쪽을 고릅니다(C2). 구매사 자사 잔재가 등록돼 있으면 먼저 배정하고 부족분만 견적합니다.</p></div>
  ${GRADE_LEGEND}
  <div class="foot-bar"><button class="btn" onclick="go(5)">← 판재 구성</button><button class="btn" onclick="S.added=true;renderList();toast('구매요청 목록에 ' + S.lines.length + '개 라인 합류');tab('list')">구매요청에 담기</button><button class="btn primary" onclick="S.added=true;requestQuotes();tab('cmp')">견적 요청 → 통합 견적 비교</button></div>`;
}

/* ---------------- 탭3 통합 견적 비교 (C2) ---------------- */
function requestQuotes() {
  if (!S.analyzed) analyze();
  const coilQuotes = []; const groupsWithCoil = [...new Set(S.lines.filter(l => l.type === 'COIL').map(l => l.group))];
  for (const gk of groupsWithCoil) { const ls = S.lines.filter(l => l.type === 'COIL' && l.group === gk); const orders = ls.map(l => Coil.normalize({ id: l.id, channel: 'drawing', buyer: DATA.por.buyer, fields: { mat: l.mat, t: l.t, w: l.w, len: l.len, qty: l.qty, maker: l.maker !== '-' ? l.maker : undefined }, grade: l.conf }));
    for (const c of DATA.centers) { if (!c.onboard) continue; if (!c.mats.includes(ls[0].mat) || ls[0].t < c.tRange[0] || ls[0].t > c.tRange[1]) continue; const inv = JSON.parse(JSON.stringify(c.inventory)); const res = Coil.combine(orders, inv, c.equip, {}); if (!res.patterns.length) continue; const quote = Coil.quote(res, c.policy, orders); coilQuotes.push({ group: gk, center: c.name, centerId: c.id, res, quote, orders }); } }
  S.quotes = Por.compare(S.lines, DATA.plateSuppliers, coilQuotes); S.chosen = {}; for (const r of S.quotes) if (r.best) S.chosen[r.group] = r.best.name;
}
function renderCmp() {
  if (!S.quotes) { $('#cmpBody').innerHTML = `<div class="hint">아직 견적 요청 전입니다. <a href="#" onclick="tab('cp');go(6);return false">구매요청 라인</a>에서 “견적 요청”을 누르면 판재 공급사와 입점 코일센터의 견적이 이 화면에 모입니다.</div>`; return; }
  const rows = S.quotes; const sum = (f) => rows.reduce((s, r) => s + (f(r) || 0), 0);
  const chosenAmt = sum(r => (r.options.find(o => o.name === S.chosen[r.group]) || r.best || {}).amount); const allPlate = sum(r => (r.options.filter(o => o.kind === 'plate')[0] || {}).amount || (r.best || {}).amount); const allCoil = sum(r => (r.options.filter(o => o.kind === 'coil')[0] || r.options.filter(o => o.kind === 'plate')[0] || {}).amount);
  const bestAmt = sum(r => (r.best || {}).amount);
  $('#cmpBody').innerHTML = `<div class="notice" style="margin-bottom:12px">판재 라인은 판재 공급사에, 코일 라인은 <b>입점 코일센터의 실시간 재고로 폭·길이 조합 → 추정 견적</b>이 자동 회신됩니다. 구매사에는 견적 결과만 보이고 센터 재고 목록은 공개되지 않습니다. 같은 그룹은 <b>부품 세트당 실질 비용(손실·잔재·운송 반영)</b>으로 판재/코일 중 하나를 고릅니다.</div>
  <div class="grid g4" style="margin-bottom:14px"><div class="kpi"><div class="l">전부 판재 공급사</div><div class="v">${won(allPlate)}</div><div class="s">기존 방식 (설계자 CP → 판재 발주)</div></div><div class="kpi"><div class="l">코일 가능 그룹은 코일센터</div><div class="v">${won(allCoil)}</div><div class="s">C1 경로 전부 채택</div></div><div class="kpi ok"><div class="l">최적 조합 (그룹별 최저)</div><div class="v">${won(bestAmt)}</div><div class="s">절감 ${won(allPlate - bestAmt)} (${allPlate ? ((allPlate - bestAmt) / allPlate * 100).toFixed(1) : 0}%)</div></div><div class="kpi warn"><div class="l">현재 선택</div><div class="v">${won(chosenAmt)}</div><div class="s">선택을 바꾸면 갱신</div></div></div>
  ${rows.map(r => `<div class="card tight" style="margin-bottom:10px"><div class="row between" style="margin-bottom:8px"><div class="row"><span class="dot" style="background:${Por.matColor(r.mat)}"></span><b>${r.mat} t${r.t}</b><span class="pill violet">판재 ${r.plate.length}라인 · ${kgF(r.plateKg)}</span>${r.coil.length ? `<span class="pill ok">코일 ${r.coil.length}라인</span>` : ''}${r.saving > 0 ? `<span class="pill gold">최저-최고 차 ${won(r.saving)}</span>` : ''}</div><span class="muted sm">선택: <b>${S.chosen[r.group] || '-'}</b></span></div>
    <div class="qrow">${r.options.map(o => `<div class="qopt ${r.best && o.name === r.best.name ? 'best' : ''} ${S.chosen[r.group] === o.name ? 'on' : ''}" onclick="S.chosen['${r.group}']='${o.name}';renderCmp()"><div class="row between"><span class="nm">${o.name}</span><span class="pill ${o.kind === 'coil' ? 'ok' : 'violet'}">${o.kind === 'coil' ? '코일센터' : '판재'}</span></div><div class="amt">${won(o.amount)}</div><div class="muted">₩${fmt(o.unit)}/kg · ${o.kg ? kgF(o.kg) : ''} · 납기 ${o.lead}일</div>${o.kind === 'coil' ? `<div class="muted">손실 ${(o.loss * 100).toFixed(1)}% · 잔재 사용 ${o.remnant}롤${o.shortage ? ` · <span style="color:var(--warn)">부족 ${o.shortage}건</span>` : ''}</div>` : `<div class="muted">${r.plate.map(l => l.size + '×' + (l.qtyRange ? l.qtyRange.join('~') : l.qty)).join(', ')}</div>`}${r.best && o.name === r.best.name ? '<div class="pill ok" style="margin-top:4px">최저 실질 비용</div>' : ''}</div>`).join('') || '<span class="muted sm">견적 없음</span>'}</div></div>`).join('')}
  <div class="foot-bar"><button class="btn" onclick="tab('cp');go(6)">← 라인 편집</button><button class="btn" onclick="openDrawer('견적 상세 (코일센터 패턴)', cmpDetail())">코일 조합 상세</button><button class="btn primary" onclick="toast('선택한 공급사로 발주 진행 — 발주 후 판재·코일 라인의 납기·입고·잔재를 도면·부품 단위로 추적합니다 (C2)')">선택 공급사로 발주 진행</button></div>`;
}
function cmpDetail() { const out = []; for (const r of S.quotes) { } return `<p class="muted sm">코일센터 측 조합 결과는 센터 앱에서만 상세히 보입니다(재고 비공개). 구매사에는 아래 요약만 제공됩니다.</p>` + S.quotes.map(r => `<h4 style="margin:12px 0 6px">${r.mat} t${r.t}</h4>` + r.options.filter(o => o.kind === 'coil').map(o => `<div class="row sm" style="padding:4px 0;border-bottom:1px solid #EEF2F7"><b>${o.name}</b><span>${won(o.amount)}</span><span class="muted">손실 ${(o.loss * 100).toFixed(1)}% · 잔재 ${o.remnant}롤 · 납기 ${o.lead}일</span></div>`).join('')).join(''); }

/* ---------------- boot ---------------- */
renderHead(); renderList(); renderCP();
