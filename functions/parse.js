// 카드·은행 결제 알림 읽기
// 새 형식은 RULES에 한 줄씩 추가해요. 잔액·계좌번호·카드번호·이름은 읽지 않아요.

const num = (s) => Number(String(s).replace(/[^\d]/g, ''));
// 'Ｌ Ｇ전자' → 'LG전자', 띄어쓰기 정리
const clean = (s) => String(s || '').normalize('NFKC').replace(/\b([A-Z]) (?=[A-Z]\b)/g, '$1').replace(/\s+/g, ' ').trim();
// '현대해상12-035' → '현대해상' (뒤에 붙은 번호 빼기)
const tidyTitle = (s) => clean(s).replace(/\s*\d+-\d+$/, '').trim() || clean(s);

const RULES = [
  // 하나카드(하나Pay): (결제) 40,000원 / 파밀리아카페 / 체크(일시불,9*6*) / 12.22 16:17
  { source: '하나카드', re: /\((결제|승인|취소)\)\s*([\d,]+)원\s+([^\n/]+?)\s*\/\s*(체크|신용)[^/]*\/\s*(\d{1,2}\.\d{1,2})\s+(\d{1,2}:\d{2})/,
    map: (m) => ({ kind: m[1] === '취소' ? 'cancel' : 'pay', amount: num(m[2]), merchant: m[3], md: m[5], time: m[6], method: m[4] === '체크' ? '체크카드' : '신용카드' }) },
  // 삼성카드(카카오톡): 삼성체크4826승인 이*혁 / 56,300원 / 12/21 10:28 / LG전자구독료
  { source: '삼성카드', re: /삼성(체크|카드)\d*\s*(승인|취소)\s*(?:[^\s\d]\*?[^\s\d]*\s+)?([\d,]+)원\s*(?:일시불|\d+개월)?\s+(\d{1,2}\/\d{1,2})\s+(\d{1,2}:\d{2})\s+([^\n]+?)\s*(?:누적|$|\n)/,
    map: (m) => ({ kind: m[2] === '취소' ? 'cancel' : 'pay', amount: num(m[3]), merchant: m[6], md: m[4], time: m[5], method: m[1] === '체크' ? '체크카드' : '신용카드' }) },
  // SC제일은행: [출금] 35,600원  LG전자구독료 / 계좌 / 잔액 … 12/21 11:38
  { source: 'SC제일은행', re: /\[(출금|입금)\]\s*([\d,]+)원\s+(.+?)(?=\s*\n|\s+\d[\d*]*\d계좌|\s+잔액)[\s\S]*?(\d{1,2}\/\d{1,2})\s+(\d{1,2}:\d{2})/,
    map: (m) => ({ kind: m[1] === '입금' ? 'income' : 'pay', amount: num(m[2]), merchant: m[3], md: m[4], time: m[5], method: 'bank' }) },
  // 하나은행(하나원큐): 출금 10,000원 현대해상12-035 잔액 … 12/21 07:08 계좌
  { source: '하나은행', re: /(출금|입금)\s*([\d,]+)원\s+(.+?)\s+잔액[\s\S]*?(\d{1,2}\/\d{1,2})\s+(\d{1,2}:\d{2})/,
    map: (m) => ({ kind: m[1] === '입금' ? 'income' : 'pay', amount: num(m[2]), merchant: m[3], md: m[4], time: m[5], method: 'bank' }) },
];

