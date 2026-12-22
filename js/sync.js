// 가족 연동: 각자 구글 계정으로 로그인하고, 초대 코드로 같은 가족 가계부에 참여합니다.
// Firestore 구조
//   users/{uid}                         { householdId }
//   households/{hid}                    { name, ownerUid, memberUids[], links{uid: 구성원ID}, profiles{uid: {name,email}},
//                                         members, categories, methods, inviteCode, joinCode }
//   households/{hid}/transactions/{id}  내역 한 건
//   invites/{코드}                      { hid, createdBy }
import { firebaseConfig, vapidKey } from './firebase-config.js';
import { store } from './store.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
// 개발용: 내 컴퓨터(localhost)에서 localStorage 'moneylog:emulator'='1'이면 Firebase 에뮬레이터로 테스트
const EMU = location.hostname === 'localhost' && localStorage.getItem('moneylog:emulator') === '1';
const config = EMU ? { apiKey: 'demo', authDomain: 'localhost', projectId: 'demo-moneylog', appId: 'demo' } : firebaseConfig;
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O, 1/I 제외

let A, U, F, auth, db, app;
let unsubs = [];
const listeners = new Set();

export const sync = {
  // status: off(설정 없음) · loading · error · signedOut · noFamily · family
  state: { status: config ? 'loading' : 'off', user: null, household: null, error: '' },
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  get myMemberId() {
    const h = this.state.household, u = this.state.user;
    return h && u ? h.links?.[u.uid] || null : null;
  },
  get isOwner() {
    return this.state.household?.ownerUid === this.state.user?.uid;
  },
};

function set(patch) {
  Object.assign(sync.state, patch);
  // 가족 가계부가 아니라고 확인되면, 미리 열어 둔 가족 기록을 닫음
  if (!['loading', 'family'].includes(sync.state.status)) {
    dropEarly();
    try { localStorage.removeItem(LAST_HID); } catch {}
  }
  listeners.forEach((fn) => fn(sync.state));
}

/* ---------- 앱을 열자마자 지난번 가족 기록 보여주기 ----------
   로그인 확인(몇 초)을 기다리는 동안 빈 화면이 보이지 않게, 이 기기에 저장해 둔
   가족 기록을 먼저 보여줌. 그 사이에 적은 내용은 모아 두었다가 연결되면 보냄. */
const LAST_HID = 'moneylog:lastHid';
let early = null; // { hid, queue }
function preattach() {
  try {
    const hid = localStorage.getItem(LAST_HID);
    if (!config || !hid || !localStorage.getItem(`moneylog:family:${hid}`)) return;
    early = { hid, queue: [] };
    store.attachShared(`moneylog:family:${hid}`, (changes) => early?.queue.push(changes));
  } catch { early = null; }
}
function dropEarly() {
  if (!early) return;
  early = null;
  if (store.isShared()) store.detachShared();
}
preattach();

const clean = (o) => JSON.parse(JSON.stringify(o)); // undefined 제거
export const formatCode = (c) => (c ? `${c.slice(0, 4)}-${c.slice(4)}` : '');
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function newCode() {
  const r = crypto.getRandomValues(new Uint32Array(8));
  return [...r].map((n) => CODE_ABC[n % CODE_ABC.length]).join('');
}

function friendly(e) {
  const c = e?.code || '';
  if (c.includes('permission-denied')) return '권한이 없어요. 초대 코드를 다시 확인해 주세요.';
  if (c.includes('unavailable') || c.includes('network')) return '인터넷 연결을 확인해 주세요.';
  if (c.includes('popup-blocked')) return '팝업이 막혔어요. 브라우저에서 팝업을 허용해 주세요.';
  if (c.includes('unauthorized-domain')) return '이 주소는 아직 로그인이 허용되지 않았어요. Firebase 콘솔의 승인된 도메인에 추가해 주세요.';
  return e?.message || '문제가 생겼어요. 잠시 후 다시 해 주세요.';
}

