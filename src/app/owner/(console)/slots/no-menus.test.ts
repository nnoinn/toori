// 고를 메뉴가 없을 때의 안내. 근거는 docs/stage3-spec.md S-415 권한 표(메뉴 등록은 원장님·매니저가 하고 디자이너는 할 수 없다)와 #1039 리뷰
import { describe, expect, it } from 'vitest';

import { NO_MENUS } from './no-menus';

describe('NO_MENUS', () => {
  it('메뉴 화면을 여는 원장님과 매니저에게는 먼저 등록하라고 한다', () => {
    expect(NO_MENUS.owner.title).toBe('메뉴를 먼저 등록해 주세요');
    expect(NO_MENUS.manager).toEqual(NO_MENUS.owner);
  });

  it('디자이너에게는 직접 등록하라고 하지 않고 원장님에게 부탁하게 한다', () => {
    const text = `${NO_MENUS.designer.title} ${NO_MENUS.designer.description}`;
    expect(text).toContain('원장님에게');
    expect(text).not.toContain('등록해 주세요');
  });
});
