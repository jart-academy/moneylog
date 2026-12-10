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
      { id: 'm-all', name: '함께', color: '#12b886' },
    ],
    categories: {
      expense: [
        { id: 'c-food', name: '식비', icon: '🍚', budget: 800000 },
        { id: 'c-eat', name: '외식·카페', icon: '☕', budget: 300000 },
        { id: 'c-home', name: '주거·관리비', icon: '🏠', budget: 350000 },
        { id: 'c-phone', name: '통신', icon: '📱', budget: 120000 },
        { id: 'c-car', name: '교통·차량', icon: '🚗', budget: 250000 },
        { id: 'c-life', name: '생활용품', icon: '🧻', budget: 100000 },
        { id: 'c-health', name: '의료·건강', icon: '💊', budget: 100000 },
        { id: 'c-edu', name: '교육·육아', icon: '📚', budget: 500000 },
        { id: 'c-fun', name: '문화·여가', icon: '🎬', budget: 150000 },
        { id: 'c-shop', name: '쇼핑·의류', icon: '👕', budget: 200000 },
        { id: 'c-gift', name: '경조사·선물', icon: '🎁', budget: 100000 },
        { id: 'c-ins', name: '보험', icon: '🛡️', budget: 300000 },
        { id: 'c-etc', name: '기타', icon: '📦', budget: 100000 },
      ],
      income: [
        { id: 'i-salary', name: '월급', icon: '💼' },
        { id: 'i-side', name: '부수입', icon: '💰' },
        { id: 'i-etc', name: '기타수입', icon: '✨' },
      ],
    },
    methods: ['신용카드', '체크카드', '현금', '계좌이체', '자동이체', '간편결제'],
    transactions: [],
  };
}

export function sampleTransactions(month) {
  // month: 'YYYY-MM'
  const d = (day) => `${month}-${String(day).padStart(2, '0')}`;
  const rows = [
    [1, 'income', 'i-salary', '급여', 3800000, 'm-dad', '계좌이체', ''],
    [1, 'income', 'i-salary', '급여', 2900000, 'm-mom', '계좌이체', ''],
    [2, 'expense', 'c-home', '아파트 관리비', 285000, 'm-all', '계좌이체', '난방비 포함'],
    [3, 'expense', 'c-food', '마트 장보기', 132400, 'm-mom', '체크카드', ''],
    [4, 'expense', 'c-phone', '가족 휴대폰 요금', 98000, 'm-all', '자동이체', ''],
    [5, 'expense', 'c-eat', '주말 가족 외식', 68000, 'm-dad', '신용카드', ''],
    [6, 'expense', 'c-edu', '피아노 학원', 180000, 'm-mom', '계좌이체', ''],
    [7, 'expense', 'c-car', '주유', 72000, 'm-dad', '신용카드', ''],
    [8, 'expense', 'c-life', '세제·휴지', 34500, 'm-mom', '간편결제', ''],
    [8, 'expense', 'c-eat', '친구랑 카페', 9800, 'm-kid', '현금', '용돈에서'],
    [9, 'expense', 'c-health', '소아과 진료', 12000, 'm-mom', '체크카드', ''],
    [9, 'income', 'i-side', '중고거래 판매', 45000, 'm-mom', '간편결제', '유모차'],
    [10, 'expense', 'c-ins', '실비보험', 156000, 'm-all', '자동이체', ''],
    [10, 'expense', 'c-fun', '영화 관람', 42000, 'm-all', '신용카드', ''],
  ];
  const now = Date.now();
  return rows.map(([day, type, categoryId, title, amount, memberId, method, memo], i) => ({
    id: uid(), date: d(day), type, categoryId, title, amount, memberId, method, memo,
    createdAt: now + i, updatedAt: now + i,
  }));
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultData();
    const data = JSON.parse(raw);
    return validate(data) ? data : defaultData();
  } catch {
    return defaultData();
  }
}

export function validate(d) {
  return d && typeof d === 'object' && Array.isArray(d.members) && Array.isArray(d.transactions)
    && d.categories && Array.isArray(d.categories.expense) && Array.isArray(d.categories.income)
    && Array.isArray(d.methods);
}

let data = load();
const listeners = new Set();

function persist() {
  localStorage.setItem(KEY, JSON.stringify(data));
  listeners.forEach((fn) => fn(data));
}

export const store = {
  get: () => data,
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),

  saveTx(tx) {
    const now = Date.now();
    const i = data.transactions.findIndex((t) => t.id === tx.id);
    if (i >= 0) data.transactions[i] = { ...data.transactions[i], ...tx, updatedAt: now };
    else data.transactions.push({ ...tx, id: tx.id || uid(), createdAt: now, updatedAt: now });
    persist();
  },
  deleteTx(id) {
    data.transactions = data.transactions.filter((t) => t.id !== id);
    persist();
  },
  update(mutator) {
    mutator(data);
    persist();
  },
  replaceAll(next) {
    if (!validate(next)) throw new Error('올바른 머니로그 백업 파일이 아니에요.');
    data = next;
    persist();
  },
  reset() {
    data = defaultData();
    persist();
  },
};
