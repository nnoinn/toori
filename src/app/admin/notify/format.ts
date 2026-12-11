// 알림 보내기 화면(A-109)의 주소. 서버·화면 어디서나 쓴다.

/** 알림 보내기 화면 주소. 고객(customers.id)이나 원장님(owners.id) 한 사람을 정해 열 수 있다 */
export function targetNotifyHref(to: { customer?: string; owner?: string } = {}): string {
  if (to.customer) return `/admin/notify?customer=${encodeURIComponent(to.customer)}`;
  if (to.owner) return `/admin/notify?owner=${encodeURIComponent(to.owner)}`;
  return '/admin/notify';
}
