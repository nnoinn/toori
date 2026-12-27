// 설정 > 디자이너 숨기기 창의 문구 (S-414, 연결 33). 서버가 돌려준 수(DesignerHideCounts)로 만든다. DB를 부르지 않는다.
import type { DesignerHideCounts } from '@/server/designers/hide';

export const HIDE_TEXTS = {
  hide: '숨기기',
  show: '다시 보이게',
  description:
    '숨긴 디자이너는 메뉴·매물을 올릴 때 고를 수 없고 손님 화면에도 나오지 않아요. 지난 매물·예약에는 이름이 남아요.',
  unsoldTitle: '판매 전 매물',
  close: '모두 마감',
  closeHint: '마감 사유는 디자이너 숨김으로 남아요',
  keep: '그대로 두기',
  keepHint: '판매 전 매물을 그대로 둬요. 나중에 매물 화면에서 직접 마감할 수 있어요',
  confirm: '숨기기',
  confirming: '숨기는 중…',
  loading: '숨기면 바뀌는 것을 확인하는 중…',
  loadFailed: '숨기면 바뀌는 것을 불러오지 못했어요. 창을 닫고 다시 열어 주세요',
} as const;

/** "E2E 민지 숨기기" */
export function hideDialogTitle(name: string): string {
  return `${name} ${HIDE_TEXTS.hide}`;
}

/** 같이 숨기는 메뉴·남는 예약 안내. 0개인 것은 빼고 보여 준다 */
export function hideEffectLines(counts: DesignerHideCounts): string[] {
  return [
    ...(counts.menus > 0
      ? [
          `이 디자이너의 메뉴 ${counts.menus}개도 같이 숨겨요. 다른 디자이너가 맡으면 메뉴에서 디자이너를 바꿔 다시 켜 주세요.`,
        ]
      : []),
    ...(counts.reserved > 0 ? [`이미 예약된 ${counts.reserved}건은 그대로 남아요.`] : []),
  ];
}

/** [모두 마감]이면 무엇을 마감하는지. 예: "매물 2개와 시간대 1개를 마감하고, 다른 디자이너 서비스가 같이 든 시간대 1개에서는 이 디자이너 서비스만 빼요" */
export function closeSummary(counts: DesignerHideCounts): string {
  const closing = [
    ...(counts.closedSlots > 0 ? [`매물 ${counts.closedSlots}개`] : []),
    ...(counts.closedWindows > 0 ? [`시간대 ${counts.closedWindows}개`] : []),
  ];
  const trimming =
    counts.trimmedWindows > 0
      ? `다른 디자이너 서비스가 같이 든 시간대 ${counts.trimmedWindows}개에서는 이 디자이너 서비스만 빼요`
      : null;
  if (closing.length === 0) return trimming ?? '';
  const close = `${closing.join('와 ')}를 마감해요`;
  return trimming ? `${close.replace(/해요$/, '하고')}, ${trimming}` : close;
}

/** 손님이 결제 중이라 마감하지 않고 남기는 매물 안내(12/19 nnoinn, #885). 없으면 null */
export function holdingNotice(counts: Pick<DesignerHideCounts, 'holdingSlots'>): string | null {
  return counts.holdingSlots > 0
    ? `손님이 결제 중인 매물 ${counts.holdingSlots}개는 결제가 끝나지 않으면 직접 마감해 주세요.`
    : null;
}

/**
 * 계정이 연결된 디자이너를 숨기면 그 연결도 끝난다는 안내(S-414, #921). 모르고 숨기면 디자이너가 바로 화면을 쓸 수 없게
 * 돼서 숨기기 창에 미리 보여 준다(#922 리뷰, 12/20). 연결된 계정이 없으면 null
 */
export function linkedAccountNotice(accountName: string | null | undefined): string | null {
  if (accountName == null) return null;
  const name = accountName.trim();
  const who = name ? `${name}님 계정` : '연결된 계정';
  return `${who}의 연결도 끝나요. 다시 쓰려면 새로 초대해야 해요.`;
}

/** 숨긴 뒤 목록 위에 보여 주는 안내 */
export function hiddenNotice(name: string, counts: DesignerHideCounts): string {
  return [`${name} 디자이너를 숨겼어요.`, holdingNotice(counts)].filter(Boolean).join(' ');
}

/** 다시 보이게 한 뒤 안내. 메뉴는 숨긴 채 남는다 */
export function shownNotice(name: string): string {
  return `${name} 디자이너를 다시 보이게 했어요. 메뉴는 메뉴 화면에서 하나씩 켜 주세요.`;
}
