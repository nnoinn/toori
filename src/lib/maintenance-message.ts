// 전체 점검(A-117) 중 열어 둔 화면에서 누른 버튼의 실패에서 점검 문구를 꺼낸다(#1053). 손님·원장님 화면이 같이 쓴다
//
// 전체 점검 중에는 프록시가 서버 함수 요청에 점검 문구를 글자로만 보내고(src/proxy.ts, 503 text/plain), Next.js는 그 글자를
// 오류의 메시지로 넘긴다. 점검이 시작할 때 열어 둔 화면은 새로 읽지 않으므로(stage3-spec A-117) 그동안 누르면 이 오류가 온다.
// 문구는 "서비스 점검 중이에요. 04:00 뒤에 다시 시도해 주세요." 모양이다(src/server/maintenance/rules.ts의 maintenanceMessage.
// 모양이 바뀌면 maintenance-message.test.ts가 알려 준다). 영어 오류나 다른 글은 손님에게 보이지 않게 이 모양일 때만 돌려준다

/** 점검 문구의 모양. 앞은 점검 이름과 상태, 가운데는 다시 열리는 때(04:00, 12/28(월) 04:00, 잠시)다 */
const MAINTENANCE_MESSAGE =
  /^(?:곧 )?(?:서비스|결제) 점검(?: 중이에요|을 시작해요)\. \S.* 뒤에 다시 시도해 주세요\.$/;

/** 잡은 실패가 점검 문구면 그 문구, 아니면 null. 잡은 자리에서 `setError(maintenanceMessageOf(caught) ?? 원래 문구)`처럼 쓴다 */
export function maintenanceMessageOf(caught: unknown): string | null {
  if (!(caught instanceof Error)) return null;
  return MAINTENANCE_MESSAGE.test(caught.message) ? caught.message : null;
}
