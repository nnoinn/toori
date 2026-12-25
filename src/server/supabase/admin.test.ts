// 저장소가 답하지 않을 때 관리자 권한 연결이 정한 시간에 멈추는지 본다(3-1 공-6). 기다리는 시간은 0.3초로 줄여서 본다.

import { afterEach, expect, it, vi } from 'vitest';

import { silentServer } from '../../../tests/auth/fake-auth-server';
import { createSupabaseAdminClient } from './admin';

vi.mock('@/server/policy', () => ({ SUPABASE_ADMIN_TIMEOUT_MS: 300 }));

afterEach(() => vi.unstubAllEnvs());

it('저장소가 답하지 않으면 끝없이 기다리지 않고 실패로 돌려준다', async () => {
  const server = await silentServer();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', server.url);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-secret');
  const startedAt = performance.now();
  const { data, error } = await createSupabaseAdminClient().storage.from('docs').download('a.pdf');
  expect(data).toBeNull();
  expect(error).not.toBeNull();
  expect(performance.now() - startedAt).toBeLessThan(2000);
  server.close();
});
