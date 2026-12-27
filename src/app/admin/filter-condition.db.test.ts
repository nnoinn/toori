// 운영자 목록의 지역 거르기에서 고를 수 있는 지역(#1075)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기간·지역 조건과 정렬은 목록마다 queries.db.test.ts가 본다

import { afterAll, expect, it } from 'vitest';

import { createTestShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { selectShopRegions } from './filter-condition';

describeDb('고를 수 있는 지역 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('샵이 있는 시·군·구만 한 번씩 이름 순으로 준다(이름이 같으면 코드 순). 심사 중인 샵의 지역도 넣고, 같은 이름이 여러 곳이면 시·도를 붙인다', async () => {
    await withRollback(async (tx) => {
      const before = await selectShopRegions(tx);
      const taken = new Set(before.map(({ code }) => code));
      // 시드에 없는 지역으로 만들어 새로 생긴 것만 본다
      const region = (sigunguCode: string, sigungu: string) => ({ sigunguCode, sigungu });
      // 동네 목록에 없는 코드(행정구역이 바뀐 뒤)는 샵에 적힌 이름을 쓴다. 코드 순서와 이름 순서를 다르게 둔다
      const gone = [
        ['99991', '없어진 다구'],
        ['99992', '없어진 가구'],
        ['99993', '없어진 나구'],
        ['99994', '없어진 가구'],
        ['99995', '없어진 나구'],
        ['99996', '없어진 가구'],
      ] as const;
      const codes = ['26110', ...gone.map(([code]) => code)];
      expect(codes.filter((code) => taken.has(code))).toEqual([]);
      await createTestShop(tx, { status: 'pending', ...region('26110', '중구') });
      await createTestShop(tx, { status: 'approved', ...region('26110', '중구') });
      for (const [code, name] of gone) {
        await createTestShop(tx, { status: 'approved', ...region(code, name) });
      }

      const regions = await selectShopRegions(tx);
      expect(regions.filter(({ code }) => !taken.has(code))).toEqual([
        { code: '26110', name: '부산광역시 중구' },
        { code: '99992', name: '없어진 가구' },
        { code: '99994', name: '없어진 가구' },
        { code: '99996', name: '없어진 가구' },
        { code: '99993', name: '없어진 나구' },
        { code: '99995', name: '없어진 나구' },
        { code: '99991', name: '없어진 다구' },
      ]);
      const names = regions.map(({ name }) => name);
      expect(names).toEqual(names.toSorted((a, b) => a.localeCompare(b, 'ko')));
    });
  });
});
