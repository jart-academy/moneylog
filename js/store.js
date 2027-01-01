// 데이터 저장소: 지금은 이 기기(localStorage)에 저장합니다.
// 나중에 가족 동기화(Supabase 등)를 붙일 때는 이 파일의 load/persist만 바꾸면 됩니다.

const KEY = 'moneylog:v1';

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

export function defaultData() {
  return {
    version: 1,
    members: [
      { id: 'm-mom', name: '엄마', color: '#e64980' },
      { id: 'm-dad', name: '아빠', color: '#228be6' },
      { id: 'm-kid', name: '아이', color: '#f59f00' },
      { id: 'm-all', name: '공용', color: '#12b886' },
    ],
    categories: {
      expense: [
        { id: 'c-food', name: '식비', icon: '🍚', budget: 800000 },
        { id: 'c-grocery', name: '장보기·식료품', icon: '🥬', budget: 0 },
        { id: 'c-mart', name: '장보기·생활용품', icon: '🛒', budget: 0 },
        { id: 'c-eat', name: '외식·카페', icon: '☕', budget: 300000 },
        { id: 'c-home', name: '주거·관리비', icon: '🏠', budget: 350000 },
        { id: 'c-util', name: '공과금', icon: '🧾', budget: 0 },
        { id: 'c-phone', name: '통신', icon: '📱', budget: 120000 },
        { id: 'c-car', name: '교통', icon: '🚌', budget: 150000 },
        { id: 'c-carcare', name: '차량 유지', icon: '🚗', budget: 100000 },
        { id: 'c-life', name: '구독케어', icon: '🔄', budget: 100000 },
        { id: 'c-health', name: '의료·건강', icon: '💊', budget: 100000 },
        { id: 'c-edu', name: '교육·육아', icon: '📚', budget: 500000 },
        { id: 'c-fun', name: '문화·여가', icon: '🎬', budget: 150000 },
        { id: 'c-shop', name: '쇼핑·의류', icon: '👕', budget: 200000 },
        { id: 'c-beauty', name: '미용', icon: '💇', budget: 0 },
        { id: 'c-gift', name: '경조사·선물', icon: '🎁', budget: 100000 },
        { id: 'c-ins', name: '보험', icon: '🛡️', budget: 300000 },
        { id: 'c-interest', name: '이자·상환', icon: '💸', budget: 0 },
        { id: 'c-etc', name: '기타', icon: '📦', budget: 100000 },
      ],
      income: [
        { id: 'i-salary', name: '월급', icon: '💼' },
        { id: 'i-side', name: '부수입', icon: '💰' },
        { id: 'i-etc', name: '기타수입', icon: '✨' },
      ],
    },
    methods: ['체크카드', '현금', '김포페이', '계좌이체', '신용카드', '자동이체', '간편결제'],
    transactions: [],
  };
}

export function sampleTransactions(month) {
  // month: 'YYYY-MM'
  const d = (day) => `${month}-${String(day).padStart(2, '0')}`;
  const rows = [
    [2, 'expense', 'c-home', '아파트 관리비', 285000, 'm-all', '계좌이체', '난방비 포함'],
    [3, 'expense', 'c-food', '마트 장보기', 132400, 'm-mom', '체크카드', ''],
    [4, 'expense', 'c-phone', '가족 휴대폰 요금', 98000, 'm-all', '자동이체', ''],
    [5, 'expense', 'c-eat', '주말 가족 외식', 68000, 'm-dad', '신용카드', ''],
    [6, 'expense', 'c-edu', '피아노 학원', 180000, 'm-mom', '계좌이체', ''],
    [7, 'expense', 'c-carcare', '주유', 72000, 'm-dad', '신용카드', ''],
    [8, 'expense', 'c-mart', '세제·휴지', 34500, 'm-mom', '간편결제', ''],
    [8, 'expense', 'c-life', '정수기 렌탈', 29900, 'm-mom', '자동이체', ''],
    [8, 'expense', 'c-eat', '친구랑 카페', 9800, 'm-kid', '현금', '용돈에서'],
    [9, 'expense', 'c-health', '소아과 진료', 12000, 'm-mom', '체크카드', ''],
    [10, 'expense', 'c-ins', '실비보험', 156000, 'm-all', '자동이체', ''],
    [10, 'expense', 'c-fun', '영화 관람', 42000, 'm-all', '신용카드', ''],
  ];
  const now = Date.now();
  return rows.map(([day, type, categoryId, title, amount, memberId, method, memo], i) => ({
    id: uid(), date: d(day), type, categoryId, title, amount, memberId, method, memo,
    createdAt: now + i, updatedAt: now + i,
  }));
}

