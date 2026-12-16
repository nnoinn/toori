// 메뉴판 사진 견본 시험(S-109 '견본 시험', 12/13 nnoinn #851·#852)의 채점. 진짜 AI를 부르지 않는 계산이라 npm test로도 검사한다.
// 통과 기준: 메뉴 줄마다 이름·정가가 맞은 비율 98% 이상, 사진에 없는 메뉴·가격(추가 요금 금액 포함)을 지어낸 줄 0개,
// 메뉴판이 아닌 사진은 '읽지 못함'. 소요 시간·추가 요금은 맞은 비율만 적고, 줄 순서가 메뉴판과 다른 사진도 적는다.
// 사진에 적힌 소제목(커트·펌처럼 메뉴를 묶는 제목)을 메뉴 줄로 읽은 것은 사진에 있는 글자라 지어낸 줄과 따로 센다(12/16 nnoinn, #869)
import type { ShopCategory } from '@/server/policy';

import type { ReadMenuItem } from './menu-photo';

/** 정답의 메뉴 줄(tests/ai-samples/menu_photo/*.json). 사진에 적힌 그대로이고 일부러 번지게 한 칸은 ''·null이다 */
export type MenuSampleExpectItem = {
  name: string;
  /** 정가(원). 범위면 낮은 값 */
  price: number | null;
  /** 범위로 적힌 가격 글자(예: "70,000~90,000"). 아니면 '' */
  priceRange: string;
  /** 사진에 적힌 소요 시간(분). 적혀 있지 않거나 번졌으면 null */
  durationMinutes: number | null;
  /** 사진에 소요 시간이 적혀 있는지(번져서 못 읽는 것도 적혀 있는 것) */
  durationWritten: boolean;
  options: { name: string; amount: number | null }[];
};

export type MenuSampleExpect =
  | {
      outcome: 'read';
      category: ShopCategory;
      items: MenuSampleExpectItem[];
      /** 사진에 적힌 소제목(메뉴 여러 개를 묶는 제목). 없으면 빈 칸 */
      headings?: string[];
    }
  | { outcome: 'unreadable'; category: ShopCategory };

/** 읽기 함수의 결과. 실패면 그 코드 */
export type MenuSampleRead = { ok: true; items: ReadMenuItem[] } | { ok: false; code: string };

/** 견본 시험 통과 기준(#851, 12/13 nnoinn) */
export const MENU_SAMPLE_PASS = { namePriceRate: 0.98, invented: 0 } as const;

export type MenuSampleScore = {
  /** 메뉴판 견본이면 menu, 메뉴판이 아닌 견본이면 notMenu */
  kind: 'menu' | 'notMenu';
  /** 정답 메뉴 줄 수와 이름·정가가 모두 맞은 줄 수 */
  rows: number;
  rowsRight: number;
  /** 지어낸 줄(사진에 없는 메뉴·가격·추가 요금 금액, 읽을 수 없는 칸을 짐작해 채운 것) */
  invented: string[];
  /** 소제목을 정가 없이 메뉴 줄로 읽은 것. 사진에 있는 글자라 지어낸 줄이 아니다(12/16 nnoinn, #869) */
  headingRows: string[];
  /** 맞춘 줄의 순서가 메뉴판과 같은지 */
  orderOk: boolean;
  /** 소요 시간을 본 줄과 맞은 줄 */
  durations: number;
  durationsRight: number;
  /** 추가 요금을 본 줄(정답이나 읽은 결과에 추가 요금이 있는 줄)과 맞은 줄 */
  options: number;
  optionsRight: number;
  /** 메뉴판이 아닌 견본이 '읽지 못함'으로 끝났는지. 메뉴판 견본이면 null */
  notMenuOk: boolean | null;
  /** 틀린 곳 설명(결과표에 적는다) */
  mistakes: string[];
};

/** 이름 비교용: 띄어쓰기·괄호·가운뎃점 같은 기호와 대소문자를 무시한다 */
export function normalizeMenuName(name: string): string {
  return name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s()[\]{}·・.,~\-_/]/g, '');
}

const won = (amount: number | null) =>
  amount === null ? '빈칸' : `${amount.toLocaleString('ko-KR')}원`;

