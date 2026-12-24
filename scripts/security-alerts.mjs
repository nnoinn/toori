// GitHub 보안 알림(Dependabot alerts, 12/24 nnoinn). 세션 시작 브리핑(scripts/session-start.mjs)이 nnoinn에게 보여 준다.
// 우리가 쓰는 패키지(그 패키지가 쓰는 패키지까지)에서 보안 문제가 알려지면 GitHub가 알림을 만든다.
// 손님이 쓰는 서비스에 들어가는 패키지는 바로, 우리 컴퓨터와 GitHub 검사에서만 쓰는 개발 도구는 일요일 주간 점검 때 고친다.
// 레포가 공개라서 알림은 nnoinn의 브리핑에만 보이고, 팀 확인 대기 목록(#279) 같은 공개 글에는 올리지 않는다.
// 고치는 법은 docs/tech-guide.md 8장 "패키지 보안 알림"
// 레포에 올라간 비밀 키 알림(Secret scanning, 12/24 nnoinn)도 같이 본다. 할 일은 같은 장 "비밀 키 검사"

/** @typedef {{ name: string, scope: string | null, severity: string, patched: string | null }} SecurityAlert */

/** `gh api`가 돌려준 알림에서 쓸 값만 고른다 */
export const ALERTS_JQ =
  '[.[] | {name: .dependency.package.name, scope: .dependency.scope, severity: .security_advisory.severity, patched: .security_vulnerability.first_patched_version.identifier}]';

/** @typedef {{ number: number, type: string, url: string }} SecretAlert */

/** 레포에 올라간 비밀 키 알림. 키 값은 아예 받지 않는다(hide_secret). 브리핑이나 기록에 키가 남으면 안 된다 */
export const SECRET_ALERTS_PATH =
  'repos/{owner}/{repo}/secret-scanning/alerts?state=open&per_page=100&hide_secret=true';
export const SECRET_ALERTS_JQ =
  '[.[] | {number: .number, type: .secret_type_display_name, url: .html_url}]';

/**
 * 레포에 올라간 비밀 키 알림을 한 줄씩. 알림이 없으면 빈 글자
 * @param {SecretAlert[]} alerts
 * @returns {string}
 */
export function renderSecretAlerts(alerts) {
  return alerts.map(({ number, type, url }) => `- ${type} (알림 ${number}번, ${url})`).join('\n');
}

/** 심한 것부터 */
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
/** @type {Record<string, string>} */
const SEVERITY_LABEL = { critical: '아주 심함', high: '심함', medium: '보통', low: '낮음' };

/** @param {string} severity */
const rank = (severity) => {
  const index = SEVERITIES.indexOf(severity);
  return index === -1 ? SEVERITIES.length : index;
};

/**
 * 열린 알림을 패키지마다 한 줄로 묶는다. 서비스에 들어가는 패키지가 먼저이고, 그 안에서는 심한 것부터다.
 * 알림이 없으면 빈 글자
 * @param {SecurityAlert[]} alerts
 * @returns {string}
 */
export function renderSecurityAlerts(alerts) {
  /** @type {Map<string, { name: string, inService: boolean, severity: string, patched: Set<string>, count: number }>} */
  const packages = new Map();
  for (const { name, scope, severity, patched } of alerts) {
    // scope를 모르면(null) 서비스에 들어가는 것으로 본다. 놓치는 것보다 한 번 더 보는 편이 낫다
    const inService = scope !== 'development';
    const key = `${inService} ${name}`;
    const found = packages.get(key) ?? { name, inService, severity, patched: new Set(), count: 0 };
    if (rank(severity) < rank(found.severity)) found.severity = severity;
    if (patched) found.patched.add(patched);
    found.count += 1;
    packages.set(key, found);
  }
  return [...packages.values()]
    .sort(
      (a, b) =>
        Number(b.inService) - Number(a.inService) ||
        rank(a.severity) - rank(b.severity) ||
        a.name.localeCompare(b.name),
    )
    .map(({ name, inService, severity, patched, count }) => {
      const where = inService ? '서비스에 들어가는 패키지, 바로 고친다' : '개발 도구';
      const fix = patched.size > 0 ? `고친 버전 ${[...patched].join(', ')}` : '고친 버전이 아직 없음';
      return `- ${name}: ${SEVERITY_LABEL[severity] ?? severity} ${count}건 (${where}. ${fix})`;
    })
    .join('\n');
}