// 알림의 월/일에 맞는 연도 (12/31 알림을 1월 1일에 받으면 작년)
function ymd(md, now) {
  const [m, d] = md.split(/[./]/).map(Number);
  const kst = new Date(now + 9 * 3600e3);
  let y = kst.getUTCFullYear();
  if (m > kst.getUTCMonth() + 1 + 1) y -= 1; // 다음 달 이후 날짜면 작년 것
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parse(text, now = Date.now()) {
  const t = String(text || '').replace(/\r/g, '');
  for (const r of RULES) {
    const m = t.match(r.re);
    if (!m) continue;
    const x = r.map(m);
    if (!x.amount) continue;
    const date = ymd(x.md, now);
    const time = x.time.padStart(5, '0');
    return { source: r.source, kind: x.kind, amount: x.amount, merchant: clean(x.merchant), title: tidyTitle(x.merchant), date, time,
      at: Date.parse(`${date}T${time}:00+09:00`), method: x.method, isCard: x.method !== 'bank' };
  }
  return null;
}

// 결제 알림처럼 보이는지 (못 읽은 알림 목록에 남길지). 일반 카톡 대화는 남기지 않아요.
const looksLikePayment = (text) => /[\d,]+\s*원/.test(text) && /결제|승인|출금|이체|취소|사용/.test(text);

// 못 읽은 알림을 남길 때 개인정보 가리기 (잔액, 계좌·카드번호)
const redact = (text) => String(text || '').slice(0, 300)
  .replace(/잔액\s*[\d,]+\s*원/g, '잔액 ***')
  .replace(/\d[\d*-]{5,}\d/g, '***');

// 가게 이름 → 카테고리 이름 (가족이 쓰는 카테고리 이름에 맞춰 찾음)
const CAT_HINTS = [
  [/배달의민족|배민|요기요|쿠팡이츠|땡겨요/, /배달/],
  [/카페|커피|스타벅스|투썸|이디야|메가엠지씨|메가커피|빽다방|컴포즈|폴바셋|공차|베이커리|파리바게뜨|뚜레쥬르/, /카페|음료/],
  [/편의점|GS25|CU|씨유|세븐일레븐|이마트24|미니스톱/, /간식/],
  [/약국|병원|의원|치과|한의원|안과|소아과|내과|정형외과|피부과|이비인후과/, /의료|건강/],
  [/해상|화재|생명|보험|손해/, /보험/],
  [/주유|충전|주차|하이패스|택시|카카오T|티머니|코레일|버스|지하철|SRT/, /교통|차량/],
  [/다이소|생활용품|올리브영/, /생활용품/],
  [/이마트|홈플러스|롯데마트|코스트코|트레이더스|하나로마트|식자재|농협|정육|마트|쿠팡|마켓컬리|컬리/, /식료품|장보기/],
  [/관리비|도시가스|가스|한국전력|한전|수도/, /주거|관리비/],
  [/SKT|SK텔레콤|KT|LG유플러스|U\+|통신|알뜰폰|인터넷/, /통신/],
  [/학원|교습|서점|교보문고|영풍문고|yes24|알라딘/i, /교육|육아/],
  [/CGV|롯데시네마|메가박스|영화|넷플릭스|디즈니|티빙|웨이브|유튜브/i, /문화|여가/],
  [/식당|김밥|치킨|피자|분식|국밥|맥도날드|버거킹|롯데리아|맘스터치|서브웨이|반점|횟집|고기|갈비|족발/, /외식/],
  [/무신사|유니클로|자라|탑텐|스파오|에이블리|지그재그/, /쇼핑|의류/],
];
// 가게 이름을 학습 기록의 키로 (번호·띄어쓰기·특수문자 빼기)
const merchantKey = (s) => clean(s).replace(/[\d\s\-_.\/\[\]*`~#()]/g, '').toLowerCase().slice(0, 40);

function guessCategory(merchant, categories = [], learned = {}) {
  const ok = (id) => categories.some((c) => c.id === id);
  const k = merchantKey(merchant);
  if (k && learned[k] && ok(learned[k])) return learned[k];
  for (const [shop, cat] of CAT_HINTS) {
    if (!shop.test(merchant)) continue;
    const c = categories.find((x) => cat.test(x.name));
    if (c) return c.id;
  }
  return '';
}

// 가족 결제수단 목록에서 알맞은 것
function pickMethod(kind, methods = []) {
  const has = (m) => methods.includes(m);
  if (kind === 'bank') return ['계좌이체', '자동이체'].find(has) || methods[0] || '계좌이체';
  if (has(kind)) return kind;
  return methods.find((m) => m.includes(kind.slice(0, 2))) || methods[0] || kind;
}

module.exports = { parse, looksLikePayment, redact, guessCategory, merchantKey, pickMethod, RULES };
