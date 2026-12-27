// 매물을 올리거나 고치는 화면을 연 사이 메뉴가 바뀌었는지 본다 (SLOT-20, 12/25 nnoinn, #1034 105번·원-8). 화면과 서버 함수가 같이 쓴다.
// 매물에는 저장하는 순간의 메뉴 값이 복사된다. 화면에서 본 값을 저장할 때 같이 보내고, 지금 메뉴와 다르면 저장하지 않고
// 무엇이 바뀌었는지 알린다. 화면은 지금 값을 다시 받아 보여 주고, 한 번 더 누르면 그 값으로 저장된다.
// 정가·옵션만이 아니라 소요 시간(끝나는 시각이 달라진다)과 디자이너(다른 사람의 매물이 된다)도 본다
import { z } from 'zod';

import { formatDuration, formatWon } from '@/lib/format';
import type { ExtraOption } from '@/server/policy';

import {
  comparableOptions,
  comparableOptionsSchema,
  sameOptions,
} from '../settings/menu/menu-edit';

const seenMenuSchema = z.object({
  menuId: z.string(),
  listPrice: z.number(),
  durationMinutes: z.number(),
  /** 디자이너는 id로 본다. 디자이너 이름만 바뀐 것은 같은 디자이너다 */
  designerId: z.string().nullable(),
  extraOptions: comparableOptionsSchema,
});

/** 화면에서 본 메뉴 값. 등록·저장할 때 같이 보낸다 */
export type SeenMenu = z.infer<typeof seenMenuSchema>;

type MenuRow = {
  id: string;
  listPrice: number;
  durationMinutes: number;
  designerId: string | null;
  extraOptions: readonly ExtraOption[];
};

/** 서버가 읽은 지금 메뉴. 이름과 디자이너 이름은 안내에만 쓴다 */
type CurrentMenu = MenuRow & { name: string; designerName: string | null };

/** 화면이 보여 주는 메뉴를 서버에 보낼 모양으로 */
export function seenMenu(menu: MenuRow): SeenMenu {
  const { id, listPrice, durationMinutes, designerId, extraOptions } = menu;
  return {
    menuId: id,
    listPrice,
    durationMinutes,
    designerId,
    extraOptions: comparableOptions(extraOptions),
  };
}

export const MENU_CHANGED = 'MENU_CHANGED';

const PRESS_AGAIN = '확인하고 한 번 더 눌러 주세요';

/** 바뀐 값. 금액과 시간은 앞뒤 값을, 디자이너와 옵션은 이름만 알린다 */
type MenuChanges = {
  name: string;
  values: { label: string; from: string; to: string }[];
  names: string[];
};

function changesOf(seen: SeenMenu, current: CurrentMenu, name: string): MenuChanges | null {
  const now = seenMenu(current);
  const values: MenuChanges['values'] = [];
  if (seen.listPrice !== now.listPrice) {
    values.push({
      label: '정가',
      from: formatWon(seen.listPrice),
      to: formatWon(now.listPrice),
    });
  }
  if (seen.durationMinutes !== now.durationMinutes) {
    values.push({
      label: '소요 시간',
      from: formatDuration(seen.durationMinutes),
      to: formatDuration(now.durationMinutes),
    });
  }
  const names: string[] = [];
  if (seen.designerId !== now.designerId) names.push('디자이너');
  if (!sameOptions(seen.extraOptions, now.extraOptions)) names.push('옵션');
  return values.length + names.length > 0 ? { name, values, names } : null;
}

/** 예: "정가가 26,000원에서 28,000원으로, 디자이너와 옵션이" */
function sentenceOf({ values, names }: MenuChanges): string {
  const parts = values.map(
    ({ label, from, to }) => `${label}${label === '정가' ? '가' : '이'} ${from}에서 ${to}으로`,
  );
  if (names.length > 0) {
    parts.push(`${names.join('와 ')}${names.at(-1) === '디자이너' ? '가' : '이'}`);
  }
  return parts.join(', ');
}

/** 예: "여성 커트(정가 26,000원 → 28,000원, 옵션)" */
function shortOf({ name, values, names }: MenuChanges): string {
  const parts = [...values.map(({ label, from, to }) => `${label} ${from} → ${to}`), ...names];
  return `${name}(${parts.join(', ')})`;
}

/**
 * 화면에서 본 값(seen)과 지금 메뉴(current)가 다르면 무엇이 바뀌었는지 알리는 문구, 모두 같으면 null.
 * 시간대 매물은 고른 서비스를 모두 넘긴다. 이름이 같은 서비스가 있으면 디자이너 이름을 붙여 구별한다. 본 값의 모양이 틀리면 비교할 수 없으므로 바뀐 것으로 본다
 */
export function menuChangedMessage(
  menus: readonly { seen: unknown; current: CurrentMenu }[],
): string | null {
  const labelOf = ({ name, designerName }: CurrentMenu) =>
    designerName && menus.filter(({ current }) => current.name === name).length > 1
      ? `${name}·${designerName}`
      : name;
  const changed: MenuChanges[] = [];
  for (const { seen, current } of menus) {
    const parsed = seenMenuSchema.safeParse(seen);
    if (!parsed.success || parsed.data.menuId !== current.id) {
      return `그사이 메뉴가 바뀌었어요. ${PRESS_AGAIN}`;
    }
    const changes = changesOf(parsed.data, current, labelOf(current));
    if (changes) changed.push(changes);
  }
  if (changed.length === 0) return null;
  if (changed.length === 1) {
    return `그사이 ${changed[0].name}의 ${sentenceOf(changed[0])} 바뀌었어요. ${PRESS_AGAIN}`;
  }
  return `그사이 서비스 ${changed.length}개가 바뀌었어요: ${changed.map(shortOf).join(', ')}. ${PRESS_AGAIN}`;
}
