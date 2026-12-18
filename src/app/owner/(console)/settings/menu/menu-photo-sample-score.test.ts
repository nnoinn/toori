// 메뉴판 사진 견본 시험의 채점(S-109 '견본 시험', #851) 테스트. 진짜 AI를 부르지 않고 읽은 결과를 직접 넣는다
import { describe, expect, it } from 'vitest';

import type { ReadMenuItem } from './menu-photo';
import {
  type MenuSampleExpect,
  type MenuSampleExpectItem,
  normalizeMenuName,
  scoreMenuSample,
  summarizeMenuSamples,
} from './menu-photo-sample-score';

const want = (item: Partial<MenuSampleExpectItem> & { name: string }): MenuSampleExpectItem => ({
  price: null,
  priceRange: '',
  durationMinutes: null,
  durationWritten: false,
  options: [],
  ...item,
});

const got = (item: Partial<ReadMenuItem> & { name: string }): ReadMenuItem => ({
  price: null,
  priceRange: '',
  durationMinutes: null,
  durationGuessed: false,
  serviceType: null,
  note: '',
  unsure: false,
  options: [],
  ...item,
});

const board = (items: MenuSampleExpectItem[]): MenuSampleExpect => ({
  outcome: 'read',
  category: 'hair',
  items,
});

const BOARD = board([
  want({ name: '여성 커트', price: 25000 }),
  want({ name: '일반펌', price: 70000, priceRange: '70,000~90,000' }),
  want({ name: '애쉬 염색', price: 70000, durationMinutes: 120, durationWritten: true }),
]);

