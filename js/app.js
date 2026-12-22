import { store, uid, sampleTransactions } from './store.js';
import { sync, initSync, login, logout, createFamily, joinFamily, mergePersonal, setMyMember, addMeAsMember, markBackup,
  ingestUrl, createIngestKey, removeIngestKey, learnMerchant, removeUnparsed,
  renameFamily, renewInvite, removeAccount, leaveFamily, formatCode, pushStatus, enablePush, disablePush } from './sync.js';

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

/* ---------- 테마 (이 기기에만 저장) ---------- */
const THEME_MODES = [['auto', '자동'], ['light', '밝게'], ['dark', '어둡게']];
// 스타일: 기본 / 세련 / MZ (세련·MZ는 css/style-*.css를 덧입힘)
const THEME_STYLES = [
  ['basic', '기본', '깔끔한 민트', 'linear-gradient(135deg,#f4f6f8 0 55%,#0f9d7a 55%)'],
  ['refined', '세련', '모노톤 미니멀', 'linear-gradient(135deg,#f6f5f2 0 55%,#141414 55%)'],
  ['mz', 'MZ', '쨍한 파스텔', 'linear-gradient(135deg,#ffe14d 0 34%,#ff9ed1 34% 67%,#9fe0ff 67%)'],
];
const theme = () => {
  const t = { mode: 'auto', style: 'basic', ...(prefs.theme || {}) };
  if (!THEME_STYLES.some(([v]) => v === t.style)) t.style = 'basic';
  return t;
};
function applyTheme() {
  const t = theme(), root = document.documentElement;
  if (t.mode === 'auto') delete root.dataset.mode; else root.dataset.mode = t.mode;
  delete root.dataset.accent; // 예전 '포인트 색' 설정은 더 이상 쓰지 않음
  root.dataset.style = t.style;
  let link = document.getElementById('style-css');
  if (t.style === 'basic') link?.remove();
  else {
    if (!link) { link = document.createElement('link'); link.rel = 'stylesheet'; link.id = 'style-css'; document.head.appendChild(link); }
    const href = `css/style-${t.style}.css`;
    if (link.getAttribute('href') !== href) { link.setAttribute('href', href); link.addEventListener('load', () => applyThemeColor(), { once: true }); }
  }
  applyThemeColor();
}
function applyThemeColor() {
  const root = document.documentElement;
  // 휴대폰 상단 상태바 색도 맞추기
  requestAnimationFrame(() => {
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = bg; m.removeAttribute('media'); });
  });
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme());

const ui = {
  month: thisMonth(),
  filter: { type: 'all', q: '' },
  statsTab: 'all',   // 통계: all(전체 흐름) · cat(카테고리별)
  statsBase: 'prev', // 카테고리 비교 기준: prev(지난달) · avg3(3개월 평균) · yoy(작년 같은 달)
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
  // 수입은 쓰지 않음: 예전에 적은 수입 내역은 지우지 않고 화면에서만 숨김
  return store.get().transactions.filter((t) => t.type !== 'income' && t.date.startsWith(ym));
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
  const c = L.cat(t.categoryId);
  const sign = t.type === 'income' ? '+' : '-';
  return `
    <li>
      <button class="tx" data-action="edit" data-id="${esc(t.id)}">
        <span class="tx-icon">${esc(c.icon)}</span>
        <span class="tx-main">
          <span class="tx-title">${esc(t.title || c.name)}${t.auto ? ' <span class="auto-badge" title="결제 알림으로 자동 기록">💳 자동</span>' : ''}</span>
          <span class="tx-sub">${esc(c.name)}${t.method ? ' · ' + esc(t.method) : ''}</span>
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

  if (d.transactions.length === 0 && sync.state.status === 'loading') {
    return `
      <header class="page-head"><h1>우리집 머니로그</h1>${syncPill()}</header>
      <section class="empty card"><p>가계부를 불러오는 중이에요…</p></section>`;
  }
  if (d.transactions.length === 0) {
    return `
      <header class="page-head"><h1>우리집 머니로그</h1>${syncPill()}</header>
      ${installBanner()}
      <section class="empty card">
        <div class="empty-emoji">👋</div>
        <h2>첫 내역을 적어볼까요?</h2>
        <p>오늘 쓴 돈을 한 줄씩 적으면<br>이번 달 흐름을 한눈에 보여드려요.</p>
        <div class="row-btns">
          <button class="btn primary" data-action="add">＋ 내역 추가</button>
          ${store.isShared() ? '' : '<button class="btn" data-action="sample">예시 데이터로 둘러보기</button>'}
        </div>
      </section>`;
  }

  // 카테고리별 지출
  const byCat = new Map();
  for (const t of list) if (t.type === 'expense') byCat.set(t.categoryId, (byCat.get(t.categoryId) || 0) + t.amount);
  const catRows = [...byCat].sort((a, b) => b[1] - a[1]);
  const maxCat = Math.max(1, ...catRows.map((r) => r[1]));

  const recent = [...list].sort(sortTx).slice(0, 5);

  return `
    <header class="page-head">
      <div class="title-row"><h1>우리집 머니로그</h1>${syncPill()}</div>
      ${monthSwitcher()}
    </header>
    ${installBanner()}
    ${uncatBanner()}
    ${backupBanner()}

    <section class="stats one">
      <div class="stat card"><span>이번 달 지출</span><strong class="expense">${won(T.expense)}</strong></div>
    </section>

    <div class="grid">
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
        <div class="card-head"><h2>최근 내역</h2><a href="#list" class="link">전체 보기</a></div>
        ${recent.length ? `<ul class="tx-list">${recent.map((t) => txItem(t, L)).join('')}</ul>` : '<p class="muted">이 달에는 아직 내역이 없어요.</p>'}
      </section>
    </div>`;
}

function trendChart() {
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(ui.month, i - 5));
  const data = months.map((m) => ({ m, ...totals(monthTx(m)) }));
  const max = Math.max(1, ...data.map((x) => x.expense));
  const W = 420, H = 210, top = 16, bottom = 28, left = 8, right = 8;
  const band = (W - left - right) / months.length;
  const bw = Math.min(30, band / 2.2);
  const h = H - top - bottom;
  const y = (v) => top + h - (v / max) * h;
  const bar = (x, v, cls) => {
    const bh = Math.max(v > 0 ? 2 : 0, (v / max) * h);
    return `<rect class="${cls}" x="${x}" y="${top + h - bh}" width="${bw}" height="${bh}" rx="4"><title>${won(v)}</title></rect>`;
  };
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="최근 6개월 지출">
    <line x1="${left}" x2="${W - right}" y1="${y(0)}" y2="${y(0)}" class="axis"/>
    ${data.map((x, i) => {
      const cx = left + band * i + band / 2;
      const cur = x.m === ui.month;
      return `<g>
        ${bar(cx - bw / 2, x.expense, 'b-out')}
        <text x="${cx}" y="${H - 8}" text-anchor="middle" class="${cur ? 'cur' : ''}">${Number(x.m.slice(5))}월</text>
        ${x.expense ? `<text x="${cx}" y="${y(x.expense) - 4}" text-anchor="middle" class="val">${shortWon(x.expense)}</text>` : ''}
      </g>`;
    }).join('')}
  </svg>`;
}

/* ---------- 카테고리별 통계 ---------- */
// 한 달의 카테고리별 지출 합계
function catSums(ym) {
  const m = new Map();
  for (const t of monthTx(ym)) m.set(t.categoryId, (m.get(t.categoryId) || 0) + t.amount);
  return m;
}
const monthNum = (ym) => Number(ym.slice(5));

// 비교 기준: 지난달 · 3개월 평균(기록 있는 달만) · 작년 같은 달
function compareBase(kind) {
  if (kind === 'avg3') {
    const ms = [1, 2, 3].map((i) => shiftMonth(ui.month, -i));
    const used = ms.filter((m) => monthTx(m).length);
    const sum = new Map();
    for (const m of used) for (const [k, v] of catSums(m)) sum.set(k, (sum.get(k) || 0) + v);
    for (const [k, v] of sum) sum.set(k, Math.round(v / used.length));
    return { title: '평소와 비교', legend: `${monthNum(ms[2])}~${monthNum(ms[0])}월 평균`, sums: sum, has: used.length > 0 };
  }
  const m = shiftMonth(ui.month, kind === 'yoy' ? -12 : -1);
  return { title: kind === 'yoy' ? '작년과 비교' : '지난달과 비교', legend: kind === 'yoy' ? `작년 ${monthNum(m)}월` : `${monthNum(m)}월`, sums: catSums(m), has: monthTx(m).length > 0 };
}

