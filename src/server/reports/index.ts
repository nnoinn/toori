// 신고 (C-311·A-111, 연결 23 #684). 서버 코드용. 예: import { hasReported } from '@/server/reports';
// 화면('use client')에서 쓰는 것은 여기 말고 파일에서 직접 가져온다(이 파일은 server-only 파일을 같이 내보낸다).
// - 신고 저장(submitReport): '@/server/reports/actions'
// - 대상 모양·사유 이름표(ReportTarget, REPORT_REASON_LABELS): '@/server/reports/rules'
// - 실패 문구(REPORT_ERRORS): '@/server/reports/errors'

export { REPORT_ERRORS, type ReportErrorCode, type ReportResult } from './errors';
export { hasReported } from './read';
export { REPORT_REASON_LABELS, type ReportTarget, type ReportTargetKind } from './rules';
