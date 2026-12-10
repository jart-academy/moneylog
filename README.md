# 우리집 머니로그

가족이 함께 쓰는 머니로그(가계부) 웹앱(PWA)입니다. 안드로이드 폰과 윈도우 PC에 앱처럼 설치해서 쓸 수 있어요.

## 기능
- 홈: 월별 수입·지출·남은 돈·저축률, 예산 사용률, 가족별 지출, 카테고리별 지출, 최근 6개월 흐름
- 내역: 날짜별 목록, 검색, 지출/수입·가족별 필터, 눌러서 수정·삭제
- 예산: 카테고리별 예산과 사용률, 예산 편집
- 설정: 가족 구성원·카테고리·결제수단 편집, 백업(JSON) 저장/불러오기, 엑셀용 CSV 내보내기
- 오프라인 사용, 다크 모드, PC 단축키 `N` = 새 내역

## 내 컴퓨터에서 실행
빌드 과정이 없는 정적 파일이에요.
```
cd moneylog
python -m http.server 8080
```
브라우저에서 http://localhost:8080 을 엽니다.

## 폰·PC에 설치하려면 (배포)
PWA 설치는 **https 주소**가 필요해요. 무료로 올리는 가장 쉬운 방법:
- **Netlify Drop**: https://app.netlify.com/drop 에 `moneylog` 폴더를 끌어다 놓기
- **GitHub Pages**: 저장소에 올리고 Settings → Pages에서 켜기

설치 방법
- 안드로이드: 크롬으로 주소 열기 → 메뉴(⋮) → **앱 설치** / **홈 화면에 추가**
- 윈도우: 크롬·엣지로 주소 열기 → 주소창 오른쪽 **설치** 아이콘

## 데이터 저장 · 가족 연동
- **로그인 안 하면**: 이 기기(브라우저)에만 저장돼요.
- **가족 연동**: 가족이 **각자 자기 구글 계정**으로 로그인 → 한 사람이 "우리 가족 만들기" → 초대 코드(또는 링크)를 받은 가족이 참여.
  같은 가계부를 실시간으로 함께 쓰고, 인터넷이 끊겨도 적어 두면 연결될 때 전송돼요.
- 보안: `firestore.rules` — 가족으로 참여한 계정만 읽고 쓸 수 있고, 남은 올바른 초대 코드가 있어야만 참여할 수 있어요.

### Firebase 설정 (처음 한 번, 무료)
1. https://console.firebase.google.com → **프로젝트 추가** → 이름 `moneylog` → Google 애널리틱스는 꺼도 됨 → 만들기
2. 왼쪽 **빌드 → Authentication → 시작하기 → Google** 선택 → 사용 설정 → 지원 이메일 고르고 저장
   - **설정 → 승인된 도메인**에 앱을 올린 주소 추가 (예: `jart-academy.github.io`)
3. **빌드 → Firestore Database → 데이터베이스 만들기** → 위치 `asia-northeast3 (서울)` → **프로덕션 모드**
   - **규칙** 탭에 `firestore.rules` 내용을 붙여넣고 **게시**
4. 프로젝트 개요 옆 **톱니 → 프로젝트 설정 → 내 앱 → 웹(</>)** → 앱 닉네임 `moneylog` → 등록
   - 나오는 `firebaseConfig` 값을 `js/firebase-config.js`에 넣기

### 내 컴퓨터에서 연동 테스트 (개발용)
Firebase 에뮬레이터(auth 9099, firestore 8080)를 켜고, localhost에서 브라우저 콘솔에
`localStorage.setItem('moneylog:emulator','1')` 후 새로고침하면 실제 서버 대신 에뮬레이터를 써요.

## 업데이트 배포 시
`sw.js`의 `VERSION` 값을 올려야 설치된 앱이 새 파일을 받아요.

## 파일 구조
```
index.html            화면 틀
css/app.css           디자인 (모바일 하단 탭 / PC 사이드바)
js/app.js             화면과 동작
js/store.js           데이터 저장소 (이 기기 / 가족 가계부)
js/sync.js            로그인·가족 만들기·초대·실시간 동기화
js/firebase-config.js Firebase 프로젝트 정보 (직접 채우기)
firestore.rules       보안 규칙 (Firebase 콘솔에 붙여넣기)
manifest.webmanifest  앱 설치 정보
sw.js                 오프라인 캐시
icons/                앱 아이콘
```
