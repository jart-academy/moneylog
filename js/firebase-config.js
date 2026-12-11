// Firebase 콘솔 → 프로젝트 설정 → 내 앱(웹)에서 복사한 값을 넣으세요.
// 이 값들은 비밀번호가 아니라 "어느 Firebase 프로젝트인지" 알려주는 주소예요.
// 실제 보안은 firestore.rules(가족만 읽고 쓰기)가 지켜요.
// 비워 두면(null) 로그인·가족 연동 없이 이 기기에만 저장돼요.
export const firebaseConfig = {
  apiKey: 'AIzaSyDoBrFQloyimnt9IVMcT0nP72pYrQqw-uM',
  authDomain: 'moneylog-c7a87.firebaseapp.com',
  projectId: 'moneylog-c7a87',
  storageBucket: 'moneylog-c7a87.firebasestorage.app',
  messagingSenderId: '396620921291',
  appId: '1:396620921291:web:5f5474b67f3671edab1e4e',
};
// 푸시 알림용 웹 푸시 키(공개 키): Firebase 콘솔 → 프로젝트 설정 → 클라우드 메시징 → 웹 푸시 인증서 → [키 쌍 생성]
// 비워 두면 설정 화면의 '알림 켜기'가 '준비 중'으로 보여요.
export const vapidKey = 'BHi2MXinfl6IojwDon1gvEvKbnyKzMhhQ8_EqYWr9kJdkI8ZDBkhkMwHhrEBSQl5Zwt8rvBD-szfpWUjImeL_2I';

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