// 저장 위치: 로그인 안 하면 'moneylog:v1'(이 기기), 가족 연동 중이면 'moneylog:family:<가족ID>'(가족 기록의 오프라인 사본)
let storageKey = KEY;

function load(key = storageKey) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return key === KEY ? defaultData() : null;
    const data = JSON.parse(raw);
    return validate(data) ? data : (key === KEY ? defaultData() : null);
  } catch {
    return key === KEY ? defaultData() : null;
  }
}

export function validate(d) {
  return d && typeof d === 'object' && Array.isArray(d.members) && Array.isArray(d.transactions)
    && d.categories && Array.isArray(d.categories.expense) && Array.isArray(d.categories.income)
    && Array.isArray(d.methods);
}

let data = load();
const listeners = new Set();
// 가족 연동 중일 때 서버로 보내는 통로 (sync.js가 연결). 없으면 이 기기에만 저장.
let adapter = null;

const settingsOf = (d) => ({ members: d.members, categories: d.categories, methods: d.methods });

function persist() {
  localStorage.setItem(storageKey, JSON.stringify(data));
  listeners.forEach((fn) => fn(data));
}

// 바뀐 내역과 설정을 찾아 서버로 보냄
function pushChanges(before, after) {
  if (!adapter) return;
  const prev = new Map(before.transactions.map((t) => [t.id, JSON.stringify(t)]));
  const upserts = [], deletes = [];
  for (const t of after.transactions) if (prev.get(t.id) !== JSON.stringify(t)) upserts.push(t);
  const now = new Set(after.transactions.map((t) => t.id));
  for (const id of prev.keys()) if (!now.has(id)) deletes.push(id);
  const settingsChanged = JSON.stringify(settingsOf(before)) !== JSON.stringify(settingsOf(after));
  adapter.push({ upserts, deletes, settings: settingsChanged ? settingsOf(after) : null });
}

function change(fn) {
  const before = adapter ? JSON.parse(JSON.stringify(data)) : null;
  fn();
  persist();
  if (before) pushChanges(before, data);
}

export const store = {
  get: () => data,
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  isShared: () => !!adapter,

  saveTx(tx) {
    change(() => {
      const now = Date.now();
      const i = data.transactions.findIndex((t) => t.id === tx.id);
      if (i >= 0) data.transactions[i] = { ...data.transactions[i], ...tx, updatedAt: now };
      else data.transactions.push({ ...tx, id: tx.id || uid(), createdAt: now, updatedAt: now });
    });
  },
  deleteTx(id) {
    change(() => { data.transactions = data.transactions.filter((t) => t.id !== id); });
  },
  update(mutator) {
    change(() => mutator(data));
  },
  replaceAll(next) {
    if (!validate(next)) throw new Error('올바른 머니로그 백업 파일이 아니에요.');
    change(() => { data = next; });
  },
  reset() {
    if (adapter) throw new Error('가족 가계부는 초기화할 수 없어요.');
    data = defaultData();
    persist();
  },

  // ---- 가족 연동용 (sync.js에서만 사용) ----
  personal: () => load(KEY),
  // 가족 가계부로 전환: 저장해 둔 사본이 있으면 바로 보여주고, 서버 내용이 오면 갱신
  attachShared(key, pushFn) {
    storageKey = key;
    adapter = { push: pushFn };
    const cached = load(key);
    if (cached) { data = cached; listeners.forEach((fn) => fn(data)); }
  },
  applyRemote(next) {
    data = next;
    persist();
  },
  // 이 기기 저장으로 돌아가기
  detachShared() {
    adapter = null;
    storageKey = KEY;
    data = load(KEY);
    listeners.forEach((fn) => fn(data));
  },
};
