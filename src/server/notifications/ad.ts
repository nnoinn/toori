// 광고성 알림의 제목 표시와, 저장된 알림이 광고성인지 알아보기 (정보통신망법 50조, 동의 문구 6장).
// 계산만 한다. 화면과 서버 어디서나 가져올 수 있다.

/** 광고성 알림의 제목 앞에 붙이는 표시. 제목을 만드는 곳은 모두 adTitle을 쓴다 */
const AD_TITLE_PREFIX = '(광고)';

export function adTitle(title: string): string {
  return `${AD_TITLE_PREFIX} ${title}`;
}

/**
 * 저장된 알림(notifications.payload)이 광고성인지. 여러 사람에게 보내는 알림은 ad 표시를 남기지만(push-queue-store.ts)
 * 조건 알림과 예전 알림에는 없어서 제목도 본다
 */
export function isAdNotification(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return false;
  const { ad, title } = payload as Record<string, unknown>;
  return ad === true || (typeof title === 'string' && title.startsWith(AD_TITLE_PREFIX));
}
