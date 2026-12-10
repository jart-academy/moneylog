import { store, uid, sampleTransactions } from './store.js';

/* ---------- 도우미 ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = (n) => `${Math.round(n).toLocaleString('ko-KR')}원`;
const shortWon = (n) => {
  const a = Math.abs(n);
  if (a >= 100000000) return `${+(n / 100000000).toFixed(1)}억`;
  if (a >= 10000) return `${Math.round(n / 10000).toLocaleString('ko-KR')}만`;
  return n.toLocaleString('ko-KR');
};
const pad = (n) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const thisMonth = () => todayStr().slice(0, 7);
const shiftMonth = (ym, delta) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const monthLabel = (ym) => { const [y, m] = ym.split('-').map(Number); return `${y}년 ${m}월`; };
const dayLabel = (ds) => {
  const [y, m, d] = ds.split('-').map(Number);
  const w = '일월화수목금토'[new Date(y, m - 1, d).getDay()];
  return `${m}월 ${d}일 (${w})`;
};
const parseAmount = (s) => Number(String(s).replace(/[^\d]/g, '')) || 0;

const PREFS_KEY = 'moneylog:prefs';
const prefs = (() => { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; } })();
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

const ui = {
  month: thisMonth(),
  filter: { type: 'all', member: 'all', q: '' },
  budgetEdit: false,
};

const view = $('#view');
const sheet = $('#sheet');
let installPrompt = null;

/* ---------- 데이터 계산 ---------- */
function lookup() {
  const d = store.get();
  const cats = new Map([...d.categories.expense, ...d.categories.income].map((c) => [c.id, c]));
  const members = new Map(d.members.map((m) => [m.id, m]));
  return {
    cat: (id) => cats.get(id) || { id, name: '미분류', icon: '❔' },
    member: (id) => members.get(id) || { id, name: '알 수 없음', color: '#868e96' },
  };
}

function monthTx(ym) {
  return store.get().transactions.filter((t) => t.date.startsWith(ym));
}

function totals(list) {
  let income = 0, expense = 0;
  for (const t of list) t.type === 'income' ? (income += t.amount) : (expense += t.amount);
  return { income, expense, left: income - expense, rate: income ? (income - expense) / income : 0 };
}

const sortTx = (a, b) => (b.date.localeCompare(a.date)) || (b.createdAt - a.createdAt);

/* ---------- 공통 조각 ---------- */
const monthSwitcher = () => `
  <div class="month">
    <button class="icon-btn" data-action="month" data-delta="-1" aria-label="이전 달">‹</button>
    <button class="month-label" data-action="month-today" title="이번 달로">${monthLabel(ui.month)}</button>
    <button class="icon-btn" data-action="month" data-delta="1" aria-label="다음 달">›</button>
  </div>`;

function txItem(t, L) {
  const c = L.cat(t.categoryId), m = L.member(t.memberId);
  const sign = t.type === 'income' ? '+' : '-';
  return `
    <li>
      <button class="tx" data-action="edit" data-id="${esc(t.id)}">
        <span class="tx-icon">${esc(c.icon)}</span>
        <span class="tx-main">
          <span class="tx-title">${esc(t.title || c.name)}</span>
          <span class="tx-sub">${esc(c.name)} · <span class="dot" style="--c:${esc(m.color)}"></span>${esc(m.name)}${t.method ? ' · ' + esc(t.method) : ''}</span>
        </span>
        <span class="tx-amt ${t.type}">${sign}${won(t.amount)}</span>
      </button>
    </li>`;
}