const deltaBadge = (cur, base) => {
  const d = Math.round(cur - base);
  if (d === 0) return '<span class="delta eq">그대로</span>';
  return d > 0 ? `<span class="delta up">▲ ${won(d)}</span>` : `<span class="delta down">▼ ${won(-d)}</span>`;
};

function catCompare() {
  const L = lookup();
  const cur = catSums(ui.month);
  const base = compareBase(ui.statsBase);
  const ids = [...new Set([...cur.keys(), ...base.sums.keys()])];
  const rows = ids.map((id) => ({ id, c: cur.get(id) || 0, b: base.sums.get(id) || 0 }))
    .sort((x, y) => Math.abs(y.c - y.b) - Math.abs(x.c - x.b) || y.c - x.c);
  const max = Math.max(1, ...rows.flatMap((r) => [r.c, r.b]));
  const chips = [['prev', '지난달'], ['avg3', '3개월 평균'], ['yoy', `작년 ${monthNum(ui.month)}월`]]
    .map(([k, l]) => `<button class="chip ${ui.statsBase === k ? 'on' : ''}" data-action="stat-base" data-v="${k}">${l}</button>`).join('');
  return `
    <section class="card span2">
      <div class="card-head"><h2>${base.title}</h2></div>
      <div class="chips small base-chips">${chips}</div>
      ${rows.length ? `
        <div class="cmp-legend"><span><i class="cur"></i>${monthNum(ui.month)}월</span><span><i class="prev"></i>${esc(base.legend)}</span><span class="r">변화 큰 순</span></div>
        ${base.has ? '' : `<p class="muted small">${esc(base.legend)}에는 기록이 없어요.</p>`}
        <ul class="cmp">
          ${rows.map((r) => { const c = L.cat(r.id); return `<li><button class="cmp-row" data-action="stat-cat" data-id="${esc(r.id)}">
            <span class="nm">${esc(c.icon)} ${esc(c.name)}</span>
            <span class="v">${won(r.c)} ${deltaBadge(r.c, r.b)}</span>
            <span class="bb"><i class="cur" style="width:${(r.c / max) * 100}%"></i><i class="prev" style="width:${(r.b / max) * 100}%"></i></span>
          </button></li>`; }).join('')}
        </ul>
        <p class="muted small center">카테고리를 누르면 자세히 볼 수 있어요 ›</p>`
      : '<p class="muted">이 달과 비교할 달에 지출 기록이 없어요.</p>'}
    </section>`;
}

function renderCatDetail(id) {
  const L = lookup();
  const c = L.cat(id);
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(ui.month, i - 5));
  const vals = months.map((m) => catSums(m).get(id) || 0);
  const withData = months.filter((m) => monthTx(m).length);
  const avg = withData.length ? Math.round(months.reduce((s, m, i) => s + (withData.includes(m) ? vals[i] : 0), 0) / withData.length) : 0;
  const cur = vals[5];
  const list = monthTx(ui.month).filter((t) => t.categoryId === id).sort(sortTx);
  const pct = avg ? Math.round(((cur - avg) / avg) * 100) : 0;
  return `
    <header class="page-head">
      <div class="title-row"><button class="icon-btn back" data-action="stat-back" aria-label="뒤로">‹</button><h1>${esc(c.icon)} ${esc(c.name)}</h1></div>
      ${monthSwitcher()}
    </header>
    <section class="stats one">
      <div class="stat card"><span>${monthNum(ui.month)}월 지출<br><small class="muted">6개월 평균 ${won(avg)}</small></span><strong class="expense">${won(cur)}</strong></div>
    </section>
    <div class="grid">
      <section class="card">
        <div class="card-head"><h2>최근 6개월</h2>${avg && cur ? (pct === 0 ? '<span class="delta eq">평균과 같아요</span>'
          : `<span class="delta ${pct > 0 ? 'up' : 'down'}">평균보다 ${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}%</span>`) : ''}</div>
        ${catChart(months, vals, avg)}
      </section>
      <section class="card">
        <div class="card-head"><h2>${monthNum(ui.month)}월 내역 <span class="muted small">${list.length}건</span></h2></div>
        ${list.length ? `<ul class="tx-list">${list.map((t) => txItem(t, L)).join('')}</ul>` : '<p class="muted">이 달에는 이 카테고리 내역이 없어요.</p>'}
      </section>
    </div>`;
}

function catChart(months, vals, avg) {
  const max = Math.max(1, avg, ...vals);
  const W = 420, H = 210, top = 22, bottom = 28, left = 8, right = 8;
  const band = (W - left - right) / months.length;
  const bw = Math.min(34, band / 2);
  const h = H - top - bottom;
  const y = (v) => top + h - (v / max) * h;
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="최근 6개월 이 카테고리 지출">
    <line x1="${left}" x2="${W - right}" y1="${y(0)}" y2="${y(0)}" class="axis"/>
    ${months.map((m, i) => {
      const cx = left + band * i + band / 2;
      const v = vals[i], cur = m === ui.month;
      const bh = Math.max(v > 0 ? 2 : 0, (v / max) * h);
      return `<g>
        <rect class="b-out ${cur ? '' : 'dim'}" x="${cx - bw / 2}" y="${top + h - bh}" width="${bw}" height="${bh}" rx="5"><title>${won(v)}</title></rect>
        <text x="${cx}" y="${H - 8}" text-anchor="middle" class="${cur ? 'cur' : ''}">${monthNum(m)}월</text>
        ${v ? `<text x="${cx}" y="${y(v) - 5}" text-anchor="middle" class="val ${cur ? 'cur' : ''}">${shortWon(v)}</text>` : ''}
      </g>`;
    }).join('')}
    ${avg ? `<line x1="${left}" x2="${W - right}" y1="${y(avg)}" y2="${y(avg)}" class="avg-line"/>
      <text x="${left + 2}" y="${y(avg) - 5}" class="avg-label">평균 ${shortWon(avg)}</text>` : ''}
  </svg>`;
}

/* ---------- 내역 ---------- */
function renderList() {
  const d = store.get();
  const L = lookup();
  const f = ui.filter;
  const q = f.q.trim().toLowerCase();
  const list = monthTx(ui.month)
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
      <p class="muted sum-line">${list.length}건 · 지출 <b class="expense">${won(T.expense)}</b></p>
    </section>

    ${list.length ? [...groups].map(([date, items]) => {
      const t = totals(items);
      return `<section class="day card">
        <div class="day-head"><b>${dayLabel(date)}</b><span class="muted">${t.expense ? `-${won(t.expense)}` : ''}</span></div>
        <ul class="tx-list">${items.map((x) => txItem(x, L)).join('')}</ul>
      </section>`;
    }).join('') : `<section class="empty card"><p>조건에 맞는 내역이 없어요.</p><button class="btn primary" data-action="add">＋ 내역 추가</button></section>`}`;
}

/* ---------- 통계 ---------- */
function renderStats() {
  const catId = routeParts()[1];
  if (catId) return renderCatDetail(catId);
  const seg = `<div class="seg" role="tablist">
      <button role="tab" aria-selected="${ui.statsTab === 'all'}" class="${ui.statsTab === 'all' ? 'on' : ''}" data-action="stat-tab" data-v="all">전체 흐름</button>
      <button role="tab" aria-selected="${ui.statsTab === 'cat'}" class="${ui.statsTab === 'cat' ? 'on' : ''}" data-action="stat-tab" data-v="cat">카테고리별</button>
    </div>`;
  if (ui.statsTab === 'cat') return `
    <header class="page-head"><h1>통계</h1>${monthSwitcher()}</header>
    ${seg}
    <div class="grid">${catCompare()}</div>`;
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(ui.month, i - 5));
  const rows = months.map((m) => ({ m, e: totals(monthTx(m)).expense }));
  const withData = rows.filter((r) => r.e);
  const avg = withData.length ? Math.round(withData.reduce((s, r) => s + r.e, 0) / withData.length) : 0;
  return `
    <header class="page-head">
      <h1>통계</h1>
      ${monthSwitcher()}
    </header>
    ${seg}
    <section class="stats one">
      <div class="stat card"><span>월 평균 지출<br><small class="muted">최근 6개월 중 기록 있는 달</small></span><strong class="expense">${won(avg)}</strong></div>
    </section>
    <div class="grid">
      <section class="card">
        <div class="card-head"><h2>최근 6개월 지출</h2></div>
        ${trendChart()}
      </section>
      <section class="card">
        <div class="card-head"><h2>달별 지출</h2></div>
        <ul class="month-rows">
          ${[...rows].reverse().map((r) => `<li class="${r.m === ui.month ? 'cur' : ''}"><span>${monthLabel(r.m)}</span><b class="expense">${r.e ? won(r.e) : '-'}</b></li>`).join('')}
        </ul>
      </section>
    </div>`;
}