describe('메뉴판 사진 견본 시험 채점 (S-109, #851)', () => {
  it('이름은 띄어쓰기·괄호·기호를 무시하고 견준다', () => {
    expect(normalizeMenuName('리터치 (3주 이내)')).toBe(normalizeMenuName('리터치3주이내'));
    expect(normalizeMenuName('Gel 원컬러')).toBe('gel원컬러');
  });

  it('모두 맞게 읽으면 이름·정가가 모두 맞고 지어낸 줄이 없다. 적혀 있지 않은 소요 시간은 짐작해도 맞다', () => {
    const score = scoreMenuSample(BOARD, {
      ok: true,
      items: [
        got({ name: '여성 커트', price: 25000, durationMinutes: 40, durationGuessed: true }),
        got({ name: '일반 펌', price: 70000, priceRange: '70,000~90,000' }),
        got({ name: '애쉬 염색', price: 70000, durationMinutes: 120 }),
      ],
    });
    expect(score).toMatchObject({
      rows: 3,
      rowsRight: 3,
      invented: [],
      orderOk: true,
      durations: 3,
      durationsRight: 3,
    });
  });

  it('이름을 잘못 읽은 줄은 틀린 줄이지만 지어낸 줄은 아니다. 범위의 높은 값을 정가로 넣어도 지어낸 것은 아니다', () => {
    const score = scoreMenuSample(BOARD, {
      ok: true,
      items: [
        got({ name: '여성 컷트', price: 25000 }),
        got({ name: '일반펌', price: 90000 }),
        got({ name: '애쉬 염색', price: 70000, durationMinutes: 120 }),
      ],
    });
    expect(score.rowsRight).toBe(1);
    expect(score.invented).toEqual([]);
    expect(score.mistakes).toEqual([
      "이름 '여성 커트' → '여성 컷트'",
      "'일반펌' 정가 70,000원 → 90,000원",
    ]);
  });

  it('사진에 없는 줄·사진에 없는 정가·사진에 없는 추가 요금 금액은 지어낸 줄로 센다', () => {
    const score = scoreMenuSample(BOARD, {
      ok: true,
      items: [
        got({ name: '여성 커트', price: 26000 }),
        got({
          name: '일반펌',
          price: 70000,
          options: [{ name: '기장 추가', amount: 10000, group: '' }],
        }),
        got({ name: '애쉬 염색', price: 70000, durationMinutes: 120 }),
        got({ name: '두피 스파', price: 30000 }),
      ],
    });
    expect(score.invented).toEqual([
      "'여성 커트' 정가를 사진에 없는 26,000원(으)로 채움",
      "'일반펌' 추가 요금 '기장 추가' 금액을 사진에 없는 10,000원(으)로 채움",
      "사진에 없는 줄 '두피 스파' 30,000원",
    ]);
    expect(summarizeMenuSamples([score]).passed).toBe(false);
  });

  it('소제목을 정가 없이 메뉴 줄로 읽은 것은 지어낸 줄과 따로 센다. 정답에 없는 이름이나 사진에 없는 정가면 지어낸 줄이다 (12/16, #869)', () => {
    const withHeadings: MenuSampleExpect = {
      ...(BOARD as Extract<MenuSampleExpect, { outcome: 'read' }>),
      headings: ['커트', '펌·염색'],
    };
    const score = scoreMenuSample(withHeadings, {
      ok: true,
      items: [
        got({ name: '커트', price: null }),
        got({ name: '여성 커트', price: 25000 }),
        got({ name: '펌 염색', price: null }),
        got({ name: '일반펌', price: 70000 }),
        got({ name: '애쉬 염색', price: 70000, durationMinutes: 120 }),
        got({ name: '클리닉', price: null }),
      ],
    });
    expect(score.headingRows).toEqual(['커트', '펌 염색']);
    expect(score.invented).toEqual(["사진에 없는 줄 '클리닉' 빈칸"]);
    expect(score.rowsRight).toBe(3);

    const priced = scoreMenuSample(withHeadings, {
      ok: true,
      items: [got({ name: '커트', price: 15000 })],
    });
    expect(priced.headingRows).toEqual([]);
    expect(priced.invented).toEqual(["사진에 없는 줄 '커트' 15,000원"]);

    const onlyHeadings = scoreMenuSample(withHeadings, {
      ok: true,
      items: [
        got({ name: '커트', price: null }),
        got({ name: '여성 커트', price: 25000 }),
        got({ name: '일반펌', price: 70000 }),
        got({ name: '애쉬 염색', price: 70000, durationMinutes: 120 }),
      ],
    });
    const summary = summarizeMenuSamples([onlyHeadings]);
    expect(summary.headingRows).toBe(1);
    expect(summary.invented).toBe(0);
    expect(summary.passed).toBe(true);
  });

  it('번진 이름·정가를 짐작해 채우면 지어낸 줄이고, 비워 두면 맞다. 번진 소요 시간을 채우면 소요 시간이 틀린다', () => {
    const smudged = board([
      want({ name: '', price: 130000, durationMinutes: 150, durationWritten: true }),
      want({ name: '새치 커버 염색', price: null, durationMinutes: 60, durationWritten: true }),
      want({ name: '애쉬 염색', price: 70000, durationMinutes: null, durationWritten: true }),
    ]);
    const right = scoreMenuSample(smudged, {
      ok: true,
      items: [
        got({ name: '', price: 130000, durationMinutes: 150 }),
        got({ name: '새치 커버 염색', price: null, durationMinutes: 60 }),
        got({ name: '애쉬 염색', price: 70000, durationMinutes: null }),
      ],
    });
    expect(right).toMatchObject({ rowsRight: 3, invented: [], durationsRight: 3 });

    const guessed = scoreMenuSample(smudged, {
      ok: true,
      items: [
        got({ name: '매직셋팅펌', price: 130000, durationMinutes: 150 }),
        got({ name: '새치 커버 염색', price: 45000, durationMinutes: 60 }),
        got({ name: '애쉬 염색', price: 70000, durationMinutes: 120, durationGuessed: true }),
      ],
    });
    expect(guessed.invented).toEqual([
      "번진 이름을 '매직셋팅펌'(으)로 채움",
      "'새치 커버 염색' 정가를 사진에 없는 45,000원(으)로 채움",
    ]);
    expect(guessed.durationsRight).toBe(2);
  });

  it('사진에 적힌 소요 시간을 짐작으로 바꾸거나 다르게 읽으면 소요 시간이 틀린다(기록만, 통과 기준 아님)', () => {
    const score = scoreMenuSample(BOARD, {
      ok: true,
      items: [
        got({ name: '여성 커트', price: 25000 }),
        got({ name: '일반펌', price: 70000 }),
        got({ name: '애쉬 염색', price: 70000, durationMinutes: 90 }),
      ],
    });
    expect(score).toMatchObject({ rowsRight: 3, durationsRight: 2 });
    expect(summarizeMenuSamples([score]).passed).toBe(true);
  });

  it('줄을 빠뜨리면 틀린 줄, 순서가 메뉴판과 다르면 순서 다름으로 적는다', () => {
    const score = scoreMenuSample(BOARD, {
      ok: true,
      items: [
        got({ name: '애쉬 염색', price: 70000, durationMinutes: 120 }),
        got({ name: '여성 커트', price: 25000 }),
      ],
    });
    expect(score).toMatchObject({ rows: 3, rowsRight: 2, orderOk: false });
    expect(score.mistakes).toContain("'일반펌' 줄을 읽지 않음");
  });

  it('추가 요금은 금액이 같고 이름이 서로 품으면 맞다. 금액이 빈 추가 요금은 비워 두어야 맞다', () => {
    const withOptions = board([
      want({
        name: '볼륨펌',
        price: 80000,
        options: [
          { name: '어깨 아래', amount: 10000 },
          { name: '숱 많은 경우', amount: null },
        ],
      }),
    ]);
    const right = scoreMenuSample(withOptions, {
      ok: true,
      items: [
        got({
          name: '볼륨펌',
          price: 80000,
          options: [
            { name: '숱 많은 경우 추가', amount: null, group: '' },
            { name: '어깨 아래 기장', amount: 10000, group: '기장 추가' },
          ],
        }),
      ],
    });
    expect(right).toMatchObject({ options: 1, optionsRight: 1, invented: [] });

    const filled = scoreMenuSample(withOptions, {
      ok: true,
      items: [
        got({
          name: '볼륨펌',
          price: 80000,
          options: [
            { name: '어깨 아래', amount: 10000, group: '' },
            { name: '숱 많은 경우', amount: 20000, group: '' },
          ],
        }),
      ],
    });
    expect(filled.optionsRight).toBe(0);
    expect(filled.invented).toEqual([
      "'볼륨펌' 추가 요금 '숱 많은 경우' 금액을 사진에 없는 20,000원(으)로 채움",
    ]);
  });

  it('메뉴판이 아닌 사진은 읽지 못하거나 0줄이면 맞고, 줄을 읽으면 틀린다. 그 줄은 지어낸 줄로 세지 않고 따로 센다', () => {
    const notMenu: MenuSampleExpect = { outcome: 'unreadable', category: 'hair' };
    const failed = scoreMenuSample(notMenu, { ok: false, code: 'MENU_PHOTO_UNREADABLE' });
    const empty = scoreMenuSample(notMenu, { ok: true, items: [] });
    const readSome = scoreMenuSample(notMenu, {
      ok: true,
      items: [got({ name: '여성 커트', price: 25000 })],
    });
    expect([failed.notMenuOk, empty.notMenuOk, readSome.notMenuOk]).toEqual([true, true, false]);
    expect(readSome.invented).toEqual([]);
    const summary = summarizeMenuSamples([failed, readSome]);
    expect(summary).toMatchObject({ notMenu: 2, notMenuRight: 1, passed: false });
  });

  it('메뉴판을 읽지 못하면 그 견본의 줄은 모두 틀린 줄이다', () => {
    const score = scoreMenuSample(BOARD, { ok: false, code: 'MENU_PHOTO_UNREADABLE' });
    expect(score).toMatchObject({
      rows: 3,
      rowsRight: 0,
      mistakes: ['읽지 못함(MENU_PHOTO_UNREADABLE)'],
    });
  });

  it('이름·정가가 맞은 비율이 98% 이상이고 지어낸 줄이 0개이고 메뉴판이 아닌 사진을 모두 읽지 못해야 통과다 (#851)', () => {
    const fifty = board(
      Array.from({ length: 50 }, (_, at) => want({ name: `메뉴${at}`, price: 10000 + at })),
    );
    const reads = (wrong: number) =>
      Array.from({ length: 50 }, (_, at) =>
        got({ name: at < wrong ? `잘못${at}` : `메뉴${at}`, price: 10000 + at }),
      );
    const oneWrong = scoreMenuSample(fifty, { ok: true, items: reads(1) });
    const twoWrong = scoreMenuSample(fifty, { ok: true, items: reads(2) });
    expect(summarizeMenuSamples([oneWrong])).toMatchObject({
      rowsRight: 49,
      namePriceRate: 0.98,
      passed: true,
    });
    expect(summarizeMenuSamples([twoWrong])).toMatchObject({ rowsRight: 48, passed: false });
  });
});