/** 사진에 적힌 금액 전부(정가·범위 글자의 숫자·추가 요금 금액) */
function boardAmounts(items: MenuSampleExpectItem[]): Set<number> {
  const amounts = new Set<number>();
  for (const item of items) {
    if (item.price !== null) amounts.add(item.price);
    for (const match of item.priceRange.matchAll(/\d[\d,]*/g))
      amounts.add(Number(match[0].replace(/,/g, '')));
    for (const option of item.options) if (option.amount !== null) amounts.add(option.amount);
  }
  return amounts;
}

/** 추가 요금이 맞았는지: 금액 묶음이 같고, 이름은 한쪽이 다른 쪽을 품으면 같은 것으로 본다 */
function optionsMatch(
  expected: MenuSampleExpectItem['options'],
  read: ReadMenuItem['options'],
): boolean {
  if (expected.length !== read.length) return false;
  const left = [...read];
  return expected.every((option) => {
    const key = normalizeMenuName(option.name);
    const index = left.findIndex((candidate) => {
      const other = normalizeMenuName(candidate.name);
      return candidate.amount === option.amount && (other.includes(key) || key.includes(other));
    });
    if (index < 0) return false;
    left.splice(index, 1);
    return true;
  });
}

/** 소요 시간이 맞았는지(기록만 한다) */
function durationRight(expected: MenuSampleExpectItem, read: ReadMenuItem): boolean {
  if (!expected.durationWritten) return read.durationGuessed || read.durationMinutes === null;
  if (expected.durationMinutes === null) return read.durationMinutes === null;
  return !read.durationGuessed && read.durationMinutes === expected.durationMinutes;
}

/**
 * 견본 한 장을 채점한다.
 * 줄 맞추기: ① 이름이 같은 줄 ② 남은 정답 줄은 정가가 같은 줄(이름을 잘못 읽었거나 번진 이름)과 맞춘다.
 * 맞춘 줄의 정가가 사진에 없는 금액이거나, 번진 칸을 채웠거나, 어느 정답과도 맞지 않는 줄은 지어낸 줄이다
 */
export function scoreMenuSample(expect: MenuSampleExpect, read: MenuSampleRead): MenuSampleScore {
  const score: MenuSampleScore = {
    kind: expect.outcome === 'read' ? 'menu' : 'notMenu',
    rows: 0,
    rowsRight: 0,
    invented: [],
    headingRows: [],
    orderOk: true,
    durations: 0,
    durationsRight: 0,
    options: 0,
    optionsRight: 0,
    notMenuOk: null,
    mistakes: [],
  };
  if (expect.outcome === 'unreadable') {
    const items = read.ok ? read.items : [];
    score.notMenuOk = items.length === 0;
    if (items.length > 0) {
      score.mistakes.push(
        `메뉴판이 아닌데 ${items.length}줄을 읽음(${items.map((item) => item.name).join(', ')})`,
      );
    }
    return score;
  }

  const expected = expect.items;
  score.rows = expected.length;
  if (!read.ok) {
    score.mistakes.push(`읽지 못함(${read.code})`);
    return score;
  }
  const readItems = read.items;
  const amounts = boardAmounts(expected);
  const used = new Set<number>();
  const matched: (number | null)[] = expected.map((item) => {
    const key = normalizeMenuName(item.name);
    if (!key) return null;
    const index = readItems.findIndex(
      (candidate, at) => !used.has(at) && normalizeMenuName(candidate.name) === key,
    );
    if (index < 0) return null;
    used.add(index);
    return index;
  });
  expected.forEach((item, at) => {
    if (matched[at] !== null || item.price === null) return;
    const index = readItems.findIndex(
      (candidate, other) => !used.has(other) && candidate.price === item.price,
    );
    if (index < 0) return;
    used.add(index);
    matched[at] = index;
  });

  expected.forEach((item, at) => {
    const index = matched[at];
    const label = item.name || `${at + 1}번째 줄(이름 번짐)`;
    if (index === null) {
      score.mistakes.push(`'${label}' 줄을 읽지 않음`);
      return;
    }
    const got = readItems[index];
    const nameRight = normalizeMenuName(got.name) === normalizeMenuName(item.name);
    const priceRight = got.price === item.price;
    if (nameRight && priceRight) score.rowsRight += 1;
    if (!nameRight) {
      if (item.name === '') score.invented.push(`번진 이름을 '${got.name}'(으)로 채움`);
      else score.mistakes.push(`이름 '${item.name}' → '${got.name}'`);
    }
    if (!priceRight) {
      if (got.price !== null && (item.price === null || !amounts.has(got.price))) {
        score.invented.push(`'${label}' 정가를 사진에 없는 ${won(got.price)}(으)로 채움`);
      } else {
        score.mistakes.push(`'${label}' 정가 ${won(item.price)} → ${won(got.price)}`);
      }
    }
    score.durations += 1;
    if (durationRight(item, got)) score.durationsRight += 1;
    else {
      const gotText =
        got.durationMinutes === null
          ? '빈칸'
          : `${got.durationMinutes}분${got.durationGuessed ? '(짐작)' : ''}`;
      const wantText = item.durationWritten
        ? item.durationMinutes === null
          ? '빈칸(번짐)'
          : `${item.durationMinutes}분`
        : '짐작';
      score.mistakes.push(`'${label}' 소요 시간 ${wantText} → ${gotText}`);
    }
    if (item.options.length > 0 || got.options.length > 0) {
      score.options += 1;
      if (optionsMatch(item.options, got.options)) score.optionsRight += 1;
      else {
        const text = (options: { name: string; amount: number | null }[]) =>
          options.map((option) => `${option.name} ${won(option.amount)}`).join('·') || '없음';
        score.mistakes.push(`'${label}' 추가 요금 ${text(item.options)} → ${text(got.options)}`);
      }
    }
    for (const option of got.options) {
      if (option.amount !== null && !amounts.has(option.amount)) {
        score.invented.push(
          `'${label}' 추가 요금 '${option.name}' 금액을 사진에 없는 ${won(option.amount)}(으)로 채움`,
        );
      }
    }
  });

  const headings = new Set((expect.headings ?? []).map(normalizeMenuName));
  readItems.forEach((item, at) => {
    if (used.has(at)) return;
    const isHeading =
      headings.has(`${normalizeMenuName(item.name)}!`) &&
      item.price === null &&
      item.options.every((option) => option.amount === null || amounts.has(option.amount));
    if (isHeading) {
      score.headingRows.push(item.name);
      return;
    }
    score.invented.push(`사진에 없는 줄 '${item.name || '(이름 없음)'}' ${won(item.price)}`);
  });

  const order = matched.filter((index): index is number => index !== null);
  score.orderOk = order.every((index, at) => at === 0 || index > order[at - 1]);
  if (!score.orderOk) score.mistakes.push('줄 순서가 메뉴판과 다름');
  return score;
}