/* ---------- 홈 ---------- */
function renderHome() {
  const d = store.get();
  const L = lookup();
  const list = monthTx(ui.month);
  const T = totals(list);

  if (d.transactions.length === 0) {
    return `
      <header class="page-head"><h1>우리집 머니로그</h1></header>
      <section class="empty card">
        <div class="empty-emoji">👋</div>
        <h2>첫 내역을 적어볼까요?</h2>
        <p>오늘 쓴 돈, 들어온 돈을 한 줄씩 적으면<br>이번 달 흐름을 한눈에 보여드려요.</p>
        <div class="row-btns">
          <button class="btn primary" data-action="add">＋ 내역 추가</button>
          <button class="btn" data-action="sample">예시 데이터로 둘러보기</button>
        </div>
      </section>`;
  }

  // 카테고리별 지출
  const byCat = new Map();
  for (const t of list) if (t.type === 'expense') byCat.set(t.categoryId, (byCat.get(t.categoryId) || 0) + t.amount);
  const catRows = [...byCat].sort((a, b) => b[1] - a[1]);
  const maxCat = Math.max(1, ...catRows.map((r) => r[1]));

  // 예산
  const budgetTotal = d.categories.expense.reduce((s, c) => s + (c.budget || 0), 0);
  const budgetUse = budgetTotal ? T.expense / budgetTotal : 0;

  // 가족별
  const byMember = d.members.map((m) => {
    let e = 0, i = 0;
    for (const t of list) if (t.memberId === m.id) t.type === 'expense' ? (e += t.amount) : (i += t.amount);
    return { m, e, i };
  });

  const recent = [...list].sort(sortTx).slice(0, 5);

  return `
    <header class="page-head">
      <h1>우리집 머니로그</h1>
      ${monthSwitcher()}
    </header>

    <section class="stats">
      <div class="stat card"><span>수입</span><strong class="income">${won(T.income)}</strong></div>
      <div class="stat card"><span>지출</span><strong class="expense">${won(T.expense)}</strong></div>
      <div class="stat card"><span>남은 돈</span><strong class="${T.left < 0 ? 'neg' : ''}">${won(T.left)}</strong></div>
      <div class="stat card"><span>저축률</span><strong>${Math.round(T.rate * 100)}%</strong></div>
    </section>

    <div class="grid">
      <section class="card">
        <div class="card-head"><h2>이번 달 예산</h2><a href="#budget" class="link">자세히</a></div>
        <div class="meter ${budgetUse > 1 ? 'over' : budgetUse > 0.8 ? 'warn' : ''}"><i style="width:${Math.min(100, budgetUse * 100)}%"></i></div>
        <p class="muted">${won(T.expense)} / ${won(budgetTotal)} · ${budgetUse > 1 ? `<b class="neg">${won(T.expense - budgetTotal)} 초과</b>` : `${won(budgetTotal - T.expense)} 남음`}</p>
      </section>

      <section class="card">
        <div class="card-head"><h2>가족별</h2></div>
        <ul class="people">
          ${byMember.map(({ m, e, i }) => `
            <li><span class="dot lg" style="--c:${esc(m.color)}"></span><b>${esc(m.name)}</b>
              <span class="muted">${i ? `+${won(i)}` : ''}</span><span class="expense">${e ? `-${won(e)}` : '-'}</span></li>`).join('')}
        </ul>
      </section>

      <section class="card">
        <div class="card-head"><h2>어디에 많이 썼을까</h2></div>
        ${catRows.length ? `<ul class="bars">
          ${catRows.map(([id, v]) => { const c = L.cat(id); return `
            <li><span class="bar-label">${esc(c.icon)} ${esc(c.name)}</span>
              <span class="bar"><i style="width:${(v / maxCat) * 100}%"></i></span>
              <span class="bar-val">${won(v)}</span></li>`; }).join('')}
        </ul>` : '<p class="muted">이 달에는 아직 지출이 없어요.</p>'}
      </section>

      <section class="card">
        <div class="card-head"><h2>최근 6개월</h2>
          <span class="legend"><i class="lg-in"></i>수입 <i class="lg-out"></i>지출</span></div>
        ${trendChart()}
      </section>

      <section class="card span2">
        <div class="card-head"><h2>최근 내역</h2><a href="#list" class="link">전체 보기</a></div>
        ${recent.length ? `<ul class="tx-list">${recent.map((t) => txItem(t, L)).join('')}</ul>` : '<p class="muted">이 달에는 아직 내역이 없어요.</p>'}
      </section>
    </div>`;
}

