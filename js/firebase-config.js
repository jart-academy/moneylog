// Firebase 콘솔 → 프로젝트 설정 → 내 앱(웹)에서 복사한 값을 넣으세요.
// 이 값들은 비밀번호가 아니라 "어느 Firebase 프로젝트인지" 알려주는 주소예요.
// 실제 보안은 firestore.rules(가족만 읽고 쓰기)가 지켜요.
// 비워 두면(null) 로그인·가족 연동 없이 이 기기에만 저장돼요.
export const firebaseConfig = null;
/* 예시
export const firebaseConfig = {
  apiKey: '...',
  authDomain: 'moneylog-xxxx.firebaseapp.com',
  projectId: 'moneylog-xxxx',
  storageBucket: 'moneylog-xxxx.firebasestorage.app',
  messagingSenderId: '...',
  appId: '...',
};
*/
