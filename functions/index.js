// 우리집 머니로그 · 서버 기능
// 1) 푸시 알림: 가족 중 누군가 새 내역을 적으면, 적은 사람을 뺀 나머지 가족의 휴대폰으로 알림을 보냅니다.
//    (결제 알림으로 자동 기록된 내역은 가족 모두에게)
// 2) 결제 알림 자동 등록: 아래 ingest 참고
// 알림을 받을 기기는 앱의 설정 → 알림에서 '알림 켜기'를 누른 기기예요
// (users/{uid}.pushTokens = { 기기키: { token, ua, at } } 에 저장).
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { onRequest } = require('firebase-functions/v2/https');
const { setGlobalOptions, logger } = require('firebase-functions/v2');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');
const P = require('./parse.js');

initializeApp();
// Firestore가 서울(asia-northeast3)에 있으니 함수도 같은 곳에서 실행
setGlobalOptions({ region: 'asia-northeast3', maxInstances: 3 });

// 받침에 맞춰 '가/이' (엄마가, 지훈이가 X → 지훈이)
const ga = (w) => { const c = w.charCodeAt(w.length - 1) - 0xac00; return c >= 0 && c <= 11171 && c % 28 ? '이' : '가'; };
const won = (n) => `${Math.round(Number(n) || 0).toLocaleString('ko-KR')}원`;
const RECENT_MS = 10 * 60 * 1000; // 가족 합치기 등으로 옛 내역이 한꺼번에 올라올 때는 알리지 않음

exports.notifyNewTransaction = onDocumentCreated('households/{hid}/transactions/{txId}', async (event) => {
  const tx = event.data?.data();
  if (!tx || tx.type === 'income') return;
  if (tx.createdAt && Date.now() - Number(tx.createdAt) > RECENT_MS) return;

  const db = getFirestore();
  const { hid, txId } = event.params;
  const hhSnap = await db.doc(`households/${hid}`).get();
  if (!hhSnap.exists) return;
  const hh = hhSnap.data();

  const memberName = (id) => (hh.members || []).find((m) => m.id === id)?.name;
  const cat = (hh.categories?.expense || []).find((c) => c.id === tx.categoryId);
  const author = hh.profiles?.[tx.by]?.nick || memberName(hh.links?.[tx.by]) || hh.profiles?.[tx.by]?.name || '가족';
  const what = tx.title || cat?.name || '지출';

  // 결제 알림으로 자동 기록된 내역은 가족 모두(본인 포함)에게, 직접 적은 내역은 적은 사람을 빼고
  const title = tx.auto ? '💳 결제가 자동으로 기록됐어요' : `${author}${ga(author)} 새 내역을 적었어요`;
  const body = `${cat?.icon ? cat.icon + ' ' : '❔ '}${what} · ${won(tx.amount)}${tx.auto ? ` · ${author} 휴대폰` : ''}`;

  const targets = [];
  for (const uid of hh.memberUids || []) {
    if (uid === tx.by && !tx.auto) continue;
    const u = await db.doc(`users/${uid}`).get();
    for (const [key, v] of Object.entries(u.get('pushTokens') || {})) if (v?.token) targets.push({ uid, key, token: v.token });
  }
  if (!targets.length) return;

  // 내 컴퓨터 에뮬레이터에서는 실제로 보내지 않고 기록만
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    logger.info('EMULATOR_PUSH ' + JSON.stringify({ title, body, to: targets.map((t) => t.uid) }));
    return;
  }

  const res = await getMessaging().sendEach(targets.map(({ token }) => ({
    token,
    data: { title, body, tag: `tx-${txId}`, url: './#list' },
    webpush: { headers: { Urgency: 'high', TTL: String(24 * 3600) } },
  })));

  // 더 이상 쓰지 않는 기기(앱 삭제, 알림 끔)는 목록에서 지우기
  const dead = [];
  res.responses.forEach((r, i) => {
    const code = r.error?.code || '';
    if (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token') || code.includes('invalid-argument')) dead.push(targets[i]);
  });
  await Promise.all(dead.map(({ uid, key }) => db.doc(`users/${uid}`).update({ [`pushTokens.${key}`]: FieldValue.delete() })));
  logger.info(`알림 ${res.successCount}건 보냄, 실패 ${res.failureCount}건 (정리 ${dead.length})`, { hid, txId });
});


/* ---------- 결제 알림 자동 등록 ----------
   휴대폰 자동화 앱(MacroDroid 등)이 카드·은행 알림을 이 주소로 보내면 읽어서 가족 가계부에 바로 기록해요.
   주소: https://asia-northeast3-<프로젝트>.cloudfunctions.net/ingest?k=<내 연결 키>
   연결 키는 앱 설정에서 만들고 users/{uid}.ingestKey 에 저장돼요. */
const DUP_MS = 10 * 60 * 1000;     // 카드·은행에서 같은 결제가 이 시간 안에 오면 하나로
const UNPARSED_MAX = 20;           // 못 읽은 결제 알림은 최근 20개만 보관

function bodyText(req) {
  const b = req.body;
  if (typeof b === 'string' && b.trim()) return b;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b)) {
    const parts = ['app', 'title', 'text', 'body', 'message', 'content'].map((k) => b[k]).filter(Boolean);
    if (parts.length) return parts.join('\n');
  }
  return req.rawBody ? req.rawBody.toString('utf8') : '';
}

