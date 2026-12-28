// 회원 조회(A-102)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 검색, 예약·취소·노쇼 수, 원장님 샵·매물 수, 고객 상세를 본다. 시드와 섞이지 않게 내가 만든 줄만 비교한다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { customers, owners, profiles, shops, slots, termsAgreements } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  testSlot,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import type { ListSort } from '../list-sort';
import { ADMIN_PAGE_SIZE } from '../lookup';
import { CUSTOMER_SORT, OWNER_SORT, type UserSearch } from './format';
import { selectCustomerDetail, selectCustomers, selectOwners, selectUserPicks } from './queries';

/** 다른 테스트와 겹치지 않는 값 */
const unique = (prefix: string) => `${prefix}${crypto.randomUUID().slice(0, 8)}`;

/** 닉네임·연락처를 정한 고객. 이름은 닉네임 앞에 "이름"을 붙여서 따로 둔다 */
async function namedCustomer(tx: TestTx, nickname: string, phone: string | null = null) {
  const customer = await createTestCustomer(tx);
  await tx
    .update(customers)
    .set({ name: `이름${nickname}`, nickname, phone })
    .where(eq(customers.id, customer.customerId));
  return customer;
}

/** 표 제목마다 오름차순, 내림차순 */
const everySort = <Column extends string>(columns: Record<Column, unknown>): ListSort<Column>[] =>
  (Object.keys(columns) as Column[]).flatMap((column) => [
    { column, direction: 'asc' },
    { column, direction: 'desc' },
  ]);

/** 읽은 순서대로 이름을 붙인다. 예: 'cba' */
const namer = (ids: Record<string, string>) => (read: string[]) =>
  read.map((id) => Object.keys(ids).find((name) => ids[name] === id)).join('');

/**
 * 거르기와 정렬을 볼 고객 넷. 시각은 한국 시각이고, 예약은 전체·취소·노쇼 수다
 * | | 이름 | 가입 | 상태 | 예약 |
 * | a | 다 | 10/1 23:59:59 | 탈퇴 | 2·2·0 |
 * | b | 가 | 10/2 0:00 | 이용 중 | 1·0·0 |
 * | c | 다 | 10/2 23:59:59 | 이용 중 | 3·0·1 |
 * | d | 나 | 10/3 0:00 | 이용 중 | 0·0·0 |
 */
async function seedCustomers(tx: TestTx) {
  const key = unique('거르기고객');
  const shop = await createTestShop(tx, { status: 'approved' });
  const make = async (
    name: string,
    joinedAt: string,
    withdrawn: boolean,
    [total, cancels, noShows]: [number, number, number],
  ) => {
    const { customerId } = await createTestCustomer(tx);
    await tx
      .update(customers)
      .set({
        name,
        nickname: key,
        createdAt: new Date(`${joinedAt}+09:00`),
        withdrawnAt: withdrawn ? new Date('2026-10-20T00:00:00Z') : null,
      })
      .where(eq(customers.id, customerId));
    for (let i = 0; i < total; i += 1) {
      const status = i < cancels ? 'cancelled' : 'completed';
      const visitResult = i < cancels ? null : i < cancels + noShows ? 'no_show' : 'visited';
      // 같은 샵에서 시간이 겹치지 않게 한 시간씩 밀어 만든다
      const hour = (n: number) => `${String(n).padStart(2, '0')}:00`;
      const start = nextHour++;
      const time = [hour(start), hour(start + 1)] as const;
      await createTestReservation(tx, shop, customerId, ...time, status, { visitResult });
    }
    return customerId;
  };
  let nextHour = 9;
  const ids = {
    a: await make('다', '2026-10-01T23:59:59', true, [2, 2, 0]),
    b: await make('가', '2026-10-02T00:00:00', false, [1, 0, 0]),
    c: await make('다', '2026-10-02T23:59:59', false, [3, 0, 1]),
    d: await make('나', '2026-10-03T00:00:00', false, [0, 0, 0]),
  };
  return { key, order: namer(ids) };
}

