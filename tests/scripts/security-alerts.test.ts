// 세션 시작 브리핑의 GitHub 보안 알림(scripts/security-alerts.mjs)이 급한 것부터 패키지마다 한 줄로 보이는지,
// 레포에 올라간 비밀 키 알림에 키 값이 섞이지 않는지 확인한다.
import { describe, expect, it } from 'vitest';

import {
  renderSecretAlerts,
  renderSecurityAlerts,
  SECRET_ALERTS_JQ,
  SECRET_ALERTS_PATH,
} from '../../scripts/security-alerts.mjs';

const alert = (
  name: string,
  scope: string | null,
  severity: string,
  patched: string | null = '1.0.0',
) => ({ name, scope, severity, patched });

describe('renderSecurityAlerts', () => {
  it('열린 알림이 없으면 아무것도 보이지 않는다', () => {
    expect(renderSecurityAlerts([])).toBe('');
  });

  it('서비스에 들어가는 패키지가 심한 개발 도구보다 먼저이고, 그 안에서는 심한 것부터다', () => {
    const lines = renderSecurityAlerts([
      alert('esbuild', 'development', 'critical'),
      alert('zod', 'runtime', 'low'),
      alert('next', 'runtime', 'high', '16.5.4'),
      alert('qs', 'development', 'medium'),
    ]).split('\n');
    expect(lines).toEqual([
      '- next: 심함 1건 (서비스에 들어가는 패키지, 바로 고친다. 고친 버전 16.5.4)',
      '- zod: 낮음 1건 (서비스에 들어가는 패키지, 바로 고친다. 고친 버전 1.0.0)',
      '- esbuild: 아주 심함 1건 (개발 도구. 고친 버전 1.0.0)',
      '- qs: 보통 1건 (개발 도구. 고친 버전 1.0.0)',
    ]);
  });

  it('같은 패키지의 알림은 한 줄로 묶고 가장 심한 정도와 고친 버전을 모두 보인다', () => {
    expect(
      renderSecurityAlerts([
        alert('hono', 'development', 'low', '4.13.16'),
        alert('hono', 'development', 'medium', '4.13.26'),
        alert('hono', 'development', 'low', '4.13.16'),
      ]),
    ).toBe('- hono: 보통 3건 (개발 도구. 고친 버전 4.13.16, 4.13.26)');
  });

  it('어디에 쓰는지 모르는 알림은 서비스에 들어가는 것으로 보고, 고친 버전이 없으면 그렇게 적는다', () => {
    expect(renderSecurityAlerts([alert('left-pad', null, 'unknown', null)])).toBe(
      '- left-pad: unknown 1건 (서비스에 들어가는 패키지, 바로 고친다. 고친 버전이 아직 없음)',
    );
  });
});

describe('레포에 올라간 비밀 키 알림', () => {
  it('키 종류와 알림 주소만 한 줄씩 보이고, 없으면 아무것도 보이지 않는다', () => {
    expect(renderSecretAlerts([])).toBe('');
    expect(
      renderSecretAlerts([
        { number: 2, type: 'Anthropic API Key', url: 'https://github.com/o/r/security/2' },
        { number: 1, type: 'Supabase Secret Key', url: 'https://github.com/o/r/security/1' },
      ]),
    ).toBe(
      [
        '- Anthropic API Key (알림 2번, https://github.com/o/r/security/2)',
        '- Supabase Secret Key (알림 1번, https://github.com/o/r/security/1)',
      ].join('\n'),
    );
  });

  it('GitHub에 키 값을 빼고 달라고 하고, 번호·종류·주소만 고른다', () => {
    expect(SECRET_ALERTS_PATH).toContain('hide_secret=true');
    expect(SECRET_ALERTS_JQ.match(/\.\w+/g)).toEqual([
      '.number',
      '.secret_type_display_name',
      '.html_url',
    ]);
  });
});
