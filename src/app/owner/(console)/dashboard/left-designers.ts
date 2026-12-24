// 대시보드의 "○○님이 나갔어요. 디자이너를 숨길까요?" 안내 (S-415 '나가기', MEMBER-11, 연결 34).
// 서버(listLeftDesigners)는 숨기거나, 새로 초대하거나, 내보낼 때까지 그 디자이너를 계속 돌려준다. 원장님이 숨기지 않기로 하면
// ([그대로 두기]) 이 브라우저에만 기억해서 다시 띄우지 않는다(DB 없음). 다른 기기에서는 다시 보인다.

/** 계정이 나갔고 아직 정하지 않은 디자이너. leftAt은 ISO 문자열 */
export type LeftDesignerItem = { designerId: string; designerName: string; leftAt: string };

export const LEFT_DESIGNER_TEXT = {
  hide: '숨기기',
  keep: '그대로 두기',
  description:
    '숨기면 손님 화면과 매물 등록에서 빠져요. 그대로 두면 이 디자이너의 매물·예약을 원장님이 이어서 관리하고, 나중에 매장 설정 > 디자이너에서 숨길 수 있어요.',
} as const;

/** "민지님이 나갔어요. 디자이너를 숨길까요?" */
export function leftDesignerTitle(designerName: string): string {
  return `${designerName}님이 나갔어요. 디자이너를 숨길까요?`;
}

/** 샵마다 따로 둔다(한 브라우저에서 다른 원장님 계정으로 들어와도 섞이지 않게) */
export function keptDesignersKey(shopId: string): string {
  return `toori:owner-kept-designers:${shopId}`;
}

/** 나간 시각까지 같이 기억한다. 새로 초대받아 들어왔다가 다시 나가면 또 안내한다 */
function keptId({ designerId, leftAt }: LeftDesignerItem): string {
  return `${designerId}:${leftAt}`;
}

/** 기억해 둔 값을 읽는다. 없거나 모양이 틀리면 빈 목록 */
function parseKept(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** 안내할 디자이너(이 브라우저에서 [그대로 두기]를 누른 것은 뺀다) */
export function designersToAsk(
  designers: readonly LeftDesignerItem[],
  raw: string | null,
): LeftDesignerItem[] {
  const kept = new Set(parseKept(raw));
  return designers.filter((designer) => !kept.has(keptId(designer)));
}

/** [그대로 두기]를 누른 뒤 남길 기록. 이제 안내할 일이 없는 예전 기록은 버린다 */
export function withKept(
  raw: string | null,
  designer: LeftDesignerItem,
  current: readonly LeftDesignerItem[],
): string {
  const valid = new Set(current.map(keptId));
  const kept = [...parseKept(raw), keptId(designer)].filter((id) => valid.has(id));
  return JSON.stringify([...new Set(kept)]);
}
