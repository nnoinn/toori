// 방문·노쇼 처리 결과 모양 (연결 #11, #130). 화면과 서버 어디서나 가져올 수 있다.

import type { VisitResult } from '@/db/schema';

export type { VisitResult };

export type RecordedVisit = {
  reservationId: string;
  visitResult: VisitResult;
  /** 처리 시각(서버 시각, ISO 문자열) */
  recordedAt: string;
  /** 하지 않았다고 뺀 옵션 이름(S-111 ②). 빼지 않았으면 빈 목록 */
  skippedOptionNames: string[];
};
