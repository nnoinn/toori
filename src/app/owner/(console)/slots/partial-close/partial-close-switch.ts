// 부분 마감(S-210)을 지금 쓸 수 있는지. 서버에서만 부른다.
// 시간대 일부 막기 DB(slot_window_blocks, 0029 #616)가 들어오기 전이라 PR 1에서는 화면과 미리보기만 만들고, 저장은 가짜 결과다.
// 그래서 로컬 개발(NODE_ENV=development)에서 .env.local에 DEV_FAKE_PARTIAL_CLOSE=1을 적었을 때만 대시보드 [부분 마감] 버튼과
// 화면이 열린다. 배포 주소와 테스트에서는 버튼이 없고 주소로 들어와도 찾을 수 없는 화면이다. PR 2에서 진짜 저장을 붙이며 뺀다(#707)

import 'server-only';

export function isPartialCloseEnabled(): boolean {
  return process.env.NODE_ENV === 'development' && process.env.DEV_FAKE_PARTIAL_CLOSE === '1';
}