/* ---------- 시작 ---------- */
export async function initSync() {
  if (!config) return;
  try {
    [A, U, F] = await Promise.all(['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map((f) => import(SDK + f)));
    app = A.initializeApp(config);
    auth = U.getAuth(app);
    try {
      // 인터넷이 끊겨도 가족 기록을 보고 적을 수 있게 (다시 연결되면 자동 전송)
      db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
    } catch {
      db = F.getFirestore(app);
    }
    if (EMU) {
      U.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      F.connectFirestoreEmulator(db, '127.0.0.1', 8080);
      window.__mlTestLogin = (sub, email, name) => U.signInWithCredential(auth,
        U.GoogleAuthProvider.credential(JSON.stringify({ sub, email, name, email_verified: true })));
    }
    U.getRedirectResult(auth).catch(() => {});
    U.onAuthStateChanged(auth, onUser);
  } catch (e) {
    set({ status: 'error', error: '연동 기능을 불러오지 못했어요. 인터넷 연결을 확인해 주세요. 지금은 이 기기에만 저장돼요.' });
  }
}

async function onUser(user) {
  detach();
  if (!user) return set({ status: 'signedOut', user: null, household: null, error: '' });
  set({ status: 'loading', user: { uid: user.uid, name: user.displayName || '', email: user.email || '' }, error: '' });
  try {
    const me = await F.getDoc(F.doc(db, 'users', user.uid));
    const hid = me.exists() ? me.data().householdId : null;
    if (hid) { attach(hid); refreshPush(); }
    else set({ status: 'noFamily', household: null });
  } catch (e) {
    set({ status: 'noFamily', household: null, error: friendly(e) });
  }
}

/* ---------- 가족 기록 실시간 받기 ---------- */
function attach(hid) {
  detach();
  const uid = sync.state.user.uid;
  let hh = null, txs = null;
  const queued = early?.hid === hid ? early.queue : [];
  if (early && early.hid !== hid) store.detachShared();
  early = null;
  try { localStorage.setItem(LAST_HID, hid); } catch {}
  store.attachShared(`moneylog:family:${hid}`, (changes) => push(hid, changes));
  queued.forEach((c) => push(hid, c).catch(() => {}));

  const compose = () => {
    if (!hh || !txs) return;
    store.applyRemote({
      version: 1,
      members: hh.members || [],
      categories: hh.categories || { expense: [], income: [] },
      methods: hh.methods || [],
      transactions: txs,
    });
  };

  unsubs.push(F.onSnapshot(F.doc(db, 'households', hid), (snap) => {
    if (!snap.exists() || !(snap.data().memberUids || []).includes(uid)) return kicked();
    hh = { id: hid, ...snap.data() };
    set({ status: 'family', household: hh, error: '' });
    compose();
  }, () => kicked()));

  // 내 계정 정보 (결제 알림 연결 키·상태)
  unsubs.push(F.onSnapshot(F.doc(db, 'users', uid), (snap) => {
    const d = snap.data() || {};
    set({ me: { ingestKey: d.ingestKey || '', ingest: d.ingest || null } });
  }, () => {}));

  unsubs.push(F.onSnapshot(F.collection(db, 'households', hid, 'transactions'), (snap) => {
    txs = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    compose();
  }, () => {}));
}

function detach() {
  unsubs.forEach((u) => u());
  unsubs = [];
  if (store.isShared() && !early) store.detachShared();
}

async function kicked() {
  detach();
  set({ status: 'noFamily', household: null, error: '가족 가계부에 더 이상 참여하고 있지 않아요.' });
  try { await F.setDoc(F.doc(db, 'users', sync.state.user.uid), { householdId: null }); } catch {}
}

/* ---------- 내가 바꾼 것 올리기 ---------- */
async function push(hid, { upserts, deletes, settings }) {
  const uid = sync.state.user?.uid;
  const ops = [
    ...upserts.map((t) => (b) => b.set(F.doc(db, 'households', hid, 'transactions', t.id), clean({ ...t, by: uid }))),
    ...deletes.map((id) => (b) => b.delete(F.doc(db, 'households', hid, 'transactions', id))),
  ];
  if (settings) ops.push((b) => b.update(F.doc(db, 'households', hid), clean(settings)));
  try {
    for (let i = 0; i < ops.length; i += 400) {
      const b = F.writeBatch(db);
      ops.slice(i, i + 400).forEach((op) => op(b));
      await b.commit(); // 오프라인이면 기기에 쌓아 두었다가 연결되면 전송
    }
  } catch (e) {
    set({ error: '가족 가계부에 저장하지 못했어요: ' + friendly(e) });
  }
}

/* ---------- 로그인 ---------- */
export async function login() {
  const pv = new U.GoogleAuthProvider();
  pv.setCustomParameters({ prompt: 'select_account' });
  try {
    await U.signInWithPopup(auth, pv);
  } catch (e) {
    const c = e?.code || '';
    if (c.includes('popup-blocked') || c.includes('operation-not-supported')) return U.signInWithRedirect(auth, pv);
    if (c.includes('popup-closed') || c.includes('cancelled-popup')) return;
    throw new Error(friendly(e));
  }
}

/* ---------- 푸시 알림 (다른 가족이 새 내역을 적으면) ---------- */
// 기기마다 한 번 '알림 켜기'를 누르면, 이 기기의 알림 주소(token)를 users/{uid}.pushTokens 에 저장해요.
// 실제 알림은 서버(functions/index.js)가 보내요.
const PUSH_FLAG = 'moneylog:push';
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let M, messaging;

function deviceKey() {
  let k = localStorage.getItem('moneylog:device');
  if (!k) { k = 'd' + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('moneylog:device', k); }
  return k;
}

// off · on · denied · unsupported · ios-install · not-ready
export function pushStatus() {
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return isIOS && !standalone() ? 'ios-install' : 'unsupported';
  if (!vapidKey || EMU) return 'not-ready';
  if (Notification.permission === 'denied') return 'denied';
  return localStorage.getItem(PUSH_FLAG) === 'on' && Notification.permission === 'granted' ? 'on' : 'off';
}

async function currentToken() {
  if (!M) M = await import(SDK + 'firebase-messaging.js');
  if (!messaging) messaging = M.getMessaging(app);
  const reg = await navigator.serviceWorker.ready;
  return M.getToken(messaging, { vapidKey, serviceWorkerRegistration: reg });
}

async function saveToken(token) {
  const uid = sync.state.user?.uid;
  if (!uid || !token) return;
  await F.setDoc(F.doc(db, 'users', uid), {
    pushTokens: { [deviceKey()]: { token, ua: navigator.userAgent.slice(0, 160), at: Date.now() } },
  }, { merge: true });
}

export async function enablePush() {
  if (!sync.state.user) throw new Error('먼저 구글 로그인을 해 주세요.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? '알림이 차단됐어요. 크롬 설정 → 사이트 설정 → 알림에서 허용해 주세요.' : '알림을 허용해야 받을 수 있어요.');
  const token = await currentToken();
  await saveToken(token);
  localStorage.setItem(PUSH_FLAG, 'on');
  set({});
}

export async function disablePush() {
  localStorage.removeItem(PUSH_FLAG);
  const uid = sync.state.user?.uid;
  try { if (uid) await F.updateDoc(F.doc(db, 'users', uid), { [`pushTokens.${deviceKey()}`]: F.deleteField() }); } catch {}
  try { if (!M) M = await import(SDK + 'firebase-messaging.js'); if (!messaging) messaging = M.getMessaging(app); await M.deleteToken(messaging); } catch {}
  set({});
}

// 알림 주소는 가끔 바뀌어서, 켜 둔 기기는 앱을 열 때마다 최신 주소로 저장
async function refreshPush() {
  if (pushStatus() !== 'on') return;
  try { await saveToken(await currentToken()); } catch {}
}

export async function logout() {
  if (localStorage.getItem(PUSH_FLAG) === 'on') await disablePush().catch(() => {});
  detach();
  await U.signOut(auth);
}

/* ---------- 가족 만들기 / 참여 ---------- */
// 지금 이 기기의 기록(구성원·카테고리·결제수단·내역)을 그대로 가족 가계부로 올림
export async function createFamily({ name, memberId }) {
  const { uid, name: uname, email } = sync.state.user;
  const local = store.personal();
  const ref = F.doc(F.collection(db, 'households'));
  const code = newCode();
  try {
    await F.setDoc(ref, clean({
      name: name || '우리 가족',
      ownerUid: uid,
      memberUids: [uid],
      ...(memberId ? { links: { [uid]: memberId } } : {}),
      profiles: { [uid]: { name: uname, email } },
      members: local.members, categories: local.categories, methods: local.methods,
      inviteCode: code,
      createdAt: Date.now(),
    }));
    await F.setDoc(F.doc(db, 'invites', code), { hid: ref.id, createdBy: uid, createdAt: Date.now() });
    await F.setDoc(F.doc(db, 'users', uid), { householdId: ref.id });
    await uploadTx(ref.id, local.transactions);
    attach(ref.id);
  } catch (e) {
    throw new Error(friendly(e));
  }
}

export async function joinFamily(rawCode) {
  const code = normCode(rawCode);
  if (code.length !== 8) throw new Error('초대 코드는 8자리예요. 예: 7K3Q-9QF2');
  const { uid, name, email } = sync.state.user;
  try {
    const inv = await F.getDoc(F.doc(db, 'invites', code));
    if (!inv.exists()) throw new Error('없는 초대 코드예요. 다시 확인해 주세요.');
    const hid = inv.data().hid;
    const ref = F.doc(db, 'households', hid);
    // 1) 코드를 보여주며 구성원 목록에 나를 추가 (보안 규칙이 코드를 확인)
    await F.updateDoc(ref, { memberUids: F.arrayUnion(uid), joinCode: code });
    // 2) 이제 가족이니 내 프로필 저장
    await F.updateDoc(ref, { [`profiles.${uid}.name`]: name || '', [`profiles.${uid}.email`]: email || '' });
    await F.setDoc(F.doc(db, 'users', uid), { householdId: hid });
    attach(hid);
  } catch (e) {
    throw e instanceof Error && !e.code ? e : new Error(friendly(e));
  }
}

// 가족에 참여하기 전 이 기기에 적어 둔 내역을 가족 가계부에 합치기
export async function mergePersonal() {
  const hid = sync.state.household?.id;
  const local = store.personal();
  if (!hid || !local.transactions.length) return 0;
  await uploadTx(hid, local.transactions);
  return local.transactions.length;
}

async function uploadTx(hid, list) {
  const uid = sync.state.user.uid;
  for (let i = 0; i < list.length; i += 400) {
    const b = F.writeBatch(db);
    list.slice(i, i + 400).forEach((t) => b.set(F.doc(db, 'households', hid, 'transactions', t.id), clean({ ...t, by: uid })));
    await b.commit();
  }
}

/* ---------- 가족 설정 ---------- */
// 가족 안에서 부르는 이름: 직접 정한 이름 → (예전에 고른) 구성원 이름 → 구글 이름
export function familyName(uid) {
  const h = sync.state.household;
  if (!h || !uid) return '';
  const p = h.profiles?.[uid] || {};
  return p.nick || (h.members || []).find((m) => m.id === h.links?.[uid])?.name || p.name || '가족';
}
export async function setMyName(nick) {
  const { household: h, user } = sync.state;
  await F.updateDoc(F.doc(db, 'households', h.id), { [`profiles.${user.uid}.nick`]: nick });
}

export async function setMyMember(memberId) {
  const { household: h, user } = sync.state;
  await F.updateDoc(F.doc(db, 'households', h.id), { [`links.${user.uid}`]: memberId });
}

export async function addMeAsMember(name, color) {
  const { household: h, user } = sync.state;
  const id = 'm-' + newCode().toLowerCase();
  await F.updateDoc(F.doc(db, 'households', h.id), {
    members: [...(h.members || []), { id, name, color }],
    [`links.${user.uid}`]: id,
  });
}

// 백업 파일을 저장했다고 가족 모두에게 기록 (언제·누가·몇 건)
export async function markBackup(info) {
  const h = sync.state.household;
  if (!db || !h) return;
  await F.updateDoc(F.doc(db, 'households', h.id), { lastBackup: clean(info) });
}

/* ---------- 결제 알림 자동 등록 ---------- */
// 서버(functions/parse.js)와 같은 규칙: 가게 이름 → 학습 기록의 키
export const merchantKey = (s) => String(s || '').normalize('NFKC').replace(/[\d\s\-_.\/\[\]*`~#()]/g, '').toLowerCase().slice(0, 40);

export function ingestUrl(key) {
  if (!key) return '';
  return EMU ? `http://127.0.0.1:5001/${config.projectId}/asia-northeast3/ingest?k=${key}`
    : `https://asia-northeast3-${config.projectId}.cloudfunctions.net/ingest?k=${key}`;
}

// 새 연결 키 만들기 (예전 키는 더 이상 안 됨)
export async function createIngestKey() {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const key = [...crypto.getRandomValues(new Uint8Array(32))].map((n) => abc[n % abc.length]).join('');
  await F.setDoc(F.doc(db, 'users', sync.state.user.uid), { ingestKey: key, ingest: F.deleteField() }, { merge: true });
  return key;
}
export async function removeIngestKey() {
  await F.setDoc(F.doc(db, 'users', sync.state.user.uid), { ingestKey: F.deleteField(), ingest: F.deleteField() }, { merge: true });
}

// 자동 기록된 가게의 카테고리를 고치면 기억해 두었다가 다음부터 그 카테고리로
export async function learnMerchant(title, categoryId) {
  const h = sync.state.household, k = merchantKey(title);
  if (!db || !h || !k || !categoryId) return;
  await F.updateDoc(F.doc(db, 'households', h.id), { [`merchantCats.${k}`]: categoryId });
}

export async function removeUnparsed(id) {
  const h = sync.state.household;
  if (!db || !h) return;
  await F.updateDoc(F.doc(db, 'households', h.id), { unparsed: (h.unparsed || []).filter((x) => x.id !== id) });
}

export async function renameFamily(name) {
  await F.updateDoc(F.doc(db, 'households', sync.state.household.id), { name });
}

// 새 초대 코드 만들기 (예전 코드는 더 이상 못 씀)
export async function renewInvite() {
  const h = sync.state.household, uid = sync.state.user.uid;
  const code = newCode();
  await F.setDoc(F.doc(db, 'invites', code), { hid: h.id, createdBy: uid, createdAt: Date.now() });
  await F.updateDoc(F.doc(db, 'households', h.id), { inviteCode: code });
  if (h.inviteCode) await F.deleteDoc(F.doc(db, 'invites', h.inviteCode)).catch(() => {});
}

// 다른 가족 구성원 내보내기 (만든 사람만)
export async function removeAccount(otherUid) {
  const h = sync.state.household;
  await F.updateDoc(F.doc(db, 'households', h.id), {
    memberUids: F.arrayRemove(otherUid),
    [`links.${otherUid}`]: F.deleteField(),
    [`profiles.${otherUid}`]: F.deleteField(),
  });
}

export async function leaveFamily() {
  const h = sync.state.household, uid = sync.state.user.uid;
  detach();
  await F.updateDoc(F.doc(db, 'households', h.id), {
    memberUids: F.arrayRemove(uid),
    [`links.${uid}`]: F.deleteField(),
    [`profiles.${uid}`]: F.deleteField(),
  });
  await F.setDoc(F.doc(db, 'users', uid), { householdId: null });
  set({ status: 'noFamily', household: null });
}