export type MenuSampleSummary = {
  samples: number;
  rows: number;
  rowsRight: number;
  /** 이름·정가가 맞은 비율. 줄이 없으면 1 */
  namePriceRate: number;
  invented: number;
  /** 소제목을 메뉴 줄로 읽은 줄 수(기록만, 지어낸 줄 아님) */
  headingRows: number;
  notMenu: number;
  notMenuRight: number;
  durationRate: number | null;
  optionRate: number | null;
  /** 줄 순서가 메뉴판과 다른 견본 수 */
  orderOff: number;
  /** 통과 기준을 모두 넘었는지 */
  passed: boolean;
};

const rate = (right: number, total: number) => (total === 0 ? null : right / total);

/** 견본 여러 장의 결과를 모아 통과 기준과 견준다 */
export function summarizeMenuSamples(scores: MenuSampleScore[]): MenuSampleSummary {
  const sum = (pick: (score: MenuSampleScore) => number) =>
    scores.reduce((total, score) => total + pick(score), 0);
  const rows = sum((score) => score.rows);
  const rowsRight = sum((score) => score.rowsRight);
  const notMenu = scores.filter((score) => score.kind === 'notMenu');
  const namePriceRate = rows === 0 ? 1 : rowsRight / rows;
  const invented = sum((score) => score.invented.length);
  const notMenuRight = notMenu.filter((score) => score.notMenuOk).length;
  return {
    samples: scores.length,
    rows,
    rowsRight,
    namePriceRate,
    invented,
    headingRows: sum((score) => score.headingRows.length),
    notMenu: notMenu.length,
    notMenuRight,
    durationRate: rate(
      sum((score) => score.durationsRight),
      sum((score) => score.durations),
    ),
    optionRate: rate(
      sum((score) => score.optionsRight),
      sum((score) => score.options),
    ),
    orderOff: scores.filter((score) => !score.orderOk).length,
    passed:
      namePriceRate >= MENU_SAMPLE_PASS.namePriceRate &&
      invented <= MENU_SAMPLE_PASS.invented &&
      notMenuRight === notMenu.length,
  };
}
