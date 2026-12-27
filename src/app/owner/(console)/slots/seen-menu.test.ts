import { describe, expect, it } from 'vitest';

import { menuChangedMessage, seenMenu } from './seen-menu';

const option = (name: string, amount: number, more: { id?: string; group?: string } = {}) => ({
  id: name,
  name,
  amount,
  ...more,
});

/** 화면을 열 때의 메뉴. 서버가 읽은 지금 메뉴도 같은 모양이다 */
const cut = {
  id: 'menu-cut',
  name: '여성 커트',
  listPrice: 26_000,
  durationMinutes: 60,
  designerId: 'designer-a' as string | null,
  designerName: '지수' as string | null,
  extraOptions: [option('기장 추가', 10_000)],
};
const perm = { ...cut, id: 'menu-perm', name: '펌', listPrice: 90_000, durationMinutes: 120 };

/** 화면에서 cut을 본 뒤 메뉴가 changed로 바뀌었을 때의 안내 */
const messageAfter = (changed: Partial<typeof cut>) =>
  menuChangedMessage([{ seen: seenMenu(cut), current: { ...cut, ...changed } }]);

describe('menuChangedMessage: 화면에서 본 메뉴 값과 지금 값 (SLOT-20)', () => {
  it('본 값과 지금 값이 같으면 null이다. 이름과 옵션 id는 보지 않는다', () => {
    expect(messageAfter({})).toBeNull();
    expect(messageAfter({ name: '여자 커트' })).toBeNull();
    expect(
      messageAfter({ extraOptions: [option('기장 추가', 10_000, { id: 'new-id' })] }),
    ).toBeNull();
  });

  it('정가가 바뀌었으면 본 금액과 지금 금액을 알린다', () => {
    expect(messageAfter({ listPrice: 28_000 })).toBe(
      '그사이 여성 커트의 정가가 26,000원에서 28,000원으로 바뀌었어요. 확인하고 한 번 더 눌러 주세요',
    );
  });

  it('옵션의 이름·금액·묶음이 바뀌거나 늘고 줄면 옵션이 바뀌었다고 알린다', () => {
    const changed = '그사이 여성 커트의 옵션이 바뀌었어요. 확인하고 한 번 더 눌러 주세요';
    expect(messageAfter({ extraOptions: [option('기장 추가', 15_000)] })).toBe(changed);
    expect(messageAfter({ extraOptions: [option('숱 추가', 10_000)] })).toBe(changed);
    expect(messageAfter({ extraOptions: [option('기장 추가', 10_000, { group: '기장' })] })).toBe(
      changed,
    );
    expect(messageAfter({ extraOptions: [] })).toBe(changed);
    expect(messageAfter({ extraOptions: [...cut.extraOptions, option('영양', 20_000)] })).toBe(
      changed,
    );
  });

  it('소요 시간과 디자이너가 바뀌어도 알린다', () => {
    expect(messageAfter({ durationMinutes: 90 })).toBe(
      '그사이 여성 커트의 소요 시간이 1시간에서 1시간 30분으로 바뀌었어요. 확인하고 한 번 더 눌러 주세요',
    );
    expect(messageAfter({ designerId: null })).toBe(
      '그사이 여성 커트의 디자이너가 바뀌었어요. 확인하고 한 번 더 눌러 주세요',
    );
  });

  it('여러 값이 바뀌었으면 한 문장으로 이어서 알린다', () => {
    expect(
      messageAfter({
        listPrice: 28_000,
        durationMinutes: 90,
        designerId: 'designer-b',
        extraOptions: [],
      }),
    ).toBe(
      '그사이 여성 커트의 정가가 26,000원에서 28,000원으로, 소요 시간이 1시간에서 1시간 30분으로, 디자이너와 옵션이 바뀌었어요. 확인하고 한 번 더 눌러 주세요',
    );
  });

  it('시간대처럼 서비스가 여러 개면 바뀐 것만 모아서 알린다', () => {
    expect(
      menuChangedMessage([
        { seen: seenMenu(cut), current: cut },
        { seen: seenMenu(perm), current: { ...perm, listPrice: 95_000 } },
      ]),
    ).toBe(
      '그사이 펌의 정가가 90,000원에서 95,000원으로 바뀌었어요. 확인하고 한 번 더 눌러 주세요',
    );
    expect(
      menuChangedMessage([
        { seen: seenMenu(cut), current: { ...cut, listPrice: 28_000, extraOptions: [] } },
        { seen: seenMenu(perm), current: { ...perm, durationMinutes: 150 } },
      ]),
    ).toBe(
      '그사이 서비스 2개가 바뀌었어요: 여성 커트(정가 26,000원 → 28,000원, 옵션), 펌(소요 시간 2시간 → 2시간 30분). 확인하고 한 번 더 눌러 주세요',
    );
  });

  it('고른 서비스 중에 이름이 같은 것이 있으면 디자이너 이름을 붙여 구별한다', () => {
    const jisu = { ...cut, designerName: '지수' };
    const minho = { ...cut, id: 'menu-cut-2', designerId: 'designer-b', designerName: '민호' };
    const both = (minhoPrice: number) =>
      menuChangedMessage([
        { seen: seenMenu(jisu), current: { ...jisu, listPrice: 28_000 } },
        { seen: seenMenu(minho), current: { ...minho, listPrice: minhoPrice } },
      ]);
    expect(both(26_000)).toBe(
      '그사이 여성 커트·지수의 정가가 26,000원에서 28,000원으로 바뀌었어요. 확인하고 한 번 더 눌러 주세요',
    );
    expect(both(30_000)).toBe(
      '그사이 서비스 2개가 바뀌었어요: 여성 커트·지수(정가 26,000원 → 28,000원), 여성 커트·민호(정가 26,000원 → 30,000원). 확인하고 한 번 더 눌러 주세요',
    );
  });

  it('본 값의 모양이 틀리거나 다른 메뉴의 값이면 비교할 수 없어서 바뀐 것으로 본다', () => {
    const unknown = '그사이 메뉴가 바뀌었어요. 확인하고 한 번 더 눌러 주세요';
    for (const seen of [undefined, null, {}, { ...seenMenu(cut), listPrice: '26000' }]) {
      expect(menuChangedMessage([{ seen, current: cut }])).toBe(unknown);
    }
    expect(menuChangedMessage([{ seen: seenMenu(perm), current: cut }])).toBe(unknown);
  });
});