/* ---------- 설정 ---------- */
// 순서 바꾸기 ▲▼ 버튼
const moveBtns = (action, attrs, i, n, name) => `<span class="move-btns">
  <button type="button" class="icon-btn move" data-action="${action}" ${attrs} data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="${esc(name)} 위로">▲</button>
  <button type="button" class="icon-btn move" data-action="${action}" ${attrs} data-dir="1" ${i === n - 1 ? 'disabled' : ''} aria-label="${esc(name)} 아래로">▼</button></span>`;
let movedRow = null; // 방금 옮긴 줄을 잠깐 표시하고, 같은 버튼을 계속 누를 수 있게 포커스 유지
function swapAt(list, i, dir) {
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return false;
  [list[i], list[j]] = [list[j], list[i]];
  return true;
}
function afterMove() {
  if (!movedRow) return;
  const { row, dir } = movedRow; movedRow = null;
  const li = document.querySelector(`[data-row="${row}"]`);
  if (!li) return;
  li.classList.add('moved');
  setTimeout(() => li.classList.remove('moved'), 600);
  const btn = li.querySelector(`[data-dir="${dir}"]:not([disabled])`);
  btn?.focus({ preventScroll: true });
  li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function renderSettings() {
  const d = store.get();
  const catEditor = (kind, title) => `
    <section class="card">
      <div class="card-head"><h2>${title}</h2><button class="btn sm" data-action="add-cat" data-kind="${kind}">＋ 추가</button></div>
      <ul class="edit-list">
        ${d.categories[kind].map((c, i, arr) => `<li data-row="cat-${esc(c.id)}">
          <input class="emoji-in" value="${esc(c.icon)}" data-edit="cat-icon" data-kind="${kind}" data-id="${esc(c.id)}" aria-label="아이콘" maxlength="4">
          <input value="${esc(c.name)}" data-edit="cat-name" data-kind="${kind}" data-id="${esc(c.id)}" aria-label="이름">
          ${moveBtns('move-cat', `data-kind="${kind}" data-id="${esc(c.id)}"`, i, arr.length, c.name)}
          <button class="icon-btn danger" data-action="del-cat" data-kind="${kind}" data-id="${esc(c.id)}" aria-label="${esc(c.name)} 삭제">✕</button>
        </li>`).join('')}
      </ul>
    </section>`;

  return `
    <header class="page-head"><h1>설정</h1></header>
    <div class="grid">
      <section class="card span2">
        <div class="card-head"><h2>테마</h2><span class="muted small">이 기기에만 적용돼요</span></div>
        <div class="theme-row"><span class="muted small">스타일</span>
          <div class="style-picks">${THEME_STYLES.map(([v, l, sub, bg]) => `<button class="style-pick ${theme().style === v ? 'on' : ''}" data-action="theme-style" data-v="${v}" aria-pressed="${theme().style === v}">
            <span class="style-prev" style="background:${bg}"></span><b>${l}</b><span class="muted small">${sub}</span></button>`).join('')}</div></div>
        <div class="theme-row" data-mode-row><span class="muted small">화면 모드</span>
          <div class="chips">${THEME_MODES.map(([v, l]) => `<button class="chip ${theme().mode === v ? 'on' : ''}" data-action="theme-mode" data-v="${v}">${l}</button>`).join('')}</div></div>
      </section>

      <section class="card">
        <div class="card-head"><h2>가족 구성원</h2><button class="btn sm" data-action="add-member">＋ 추가</button></div>
        <ul class="edit-list">
          ${d.members.filter((m) => m.name !== '공용').map((m) => `<li>
            <input type="color" value="${esc(m.color)}" data-edit="member-color" data-id="${esc(m.id)}" aria-label="색">
            <input value="${esc(m.name)}" data-edit="member-name" data-id="${esc(m.id)}" aria-label="이름">
            <button class="icon-btn danger" data-action="del-member" data-id="${esc(m.id)}" aria-label="${esc(m.name)} 삭제">✕</button>
          </li>`).join('')}
        </ul>
      </section>

      <section class="card">
        <div class="card-head"><h2>결제수단</h2><button class="btn sm" data-action="add-method">＋ 추가</button></div>
        <ul class="edit-list">
          ${d.methods.map((m, i, arr) => `<li data-row="method-${i}">
            <input value="${esc(m)}" data-edit="method" data-i="${i}" aria-label="결제수단">
            ${moveBtns('move-method', `data-i="${i}"`, i, arr.length, m)}
            <button class="icon-btn danger" data-action="del-method" data-i="${i}" aria-label="${esc(m)} 삭제">✕</button>
          </li>`).join('')}
        </ul>
      </section>

      ${catEditor('expense', '지출 카테고리')}

      <section class="card span2">
        <div class="card-head"><h2>데이터 · 백업</h2></div>
        <p class="muted">${store.isShared()
          ? '가족 가계부는 구글 계정에 저장되고, 가족 모두에게 실시간으로 보여요. 백업 파일도 가끔 저장해 두세요.'
          : '지금은 이 기기에만 저장돼요. 다른 기기로 옮길 때는 백업 파일을 저장해서 불러오세요.'}</p>
        <div class="set-rows">
          <div class="set-row"><span>마지막 백업${store.isShared() ? ' <small>(가족 공용)</small>' : ''}<small>${backupInfo()}</small></span></div>
          <div class="set-row"><span>매달 백업 알림<small>백업한 지 ${BACKUP_DAYS}일이 지나면 홈 화면에 알려 드려요</small></span>
            <button class="switch ${backupRemindOn() ? 'on' : ''}" role="switch" aria-checked="${backupRemindOn()}" aria-label="매달 백업 알림" data-action="backup-remind"></button></div>
        </div>
        <div class="row-btns">
          <button class="btn primary" data-action="export-json">백업 파일 저장</button>
          <label class="btn">백업 불러오기<input type="file" accept="application/json,.json" data-input="import" hidden></label>
          <button class="btn" data-action="export-csv">엑셀용 CSV 내보내기</button>
          ${store.isShared() ? '' : '<button class="btn" data-action="sample">예시 데이터 넣기</button>'}
          ${store.isShared() ? '' : '<button class="btn danger" data-action="reset">전체 초기화</button>'}
        </div>
      </section>


      <section class="card span2">
        <div class="card-head"><h2>앱 설치</h2></div>
        ${installCardBody()}
      </section>

      ${ingestCard()}
      ${pushCard()}
      ${familyCard()}
    </div>`;
}

// 알림 카드: 가족 연동 중일 때만
/* ---------- 결제 알림 자동 등록 ---------- */
const ago = (at) => {
  const m = Math.floor((Date.now() - at) / 60000);
  return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`;
};
function ingestCard() {
  if (sync.state.status !== 'family') return '';
  const me = sync.state.me || {};
  const unparsed = sync.state.household?.unparsed || [];
  const head = `<div class="card-head"><h2>💳 결제 알림 자동 등록</h2></div>`;
  if (!me.ingestKey) return `
    <section class="card span2 ingest">${head}
      <p class="muted">카드·은행 결제 알림이 오면 금액·가게·시간을 읽어서 가족 가계부에 바로 적어 드려요.
        이 휴대폰에 자동화 앱(MacroDroid)을 한 번 설정하면 돼요.</p>
      <div class="row-btns"><button class="btn primary" data-action="ingest-create">연결 주소 만들기</button>
        <button class="btn" data-action="ingest-guide">연결 방법 보기</button></div>
      <p class="muted small">🔒 잔액·계좌번호·카드번호는 저장하지 않아요.</p>
    </section>`;
  const st = me.ingest?.lastAt
    ? `<span class="ok">● 연결됨</span> · 마지막 신호 ${ago(me.ingest.lastAt)}${me.ingest.count ? ` · 자동 기록 ${me.ingest.count}건` : ''}`
    : '<span class="warn-t">○ 아직 신호가 없어요</span> · 아래 연결 방법대로 설정해 주세요';
  return `
    <section class="card span2 ingest">${head}
      <div class="set-rows">
        <div class="set-row"><span>내 계정 연결<small>${st}</small></span></div>
      </div>
      <p class="muted small" style="margin:0 0 6px">내 연결 주소 · 자동화 앱에 붙여넣어요. 다른 사람에게 알려 주지 마세요.</p>
      <div class="url-box"><code>${esc(ingestUrl(me.ingestKey).replace(/k=.*/, 'k=••••••••'))}</code>
        <button class="btn sm primary" data-action="ingest-copy">복사</button></div>
      <div class="row-btns" style="margin-top:10px">
        <button class="btn" data-action="ingest-guide">연결 방법 보기</button>
        <button class="btn" data-action="ingest-renew">새 주소로 바꾸기</button>
        <button class="btn danger" data-action="ingest-off">연결 끊기</button>
      </div>
      ${unparsed.length ? `
        <h3 class="sub" style="margin-top:16px">읽지 못한 결제 알림 ${unparsed.length}건</h3>
        <p class="muted small">새로운 형식이라 아직 못 읽었어요. 앱을 고쳐서 읽을 수 있게 하려면 이 화면을 캡처해 두세요.</p>
        <ul class="unparsed">${unparsed.map((u) => `<li><pre>${esc(u.text)}</pre><span class="muted small">${ago(u.at)}</span>
          <button class="icon-btn danger" data-action="unparsed-del" data-id="${esc(u.id)}" aria-label="지우기">✕</button></li>`).join('')}</ul>` : ''}
      <p class="muted small" style="margin-top:12px">🔒 잔액·계좌번호·카드번호는 저장하지 않아요. 같은 결제가 카드와 은행에서 두 번 오면 하나만 적어요.
        결제가 취소되면 그 내역을 지워요. 자동으로 적힌 내역은 가족 모두에게 알림이 가요.</p>
    </section>`;
}

function openIngestGuide() {
  sheet.innerHTML = `
    <div class="form guide">
      <div class="sheet-head"><h2>휴대폰 연결 방법</h2><button type="button" class="icon-btn" data-action="close" aria-label="닫기">✕</button></div>
      <p class="muted">결제 알림을 받는 휴대폰마다 한 번씩 해요. 5~10분 걸려요. 메뉴 이름은 앱 버전에 따라 조금 다를 수 있어요.</p>
      <ol class="steps">
        <li><b>연결 주소 복사</b>머니로그 설정 › 결제 알림 자동 등록에서 「연결 주소 만들기」 → 「복사」</li>
        <li><b>MacroDroid 설치</b>Play 스토어에서 MacroDroid를 설치하고 열어요 (무료).</li>
        <li><b>매크로 추가 → 트리거</b>「알림」 › 「알림 수신」을 고르고, 앱은 <b class="in">하나Pay · SC제일은행 · 하나원큐</b>를 골라요.
          알림 접근 권한을 물으면 허용해요.</li>
        <li><b>카카오톡(삼성카드) 트리거 하나 더</b>트리거를 하나 더 추가해서 앱은 <b class="in">카카오톡</b>, 내용 조건은 <b class="in">「승인」 포함</b>으로 해요.
          일반 대화는 보내지 않게 하려는 거예요. (카카오톡 알림 미리보기가 켜져 있어야 해요)</li>
        <li><b>동작 → HTTP 요청</b>「웹 연결」 › 「HTTP 요청」을 고르고
          <div class="box">방식: <b class="in">POST</b><br>주소: 복사한 연결 주소 붙여넣기<br>본문(내용 유형 text/plain): 매직 텍스트로 <b class="in">알림 제목</b>, 줄바꿈, <b class="in">알림 텍스트</b></div></li>
        <li><b>저장하고 테스트</b>매크로를 저장한 뒤 「테스트 동작」을 누르면, 머니로그 설정에 <span class="ok">● 연결됨</span>이 떠요.</li>
        <li><b>꺼지지 않게</b>휴대폰 설정 › 애플리케이션 › MacroDroid › 배터리 › <b class="in">제한 없음</b></li>
      </ol>
      <div class="sheet-foot"><button type="button" class="btn primary grow" data-action="close">확인</button></div>
    </div>`;
  sheet.showModal();
}

// 카테고리를 못 정한 자동 기록 내역
const uncategorized = () => store.get().transactions.filter((t) => t.auto && t.type !== 'income' && !store.get().categories.expense.some((c) => c.id === t.categoryId));
function uncatBanner() {
  if (!store.isShared()) return '';
  const n = uncategorized().length;
  if (!n) return '';
  return `
    <section class="card backup-banner">
      <span class="bb-emoji" aria-hidden="true">❔</span>
      <div><b>카테고리를 고를 자동 기록 ${n}건</b>
        <p>결제 알림으로 적었는데 어떤 카테고리인지 모르는 가게예요. 한 번 고르면 다음부터 기억해요.</p>
        <div class="row-btns"><button class="btn primary sm" data-action="uncat-open">고르기</button></div></div>
    </section>`;
}
function openUncat() {
  const list = uncategorized().sort(sortTx);
  if (!list.length) return sheet.close();
  const cats = store.get().categories.expense;
  sheet.innerHTML = `
    <div class="form">
      <div class="sheet-head"><h2>카테고리 고르기 ${list.length}건</h2><button type="button" class="icon-btn" data-action="close" aria-label="닫기">✕</button></div>
      ${list.map((t) => `<div class="uncat">
        <div class="uncat-top"><b>${esc(t.title || '(내용 없음)')}</b><b>${won(t.amount)}</b></div>
        <p class="muted small">${esc(t.date.slice(5).replace('-', '/'))} ${esc(t.auto?.time || '')} · ${esc(t.auto?.source || '')}</p>
        <div class="chips small">${cats.map((c) => `<button type="button" class="chip" data-action="uncat-pick" data-id="${esc(t.id)}" data-v="${esc(c.id)}">${esc(c.icon)} ${esc(c.name)}</button>`).join('')}</div>
      </div>`).join('')}
    </div>`;
  if (!sheet.open) sheet.showModal();
}

function pushCard() {
  if (sync.state.status !== 'family') return '';
  const st = pushStatus();
  const body = {
    on: `<p class="muted">✅ 이 기기에서 알림을 받고 있어요. 다른 가족이 새 내역을 적으면 알려 드려요.</p>
      <div class="row-btns"><button class="btn" data-action="push-off">알림 끄기</button></div>`,
    off: `<p class="muted">다른 가족이 새 내역을 적으면 이 휴대폰으로 알림을 보내 드려요. 기기마다 한 번씩 켜 주세요.</p>
      <div class="row-btns"><button class="btn primary" data-action="push-on">🔔 알림 켜기</button></div>`,
    denied: '<p class="muted">이 기기에서 알림이 차단돼 있어요. 크롬 메뉴(⋮) → 설정 → 사이트 설정 → 알림에서 머니로그를 <b>허용</b>으로 바꾼 뒤 다시 열어 주세요.</p>',
    'ios-install': '<p class="muted">아이폰은 Safari 공유 버튼 → <b>홈 화면에 추가</b>로 설치한 앱에서 알림을 켤 수 있어요.</p>',
    unsupported: '<p class="muted">이 브라우저는 알림을 지원하지 않아요. Chrome에서 열어 주세요.</p>',
    'not-ready': '<p class="muted">알림 기능을 준비하고 있어요. 곧 켤 수 있어요.</p>',
  }[st];
  return `<section class="card span2">
    <div class="card-head"><h2>알림</h2><span class="muted small">이 기기만</span></div>
    ${body}
  </section>`;
}

// 홈 화면 맨 위의 '앱으로 설치하기' 버튼: 앱으로 실행 중이거나(이미 설치), 설치할 수 없거나, 닫았으면 숨김
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const needsChrome = () => {
  const ua = navigator.userAgent;
  return /Android/i.test(ua) && (!!inAppBrowser() || !/Chrome\//.test(ua) || /SamsungBrowser|Whale|EdgA|OPR|Firefox/i.test(ua));
};
function installBanner() {
  if (isStandalone() || prefs.installHidden) return '';
  if (!installPrompt && !needsChrome()) return '';
  const chrome = !installPrompt;
  return `<section class="install-cta card">
    <span class="install-emoji" aria-hidden="true">📲</span>
    <span class="install-text"><b>머니로그를 앱으로 설치하세요</b>
      <span class="muted small">${chrome ? 'Chrome에서 열면 설치할 수 있어요' : '홈 화면에서 바로 열리고, 주소창 없이 앱처럼 써요'}</span></span>
    <button class="btn primary" data-action="${chrome ? 'open-chrome' : 'install'}">${chrome ? 'Chrome으로 열기' : '앱으로 설치하기'}</button>
    <button class="icon-btn" data-action="install-hide" aria-label="닫기" title="다시 보지 않기">✕</button>
  </section>`;
}

function installCardBody() {
  if (isStandalone()) return '<p class="muted">✅ 지금 앱으로 실행 중이에요. 이미 설치되어 있어요.</p>';
  if (installPrompt) return '<p class="muted">이 기기에 머니로그를 앱으로 설치할 수 있어요.</p><button class="btn primary" data-action="install">앱 설치하기</button>';
  if (needsChrome())
    return '<p class="muted">앱 설치는 <b>Chrome</b>에서 할 수 있어요.</p><button class="btn primary" data-action="open-chrome">Chrome으로 열기</button>';
  return `<p class="muted">설치 버튼이 안 보이면:<br>
    · 이미 설치되어 있을 수 있어요. 홈 화면이나 앱 목록에서 <b>머니로그</b>를 찾아 보세요.<br>
    · 안드로이드 크롬: 메뉴(⋮) → <b>앱 설치</b> 또는 <b>홈 화면에 추가</b> → <b>설치</b><br>
    · 윈도우 크롬·엣지: 주소창 오른쪽의 <b>설치</b> 아이콘</p>`;
}

/* ---------- 가족 연동 ---------- */
const JOIN_KEY = 'moneylog:join';
let afterJoin = false;
const inviteLink = () => `${location.origin}${location.pathname}?join=${sync.state.household?.inviteCode || ''}`;

async function run(fn) {
  try { await fn(); } catch (e) { alert(e.message || '문제가 생겼어요.'); }
}

function syncPill() {
  const st = sync.state.status;
  if (st === 'family') return `<a href="#settings" class="pill on" title="가족 연동 중">● ${esc(sync.state.household?.name || '가족')} 연동 중</a>`;
  if (st === 'loading') return '<span class="pill">연결 중…</span>';
  if (st === 'off') return '';
  return '<a href="#settings" class="pill">이 기기에만 저장 중</a>';
}

function familyCard() {
  const s = sync.state;
  const head = '<div class="card-head"><h2>가족 연동</h2></div>';
  const err = s.error ? `<p class="neg small">${esc(s.error)}</p>` : '';
  if (s.status === 'off') return '';
  if (s.status === 'loading') return `<section class="card span2 fam">${head}<p class="muted">연결하는 중…</p></section>`;
  if (s.status === 'error') return `<section class="card span2 fam">${head}<p class="muted">${esc(s.error)}</p></section>`;

  if (s.status === 'signedOut') {
    const pending = sessionStorage.getItem(JOIN_KEY);
    return `<section class="card span2 fam">${head}
      ${pending ? `<p><b>초대를 받으셨네요!</b> 구글로 로그인하면 바로 가족 가계부에 참여할 수 있어요.</p>` : ''}
      <p class="muted">가족이 <b>각자 자기 구글 계정</b>으로 로그인하고 같은 가족 가계부를 함께 써요. 비밀번호를 공유하지 않아도 돼요.</p>
      ${err}
      <button class="btn gbtn" data-action="fam-login">${GSVG} 구글로 로그인</button>
    </section>`;
  }

  const who = `<p class="muted small">${esc(s.user?.email || '')} 로그인 중 · <button class="linkbtn" data-action="fam-logout">로그아웃</button></p>`;

  if (s.status === 'noFamily') {
    const pending = sessionStorage.getItem(JOIN_KEY) || '';
    return `<section class="card span2 fam">${head}${who}${err}
      <div class="fam-choices">
        <div class="fam-box">
          <h3>초대 코드가 있어요</h3>
          <p class="muted small">가족에게 받은 8자리 코드를 넣어 주세요.</p>
          <div class="join-row"><input id="join-code" placeholder="예: 7K3Q-9QF2" value="${esc(formatCode(pending.toUpperCase().replace(/[^A-Z0-9]/g, '')))}" autocapitalize="characters" autocomplete="off">
          <button class="btn primary" data-action="fam-join">참여하기</button></div>
        </div>
        <div class="fam-box">
          <h3>처음이에요</h3>
          <p class="muted small">우리 가족 가계부를 만들고 가족을 초대해요. 지금 이 기기의 기록이 그대로 옮겨져요.</p>
          <button class="btn" data-action="fam-create">＋ 우리 가족 만들기</button>
        </div>
      </div>
    </section>`;
  }

  // 가족 연동 중
  const h = s.household, d = store.get();
  const memberName = (id) => d.members.find((m) => m.id === id)?.name;
  const accounts = (h.memberUids || []).map((u) => {
    const p = h.profiles?.[u] || {};
    const mid = h.links?.[u];
    const mine = u === s.user.uid;
    return `<li><span class="dot lg" style="--c:${esc(d.members.find((m) => m.id === mid)?.color || '#adb5bd')}"></span>
      <b>${esc(memberName(mid) || '미지정')}</b><span class="muted small ell">${esc(p.email || p.name || '')}</span>
      ${mine ? '<button class="btn sm" data-action="fam-me">나는 누구?</button>'
        : sync.isOwner ? `<button class="icon-btn danger" data-action="fam-remove" data-uid="${esc(u)}" aria-label="내보내기">✕</button>` : ''}</li>`;
  }).join('');
  const localCount = store.personal().transactions.length;
  const showMerge = (afterJoin || localCount) && !prefs.merged && localCount > 0 && !sync.isOwner;

  return `<section class="card span2 fam">
    <div class="card-head"><h2>가족 연동 <span class="pill on">● 연동 중</span></h2>
      <button class="btn sm" data-action="fam-rename">${esc(h.name || '우리 가족')} ✎</button></div>
    ${who}${err}
    ${showMerge ? `<div class="notice">이 기기에만 적어 둔 내역이 <b>${localCount}건</b> 있어요. 가족 가계부에 합칠까요?
      <div class="row-btns"><button class="btn sm primary" data-action="fam-merge">합치기</button><button class="btn sm" data-action="fam-merge-skip">괜찮아요</button></div></div>` : ''}
    <div class="invite">
      <span class="muted small">가족 초대 코드</span>
      <strong class="code">${esc(formatCode(h.inviteCode))}</strong>
      <div class="row-btns">
        <button class="btn sm primary" data-action="fam-copy">코드·링크 복사</button>
        ${navigator.share ? '<button class="btn sm" data-action="fam-share">공유하기</button>' : ''}
        <button class="btn sm" data-action="fam-renew">새 코드</button>
      </div>
    </div>
    <h3 class="sub">참여한 계정 ${h.memberUids?.length || 0}명</h3>
    <ul class="people accounts">${accounts}</ul>
    <div class="row-btns"><button class="btn sm danger" data-action="fam-leave">가족 가계부에서 나가기</button></div>
  </section>`;
}

const GSVG = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

function openFamilySheet(kind) {
  const d = kind === 'create' ? store.personal() : store.get();
  const taken = new Set(Object.entries(sync.state.household?.links || {}).filter(([u]) => u !== sync.state.user?.uid).map(([, m]) => m));
  const chips = d.members.filter((m) => m.name !== '공용').map((m) => `<button type="button" class="chip ${sync.myMemberId === m.id ? 'on' : ''}" data-action="fam-pick" data-v="${esc(m.id)}" ${taken.has(m.id) ? 'disabled title="다른 가족이 이미 골랐어요"' : ''}>
    <span class="dot" style="--c:${esc(m.color)}"></span>${esc(m.name)}</button>`).join('');
  sheet.innerHTML = kind === 'create' ? `
    <div class="form">
      <div class="sheet-head"><h2>우리 가족 만들기</h2><button type="button" class="icon-btn" data-action="close" aria-label="닫기">✕</button></div>
      <label>가족 이름<input id="fam-name" value="우리 가족" maxlength="20"></label>
      <fieldset><legend>나는 누구인가요?</legend><div class="chips">${chips}</div></fieldset>
      <p class="muted small">지금 이 기기의 기록(내역 ${d.transactions.length}건, 카테고리)이 가족 가계부로 옮겨져요.</p>
      <p class="form-err" id="f-err" role="alert"></p>
      <div class="sheet-foot"><button type="button" class="btn primary grow" data-action="fam-create-go">만들기</button></div>
    </div>` : `
    <div class="form">
      <div class="sheet-head"><h2>나는 누구인가요?</h2><button type="button" class="icon-btn" data-action="close" aria-label="닫기">✕</button></div>
      <p class="muted small">고르면 새 내역의 '누가'에 자동으로 선택돼요.</p>
      <div class="chips">${chips}</div>
      <label>목록에 없으면 이름을 적어 주세요<input id="me-new" placeholder="예: 할머니" maxlength="10"></label>
      <p class="form-err" id="f-err" role="alert"></p>
      <div class="sheet-foot"><button type="button" class="btn primary grow" data-action="fam-me-go">확인</button></div>
    </div>`;
  sheet.showModal();
}

/* ---------- 입력 시트 ---------- */
let draft = null;

function openSheet(tx) {
  const d = store.get();
  draft = tx ? { ...tx } : {
    id: null, type: 'expense', amount: 0, categoryId: null, title: '',
    date: ui.month === thisMonth() ? todayStr() : `${ui.month}-01`,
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
        <legend>결제수단</legend>
        <div class="chips">
          ${d.methods.map((m) => `<button type="button" class="chip ${t.method === m ? 'on' : ''}" data-action="set-method" data-v="${esc(m)}">${esc(m)}</button>`).join('')}
          <button type="button" class="chip add" data-action="quick-method" aria-label="결제수단 추가">＋</button>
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
  const before = draft.id && store.get().transactions.find((x) => x.id === draft.id);
  if (draft.auto && before && before.categoryId !== draft.categoryId) learnMerchant(draft.title || before.title, draft.categoryId).catch(() => {});
  store.saveTx({ ...draft, id: draft.id || uid() });
  prefs.method = draft.method; savePrefs();
  ui.month = draft.date.slice(0, 7);
  sheet.close();
  toast(isNew ? '저장했어요' : '수정했어요');
}

/* ---------- 백업 ---------- */
const BACKUP_DAYS = 30;               // 이만큼 지나면 홈에서 백업 안내
const DAY = 86400000;
const isMobile = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

// 마지막 백업: 가족 가계부면 가족 모두 같은 기록, 아니면 이 기기 기록
function lastBackup() {
  const b = store.isShared() ? sync.state.household?.lastBackup : prefs.lastBackup;
  return b && b.at ? b : null;
}
const daysSince = (at) => Math.floor((Date.now() - at) / DAY);
const backupRemindOn = () => prefs.backupRemind !== false;

function backupDue() {
  const d = store.get();
  if (!backupRemindOn() || d.transactions.length === 0 || sync.state.status === 'loading') return false;
  if (prefs.backupSnooze && Date.now() < prefs.backupSnooze) return false;
  const b = lastBackup();
  if (b) return daysSince(b.at) >= BACKUP_DAYS;
  // 한 번도 안 했으면: 처음 적은 지 한 달이 지났을 때
  const first = Math.min(...d.transactions.map((t) => t.createdAt || Date.now()));
  return daysSince(first) >= BACKUP_DAYS;
}

function backupBanner() {
  if (!backupDue()) return '';
  const b = lastBackup();
  return `
    <section class="card backup-banner">
      <span class="bb-emoji" aria-hidden="true">💾</span>
      <div>
        <b>${b ? `지난 백업이 ${daysSince(b.at)}일 전이에요` : '아직 백업 파일이 없어요'}</b>
        <p>${store.isShared() ? '가족 기록은 구글 계정에 안전하게 있지만, 혹시 모르니 파일로도 한 부 저장해 두세요.'
          : '지금은 이 기기에만 저장돼 있어요. 휴대폰을 바꾸거나 잃어버려도 괜찮도록 파일로 저장해 두세요.'}</p>
        <div class="row-btns">
          <button class="btn primary sm" data-action="export-json">지금 백업 저장</button>
          <button class="btn sm" data-action="backup-snooze">다음 달에</button>
        </div>
      </div>
    </section>`;
}

function backupInfo() {
  const b = lastBackup();
  if (!b) return '<span class="muted">아직 저장한 적 없어요</span>';
  const dt = new Date(b.at);
  const n = daysSince(b.at);
  return `${dt.getFullYear()}년 ${dt.getMonth() + 1}월 ${dt.getDate()}일${b.by ? ' · ' + esc(b.by) : ''} · 내역 ${b.count ?? 0}건
    <span class="pill ${n >= BACKUP_DAYS ? 'warn' : ''}">${n === 0 ? '오늘' : n + '일 전'}</span>`;
}

function saveBackup() {
  const d = store.get();
  download(`머니로그_백업_${todayStr()}.json`, JSON.stringify(d, null, 2), 'application/json');
  const me = d.members.find((m) => m.id === sync.myMemberId);
  const info = { at: Date.now(), by: `${me ? me.name + ' ' : ''}${isMobile() ? '휴대폰' : 'PC'}`, count: d.transactions.length };
  prefs.lastBackup = info; delete prefs.backupSnooze; savePrefs();
  if (store.isShared()) markBackup(info).catch(() => {});
  render();
  toast(isMobile() ? "백업 파일을 '다운로드' 폴더에 저장했어요" : '백업 파일을 저장했어요');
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
  const rows = [['날짜', '구분', '카테고리', '내용', '금액', '결제수단', '메모']];
  for (const t of [...store.get().transactions].sort((a, b) => a.date.localeCompare(b.date))) {
    rows.push([t.date, t.type === 'income' ? '수입' : '지출', L.cat(t.categoryId).name, t.title, t.amount, t.method, t.memo]);
  }
  download(`머니로그_${todayStr()}.csv`, '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
}

/* ---------- 화면 그리기 ---------- */
const routes = { home: renderHome, list: renderList, stats: renderStats, settings: renderSettings };
const routeParts = () => location.hash.slice(1).split('/').map(decodeURIComponent);
const route = () => (routeParts()[0] in routes ? routeParts()[0] : 'home');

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
    case 'ingest-create': run(async () => { await createIngestKey(); toast('연결 주소를 만들었어요. 복사해서 자동화 앱에 붙여넣으세요'); }); break;
    case 'ingest-renew': if (confirm('새 주소로 바꿀까요? 예전 주소는 더 이상 안 되니 자동화 앱에도 새 주소를 붙여넣어야 해요.')) run(async () => { await createIngestKey(); toast('새 주소로 바꿨어요'); }); break;
    case 'ingest-off': if (confirm('결제 알림 연결을 끊을까요? 자동화 앱이 보내도 더 이상 기록되지 않아요.')) run(async () => { await removeIngestKey(); toast('연결을 끊었어요'); }); break;
    case 'ingest-copy': {
      const url = ingestUrl(sync.state.me?.ingestKey);
      navigator.clipboard?.writeText(url).then(() => toast('연결 주소를 복사했어요'), () => prompt('복사해서 붙여넣으세요', url));
      break;
    }
    case 'ingest-guide': openIngestGuide(); break;
    case 'unparsed-del': removeUnparsed(b.dataset.id).catch(() => {}); break;
    case 'uncat-open': openUncat(); break;
    case 'uncat-pick': {
      const t = d.transactions.find((x) => x.id === b.dataset.id);
      if (!t) break;
      store.saveTx({ ...t, categoryId: v });
      learnMerchant(t.title, v).catch(() => {});
      const c = d.categories.expense.find((x) => x.id === v);
      toast(`'${t.title}'은(는) 이제 ${c?.name || ''}(으)로 적을게요`);
      openUncat();
      break;
    }
    case 'stat-tab': ui.statsTab = v; render(); break;
    case 'stat-base': ui.statsBase = v; render(); break;
    case 'stat-cat': ui.catFromStats = true; location.hash = '#stats/' + encodeURIComponent(b.dataset.id); break;
    case 'stat-back': if (ui.catFromStats) { ui.catFromStats = false; history.back(); } else location.hash = '#stats'; break;
    case 'filter-type': ui.filter.type = v; render(); break;

    // 입력 시트
    case 'set-type':
      readSheetFields();
      if (draft.type !== v) { draft.type = v; draft.categoryId = null; }
      renderSheet(); break;
    case 'set-cat': draft.categoryId = v; $$('.cat', sheet).forEach((x) => x.classList.toggle('on', x === b)); $('#f-err').textContent = ''; break;
    case 'quick-method': {
      const name = (prompt('결제수단 이름 (예: 공용카드)') || '').trim().slice(0, 12);
      if (!name) break;
      readSheetFields();
      if (!d.methods.includes(name)) store.update((x) => x.methods.push(name));
      draft.method = name;
      renderSheet();
      break;
    }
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
      if (d.members.filter((m) => m.name !== '공용').length <= 1) return toast('구성원은 한 명 이상 있어야 해요');
      if (confirm(used ? '이 사람이 적은 내역은 "알 수 없음"으로 보여요. 삭제할까요?' : '삭제할까요?'))
        store.update((x) => { x.members = x.members.filter((m) => m.id !== b.dataset.id); });
      break;
    }
    case 'open-chrome': openExternally(); break;
    case 'push-on': b.disabled = true; run(async () => { await enablePush(); toast('알림을 켰어요'); }).finally(render); break;
    case 'push-off': run(async () => { await disablePush(); toast('이 기기 알림을 껐어요'); }).finally(render); break;
    case 'theme-mode': prefs.theme = { ...theme(), mode: v }; savePrefs(); applyTheme(); render(); break;
    case 'theme-style': prefs.theme = { ...theme(), style: v }; savePrefs(); applyTheme(); render(); break;
    case 'move-method': {
      const i = Number(b.dataset.i), dir = Number(b.dataset.dir);
      movedRow = { row: `method-${i + dir}`, dir: b.dataset.dir };
      store.update((x) => { swapAt(x.methods, i, dir); });
      break;
    }
    case 'move-cat': {
      const { kind, id } = b.dataset, dir = Number(b.dataset.dir);
      movedRow = { row: `cat-${id}`, dir: b.dataset.dir };
      store.update((x) => { swapAt(x.categories[kind], x.categories[kind].findIndex((c) => c.id === id), dir); });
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
    case 'export-json': saveBackup(); break;
    case 'backup-snooze': prefs.backupSnooze = Date.now() + BACKUP_DAYS * DAY; savePrefs(); render(); toast('한 달 뒤에 다시 알려 드릴게요'); break;
    case 'backup-remind': prefs.backupRemind = !backupRemindOn(); savePrefs(); render(); toast(prefs.backupRemind ? '백업 알림을 켰어요' : '백업 알림을 껐어요'); break;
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
    case 'fam-login': run(login); break;
    case 'fam-logout': if (confirm('로그아웃할까요? 가족 가계부는 구글 계정에 그대로 남아 있어요.')) run(logout); break;
    case 'fam-create': openFamilySheet('create'); break;
    case 'fam-join': {
      const code = $('#join-code')?.value || '';
      run(async () => { await joinFamily(code); sessionStorage.removeItem(JOIN_KEY); toast('가족 가계부에 참여했어요'); afterJoin = true; });
      break;
    }
    case 'fam-create-go': {
      const name = $('#fam-name').value.trim() || '우리 가족';
      const memberId = sheet.querySelector('[data-action="fam-pick"].on')?.dataset.v;
      if (!memberId) { $('#f-err').textContent = '나는 누구인지 골라 주세요.'; return; }
      sheet.close();
      run(async () => { await createFamily({ name, memberId }); toast('가족 가계부를 만들었어요. 초대 코드를 가족에게 보내 주세요'); });
      break;
    }
    case 'fam-pick': $$('[data-action="fam-pick"]', sheet).forEach((x) => x.classList.toggle('on', x === b)); $('#f-err').textContent = ''; break;
    case 'fam-me-go': {
      const picked = sheet.querySelector('[data-action="fam-pick"].on')?.dataset.v;
      const newName = $('#me-new')?.value.trim();
      if (!picked && !newName) { $('#f-err').textContent = '고르거나 이름을 적어 주세요.'; return; }
      sheet.close();
      run(async () => { picked ? await setMyMember(picked) : await addMeAsMember(newName, '#7950f2'); toast('반가워요!'); });
      break;
    }
    case 'fam-me': openFamilySheet('me'); break;
    case 'fam-copy': {
      const link = inviteLink();
      navigator.clipboard?.writeText(`우리집 머니로그 초대 코드: ${formatCode(sync.state.household.inviteCode)}\n${link}`)
        .then(() => toast('초대 코드와 링크를 복사했어요'), () => prompt('복사해서 보내 주세요', link));
      break;
    }
    case 'fam-share':
      navigator.share?.({ title: '우리집 머니로그 초대', text: `초대 코드: ${formatCode(sync.state.household.inviteCode)}`, url: inviteLink() }).catch(() => {});
      break;
    case 'fam-renew':
      if (confirm('새 초대 코드를 만들까요? 예전 코드로는 더 이상 참여할 수 없어요.')) run(async () => { await renewInvite(); toast('새 초대 코드를 만들었어요'); });
      break;
    case 'fam-rename': {
      const n = prompt('가족 이름', sync.state.household.name || '');
      if (n && n.trim()) run(() => renameFamily(n.trim()));
      break;
    }
    case 'fam-remove': {
      const p = sync.state.household.profiles?.[b.dataset.uid];
      if (confirm(`${p?.name || p?.email || '이 계정'}을(를) 가족에서 내보낼까요? 적어 둔 내역은 남아 있어요.`)) run(() => removeAccount(b.dataset.uid));
      break;
    }
    case 'fam-leave':
      if (confirm('가족 가계부에서 나갈까요? 이 기기에서는 더 이상 가족 기록이 보이지 않아요. (가족 기록은 그대로 남아요)')) run(async () => { await leaveFamily(); toast('가족 가계부에서 나왔어요'); });
      break;
    case 'fam-merge': {
      const n = store.personal().transactions.length;
      if (confirm(`이 기기에만 적어 둔 내역 ${n}건을 가족 가계부에 합칠까요?`)) run(async () => { await mergePersonal(); prefs.merged = true; savePrefs(); toast(`${n}건을 합쳤어요`); });
      break;
    }
    case 'fam-merge-skip': prefs.merged = true; savePrefs(); render(); break;
    case 'install-hide': prefs.installHidden = true; savePrefs(); render(); toast('설정 → 앱 설치에서 언제든 설치할 수 있어요'); break;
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
  }
});

// 설정 편집은 입력을 마쳤을 때(change) 저장
document.addEventListener('change', (e) => {
  const el = e.target, k = el.dataset.edit;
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
    if (k === 'cat-name' && val) {
      const c = x.categories[el.dataset.kind].find((y) => y.id === el.dataset.id);
      // 아이콘을 직접 고른 게 아니면(🏷️ 또는 예전 이름에 맞춰 준 아이콘) 새 이름에 맞는 아이콘으로
      const next = iconFor(val);
      if (next && (c.icon === '🏷️' || c.icon === iconFor(c.name))) c.icon = next;
      c.name = val;
    }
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
// 결제수단 정리(한 번만): 체크카드·현금·김포페이·계좌이체를 앞쪽에, 김포페이가 없으면 추가
const PAY_FRONT = ['체크카드', '현금', '김포페이', '계좌이체'];
// 한 번만 하는 데이터 정리 (가족 가계부는 서버에서 받은 뒤에, 기기마다 한 번)
const NEW_CATS = [
  { id: 'c-grocery', name: '장보기·식료품', icon: '🥬', budget: 0 },
  { id: 'c-mart', name: '장보기·생활용품', icon: '🛒', budget: 0 },
];
// 카테고리 이름 → 어울리는 아이콘 (앞에 있는 것 먼저)
const ICON_HINTS = [
  [/간식|과자|디저트|빵/, '🍪'], [/배달/, '🛵'], [/외식|식당/, '🍽️'], [/카페|커피|음료/, '☕'], [/식료품|채소|반찬/, '🥬'],
  [/생활용품|장보기|마트/, '🛒'], [/식비|밥|식사/, '🍚'], [/주거|관리비|월세|공과금/, '🏠'], [/통신|휴대폰|인터넷/, '📱'],
  [/교통|차량|주유|주차/, '🚗'], [/의료|병원|약국|건강/, '💊'], [/교육|학원|육아|학교/, '📚'], [/문화|여가|영화|취미/, '🎬'],
  [/쇼핑|의류|옷/, '👕'], [/경조사|선물/, '🎁'], [/보험/, '🛡️'], [/반려|강아지|고양이/, '🐶'], [/여행/, '✈️'],
  [/용돈/, '💵'], [/구독|OTT/i, '📺'], [/미용|헤어|화장품/, '💇'], [/운동|헬스/, '🏋️'], [/저축|적금/, '💰'],
  [/세금|국세/, '🧾'], [/기타/, '📦'],
];
const iconFor = (name) => ICON_HINTS.find(([re]) => re.test(name || ''))?.[1] || '';

const MIGRATIONS = [
  // pay1: 체크카드·현금·김포페이·계좌이체를 앞쪽에
  ['pay1', (x) => { x.methods = [...PAY_FRONT, ...x.methods.filter((m) => !PAY_FRONT.includes(m))]; }],
  // cat1: 식비 다음에 장보기 카테고리 2개
  ['cat1', (x) => {
    const list = x.categories.expense;
    const add = NEW_CATS.filter((c) => !list.some((y) => y.id === c.id || y.name === c.name)).map((c) => ({ ...c }));
    if (!add.length) return;
    const at = list.findIndex((c) => c.id === 'c-food' || c.name === '식비');
    list.splice(at < 0 ? 0 : at + 1, 0, ...add);
  }],
  // icon1: 이름과 안 맞는 아이콘 정리 (새로 만든 🏷️, '외식'으로 바꾼 ☕)
  ['icon1', (x) => {
    for (const c of x.categories.expense) {
      const hint = iconFor(c.name);
      if (!hint) continue;
      if (c.icon === '🏷️' || (c.icon === '☕' && hint === '🍽️')) c.icon = hint;
    }
  }],
  // name1: '간식 음료' → '간식·음료' (다른 카테고리처럼 가운데 점)
  ['name1', (x) => { for (const c of x.categories.expense) if (c.name === '간식 음료') c.name = '간식·음료'; }],
  // icon2: 배달은 외식(🍽️)과 구분해서 🛵
  ['icon2', (x) => { for (const c of x.categories.expense) if (/배달/.test(c.name) && !/외식/.test(c.name) && ['🍽️', '🏷️'].includes(c.icon)) c.icon = '🛵'; }],  // cat2: 기타 없애기(내역은 미분류로 남음) · 간식·음료 → 음료·카페 · 배달 앞에 간식
  ['cat2', (x) => {
    const list = x.categories.expense;
    const etc = list.findIndex((c) => c.name === '기타');
    if (etc >= 0) list.splice(etc, 1);
    for (const c of list) if (/^간식[ ·]음료$/.test(c.name)) { c.name = '음료·카페'; if (['🍪', '🏷️'].includes(c.icon)) c.icon = '☕'; }
    if (!list.some((c) => c.name === '간식')) {
      const delivery = list.findIndex((c) => /배달/.test(c.name));
      const dining = list.findIndex((c) => /외식/.test(c.name));
      const at = delivery >= 0 ? delivery : dining >= 0 ? dining + 1 : list.length;
      list.splice(at, 0, { id: 'c-snack', name: '간식', icon: '🍪', budget: 0 });
    }
  }],
];
function migrateMethods() {
  const st = sync.state.status, h = sync.state.household;
  let scope;
  if (st === 'family') {
    // 서버에서 받은 가족 기록이 화면에 들어온 뒤에만
    if (!h || !store.isShared() || JSON.stringify(store.get().methods) !== JSON.stringify(h.methods || [])) return;
    scope = h.id;
  } else if (st === 'loading' || store.isShared()) return;
  else scope = 'personal';
  const todo = MIGRATIONS.filter(([k]) => !localStorage.getItem(`moneylog:mig:${k}:${scope}`));
  if (!todo.length) return;
  todo.forEach(([k]) => localStorage.setItem(`moneylog:mig:${k}:${scope}`, '1'));
  const before = JSON.stringify([store.get().methods, store.get().categories]);
  const draftData = JSON.parse(JSON.stringify(store.get()));
  todo.forEach(([, fn]) => fn(draftData));
  if (JSON.stringify([draftData.methods, draftData.categories]) !== before) {
    store.update((x) => { x.methods = draftData.methods; x.categories = draftData.categories; });
  }
}

store.subscribe(() => { render(); afterMove(); migrateMethods(); });
sync.subscribe(() => {
  render();
  migrateMethods();
  // 가족에 들어왔는데 '나는 누구'가 정해지지 않았으면 물어보기
  if (sync.state.status === 'family' && !sync.myMemberId && !sheet.open) openFamilySheet('me');
});
window.addEventListener('hashchange', () => { if (!routeParts()[1]) ui.catFromStats = false; render(); view.focus({ preventScroll: true }); window.scrollTo(0, 0); });

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; render(); });
window.addEventListener('appinstalled', () => { installPrompt = null; toast('머니로그가 설치됐어요. 홈 화면에서 열어 보세요'); render(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'push') toast(`🔔 ${e.data.body}`);
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => { document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); }); })
    .catch(() => {});
  // 새 버전이 설치되면 한 번 새로고침해서 바로 반영 (입력 중일 때는 다음에)
  let hadController = !!navigator.serviceWorker.controller, reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; }
    if (reloaded || document.getElementById('sheet')?.open) return;
    reloaded = true; location.reload();
  });
}

// 초대 링크(?join=코드)로 열었을 때: 코드를 기억해 두었다가 로그인 후 참여 화면에 채워 줌
const joinParam = new URLSearchParams(location.search).get('join');
if (joinParam) {
  sessionStorage.setItem(JOIN_KEY, joinParam);
  history.replaceState(null, '', location.pathname + '#settings');
  // 가족 연동 칸이 설정 맨 아래에 있으니, 그곳으로 내려 주기 (로그인 상태를 불러온 뒤 한 번)
  let scrolled = false;
  const toFam = () => {
    if (scrolled || route() !== 'settings' || sync.state.status === 'loading') return;
    scrolled = true;
    requestAnimationFrame(() => document.querySelector('.fam')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  sync.subscribe(toFam);
  setTimeout(toFam, 800);
}
initSync();
migrateMethods();

/* ---------- 카카오톡 등 앱 안 브라우저 안내 ---------- */
// 앱 안 브라우저에서는 '앱 설치'와 구글 로그인이 잘 안 돼서, 크롬(또는 기본 브라우저)으로 열도록 안내
function inAppBrowser() {
  const ua = navigator.userAgent;
  if (/KAKAOTALK/i.test(ua)) return '카카오톡';
  if (/NAVER\(inapp|; NAVER/i.test(ua)) return '네이버 앱';
  if (/Instagram/i.test(ua)) return '인스타그램';
  if (/FBAN|FBAV/i.test(ua)) return '페이스북';
  if (/\bLine\//i.test(ua)) return '라인';
  if (/DaumApps/i.test(ua)) return '다음 앱';
  if (/; wv\)/.test(ua) && /Android/.test(ua)) return '앱';
  if (/Whale\//i.test(ua) && /Android/i.test(ua)) return '웨일';
  return null;
}

function externalUrl() {
  const u = new URL(location.href);
  const code = sessionStorage.getItem(JOIN_KEY);
  if (code) { u.searchParams.set('join', code); u.hash = ''; }
  return u.toString();
}

function openExternally() {
  const url = externalUrl();
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) {
    // 안드로이드: 기본 브라우저(웨일 등)가 아니라 크롬을 지정해서 열기
    const u = new URL(url);
    location.href = `intent://${u.host}${u.pathname}${u.search}${u.hash}#Intent;scheme=${u.protocol.replace(':', '')};package=com.android.chrome;end`;
  } else if (/KAKAOTALK/i.test(ua)) {
    // 아이폰 카카오톡: '외부 브라우저로 열기'
    location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(url);
  } else {
    alert('오른쪽 아래(또는 위)의 공유 버튼 → "Safari로 열기"를 눌러 주세요.');
  }
}

