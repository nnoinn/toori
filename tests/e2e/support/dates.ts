// E2E 도우미: 한국 날짜('YYYY-MM-DD')와 원장님 화면에 보이는 날짜·시각 글자.
// 원장님 E2E 여러 곳에 같은 모양으로 있던 것을 모았다(#759 리뷰, 12/7).

const KST_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONDAY = 1;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

/** 오늘(한국 날짜)로부터 afterDays일 뒤부터 처음으로 휴무(월요일)가 아닌 날 'YYYY-MM-DD' */
export function firstOpenDateKey(afterDays: number): string {
  for (let day = afterDays; ; day += 1) {
    const kst = new Date(Date.now() + KST_MS + day * DAY_MS);
    if (kst.getUTCDay() !== MONDAY) return kst.toISOString().slice(0, 10);
  }
}

function partsOf(dateKey: string) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return { month, day, weekday: WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] };
}

/** 등록 달력의 날짜 이름. 예: "11월 30일(일)" */
export function dateLabel(dateKey: string): string {
  const { month, day, weekday } = partsOf(dateKey);
  return `${month}월 ${day}일(${weekday})`;
}

/** 대시보드·정산의 짧은 날짜. 예: "11/30(일)" */
export function shortDate(dateKey: string): string {
  const { month, day, weekday } = partsOf(dateKey);
  return `${month}/${day}(${weekday})`;
}

/** "10:00" + 60분 → "11:00" */
export function addMinutes(time: string, minutes: number): string {
  const [hour, minute] = time.split(':').map(Number);
  const total = hour * 60 + minute + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