/**
 * 거르기와 정렬을 볼 원장님 쪽 계정 넷. 시각은 한국 시각이다
 * | | 이름 | 가입 | 상태 | 샵·입점·지역 | 매물 |
 * | a | 나 | 10/1 23:59:59 | 이용 중 | 다·승인·단원구 | 1 |
 * | b | 라 | 10/2 0:00 | 이용 중 | 가·승인 대기·상록구 | 2 |
 * | c | 가 | 10/2 23:59:59 | 탈퇴 | 나·탈퇴·상록구 | 0 |
 * | d | 다 | 10/3 0:00 | 이용 중 | 샵 없음 | 0 |
 */
async function seedOwners(tx: TestTx) {
  const key = unique('거르기원장');
  const settle = async (ownerId: string, name: string, joinedAt: string, withdrawn = false) => {
    await tx
      .update(owners)
      .set({
        name: `${key} ${name}`,
        createdAt: new Date(`${joinedAt}+09:00`),
        withdrawnAt: withdrawn ? new Date('2026-10-20T00:00:00Z') : null,
      })
      .where(eq(owners.id, ownerId));
    return ownerId;
  };
  const withShop = async (values: Parameters<typeof createTestShop>[1], slotCount: number) => {
    const shop = await createTestShop(tx, values);
    for (let i = 0; i < slotCount; i += 1) {
      await tx.insert(slots).values(testSlot(shop, `1${i}:00`, `1${i + 1}:00`));
    }
    const [{ ownerId }] = await tx
      .select({ ownerId: shops.ownerId })
      .from(shops)
      .where(eq(shops.id, shop.shopId));
    return ownerId;
  };
  const danwon = { sigungu: '안산시 단원구', sigunguCode: '41273' };
  const sangnok = { sigungu: '안산시 상록구', sigunguCode: '41271' };
  const approved = await withShop({ status: 'approved', name: `${key} 다`, ...danwon }, 1);
  const pending = await withShop({ status: 'pending', name: `${key} 가`, ...sangnok }, 2);
  const left = await withShop({ status: 'withdrawn', name: `${key} 나`, ...sangnok }, 0);
  const [profile] = await tx
    .insert(profiles)
    .values({ id: crypto.randomUUID() })
    .returning({ id: profiles.id });
  const [staff] = await tx
    .insert(owners)
    .values({ userId: profile.id, name: '직원', phone: '010-0000-0000' })
    .returning({ id: owners.id });
  const ids = {
    a: await settle(approved, '나', '2026-10-01T23:59:59'),
    b: await settle(pending, '라', '2026-10-02T00:00:00'),
    c: await settle(left, '가', '2026-10-02T23:59:59', true),
    d: await settle(staff.id, '다', '2026-10-03T00:00:00'),
  };
  return { key, order: namer(ids) };
}