function showInAppBanner() {
  const app = inAppBrowser();
  if (!app || sessionStorage.getItem('moneylog:inapp-hide')) return;
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const browser = isIOS && !/KAKAOTALK/i.test(navigator.userAgent) ? 'Safari' : (isIOS ? '기본 브라우저' : 'Chrome');
  const bar = document.createElement('div');
  bar.className = 'inapp';
  bar.innerHTML = `
    <div class="inapp-text"><b>${app === '웨일' ? '웨일 브라우저로 열려 있어요' : esc(app) + ' 안에서 열려 있어요'}</b><span>앱 설치와 구글 로그인은 ${browser}에서 할 수 있어요.</span></div>
    <button class="btn primary sm" data-inapp="open">${browser}으로 열기</button>
    <button class="icon-btn" data-inapp="close" aria-label="닫기">✕</button>`;
  bar.addEventListener('click', (e) => {
    const k = e.target.closest('[data-inapp]')?.dataset.inapp;
    if (k === 'open') openExternally();
    if (k === 'close') { sessionStorage.setItem('moneylog:inapp-hide', '1'); bar.remove(); document.body.classList.remove('has-inapp'); }
  });
  document.body.prepend(bar);
  document.body.classList.add('has-inapp');
}
showInAppBanner();

// 앱 바로가기(manifest shortcuts)로 열었을 때
if (new URLSearchParams(location.search).get('action') === 'add') setTimeout(() => openSheet(null), 100);

applyTheme();
render();
