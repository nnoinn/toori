// 디자이너 계정은 자기 디자이너의 매물·예약만 다룬다(S-415, MEMBER-06·07). DB 없이 돈다.

import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { slots } from '@/db/schema';

import { canHandleDesigner, ownDesignerCondition } from './designer-scope';

const OWNER = { role: 'owner', designerId: null } as const;
const MANAGER = { role: 'manager', designerId: 'minji' } as const;
const DESIGNER = { role: 'designer', designerId: 'minji' } as const;

describe('canHandleDesigner', () => {
  it('원장님·매니저는 샵 전체(다른 디자이너, 정하지 않음 포함)를 다룬다', () => {
    for (const auth of [OWNER, MANAGER]) {
      for (const designerId of ['minji', 'seoyeon', null]) {
        expect(canHandleDesigner(auth, designerId)).toBe(true);
      }
    }
  });

  it('디자이너는 자기 디자이너 것만. 다른 디자이너와 정하지 않음은 막는다', () => {
    expect(canHandleDesigner(DESIGNER, 'minji')).toBe(true);
    expect(canHandleDesigner(DESIGNER, 'seoyeon')).toBe(false);
    expect(canHandleDesigner(DESIGNER, null)).toBe(false);
  });

  it('연결된 디자이너가 비어 있는 디자이너 계정은 정하지 않음도 다루지 못한다', () => {
    expect(canHandleDesigner({ role: 'designer', designerId: null }, null)).toBe(false);
  });
});

describe('ownDesignerCondition', () => {
  const sqlOf = (auth: Parameters<typeof ownDesignerCondition>[0]) => {
    const condition = ownDesignerCondition(auth, slots.designerId);
    return condition && new PgDialect({ casing: 'snake_case' }).sqlToQuery(condition);
  };

  it('원장님·매니저는 조건이 없고, 디자이너는 자기 디자이너 줄만 읽는다', () => {
    expect(sqlOf(OWNER)).toBeUndefined();
    expect(sqlOf(MANAGER)).toBeUndefined();
    expect(sqlOf(DESIGNER)).toMatchObject({
      sql: '"slots"."designer_id" = $1',
      params: ['minji'],
    });
  });

  it('연결된 디자이너가 비어 있으면 아무 줄도 읽지 않는다', () => {
    expect(sqlOf({ role: 'designer', designerId: null })?.sql).toBe('false');
  });
});
