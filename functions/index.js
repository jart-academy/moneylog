// 우리집 머니로그 · 푸시 알림
// 가족 중 누군가 새 내역을 적으면, 적은 사람을 뺀 나머지 가족의 휴대폰으로 알림을 보냅니다.
// 알림을 받을 기기는 앱의 설정 → 알림에서 '알림 켜기'를 누른 기기예요
// (users/{uid}.pushTokens = { 기기키: { token, ua, at } } 에 저장).
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { setGlobalOptions, logger } = require('firebase-functions/v2');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');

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
  const author = memberName(hh.links?.[tx.by]) || hh.profiles?.[tx.by]?.name || '가족';
  const who = memberName(tx.memberId);
  const what = tx.title || cat?.name || '지출';

  const title = `${author}${ga(author)} 새 내역을 적었어요`;
  const body = `${cat?.icon ? cat.icon + ' ' : ''}${what} · ${won(tx.amount)}${who && who !== author ? ` (${who})` : ''}`;

  // 적은 사람을 뺀 가족들의 기기
  const targets = [];
  for (const uid of hh.memberUids || []) {
    if (uid === tx.by) continue;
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
