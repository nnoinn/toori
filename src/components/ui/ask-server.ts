// 화면이 저절로 묻는 것을 서버 함수 대신 주소(GET)로 묻는다(3-1 공-9, 12/29, SHOW-56).
// Next.js는 서버 함수(Server Action)를 한 탭에서 하나씩 차례로 보내고, 그 줄이 끝날 때까지 다른 화면으로 옮기는 것도 기다린다.
// 화면 틀이 열릴 때마다 묻는 네 가지(새 알림·안 읽은 수·결제 중인 매물·별점)가 그 줄 앞에 서서, 매물 목록이 네 답을 모두 기다린 뒤에야 나갔다.
// 주소로 묻는 것은 그 줄에 서지 않는다. 버튼을 눌러 저장하거나 바꾸는 것은 지금처럼 서버 함수로 한다.
// 새 주소를 만드는 법: src/app/api/에 route.ts를 만들고(서버 함수를 부르기만 한다) 아래 Answers에 한 줄을 더한다

import type { checkSlotHold } from '@/app/(customer)/(tabs)/slots/[slotId]/actions';
import type { checkWindowHolds } from '@/app/(customer)/(tabs)/windows/[windowId]/actions';
import type {
  countMyUnreadNotifications,
  listMyNotificationsSince,
} from '@/server/notifications/inbox';
import type { getMyActiveHold } from '@/server/payments/checkout';
import type { getRatingPrompt } from '@/server/ratings/actions';

/** 주소와 그 주소가 부르는 서버 함수. 답의 모양은 서버 함수를 따라간다 */
type Answers = {
  '/api/holds/mine': typeof getMyActiveHold;
  '/api/holds/slot': typeof checkSlotHold;
  '/api/holds/window': typeof checkWindowHolds;
  '/api/notifications/new': typeof listMyNotificationsSince;
  '/api/notifications/unread': typeof countMyUnreadNotifications;
  '/api/ratings/prompt': typeof getRatingPrompt;
};

/** 주소로 온 답은 JSON이라 날짜(Date)가 글자(ISO)로 온다 */
type Json<T> = T extends Date ? string : T extends object ? { [Key in keyof T]: Json<T[Key]> } : T;

export type Answer<Path extends keyof Answers> = Json<Awaited<ReturnType<Answers[Path]>>>;

/**
 * path에 물어 답을 받는다. 서버에 닿지 못했거나(인터넷이 끊김) 서버가 답하지 못하면(오류, 전체 점검) 던진다.
 * 저절로 묻는 것이라 부르는 쪽은 잡아서 지금 보이는 것을 그대로 두고 다음 번에 다시 묻는다.
 * 답은 보낸 차례대로 오지 않을 수 있다. 같은 것을 겹쳐 물으면 마지막에 보낸 것의 답만 쓴다
 */
export async function askServer<Path extends keyof Answers>(
  path: Path,
  query: Record<string, string> = {},
): Promise<Answer<Path>> {
  const search = new URLSearchParams(query).toString();
  const response = await fetch(search ? `${path}?${search}` : path, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${path}가 답하지 못했어요(${response.status})`);
  return (await response.json()) as Answer<Path>;
}
