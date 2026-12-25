import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { describe, expect, it } from 'vitest';

import { placeByDay, type ScheduleBooking, type ScheduleQuery } from './schedule';
import { ScheduleGrid } from './schedule-grid';

// 예약 현황 칸에 무엇을 적고 어디로 가는지(12/21 회의): 일 보기는 예약마다 자세히, 주 보기는 간단히.
// 주 보기에서 시간이 겹치는 예약은 칸 하나로 합치고, 그 칸은 그날 하루 보기로 간다
const DAY = '2026-11-15';

function booking(
  id: string,
  start: string,
  end: string,
  extra: Partial<ScheduleBooking> = {},
): ScheduleBooking {
  return {
    id,
    startAt: `${DAY}T${start}:00+09:00`,
    endAt: `${DAY}T${end}:00+09:00`,
    state: 'upcoming',
    code: '123456789012',
    customerName: '김투리',
    menuName: '커트',
    designerName: null,
    options: [],
    amount: 14000,
    ...extra,
  };
}

/** 그린 칸(링크)의 주소·설명·글자. 날짜 머리의 링크는 뺀다 */
function blocks(view: ScheduleQuery['view'], bookings: ScheduleBooking[]) {
  const html = renderToStaticMarkup(
    createElement(ScheduleGrid, {
      view,
      columns: [
        { dateKey: DAY, closed: false, bookings: placeByDay(bookings, [DAY]).get(DAY) ?? [] },
      ],
      range: { start: 540, end: 1260 },
      todayKey: '2026-11-20',
      nowMinute: 0,
    }),
  );
  const section = html.slice(html.indexOf('<section'));
  return [...section.matchAll(/<a ([^>]*)>(.*?)<\/a>/g)].map(([, attributes, inner]) => ({
    href: /href="([^"]*)"/.exec(attributes)?.[1].replaceAll('&amp;', '&'),
    label: /aria-label="([^"]*)"/.exec(attributes)?.[1],
    lines: [
      ...inner.matchAll(
        /<span class="truncate[^"]*">(.*?)<\/span>(?=<span class="truncate|<\/span>$)/g,
      ),
    ].map(([, line]) => line.replace(/<[^>]+>/g, '')),
  }));
}

describe('일 보기', () => {
  it('칸에 시각·서비스·디자이너, 예약자·상태, 고른 옵션, 소요 시간·예약 금액·예약번호를 적고 예약 상세로 간다', () => {
    const [block] = blocks('day', [
      booking('r1', '10:00', '11:30', {
        state: 'needsVisit',
        menuName: '펌',
        designerName: '지수',
        options: ['어깨 아래 기장', '클리닉'],
        amount: 95000,
      }),
    ]);
    expect(block.href).toBe('/owner/reservations/r1');
    expect(block.lines).toEqual([
      '10:00~11:30 펌 · 지수',
      '예약자 김투리 · 방문 처리 필요',
      '옵션 어깨 아래 기장, 클리닉',
      '1시간 30분 · 예약 금액 95,000원 · 예약번호 1234-5678-9012',
    ]);
    // 짧은 예약은 아랫줄이 가려져서, 칸 설명에 모두 적는다
    expect(block.label).toBe(
      '10:00~11:30, 펌, 디자이너 지수, 예약자 김투리, 방문 처리 필요, 옵션 어깨 아래 기장, 클리닉, ' +
        '1시간 30분 · 예약 금액 95,000원 · 예약번호 1234-5678-9012',
    );
  });

  it('디자이너·예약자 이름·옵션이 없으면 그 줄이나 이름을 적지 않는다', () => {
    const [block] = blocks('day', [booking('r1', '10:00', '11:00', { customerName: null })]);
    expect(block.lines).toEqual([
      '10:00~11:00 커트',
      '예약 예정',
      '1시간 · 예약 금액 14,000원 · 예약번호 1234-5678-9012',
    ]);
  });

  it('시간이 겹쳐도 예약마다 칸이 따로다', () => {
    const drawn = blocks('day', [booking('r1', '10:00', '11:00'), booking('r2', '10:30', '11:30')]);
    expect(drawn.map(({ href }) => href)).toEqual([
      '/owner/reservations/r1',
      '/owner/reservations/r2',
    ]);
  });
});

describe('주 보기', () => {
  it('예약 하나는 시각·서비스·디자이너만 적고 예약 상세로 간다. 짧은 예약은 한 줄에 적는다', () => {
    const [long, short] = blocks('week', [
      booking('r1', '10:00', '11:00', { designerName: '지수' }),
      booking('r2', '13:00', '13:30', { designerName: '지수', state: 'visited' }),
    ]);
    expect(long).toEqual({
      href: '/owner/reservations/r1',
      label: '10:00~11:00, 커트, 디자이너 지수, 예약 예정',
      lines: ['10:00~11:00', '커트 · 지수'],
    });
    expect(short).toEqual({
      href: '/owner/reservations/r2',
      label: '13:00~13:30, 커트, 디자이너 지수, 방문 완료',
      lines: ['13:00 커트 · 지수'],
    });
  });

  it('겹치는 예약은 칸 하나에 건수와 디자이너를 적고 그날 하루 보기로 간다. 처리할 예약이 있으면 알린다', () => {
    const drawn = blocks('week', [
      booking('r1', '10:00', '12:30', { designerName: '지수', state: 'visited' }),
      booking('r2', '10:30', '11:30', { designerName: '하늘', state: 'needsVisit' }),
      booking('r3', '11:30', '12:00', { designerName: '하늘' }),
      booking('r4', '12:30', '13:30'),
    ]);
    expect(drawn).toEqual([
      {
        href: `/owner/schedule?view=day&date=${DAY}`,
        label: '10:00~12:30, 예약 3건, 디자이너 지수, 하늘, 방문 처리 필요 1건, 하루 보기',
        lines: ['10:00~12:30', '예약 3건', '지수, 하늘'],
      },
      {
        href: '/owner/reservations/r4',
        label: '12:30~13:30, 커트, 예약 예정',
        lines: ['12:30~13:30', '커트'],
      },
    ]);
  });
});