describeDb('회원 조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('고객을 이름 일부, 닉네임 일부, 이메일 일부, 휴대폰 전체 번호로 찾고, 목록에 이름과 닉네임을 따로 준다', async () => {
    await withRollback(async (tx) => {
      const nickname = unique('찾는고객');
      const phone = '010-9876-5432';
      const me = await namedCustomer(tx, nickname, phone);
      const other = await namedCustomer(tx, unique('다른고객'));
      const email = unique('find-me-');
      await tx
        .update(profiles)
        .set({ email: `${email}@test.invalid` })
        .where(eq(profiles.id, me.userId));

      const ids = async (query: string) =>
        (await selectCustomers(tx, { query })).rows.map((row) => row.customerId);

      expect(await ids(nickname.slice(0, 8))).toContain(me.customerId);
      expect(await ids(nickname.slice(0, 8))).not.toContain(other.customerId);
      // 예약자 이름(#375)으로도 찾는다. 닉네임에는 없는 "이름"을 붙인 검색어
      expect(await ids(`이름${nickname}`)).toEqual([me.customerId]);
      const [row] = (await selectCustomers(tx, { query: `이름${nickname}` })).rows;
      expect(row).toMatchObject({ name: `이름${nickname}`, nickname });
      expect(await ids(email)).toEqual([me.customerId]);
      expect(await ids('01098765432')).toContain(me.customerId);
      // 휴대폰은 일부만 맞으면 찾지 않는다
      expect(await ids('9876')).not.toContain(me.customerId);
      // 전체 목록에는 둘 다 있다
      const all = await ids('');
      expect(all).toEqual(expect.arrayContaining([me.customerId, other.customerId]));
    });
  });

  it('고객과 원장님 이름은 띄어쓰기를 보지 않고, 낱말마다 다른 칸에 맞아도 찾는다. 휴대폰은 빈칸을 넣어 적어도 된다(#1075)', async () => {
    await withRollback(async (tx) => {
      const nickname = unique('닉네임');
      const phone = '010-2468-1357';
      const me = await namedCustomer(tx, nickname, phone);
      const name = unique('김 찾는 ');
      await tx.update(customers).set({ name }).where(eq(customers.id, me.customerId));
      const customerIds = async (query: string) =>
        (await selectCustomers(tx, { query })).rows.map((row) => row.customerId);
      expect(await customerIds(name.replaceAll(' ', ''))).toEqual([me.customerId]);
      expect(await customerIds(`${nickname} 김찾는`)).toEqual([me.customerId]);
      expect(await customerIds(`${nickname} 박찾는`)).toEqual([]);
      expect(await customerIds('010 2468 1357')).toContain(me.customerId);
      // 이름과 전체 번호를 같이 적으면 둘 다 맞는 사람만
      expect(await customerIds(`${nickname} 01024681357`)).toEqual([me.customerId]);
      expect(await customerIds(`${nickname} 01024681358`)).toEqual([]);

      const shop = await createTestShop(tx, { status: 'approved', name: unique('회원 찾는 샵 ') });
      const [{ shopName }] = await tx
        .select({ shopName: shops.name })
        .from(shops)
        .where(eq(shops.id, shop.shopId));
      const found = (
        await selectOwners(tx, { query: `테스트원장 ${shopName.replaceAll(' ', '')}` })
      ).rows;
      expect(found.map((row) => row.shopId)).toEqual([shop.shopId]);
    });
  });

  it('고객 목록 정렬: 기본은 최근 가입부터이고, 표 제목마다 오름차순과 내림차순으로 고른다. 값이 같으면 최근 가입부터다(#360 1번, #1075)', async () => {
    await withRollback(async (tx) => {
      const { key, order } = await seedCustomers(tx);
      const read = async (sort?: ListSort<keyof typeof CUSTOMER_SORT.columns>) =>
        order((await selectCustomers(tx, { query: key, sort })).rows.map((row) => row.customerId));
      expect(await read()).toBe('dcba');
      const orders = [];
      for (const sort of everySort(CUSTOMER_SORT.columns)) {
        orders.push(`${sort.column} ${sort.direction} ${await read(sort)}`);
      }
      expect(orders).toEqual([
        'name asc bdca',
        'name desc cadb',
        'joined asc abcd',
        'joined desc dcba',
        'reservations asc dbac',
        'reservations desc cabd',
        'cancels asc dcba',
        'cancels desc adcb',
        'noShows asc dbac',
        'noShows desc cdba',
      ]);
    });
  });

  it('고객을 가입한 날(한국 날짜, 시작일과 끝일 포함)과 이용 상태로 거르고, 모두 고르기도 목록에 나온 고객만 고른다(#1075)', async () => {
    await withRollback(async (tx) => {
      const { key, order } = await seedCustomers(tx);
      const read = async (filters: Partial<UserSearch>) => {
        const search = { query: key, ...filters };
        const { rows, total, pickable } = await selectCustomers(tx, search);
        const listed = rows.map((row) => row.customerId);
        const picked = (await selectUserPicks(tx, 'customer', search)).map((row) => row.id);
        // 고를 수 있다고 알려 준 수, 목록에 나온 이용 중인 고객, 모두 고르기로 고른 고객이 모두 같다
        const active = rows.filter((row) => row.withdrawnAt === null).map((row) => row.customerId);
        expect(picked).toEqual(active);
        expect([total, pickable]).toEqual([listed.length, picked.length]);
        return `${order(listed)} 고름 ${order(picked)}`;
      };
      expect(await read({})).toBe('dcba 고름 dcb');
      expect(await read({ from: '2026-10-02', to: '2026-10-02' })).toBe('cb 고름 cb');
      expect(await read({ from: '2026-10-03' })).toBe('d 고름 d');
      expect(await read({ to: '2026-10-01' })).toBe('a 고름 ');
      expect(await read({ account: 'active' })).toBe('dcb 고름 dcb');
      expect(await read({ account: 'withdrawn' })).toBe('a 고름 ');
      expect(await read({ account: 'active', to: '2026-10-02' })).toBe('cb 고름 cb');
      expect(await read({ account: 'withdrawn', from: '2026-10-02' })).toBe(' 고름 ');
    });
  });

  it('원장님 목록 정렬: 기본은 최근 가입부터이고, 표 제목마다 고른다. 샵이 없는 계정은 샵 순서에서 늘 맨 뒤다(#1075)', async () => {
    await withRollback(async (tx) => {
      const { key, order } = await seedOwners(tx);
      const read = async (sort?: ListSort<keyof typeof OWNER_SORT.columns>) =>
        order((await selectOwners(tx, { query: key, sort })).rows.map((row) => row.ownerId));
      expect(await read()).toBe('dcba');
      const orders = [];
      for (const sort of everySort(OWNER_SORT.columns)) {
        orders.push(`${sort.column} ${sort.direction} ${await read(sort)}`);
      }
      expect(orders).toEqual([
        'name asc cadb',
        'name desc bdac',
        'shop asc bcad',
        'shop desc acbd',
        'slots asc dcab',
        'slots desc badc',
        'joined asc abcd',
        'joined desc dcba',
      ]);
    });
  });

  it('원장님을 가입한 날, 이용 상태, 입점 상태, 샵의 지역으로 거르고, 모두 고르기도 목록에 나온 원장님만 고른다(#1075)', async () => {
    await withRollback(async (tx) => {
      const { key, order } = await seedOwners(tx);
      const read = async (filters: Partial<UserSearch>) => {
        const search = { query: key, ...filters };
        const { rows, total, pickable } = await selectOwners(tx, search);
        const listed = rows.map((row) => row.ownerId);
        const picked = (await selectUserPicks(tx, 'owner', search)).map((row) => row.id);
        const active = rows.filter((row) => row.withdrawnAt === null).map((row) => row.ownerId);
        expect(picked).toEqual(active);
        expect([total, pickable]).toEqual([listed.length, picked.length]);
        return `${order(listed)} 고름 ${order(picked)}`;
      };
      expect(await read({})).toBe('dcba 고름 dba');
      expect(await read({ from: '2026-10-02', to: '2026-10-02' })).toBe('cb 고름 b');
      expect(await read({ account: 'active' })).toBe('dba 고름 dba');
      expect(await read({ account: 'withdrawn' })).toBe('c 고름 ');
      // 샵이 없는 계정(d)은 입점 상태나 지역을 고르면 나오지 않는다
      expect(await read({ shop: 'approved' })).toBe('a 고름 a');
      expect(await read({ shop: 'pending' })).toBe('b 고름 b');
      expect(await read({ shop: 'withdrawn' })).toBe('c 고름 ');
      expect(await read({ region: '41271' })).toBe('cb 고름 b');
      expect(await read({ region: '41273' })).toBe('a 고름 a');
      expect(await read({ region: '41271', account: 'active' })).toBe('b 고름 b');
      expect(await read({ region: '41271', shop: 'approved' })).toBe(' 고름 ');
    });
  });

  it('검색어의 % _ 는 글자 그대로 찾는다', async () => {
    await withRollback(async (tx) => {
      const me = await namedCustomer(tx, unique('할인_100%고객'));
      const other = await namedCustomer(tx, unique('할인x100y고객'));
      const ids = (await selectCustomers(tx, { query: '할인_100%' })).rows.map(
        (row) => row.customerId,
      );
      expect(ids).toContain(me.customerId);
      expect(ids).not.toContain(other.customerId);
    });
  });

  it('고객 목록에 예약·취소·노쇼 수를 센다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const nickname = unique('수세기');
      const me = await namedCustomer(tx, nickname);
      await createTestReservation(tx, shop, me.customerId, '10:00', '11:00', 'confirmed');
      await createTestReservation(tx, shop, me.customerId, '11:00', '12:00', 'cancelled');
      await createTestReservation(tx, shop, me.customerId, '12:00', '13:00', 'completed', {
        visitResult: 'no_show',
      });
      const {
        rows: [row],
      } = await selectCustomers(tx, { query: nickname });
      expect(row).toMatchObject({ reservationCount: 3, cancelCount: 1, noShowCount: 1 });

      const noReservation = unique('예약없음');
      await namedCustomer(tx, noReservation);
      const {
        rows: [empty],
      } = await selectCustomers(tx, { query: noReservation });
      expect(empty).toMatchObject({ reservationCount: 0, cancelCount: 0, noShowCount: 0 });
    });
  });

  it('고객이 많으면 20명씩 쪽으로 나눠 빠짐없이 보여 주고, 모두 고르기는 다른 쪽의 고객까지 고른다. 탈퇴한 고객과 검색에 맞지 않는 고객은 고르지 않는다(12/23 nnoinn)', async () => {
    await withRollback(async (tx) => {
      const nickname = unique('모두고객');
      const total = 2 * ADMIN_PAGE_SIZE + 1;
      const people = await tx
        .insert(profiles)
        .values(Array.from({ length: total + 1 }, () => ({ id: crypto.randomUUID() })))
        .returning({ id: profiles.id });
      const rows = await tx
        .insert(customers)
        .values(
          people.map((person, i) => ({
            userId: person.id,
            // 이름과 가입 시각이 모두 같아도 쪽을 넘길 때 겹치거나 빠지지 않는다
            name: '같은이름',
            nickname,
            withdrawnAt: i === total ? new Date() : null,
          })),
        )
        .returning({ id: customers.id });
      await namedCustomer(tx, unique('다른고객'));

      for (const sort of everySort(CUSTOMER_SORT.columns)) {
        const pages = await Promise.all(
          [1, 2, 3].map((page) => selectCustomers(tx, { query: nickname, sort, page })),
        );
        const sizes = pages.map((page) => page.rows.length);
        expect(sizes).toEqual([ADMIN_PAGE_SIZE, ADMIN_PAGE_SIZE, 2]);
        const counts = { total: total + 1, pickable: total, page: 1, pageCount: 3 };
        expect(pages[0]).toMatchObject(counts);
        // 정렬한 값과 가입 시각이 모두 같으면 아이디 순서로 정해진다
        expect(
          pages.flatMap((page) => page.rows.map((row) => row.customerId)),
          `${sort.column} ${sort.direction}`,
        ).toEqual(
          rows
            .map((row) => row.id)
            .toSorted()
            .toReversed(),
        );
      }
      // 없는 쪽을 달라고 하면 마지막 쪽이다
      expect((await selectCustomers(tx, { query: nickname, page: 99 })).page).toBe(3);

      const picked = (await selectUserPicks(tx, 'customer', { query: nickname })).map(
        (row) => row.id,
      );
      expect(picked.toSorted()).toEqual(
        rows
          .slice(0, total)
          .map((row) => row.id)
          .toSorted(),
      );
    });
  });

  it('원장님 목록도 20명씩 쪽으로 나누고, 정렬한 값과 가입 시각이 모두 같으면 아이디 순서라서 쪽을 넘길 때 겹치거나 빠지지 않는다(#1075)', async () => {
    await withRollback(async (tx) => {
      const name = unique('쪽원장');
      const people = await tx
        .insert(profiles)
        .values(Array.from({ length: ADMIN_PAGE_SIZE + 1 }, () => ({ id: crypto.randomUUID() })))
        .returning({ id: profiles.id });
      const rows = await tx
        .insert(owners)
        .values(people.map((person) => ({ userId: person.id, name, phone: '010-0000-0000' })))
        .returning({ id: owners.id });
      const expected = rows
        .map((row) => row.id)
        .toSorted()
        .toReversed();

      for (const sort of everySort(OWNER_SORT.columns)) {
        const pages = await Promise.all(
          [1, 2].map((page) => selectOwners(tx, { query: name, sort, page })),
        );
        expect(
          pages.flatMap((page) => page.rows.map((row) => row.ownerId)),
          `${sort.column} ${sort.direction}`,
        ).toEqual(expected);
      }
    });
  });

  it('모두 고르기는 원장님도 샵 이름으로 찾고, 탈퇴한 원장님은 뺀다', async () => {
    await withRollback(async (tx) => {
      const shopName = unique('모두샵');
      const ownerIds: string[] = [];
      for (const shop of [await createTestShop(tx), await createTestShop(tx)]) {
        const [row] = await tx
          .update(shops)
          .set({ name: shopName })
          .where(eq(shops.id, shop.shopId))
          .returning({ ownerId: shops.ownerId });
        ownerIds.push(row.ownerId);
      }
      await tx.update(owners).set({ withdrawnAt: new Date() }).where(eq(owners.id, ownerIds[1]));
      const picked = await selectUserPicks(tx, 'owner', { query: shopName });
      expect(picked.map((row) => row.id)).toEqual([ownerIds[0]]);
      // 목록에는 탈퇴한 원장님도 보이지만 고를 수 있는 사람은 한 명이다
      expect(await selectOwners(tx, { query: shopName })).toMatchObject({ total: 2, pickable: 1 });
    });
  });

  it('원장님을 이름·샵 이름으로 찾고 샵 상태와 매물 수를 보여준다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      await createTestReservation(tx, shop, me.customerId, '10:00', '11:00', 'confirmed');
      const shopName = unique('찾는샵');
      const ownerName = unique('찾는원장');
      const [row] = await tx
        .update(shops)
        .set({ name: shopName })
        .where(eq(shops.id, shop.shopId))
        .returning({ ownerId: shops.ownerId });
      await tx.update(owners).set({ name: ownerName }).where(eq(owners.id, row.ownerId));

      for (const query of [shopName, ownerName]) {
        const { rows } = await selectOwners(tx, { query });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          ownerId: row.ownerId,
          name: ownerName,
          shopId: shop.shopId,
          shopName,
          shopStatus: 'approved',
          slotCount: 1,
        });
      }
      expect((await selectOwners(tx, { query: unique('없는원장') })).rows).toEqual([]);
    });
  });

  it('매물 수는 결제 없이 비운 시간대 칸(hold_released)을 세지 않고, 그런 칸만 있는 원장님도 목록에 남는다(#308 ④)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const shopName = unique('비운칸샵');
      await tx.update(shops).set({ name: shopName }).where(eq(shops.id, shop.shopId));
      const closed = { status: 'closed' as const };
      await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00', { ...closed, closeReason: 'hold_released' }));
      expect((await selectOwners(tx, { query: shopName })).rows).toMatchObject([
        { shopId: shop.shopId, slotCount: 0 },
      ]);

      await tx
        .insert(slots)
        .values(testSlot(shop, '12:00', '13:00', { ...closed, closeReason: 'mistake' }));
      expect((await selectOwners(tx, { query: shopName })).rows).toMatchObject([
        { shopId: shop.shopId, slotCount: 1 },
      ]);
    });
  });

  it('고객 상세는 전체 번호·이메일·선택 동의 두 개·최근 예약을 읽고, 없는 고객은 null', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const nickname = unique('상세');
      const me = await namedCustomer(tx, nickname, '010-1111-2222');
      const { reservation, order, slot } = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '10:00',
        '11:00',
        'completed',
        { visitResult: 'no_show' },
      );
      const agreedAt = new Date('2026-10-01T00:00:00Z');
      await tx.insert(termsAgreements).values({
        userId: me.userId,
        accountType: 'customer',
        termsType: 'marketing',
        version: 'test',
        agreedAt,
      });

      const detail = await selectCustomerDetail(tx, me.customerId);
      expect(detail).toMatchObject({
        name: `이름${nickname}`,
        nickname,
        phone: '010-1111-2222',
        email: `${me.userId}@test.invalid`,
        consents: {
          interest_alert: { agreed: false, agreedAt: null, withdrawnAt: null },
          marketing: { agreed: true, agreedAt, withdrawnAt: null },
        },
        reservationCount: 1,
        cancelCount: 0,
        noShowCount: 1,
      });
      expect(detail).not.toHaveProperty('userId');
      expect(detail?.reservations).toEqual([
        {
          reservationId: reservation.id,
          code: reservation.code,
          status: 'completed',
          visitResult: 'no_show',
          shopName: expect.any(String),
          menuName: slot.menuName,
          startAt: slot.startAt,
          amount: order.amount,
        },
      ]);

      expect(await selectCustomerDetail(tx, crypto.randomUUID())).toBeNull();
    });
  });
});
