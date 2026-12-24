'use client';

// 원장님 튜토리얼(S-412) 브라우저 기록(tutorial-memory.ts)을 화면에서 읽고 바꾼다.
// 대시보드 체크 목록, 화면별 말풍선, 내 계정의 [다시 보기]가 같은 기록을 본다. 저장과 다시 그리기는 browser-record.ts가 맡는다.

import { readBrowserRecord, useBrowserRecord, writeBrowserRecord } from '../browser-record';
import type { TourKey } from './tours';
import {
  parseTutorialMemory,
  serializeTutorialMemory,
  type TutorialMemory,
  tutorialMemoryKey,
  withTourSeen,
} from './tutorial-memory';

/**
 * 이 샵의 튜토리얼 기록. 서버에서 그릴 때와 처음 그릴 때는 아직 모르므로 null이다
 * (그동안 체크 목록을 그리지 않아서, 건너뛴 원장님에게 목록이 잠깐 보였다 사라지지 않는다)
 */
export function useTutorialMemory(shopId: string): TutorialMemory | null {
  const raw = useBrowserRecord(tutorialMemoryKey(shopId));
  return raw === undefined ? null : parseTutorialMemory(raw);
}

/** 체크 목록을 건너뛴다 */
export function hideChecklist(shopId: string) {
  const key = tutorialMemoryKey(shopId);
  const memory = parseTutorialMemory(readBrowserRecord(key));
  writeBrowserRecord(key, serializeTutorialMemory({ ...memory, checklistHidden: true }));
}

/** 그 화면 말풍선을 끝까지 봤거나 건너뛰었다. 다음에는 띄우지 않는다 */
export function markTourSeen(shopId: string, tour: TourKey) {
  const key = tutorialMemoryKey(shopId);
  const memory = parseTutorialMemory(readBrowserRecord(key));
  writeBrowserRecord(key, serializeTutorialMemory(withTourSeen(memory, tour)));
}

/** 내 계정 [다시 보기]: 이 샵의 튜토리얼 기록을 지워 처음처럼 보이게 한다 */
export function resetTutorial(shopId: string) {
  writeBrowserRecord(tutorialMemoryKey(shopId), null);
}
