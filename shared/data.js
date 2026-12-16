/* ============================================================================
   shared/data.js — 프로토타입 샘플 데이터 (가상). 실제 연동 시 API/엑셀 동기화로 대체.
   - 코일센터 3곳(입점 판매사) 재고·설비·단가 정책
   - 다채널 주문 샘플 (자재톡 / 이메일 / 팩스 / 자체웹 / 구성A 도면 유래)
   - 판재 공급사 견적 단가 (C2 비교용)
   ========================================================================== */
const DATA = {
  today: '2026-12-08',
  por: { no: 'POR_F2612-0007', buyer: '(주)케이디엠텍', pm: '박선자', project: 'S-2120 Duplex 분리기 · D-1203 석션 세퍼레이터', due: '2027-01-15', site: '울산 온산공장', avl: 'AVL-SN-2610-001 · 한화토탈에너지스(대산) 발주처 R2' },

  centers: [
    { id: 'CC-01', name: '울산스틸코일(주)', region: '울산·경남', link: 'API', linkState: 'ok', since: '2026-11-20', mats: ['SUS304', 'SUS316L', 'A240-S31803', 'A240-304', 'SPCC', 'SS400'], tRange: [0.5, 9], onboard: true, freight: 120000,
      equip: { minSlit: 50, knives: 14, edgeTrim: 8, speed: 70 },
      policy: { price: { 'A240-S31803|8': 7200, 'A240-S31803|10': 7100, 'A240-304|6': 5100, 'A240-304|8': 5000, 'SUS304|2': 4900, 'SUS304|3': 4850, 'SUS304': 4800, 'SUS316L|2': 7600, 'SUS316L': 7500, 'SPCC|1.6': 1250, 'SPCC': 1200, 'SS400': 1050, 'SS400|3.2': 1080, 'A283-C|6': 1150 }, procPerTon: 42000, feeTable: { base: { SUS: 45, 'CS-HR': 35, 'CS-CR': 20 } }, freight: 120000, remnantDiscount: 0.1, margin: 0.06, validDays: 7 },
      inventory: [
        { id: 'UC-2401', mat: 'A240-S31803', t: 8, width: 1524, kg: 9800, kind: 'master', maker: 'POSCO', heat: 'H24A118', age: 35, defects: [] },
        { id: 'UC-2402', mat: 'A240-S31803', t: 8, width: 1250, kg: 6100, kind: 'master', maker: 'OUTOKUMPU', heat: 'OK9921', age: 60, defects: [] },
        { id: 'UC-2388', mat: 'A240-S31803', t: 8, width: 640, kg: 920, kind: 'remnant', maker: 'POSCO', heat: 'H24A090', age: 140, defects: [] },
        { id: 'UC-2391', mat: 'A240-S31803', t: 8, width: 455, kg: 610, kind: 'remnant', maker: 'POSCO', heat: 'H24A090', age: 120, defects: [] },
        { id: 'UC-2395', mat: 'A240-S31803', t: 8, width: 1524, kg: 1850, kind: 'remnant', maker: 'POSCO', heat: 'H24A101', age: 95, defects: [[0, 1200]] },
        { id: 'UC-2410', mat: 'A240-304', t: 6, width: 1219, kg: 7400, kind: 'master', maker: 'POSCO', heat: 'H24C311', age: 20, defects: [] },
        { id: 'UC-2366', mat: 'A240-304', t: 6, width: 520, kg: 480, kind: 'remnant', maker: 'POSCO', heat: 'H24C222', age: 160, defects: [] },
        { id: 'UC-2420', mat: 'SUS304', t: 2, width: 1219, kg: 8200, kind: 'master', maker: 'POSCO', heat: 'H24D005', age: 12, defects: [] },
        { id: 'UC-2421', mat: 'SUS304', t: 2, width: 1000, kg: 5600, kind: 'master', maker: 'POSCO', heat: 'H24D006', age: 12, defects: [] },
        { id: 'UC-2370', mat: 'SUS304', t: 2, width: 380, kg: 310, kind: 'remnant', maker: 'POSCO', heat: 'H24C870', age: 200, defects: [] },
        { id: 'UC-2422', mat: 'SUS304', t: 3, width: 1219, kg: 9100, kind: 'master', maker: 'POSCO', heat: 'H24D010', age: 8, defects: [] },
        { id: 'UC-2430', mat: 'SUS316L', t: 2, width: 1219, kg: 6900, kind: 'master', maker: 'OUTOKUMPU', heat: 'OK9950', age: 40, defects: [] },
        { id: 'UC-2440', mat: 'SPCC', t: 1.6, width: 1219, kg: 12000, kind: 'master', maker: '현대제철', heat: 'HD2611', age: 5, defects: [] },
        { id: 'UC-2441', mat: 'SPCC', t: 1.6, width: 700, kg: 1500, kind: 'remnant', maker: '현대제철', heat: 'HD2590', age: 75, defects: [] },
        { id: 'UC-2450', mat: 'A283-C', t: 6, width: 1500, kg: 10500, kind: 'master', maker: '동국제강', heat: 'DK7781', age: 18, defects: [] },
        { id: 'UC-2460', mat: 'SS400', t: 3.2, width: 1219, kg: 9500, kind: 'master', maker: '현대제철', heat: 'HD2633', age: 14, defects: [] },
        { id: 'UC-2399', mat: 'SS400', t: 3.2, width: 560, kg: 900, kind: 'remnant', maker: '현대제철', heat: 'HD2570', age: 130, defects: [] }
      ],
      inbound: [{ mat: 'SUS304', t: 2, width: 1219, kg: 15000, eta: '2026-12-22' }] },
    { id: 'CC-02', name: '동남코일가공', region: '부산·경남', link: 'EXCEL', linkState: 'ok', since: '2026-12-01', mats: ['SUS304', 'A240-S31803', 'SPCC', 'SS400', 'A283-C'], tRange: [0.8, 6], onboard: true, freight: 180000,
      equip: { minSlit: 60, knives: 10, edgeTrim: 12, speed: 55 },
      policy: { price: { 'A240-S31803|8': 7050, 'A240-304|6': 5000, 'SUS304|2': 4750, 'SUS304': 4700, 'SPCC': 1180, 'SS400': 1020, 'A283-C|6': 1120 }, procPerTon: 38000, feeTable: { base: { SUS: 42, 'CS-HR': 32, 'CS-CR': 18 }, smallLot: 25 }, freight: 180000, remnantDiscount: 0.12, margin: 0.05, validDays: 5 },
      inventory: [
        { id: 'DN-0911', mat: 'A240-304', t: 6, width: 1500, kg: 8800, kind: 'master', maker: 'POSCO', heat: 'H24C330', age: 30, defects: [] },
        { id: 'DN-0890', mat: 'A240-304', t: 6, width: 610, kg: 720, kind: 'remnant', maker: 'POSCO', heat: 'H24C301', age: 110, defects: [] },
        { id: 'DN-0920', mat: 'SUS304', t: 2, width: 1219, kg: 7000, kind: 'master', maker: 'POSCO', heat: 'H24D020', age: 15, defects: [] },
        { id: 'DN-0931', mat: 'SPCC', t: 1.6, width: 1219, kg: 9000, kind: 'master', maker: 'POSCO', heat: 'P2611A', age: 9, defects: [] },
        { id: 'DN-0940', mat: 'A283-C', t: 6, width: 1500, kg: 7600, kind: 'master', maker: '동국제강', heat: 'DK7790', age: 22, defects: [] },
        { id: 'DN-0875', mat: 'A240-S31803', t: 8, width: 1000, kg: 2400, kind: 'remnant', maker: 'OUTOKUMPU', heat: 'OK9902', age: 130, defects: [] }
      ], inbound: [] },
    { id: 'CC-03', name: '포항스테인리스센터', region: '포항·대구', link: 'API', linkState: 'pending', since: '2026-12-05', mats: ['SUS304', 'SUS316L', 'A240-S31803', 'A240-304'], tRange: [0.5, 12], onboard: false, freight: 220000,
      equip: { minSlit: 50, knives: 16, edgeTrim: 8, speed: 80 },
      policy: { price: { 'A240-S31803|8': 6950, 'A240-304|6': 4950, 'SUS304|2': 4700, 'SUS304': 4650, 'SUS316L': 7350 }, procPerTon: 40000, feeTable: { base: { SUS: 43, 'CS-HR': 34, 'CS-CR': 20 } }, freight: 220000, remnantDiscount: 0.1, margin: 0.06, validDays: 7 },
      inventory: [
        { id: 'PH-1101', mat: 'A240-S31803', t: 8, width: 2000, kg: 14000, kind: 'master', maker: 'POSCO', heat: 'H24A200', age: 25, defects: [] },
        { id: 'PH-1102', mat: 'A240-304', t: 6, width: 1524, kg: 9200, kind: 'master', maker: 'POSCO', heat: 'H24C400', age: 25, defects: [] },
        { id: 'PH-1090', mat: 'A240-304', t: 6, width: 480, kg: 400, kind: 'remnant', maker: 'POSCO', heat: 'H24C380', age: 150, defects: [] }
      ], inbound: [] }
  ],

  /* 다채널 주문 샘플 (코일센터 CC-01 주문함) */
  orders: [
    { id: 'ORD-2612-031', channel: 'jjtalk', buyer: '(주)케이디엠텍', fields: { mat: 'A240-304', t: 6, w: 400, len: 1200, qty: 20, due: '2027-01-10', pack: 'STEEL BAND', storageDays: 0 }, note: '구성A 도면 유래 (S-2120 보온 링 t6)', grade: 'B', state: 'new' },
    { id: 'ORD-2612-032', channel: 'email', buyer: '대성엔지니어링', text: 'SUS304 2.0T 1219 x 2438 50매 납기 12/20 부탁드립니다. POSCO 재질 희망', state: 'new' },
    { id: 'ORD-2612-033', channel: 'fax', buyer: '삼화기공', text: 'SUS304 2.0T 600 x 2000 120매', state: 'new' },
    { id: 'ORD-2612-034', channel: 'web', buyer: '한빛산업', fields: { mat: 'SPCC', t: 1.6, w: 350, len: 1500, qty: 400, due: '2026-12-18', split: 2, pack: '지포장', storageDays: 10 }, state: 'new' },
    { id: 'ORD-2612-035', channel: 'kakao', buyer: '우성정밀', text: '316L 2t 폭 500 길이 1000 짜리 30장 가능할까요?', state: 'new' },
    { id: 'ORD-2612-036', channel: 'phone', buyer: '경일철강', text: 'SS400 3.2T 슬리팅 폭 180 5톤', state: 'new' },
    { id: 'ORD-2612-037', channel: 'fax', buyer: '대원스틸', text: 'SPCC 1.6T 슬리팅 폭 220 2톤 납기 12/24', state: 'new' },
    { id: 'ORD-2612-028', channel: 'jjtalk', buyer: '(주)에스엘티이', fields: { mat: 'A283-C', t: 6, w: 900, len: 1800, qty: 24, due: '2026-12-30' }, state: 'quoted', quoteId: 'Q-2612-0141' },
    { id: 'ORD-2612-025', channel: 'email', buyer: '삼화기공', fields: { mat: 'SUS304', t: 3, w: 1219, len: 2438, qty: 30, due: '2026-12-15' }, state: 'won', quoteId: 'Q-2612-0138' }
  ],

  /* 판재 공급사 (C2 비교) — kg당 단가(원) */
  plateSuppliers: [
    { supplier: '포스코 울산유통(판재)', unitKg: { 'A240-S31803|8': 7400, 'A240-S31803|10': 7300, 'A240-S31803|12': 7300, 'A240-304|6': 5300, 'A240-304|8': 5200, 'A283-C|6': 1250, 'A283-C|10': 1280, 'A283-C|40': 1350, 'A283-C': 1300, 'A516-70': 1300, 'SA240-304L': 5600, 'A240-S31803': 7400, 'A240-304': 5300 }, freight: 150000, leadDays: 10, kind: 'plate' },
    { supplier: '대한특수강(커스텀 주문)', unitKg: { 'A240-S31803|8': 7650, 'A240-S31803|10': 7550, 'A240-S31803|12': 7550, 'A240-304|6': 5450, 'A240-304|8': 5350, 'A283-C|6': 1300, 'A283-C|10': 1320, 'A283-C|40': 1380, 'A283-C': 1340, 'A516-70': 1340, 'SA240-304L': 5750, 'A240-S31803': 7650, 'A240-304': 5450 }, freight: 90000, leadDays: 21, kind: 'plate' }
  ],

  channelLabel: { jjtalk: '자재톡', email: '이메일', fax: '팩스', web: '자체웹', kakao: '메신저', phone: '전화', drawing: '도면(구성A)', manual: '직접입력' }
};
if (typeof module !== 'undefined') module.exports = DATA;
