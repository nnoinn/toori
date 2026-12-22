// 빈 Postgres를 테스트 DB로 만들기. 그냥 Postgres에는 Supabase가 미리 만들어 두는 것(extensions 스키마,
// 로그인 정보 auth.users, search_path)이 없어서 최소한만 흉내 낸 뒤 src/db/migrations를 고치지 않고 그대로 적용한다.
// - prepareDb: 전체 테스트가 같이 쓰는 DB(global-setup.ts)
// - prepareCommittedDb: 진짜로 저장(커밋)하는 테스트만 쓰는 DB(test-db.ts의 connectCommittedDb)
// - withMigrationDb: 마이그레이션 하나가 있던 데이터를 어떻게 옮기는지 볼 때 쓰는, 잠깐 만들었다 지우는 DB

import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

import { assertLocalTestDb, committedDbUrl, testDbUrl } from './test-db';

// auth.users는 Drizzle의 authUsers(drizzle-orm/supabase)가 아는 컬럼만 둔다. search_path는 Supabase 기본값과 같게 맞춘다
const SUPABASE_STUB = `
  CREATE SCHEMA IF NOT EXISTS extensions;
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE TABLE IF NOT EXISTS auth.users (
    id uuid PRIMARY KEY,
    email varchar(255),
    phone text UNIQUE,
    email_confirmed_at timestamptz,
    phone_confirmed_at timestamptz,
    last_sign_in_at timestamptz,
    created_at timestamptz,
    updated_at timestamptz
  );
  ALTER ROLE CURRENT_USER SET search_path = "$user", public, extensions;
`;

const MIGRATIONS = fileURLToPath(new URL('../../src/db/migrations', import.meta.url));

/** 접속을 하나 열어 쓰고 닫는다 */
async function withClient(url: string, run: (sql: postgres.Sql) => Promise<unknown>) {
  const client = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

const applyMigrations = (url: string, migrationsFolder: string) =>
  withClient(url, (client) => migrate(drizzle(client), { migrationsFolder }));

/** Supabase 흉내와 마이그레이션(기본은 전부)을 적용한다 */
export async function prepareDb(url: string, migrationsFolder = MIGRATIONS) {
  assertLocalTestDb(url);
  await withClient(url, (client) => client.unsafe(SUPABASE_STUB));
  // search_path는 새 접속부터 적용되므로 접속을 새로 열어 마이그레이션한다
  await applyMigrations(url, migrationsFolder);
}

/** 진짜로 저장(커밋)하는 테스트의 DB를 같이 쓰는 DB 옆에 만들고(이미 있으면 그대로) 마이그레이션을 적용한다 */
export async function prepareCommittedDb(url: string) {
  assertLocalTestDb(url);
  const committed = committedDbUrl(url);
  const name = new URL(committed).pathname.slice(1);
  await withClient(url, async (client) => {
    const [found] = await client`select 1 from pg_database where datname = ${name}`;
    if (!found) await client.unsafe(`create database "${name}"`);
  });
  await prepareDb(committed);
}

/** 마이그레이션 폴더를 복사하고 목록(_journal.json)을 앞에서 count개까지만 남긴다 */
async function copyMigrations(folder: string, count: number) {
  await cp(MIGRATIONS, folder, { recursive: true });
  const file = path.join(folder, 'meta/_journal.json');
  const journal = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...journal, entries: journal.entries.slice(0, count) }));
}

/**
 * 마이그레이션 tag(예: '0039_designer_judge') 바로 앞까지 적용한 DB를 따로 만들어 run을 부르고, 끝나면 지운다.
 * run은 그때의 표에 데이터를 넣고(지금 Drizzle 스키마와 다를 수 있어 SQL로 넣는다), applyIt()으로 그 마이그레이션만 적용한 뒤 결과를 본다
 */
export async function withMigrationDb(
  tag: string,
  run: (sql: postgres.Sql, applyIt: () => Promise<void>) => Promise<void>,
) {
  const base = testDbUrl();
  const journal = JSON.parse(await readFile(path.join(MIGRATIONS, 'meta/_journal.json'), 'utf8'));
  const index = journal.entries.findIndex((entry: { tag: string }) => entry.tag === tag);
  if (index < 0) throw new Error(`마이그레이션이 없어요: ${tag}`);

  const name = `toori_migration_${crypto.randomUUID().replaceAll('-', '')}`;
  const url = new URL(base);
  url.pathname = `/${name}`;
  const folder = await mkdtemp(path.join(tmpdir(), 'toori-migration-'));
  await withClient(base, (client) => client.unsafe(`create database "${name}"`));
  try {
    await copyMigrations(folder, index);
    await prepareDb(url.href, folder);
    await withClient(url.href, (sql) =>
      run(sql, async () => {
        await copyMigrations(folder, index + 1);
        await applyMigrations(url.href, folder);
      }),
    );
  } finally {
    await withClient(base, (client) =>
      client.unsafe(`drop database if exists "${name}" with (force)`),
    );
    await rm(folder, { recursive: true, force: true });
  }
}
