// 광고 연결 링크 확인(A-110). 저장 함수·누를 때(rules.ts)·운영자 광고 창의 [링크 확인]이 같이 쓴다.
// 화면('use client')에서도 가져오므로 DB·서버 전용 파일을 가져오지 않는다.

/**
 * 광고 주소로 보내도 되는지: https이고 아이디·비밀번호가 붙지 않은 주소만.
 * 운영자 저장 함수가 이미 보지만, 누를 때 한 번 더 본다(DB 값이 바뀌어도 다른 곳으로 보내지 않게)
 */
export function isSafeAdLink(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
}