function trendChart() {
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(ui.month, i - 5));
  const data = months.map((m) => ({ m, ...totals(monthTx(m)) }));
  const max = Math.max(1, ...data.flatMap((x) => [x.income, x.expense]));
  const W = 420, H = 210, top = 16, bottom = 28, left = 8, right = 8;
  const band = (W - left - right) / months.length;
  const bw = Math.min(22, band / 3.2);
  const h = H - top - bottom;
  const y = (v) => top + h - (v / max) * h;
  const bar = (x, v, cls) => {
    const bh = Math.max(v > 0 ? 2 : 0, (v / max) * h);
    return `<rect class="${cls}" x="${x}" y="${top + h - bh}" width="${bw}" height="${bh}" rx="4"><title>${won(v)}</title></rect>`;
  };
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="최근 6개월 수입과 지출">
    <line x1="${left}" x2="${W - right}" y1="${y(0)}" y2="${y(0)}" class="axis"/>
    ${data.map((x, i) => {
      const cx = left + band * i + band / 2;
      const cur = x.m === ui.month;
      return `<g>
        ${bar(cx - bw - 2, x.income, 'b-in')}${bar(cx + 2, x.expense, 'b-out')}
        <text x="${cx}" y="${H - 8}" text-anchor="middle" class="${cur ? 'cur' : ''}">${Number(x.m.slice(5))}월</text>
        ${x.expense ? `<text x="${cx + 2 + bw / 2}" y="${y(x.expense) - 4}" text-anchor="middle" class="val">${shortWon(x.expense)}</text>` : ''}
      </g>`;
    }).join('')}
  </svg>`;
}

/* ---------- 내역 ---------- */
function renderList() {
  const d = store.get();
  const L = lookup();
  const f = ui.filter;
  const q = f.q.trim().toLowerCase();
  const list = monthTx(ui.month)
    .filter((t) => f.type === 'all' || t.type === f.type)
    .filter((t) => f.member === 'all' || t.memberId === f.member)
    .filter((t) => !q || [t.title, t.memo, L.cat(t.categoryId).name, t.method].join(' ').toLowerCase().includes(q))
    .sort(sortTx);
  const T = totals(list);

  const groups = new Map();
  for (const t of list) (groups.get(t.date) || groups.set(t.date, []).get(t.date)).push(t);

  return `
    <header class="page-head">
      <h1>내역</h1>
      ${monthSwitcher()}
    </header>

    <section class="filters">
      <input type="search" class="search" placeholder="내용, 메모, 카테고리 검색" value="${esc(f.q)}" data-input="q" aria-label="검색">
      <div class="chips">
        ${[['all', '전체'], ['expense', '지출'], ['income', '수입']].map(([v, l]) =>
          `<button class="chip ${f.type === v ? 'on' : ''}" data-action="filter-type" data-v="${v}">${l}</button>`).join('')}
        <span class="sep"></span>
        <button class="chip ${f.member === 'all' ? 'on' : ''}" data-action="filter-member" data-v="all">모두</button>
        ${d.members.map((m) => `<button class="chip ${f.member === m.id ? 'on' : ''}" data-action="filter-member" data-v="${esc(m.id)}"><span class="dot" style="--c:${esc(m.color)}"></span>${esc(m.name)}</button>`).join('')}
      </div>
      <p class="muted sum-line">${list.length}건 · 수입 <b class="income">${won(T.income)}</b> · 지출 <b class="expense">${won(T.expense)}</b></p>
    </section>

    ${list.length ? [...groups].map(([date, items]) => {
      const t = totals(items);
      return `<section class="day card">
        <div class="day-head"><b>${dayLabel(date)}</b><span class="muted">${t.income ? `+${won(t.income)} ` : ''}${t.expense ? `-${won(t.expense)}` : ''}</span></div>
        <ul class="tx-list">${items.map((x) => txItem(x, L)).join('')}</ul>
      </section>`;
    }).join('') : `<section class="empty card"><p>조건에 맞는 내역이 없어요.</p><button class="btn primary" data-action="add">＋ 내역 추가</button></section>`}`;
}

/* ---------- 예산 ---------- */
function renderBudget() {
  const d = store.get();
  const list = monthTx(ui.month).filter((t) => t.type === 'expense');
  const spent = new Map();
  for (const t of list) spent.set(t.categoryId, (spent.get(t.categoryId) || 0) + t.amount);
  const total = d.categories.expense.reduce((s, c) => s + (c.budget || 0), 0);
  const used = list.reduce((s, t) => s + t.amount, 0);
  const edit = ui.budgetEdit;

  return `
    <header class="page-head">
      <h1>예산</h1>
      ${monthSwitcher()}
    </header>

    <section class="card budget-total">
      <div class="card-head"><h2>전체 예산</h2>
        <button class="btn sm ${edit ? 'primary' : ''}" data-action="budget-edit">${edit ? '완료' : '예산 편집'}</button></div>
      <strong class="big">${won(used)} <span class="muted">/ ${won(total)}</span></strong>
      <div class="meter ${used > total ? 'over' : used > total * 0.8 ? 'warn' : ''}"><i style="width:${total ? Math.min(100, (used / total) * 100) : 0}%"></i></div>
      <p class="muted">${used > total ? `<b class="neg">${won(used - total)} 초과했어요</b>` : `${won(total - used)} 더 쓸 수 있어요`}</p>
    </section>

    <section class="card">
      <ul class="budget-list">
        ${d.categories.expense.map((c) => {
          const s = spent.get(c.id) || 0, b = c.budget || 0, r = b ? s / b : (s ? 1.01 : 0);
          return `<li>
            <div class="b-top"><span>${esc(c.icon)} ${esc(c.name)}</span>
              ${edit
                ? `<label class="b-input"><input inputmode="numeric" value="${b ? b.toLocaleString('ko-KR') : ''}" placeholder="0" data-budget="${esc(c.id)}" aria-label="${esc(c.name)} 예산">원</label>`
                : `<span class="muted">${won(s)} / ${won(b)}</span>`}
            </div>
            <div class="meter ${r > 1 ? 'over' : r > 0.8 ? 'warn' : ''}"><i style="width:${Math.min(100, r * 100)}%"></i></div>
            ${!edit ? `<div class="b-foot muted">${b ? (s > b ? `<b class="neg">${won(s - b)} 초과</b>` : `${won(b - s)} 남음 · ${Math.round(r * 100)}%`) : '예산 없음'}</div>` : ''}
          </li>`;
        }).join('')}
      </ul>
    </section>`;
}

/* ---------- 설정 ---------- */
function renderSettings() {
  const d = store.get();
  const catEditor = (kind, title) => `
    <section class="card">
      <div class="card-head"><h2>${title}</h2><button class="btn sm" data-action="add-cat" data-kind="${kind}">＋ 추가</button></div>
      <ul class="edit-list">
        ${d.categories[kind].map((c) => `<li>
          <input class="emoji-in" value="${esc(c.icon)}" data-edit="cat-icon" data-kind="${kind}" data-id="${esc(c.id)}" aria-label="아이콘" maxlength="4">
          <input value="${esc(c.name)}" data-edit="cat-name" data-kind="${kind}" data-id="${esc(c.id)}" aria-label="이름">
          <button class="icon-btn danger" data-action="del-cat" data-kind="${kind}" data-id="${esc(c.id)}" aria-label="${esc(c.name)} 삭제">✕</button>
        </li>`).join('')}
      </ul>
    </section>`;

  return `
    <header class="page-head"><h1>설정</h1></header>
    <div class="grid">
      <section class="card">
        <div class="card-head"><h2>가족 구성원</h2><button class="btn sm" data-action="add-member">＋ 추가</button></div>
        <ul class="edit-list">
          ${d.members.map((m) => `<li>
            <input type="color" value="${esc(m.color)}" data-edit="member-color" data-id="${esc(m.id)}" aria-label="색">
            <input value="${esc(m.name)}" data-edit="member-name" data-id="${esc(m.id)}" aria-label="이름">
            <button class="icon-btn danger" data-action="del-member" data-id="${esc(m.id)}" aria-label="${esc(m.name)} 삭제">✕</button>
          </li>`).join('')}
        </ul>
      </section>

      <section class="card">
        <div class="card-head"><h2>결제수단</h2><button class="btn sm" data-action="add-method">＋ 추가</button></div>
        <ul class="edit-list">
          ${d.methods.map((m, i) => `<li>
            <input value="${esc(m)}" data-edit="method" data-i="${i}" aria-label="결제수단">
            <button class="icon-btn danger" data-action="del-method" data-i="${i}" aria-label="${esc(m)} 삭제">✕</button>
          </li>`).join('')}
        </ul>
      </section>

      ${catEditor('expense', '지출 카테고리')}
      ${catEditor('income', '수입 카테고리')}

      <section class="card span2">
        <div class="card-head"><h2>데이터</h2></div>
        <p class="muted">지금은 이 기기에만 저장돼요. 다른 기기로 옮길 때는 백업 파일을 저장해서 불러오세요.</p>
        <div class="row-btns">
          <button class="btn" data-action="export-json">백업 파일 저장</button>
          <label class="btn">백업 불러오기<input type="file" accept="application/json,.json" data-input="import" hidden></label>
          <button class="btn" data-action="export-csv">엑셀용 CSV 내보내기</button>
          <button class="btn" data-action="sample">예시 데이터 넣기</button>
          <button class="btn danger" data-action="reset">전체 초기화</button>
        </div>
      </section>

      <section class="card span2">
        <div class="card-head"><h2>앱 설치</h2></div>
        ${installPrompt
          ? `<p class="muted">이 기기에 머니로그를 앱으로 설치할 수 있어요.</p><button class="btn primary" data-action="install">앱 설치하기</button>`
          : `<p class="muted">안드로이드: 크롬 메뉴(⋮) → <b>홈 화면에 추가</b> 또는 <b>앱 설치</b><br>윈도우: 크롬·엣지 주소창 오른쪽의 <b>설치</b> 아이콘</p>`}
      </section>
    </div>`;
}

/* ---------- 입력 시트 ---------- */
let draft = null;

function openSheet(tx) {
  const d = store.get();
  draft = tx ? { ...tx } : {
    id: null, type: 'expense', amount: 0, categoryId: null, title: '',
    date: ui.month === thisMonth() ? todayStr() : `${ui.month}-01`,
    memberId: prefs.memberId && d.members.some((m) => m.id === prefs.memberId) ? prefs.memberId : d.members[0]?.id,
    method: prefs.method && d.methods.includes(prefs.method) ? prefs.method : d.methods[0] || '',
    memo: '',
  };
  renderSheet();
  sheet.showModal();
  if (!tx) setTimeout(() => $('#f-amount')?.focus(), 50);
}

function renderSheet() {
  const d = store.get();
  const t = draft;
  const cats = d.categories[t.type];
  sheet.innerHTML = `
    <form method="dialog" class="form" data-form="tx" novalidate>
      <div class="sheet-head">
        <h2>${t.id ? '내역 수정' : '새 내역'}</h2>
        <button type="button" class="icon-btn" data-action="close" aria-label="닫기">✕</button>
      </div>

      <div class="seg" role="tablist">
        <button type="button" class="${t.type === 'expense' ? 'on expense' : ''}" data-action="set-type" data-v="expense">지출</button>
        <button type="button" class="${t.type === 'income' ? 'on income' : ''}" data-action="set-type" data-v="income">수입</button>
      </div>

      <label class="amount">
        <input id="f-amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${t.amount ? t.amount.toLocaleString('ko-KR') : ''}" data-input="amount" aria-label="금액">
        <span>원</span>
      </label>
      <div class="quick">
        ${[1000, 10000, 50000, 100000].map((v) => `<button type="button" class="chip" data-action="add-amount" data-v="${v}">+${shortWon(v)}</button>`).join('')}
        <button type="button" class="chip" data-action="add-amount" data-v="0">지우기</button>
      </div>

      <fieldset>
        <legend>카테고리</legend>
        <div class="cat-grid">
          ${cats.map((c) => `<button type="button" class="cat ${t.categoryId === c.id ? 'on' : ''}" data-action="set-cat" data-v="${esc(c.id)}"><span>${esc(c.icon)}</span>${esc(c.name)}</button>`).join('')}
        </div>
      </fieldset>

      <div class="two">
        <label>내용<input id="f-title" value="${esc(t.title)}" placeholder="예: 마트 장보기" maxlength="60"></label>
        <label>날짜<input id="f-date" type="date" value="${esc(t.date)}" required></label>
      </div>

      <fieldset>
        <legend>누가</legend>
        <div class="chips">
          ${d.members.map((m) => `<button type="button" class="chip ${t.memberId === m.id ? 'on' : ''}" data-action="set-member" data-v="${esc(m.id)}"><span class="dot" style="--c:${esc(m.color)}"></span>${esc(m.name)}</button>`).join('')}
        </div>
      </fieldset>

      <fieldset>
        <legend>결제수단</legend>
        <div class="chips">
          ${d.methods.map((m) => `<button type="button" class="chip ${t.method === m ? 'on' : ''}" data-action="set-method" data-v="${esc(m)}">${esc(m)}</button>`).join('')}
        </div>
      </fieldset>

      <label>메모<textarea id="f-memo" rows="2" placeholder="선택">${esc(t.memo)}</textarea></label>

      <p class="form-err" id="f-err" role="alert"></p>

      <div class="sheet-foot">
        ${t.id ? '<button type="button" class="btn danger" data-action="delete">삭제</button>' : ''}
        <button type="button" class="btn primary grow" data-action="save">저장</button>
      </div>
    </form>`;
}

function readSheetFields() {
  draft.title = $('#f-title').value.trim();
  draft.date = $('#f-date').value;
  draft.memo = $('#f-memo').value.trim();
  draft.amount = parseAmount($('#f-amount').value);
}

function saveSheet() {
  readSheetFields();
  const err = $('#f-err');
  if (!draft.amount) return (err.textContent = '금액을 입력해 주세요.'), $('#f-amount').focus();
  if (!draft.categoryId) return (err.textContent = '카테고리를 골라 주세요.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) return (err.textContent = '날짜를 확인해 주세요.');
  const isNew = !draft.id;
  store.saveTx({ ...draft, id: draft.id || uid() });
  prefs.memberId = draft.memberId; prefs.method = draft.method; savePrefs();
  ui.month = draft.date.slice(0, 7);
  sheet.close();
  toast(isNew ? '저장했어요' : '수정했어요');
}

/* ---------- 내보내기 ---------- */
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCsv() {
  const L = lookup();
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['날짜', '구분', '카테고리', '내용', '금액', '누가', '결제수단', '메모']];
  for (const t of [...store.get().transactions].sort((a, b) => a.date.localeCompare(b.date))) {
    rows.push([t.date, t.type === 'income' ? '수입' : '지출', L.cat(t.categoryId).name, t.title, t.amount, L.member(t.memberId).name, t.method, t.memo]);
  }
  download(`머니로그_${todayStr()}.csv`, '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
}

/* ---------- 화면 그리기 ---------- */
const routes = { home: renderHome, list: renderList, budget: renderBudget, settings: renderSettings };
const route = () => (location.hash.slice(1) in routes ? location.hash.slice(1) : 'home');

function render({ keepFocus = false } = {}) {
  const r = route();
  const active = keepFocus ? document.activeElement : null;
  const focusKey = active?.dataset?.input || active?.dataset?.edit;
  const focusId = active?.dataset?.id;
  const caret = active?.selectionStart;

  view.innerHTML = routes[r]();
  $$('.nav a').forEach((a) => a.classList.toggle('on', a.dataset.route === r));

  if (focusKey) {
    const sel = `[data-${active.dataset.input ? 'input' : 'edit'}="${focusKey}"]${focusId ? `[data-id="${focusId}"]` : ''}`;
    const el = $(sel, view);
    if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch {} }
  }
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ---------- 이벤트 ---------- */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]');
  if (!b) {
    if (e.target === sheet) sheet.close(); // 바깥 클릭 시 닫기
    return;
  }
  const a = b.dataset.action, v = b.dataset.v;
  const d = store.get();

  switch (a) {
    case 'add': openSheet(null); break;
    case 'edit': openSheet(d.transactions.find((t) => t.id === b.dataset.id)); break;
    case 'close': sheet.close(); break;
    case 'month': ui.month = shiftMonth(ui.month, Number(b.dataset.delta)); render(); break;
    case 'month-today': ui.month = thisMonth(); render(); break;
    case 'filter-type': ui.filter.type = v; render(); break;
    case 'filter-member': ui.filter.member = v; render(); break;
    case 'budget-edit': ui.budgetEdit = !ui.budgetEdit; render(); break;

    // 입력 시트
    case 'set-type':
      readSheetFields();
      if (draft.type !== v) { draft.type = v; draft.categoryId = null; }
      renderSheet(); break;
    case 'set-cat': draft.categoryId = v; $$('.cat', sheet).forEach((x) => x.classList.toggle('on', x === b)); $('#f-err').textContent = ''; break;
    case 'set-member': draft.memberId = v; $$('[data-action="set-member"]', sheet).forEach((x) => x.classList.toggle('on', x === b)); break;
    case 'set-method': draft.method = v; $$('[data-action="set-method"]', sheet).forEach((x) => x.classList.toggle('on', x === b)); break;
    case 'add-amount': {
      const inp = $('#f-amount');
      const n = Number(v) ? parseAmount(inp.value) + Number(v) : 0;
      inp.value = n ? n.toLocaleString('ko-KR') : '';
      break;
    }
    case 'save': saveSheet(); break;
    case 'delete':
      if (confirm('이 내역을 삭제할까요?')) { store.deleteTx(draft.id); sheet.close(); toast('삭제했어요'); }
      break;

    // 설정
    case 'add-member': store.update((x) => x.members.push({ id: uid(), name: '새 가족', color: '#7950f2' })); break;
    case 'del-member': {
      const used = d.transactions.some((t) => t.memberId === b.dataset.id);
      if (d.members.length <= 1) return toast('구성원은 한 명 이상 있어야 해요');
      if (confirm(used ? '이 사람이 적은 내역은 "알 수 없음"으로 보여요. 삭제할까요?' : '삭제할까요?'))
        store.update((x) => { x.members = x.members.filter((m) => m.id !== b.dataset.id); });
      break;
    }
    case 'add-method': store.update((x) => x.methods.push('새 결제수단')); break;
    case 'del-method': store.update((x) => x.methods.splice(Number(b.dataset.i), 1)); break;
    case 'add-cat': store.update((x) => x.categories[b.dataset.kind].push(
      b.dataset.kind === 'expense' ? { id: uid(), name: '새 카테고리', icon: '🏷️', budget: 0 } : { id: uid(), name: '새 카테고리', icon: '🏷️' })); break;
    case 'del-cat': {
      const { kind, id } = b.dataset;
      if (d.categories[kind].length <= 1) return toast('카테고리는 하나 이상 있어야 해요');
      const used = d.transactions.some((t) => t.categoryId === id);
      if (confirm(used ? '이 카테고리의 내역은 "미분류"로 보여요. 삭제할까요?' : '삭제할까요?'))
        store.update((x) => { x.categories[kind] = x.categories[kind].filter((c) => c.id !== id); });
      break;
    }
    case 'export-json': download(`머니로그_백업_${todayStr()}.json`, JSON.stringify(d, null, 2), 'application/json'); break;
    case 'export-csv': exportCsv(); break;
    case 'sample': {
      const m = thisMonth();
      if (d.transactions.some((t) => t.date.startsWith(m)) && !confirm('이번 달에 예시 내역 14건을 더할까요?')) return;
      store.update((x) => x.transactions.push(...sampleTransactions(m), ...sampleTransactions(shiftMonth(m, -1)).filter((_, i) => i % 2 === 0 || i < 3)));
      ui.month = m; location.hash = '#home'; toast('예시 데이터를 넣었어요'); break;
    }
    case 'reset':
      if (confirm('모든 내역과 설정을 지우고 처음 상태로 돌릴까요? 되돌릴 수 없어요.')) { store.reset(); toast('초기화했어요'); }
      break;
    case 'install':
      installPrompt?.prompt();
      installPrompt?.userChoice.finally(() => { installPrompt = null; render(); });
      break;
  }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.input === 'amount') {
    const n = parseAmount(el.value);
    el.value = n ? n.toLocaleString('ko-KR') : '';
    $('#f-err').textContent = '';
  } else if (el.dataset.input === 'q') {
    ui.filter.q = el.value; render({ keepFocus: true });
  } else if (el.dataset.budget) {
    const n = parseAmount(el.value);
    el.value = n ? n.toLocaleString('ko-KR') : '';
  }
});

// 설정 편집은 입력을 마쳤을 때(change) 저장
document.addEventListener('change', (e) => {
  const el = e.target, k = el.dataset.edit;
  if (el.dataset.budget) {
    store.update((x) => { const c = x.categories.expense.find((c) => c.id === el.dataset.budget); if (c) c.budget = parseAmount(el.value); });
    return;
  }
  if (el.dataset.input === 'import' && el.files[0]) {
    el.files[0].text().then((txt) => {
      try {
        const next = JSON.parse(txt);
        if (confirm(`백업의 내역 ${next.transactions?.length ?? 0}건으로 지금 데이터를 바꿀까요?`)) { store.replaceAll(next); toast('불러왔어요'); }
      } catch (err) { alert(err.message || '파일을 읽지 못했어요.'); }
    });
    return;
  }
  if (!k) return;
  const val = el.value.trim();
  store.update((x) => {
    if (k === 'member-name' && val) x.members.find((m) => m.id === el.dataset.id).name = val;
    if (k === 'member-color') x.members.find((m) => m.id === el.dataset.id).color = val;
    if (k === 'method' && val) {
      const i = Number(el.dataset.i), old = x.methods[i];
      x.methods[i] = val;
      x.transactions.forEach((t) => { if (t.method === old) t.method = val; });
    }
    if (k === 'cat-name' && val) x.categories[el.dataset.kind].find((c) => c.id === el.dataset.id).name = val;
    if (k === 'cat-icon' && val) x.categories[el.dataset.kind].find((c) => c.id === el.dataset.id).icon = val;
  });
});

// 단축키: N = 새 내역
document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'n' && !sheet.open && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !e.ctrlKey && !e.metaKey) {
    e.preventDefault(); openSheet(null);
  }
});

sheet.addEventListener('close', () => { draft = null; });
store.subscribe(() => render());
window.addEventListener('hashchange', () => { render(); view.focus({ preventScroll: true }); window.scrollTo(0, 0); });

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; if (route() === 'settings') render(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// 앱 바로가기(manifest shortcuts)로 열었을 때
if (new URLSearchParams(location.search).get('action') === 'add') setTimeout(() => openSheet(null), 100);

render();