exports.ingest = onRequest({ maxInstances: 3, timeoutSeconds: 30, invoker: 'public' }, async (req, res) => {
  if (req.method !== 'POST') return res.status(405).send('POST로 보내 주세요');
  const key = String(req.query.k || req.body?.k || '');
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(key)) return res.status(401).send('연결 키가 없어요');
  const db = getFirestore();
  const us = await db.collection('users').where('ingestKey', '==', key).limit(1).get();
  if (us.empty) return res.status(401).send('연결 키가 맞지 않아요');
  const userRef = us.docs[0].ref, uid = userRef.id;
  const hid = us.docs[0].get('householdId');
  if (!hid) return res.status(409).send('가족 가계부에 참여한 뒤에 쓸 수 있어요');

  const text = bodyText(req).slice(0, 2000);
  const isTest = /머니로그\s*테스트/.test(text) || !text.trim();
  const now = Date.now();
  // 키가 맞으면 '연결됨'으로 (자동화 앱의 테스트 실행도 여기서 확인돼요)
  await userRef.set({ ingest: { lastAt: now } }, { merge: true });
  const hhRef = db.doc(`households/${hid}`);
  const txCol = hhRef.collection('transactions');

  if (isTest) return res.send('ok: 연결됐어요');

  const r = P.parse(text, now);
  if (!r) {
    // 결제 알림처럼 보이는데 못 읽었으면 (개인정보 가려서) 남겨 두기. 일반 메시지는 버림
    if (P.looksLikePayment(text)) {
      await db.runTransaction(async (t) => {
        const hh = await t.get(hhRef);
        const list = [{ id: `${now}-${Math.random().toString(36).slice(2, 7)}`, at: now, by: uid, text: P.redact(text) }, ...(hh.get('unparsed') || [])];
        t.update(hhRef, { unparsed: list.slice(0, UNPARSED_MAX) });
      });
      await userRef.set({ ingest: { lastAt: now, lastResult: 'unparsed' } }, { merge: true });
      return res.send('saved: 못 읽은 알림으로 남겼어요');
    }
    return res.send('ignored');
  }
  if (r.kind === 'income') return res.send('ignored: 입금');

  const result = await db.runTransaction(async (t) => {
    // 같은 가족의 알림은 한 번에 하나씩 처리 (카드·은행 알림이 동시에 와도 중복 없이)
    const lockRef = hhRef.collection('meta').doc('ingest');
    const [hh] = await Promise.all([t.get(hhRef), t.get(lockRef)]);
    if (!hh.exists || !(hh.get('memberUids') || []).includes(uid)) return 'not-member';
    const cats = hh.get('categories')?.expense || [];
    const methods = hh.get('methods') || [];
    const same = (await t.get(txCol.where('amount', '==', r.amount))).docs.filter((d) => d.get('type') !== 'income');

    if (r.kind === 'cancel') {
      const key = P.merchantKey(r.merchant);
      const orig = same.filter((d) => d.get('auto') && P.merchantKey(d.get('title')) === key && d.get('auto.at') <= r.at)
        .sort((a, b) => b.get('auto.at') - a.get('auto.at'))[0];
      if (!orig) return 'cancel-not-found';
      t.delete(orig.ref);
      t.set(lockRef, { at: now });
      return 'cancelled';
    }

    const dup = same.find((d) => d.get('auto') && Math.abs(d.get('auto.at') - r.at) <= DUP_MS);
    if (dup) {
      // 은행 출금으로 먼저 적혔는데 카드 알림이 오면, 가게 이름이 있는 카드 쪽으로 고치기
      if (r.isCard && !dup.get('auto.isCard')) {
        const categoryId = dup.get('categoryId') || P.guessCategory(r.merchant, cats, hh.get('merchantCats') || {});
        t.update(dup.ref, { title: r.title, method: P.pickMethod(r.method, methods), categoryId, 'auto.source': r.source, 'auto.isCard': true, 'auto.also': FieldValue.arrayUnion(dup.get('auto.source')), updatedAt: now });
        t.set(lockRef, { at: now });
        return 'merged';
      }
      t.update(dup.ref, { 'auto.also': FieldValue.arrayUnion(r.source) });
      t.set(lockRef, { at: now });
      return 'duplicate';
    }

    const ref = txCol.doc();
    t.set(ref, {
      id: ref.id, type: 'expense', amount: r.amount, date: r.date, title: r.title, memo: '',
      categoryId: P.guessCategory(r.merchant, cats, hh.get('merchantCats') || {}),
      method: P.pickMethod(r.method, methods),
      by: uid, createdAt: now, updatedAt: now,
      auto: { source: r.source, at: r.at, time: r.time, isCard: r.isCard },
    });
    t.set(lockRef, { at: now });
    return 'saved';
  });

  await userRef.set({ ingest: { lastAt: now, lastResult: result, count: FieldValue.increment(result === 'saved' ? 1 : 0) } }, { merge: true });
  logger.info('결제 알림', { hid, uid, result, source: r.source });
  res.send(result === 'not-member' ? 'error: 가족이 아니에요' : `ok: ${result}`);
});
