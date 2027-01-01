'use client';

// 초대 받기 화면 본문 (S-415 '초대 받기', #795). 샵 이름·들어갈 역할·링크 기한을 보여 주고,
// 링크를 연 사람의 상태(강규민 readShopInvite의 viewer, #898)에 따라 아래 하나를 그린다.
// - customer_mode: 고객으로 로그인해 있음 → 지금 손님 계정이라는 것과 받는 쪽을 알리고 [원장님 쪽으로 로그인](로그아웃 뒤 원장님 쪽 로그인, 돌아올 곳은 이 화면)
// - needs_account: 원장님 쪽 계정이 없음 → 이름·휴대폰 번호·필수 동의 2개(동의 문구 9장)를 받아 만들며 들어간다. 입점 신청은 하지 않는다
// - ready: 원장님 쪽 계정이 있고 샵이 없음 → [이 샵에 들어가기]만
// - blocked: 들어갈 수 없음 → 서버 문구 그대로와 갈 곳 버튼(아무것도 바뀌지 않는다)
// 들어가면 원장님 화면(/owner)을 새로 연다. 원장님 화면 묶음이 새 샵·역할을 처음부터 읽게 하고, 이 화면은 기록에서 뺀다. PC 기준

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';
import { ChevronRight } from 'lucide-react';

import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { useRefresh } from '@/components/ui/use-refresh';
import { useSignOut } from '@/components/ui/use-sign-out';
import { DEFAULT_NEXT, loginPath, ownerInvitePath } from '@/server/auth/paths';
import type { InviteViewer } from '@/server/members/invite-rules';
import { acceptShopInvite, type AcceptShopInviteAccount } from '@/server/members/invites';

import { FieldError, fieldA11y, FormField } from '../form-field';
import { ownerRestorePath } from '../restore/restore-rules';
import {
  emptyInviteAccount,
  INVITE_ACCOUNT_FIELD_ORDER,
  type InviteAccountErrors,
  type InviteAccountForm,
  validateInviteAccount,
} from './invite-account';
import {
  type AcceptFailure,
  acceptFailure,
  blockedAction,
  INVITE_AGREEMENT_ITEMS,
  INVITE_CUSTOMER_MODE_TEXT,
  INVITE_TEXT,
  readyLine,
} from './invite-texts';

/** 원장님 화면. 이미 이 샵 사람이거나 다른 샵 직원이면 [원장님 화면으로]가 여기로 간다 */
const OWNER_HOME_PATH = DEFAULT_NEXT.owner;

type ShownViewer = Exclude<InviteViewer, { state: 'login_required' }>;

export function InviteAccept({
  token,
  afterPath,
  shopName,
  roleLabel,
  expiresLabel,
  viewer,
}: {
  token: string;
  /** 들어간 뒤 여는 화면. 디자이너면 내 프로필 단계, 매니저로만 들어오면 원장님 화면(afterAcceptPath) */
  afterPath: string;
  shopName: string;
  roleLabel: string;
  expiresLabel: string;
  viewer: ShownViewer;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <h1 className="text-xl font-bold">{INVITE_TEXT.pageTitle}</h1>
        </CardHeader>
        <CardContent>
          {/* 띄어쓰기 없는 긴 샵·디자이너 이름이 폰에서 칸 밖으로 나가지 않게 값 칸을 줄이고 줄을 바꾼다 */}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-lg bg-muted px-4 py-3">
            <dt className="text-sm text-muted-foreground">{INVITE_TEXT.shop}</dt>
            <dd className="font-semibold break-words">{shopName}</dd>
            <dt className="text-sm text-muted-foreground">{INVITE_TEXT.role}</dt>
            <dd className="font-semibold break-words">{roleLabel}</dd>
            <dt className="text-sm whitespace-nowrap text-muted-foreground">
              {INVITE_TEXT.expires}
            </dt>
            <dd className="text-sm">{expiresLabel}</dd>
          </dl>
        </CardContent>
      </Card>
      <ViewerSection token={token} afterPath={afterPath} viewer={viewer} />
    </div>
  );
}

function ViewerSection({
  token,
  afterPath,
  viewer,
}: {
  token: string;
  afterPath: string;
  viewer: ShownViewer;
}) {
  const invitePath = ownerInvitePath(token);
  switch (viewer.state) {
    case 'customer_mode':
      return (
        <Card>
          <CardContent className="flex flex-col items-start gap-4">
            <div className="flex flex-col gap-1">
              <p className="font-medium">{INVITE_CUSTOMER_MODE_TEXT.title}</p>
              {INVITE_CUSTOMER_MODE_TEXT.lines.map((line) => (
                <p key={line} className="text-sm text-muted-foreground">
                  {line}
                </p>
              ))}
            </div>
            <SignOutToLogin label={INVITE_TEXT.ownerLogin} invitePath={invitePath} />
          </CardContent>
        </Card>
      );
    case 'needs_account':
      return <NewAccountForm token={token} afterPath={afterPath} name={viewer.name} />;
    case 'ready':
      return <ReadyEnter token={token} afterPath={afterPath} name={viewer.name} />;
    case 'blocked': {
      const action = blockedAction(viewer.code);
      return (
        <Notice message={viewer.message}>
          {action === 'restore' ? (
            <Link href={ownerRestorePath(invitePath)} className={buttonVariants({ size: 'lg' })}>
              {INVITE_TEXT.restore}
            </Link>
          ) : action === 'other_login' ? (
            <SignOutToLogin label={INVITE_TEXT.otherLogin} invitePath={invitePath} />
          ) : (
            <Link href={OWNER_HOME_PATH} className={buttonVariants({ size: 'lg' })}>
              {INVITE_TEXT.toOwner}
            </Link>
          )}
        </Notice>
      );
    }
  }
}

/** 들어갈 수 없거나 다른 쪽으로 로그인해야 할 때: 문구 한 줄과 버튼 */
function Notice({ message, children }: { message: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-4">
        <p role="alert">{message}</p>
        <div className="flex flex-wrap gap-2">{children}</div>
      </CardContent>
    </Card>
  );
}

/** 로그아웃하고 원장님 쪽이 골라진 로그인 화면으로 간다. 로그인하면 이 초대 화면으로 돌아온다(MEMBER-02) */
function SignOutToLogin({ label, invitePath }: { label: string; invitePath: string }) {
  const { signOutNow, pending, error } = useSignOut(loginPath('owner', invitePath));
  return (
    <div className="flex flex-col items-start gap-2">
      <Button type="button" size="lg" disabled={pending} onClick={signOutNow}>
        {pending ? INVITE_TEXT.signingOut : label}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * [이 샵에 들어가기]. 성공하면 원장님 화면을 새로 연다.
 * 화면을 연 뒤 상황이 바뀌어 실패하면(링크를 쓸 수 없음, 다른 샵에 연결됨 등) 화면을 새로 읽어 바뀐 상태를 보여 준다
 */
function useAccept(token: string, afterPath: string) {
  const refresh = useRefresh();
  const [pending, startTransition] = useTransition();
  const [leaving, setLeaving] = useState(false);

  function accept(
    account: AcceptShopInviteAccount | undefined,
    onFailure: (failure: AcceptFailure) => void,
  ) {
    startTransition(async () => {
      try {
        const result = await acceptShopInvite(token, account);
        if (result.ok) {
          setLeaving(true);
          window.location.replace(afterPath);
          return;
        }
        const failure = acceptFailure(result.error);
        onFailure(failure);
        if (failure.kind === 'refresh') await refresh();
      } catch (caught) {
        unstable_rethrow(caught);
        onFailure({ kind: 'form', message: INVITE_TEXT.failed });
      }
    });
  }

  return { accept, busy: pending || leaving };
}

function EnterButton({ busy, onClick }: { busy: boolean; onClick?: () => void }) {
  return (
    <Button type={onClick ? 'button' : 'submit'} size="lg" disabled={busy} onClick={onClick}>
      {busy ? INVITE_TEXT.entering : INVITE_TEXT.enter}
    </Button>
  );
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}

/** 원장님 쪽 계정이 이미 있을 때 */
function ReadyEnter({
  token,
  afterPath,
  name,
}: {
  token: string;
  afterPath: string;
  name: string;
}) {
  const { accept, busy } = useAccept(token, afterPath);
  const [error, setError] = useState<string | null>(null);
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-4">
        <p>{readyLine(name)}</p>
        <EnterButton
          busy={busy}
          onClick={() => {
            setError(null);
            accept(undefined, (failure) => setError(failure.message));
          }}
        />
        <FormError message={error} />
      </CardContent>
    </Card>
  );
}

/** 원장님 쪽 계정이 없을 때: 이름·휴대폰 번호·필수 동의를 받아 계정을 만들며 들어간다 */
function NewAccountForm({
  token,
  afterPath,
  name,
}: {
  token: string;
  afterPath: string;
  name: string | null;
}) {
  const { accept, busy } = useAccept(token, afterPath);
  const [form, setForm] = useState<InviteAccountForm>(() => emptyInviteAccount(name));
  const [errors, setErrors] = useState<InviteAccountErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const allAgreed = form.agreements.staff && form.agreements.privacy;

  function update<K extends keyof InviteAccountForm>(key: K, value: InviteAccountForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const checked = validateInviteAccount(form);
    if (!checked.ok) {
      setErrors(checked.fieldErrors);
      const first = INVITE_ACCOUNT_FIELD_ORDER.find((field) => checked.fieldErrors[field]);
      if (first) document.getElementById(first)?.focus();
      return;
    }
    accept(checked.data, (failure) => {
      if (failure.kind === 'agreements') setErrors({ agreements: failure.message });
      else setFormError(failure.message);
    });
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>{INVITE_TEXT.personTitle}</CardTitle>
          <p className="text-sm text-muted-foreground">{INVITE_TEXT.newAccount}</p>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FormField label="이름" id="name" error={errors.name}>
            <Input
              {...fieldA11y('name', errors.name)}
              value={form.name}
              autoComplete="name"
              onChange={(event) => update('name', event.target.value)}
            />
          </FormField>
          <FormField label="휴대폰 번호" id="phone" error={errors.phone}>
            <PhoneInput
              {...fieldA11y('phone', errors.phone)}
              value={form.phone}
              onValueChange={(value) => update('phone', value)}
            />
          </FormField>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{INVITE_TEXT.agreementsTitle}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <label className="flex items-center gap-3 rounded-xl border p-4 font-semibold">
            <input
              {...fieldA11y('agreements', errors.agreements)}
              type="checkbox"
              className="size-5 accent-primary"
              checked={allAgreed}
              onChange={() => update('agreements', { staff: !allAgreed, privacy: !allAgreed })}
            />
            {INVITE_TEXT.agreeAll}
          </label>
          <ul className="flex flex-col gap-3 px-1">
            {INVITE_AGREEMENT_ITEMS.map((item) => (
              <li key={item.key} className="flex items-center gap-3">
                <label className="flex flex-1 items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="size-5 accent-primary"
                    checked={form.agreements[item.key]}
                    onChange={(event) =>
                      update('agreements', { ...form.agreements, [item.key]: event.target.checked })
                    }
                  />
                  <span>
                    <span className="text-primary">[필수]</span> {item.label}
                  </span>
                </label>
                {/* 동의 문구 9장은 법률 검토 전이라 검토가 끝나면 본문 화면으로 연결한다(가입 화면과 같다) */}
                <button
                  type="button"
                  className="flex items-center text-xs text-muted-foreground"
                  aria-label={`${item.label} 내용 보기`}
                  onClick={() => setNotice(INVITE_TEXT.termsPreparing)}
                >
                  보기
                  <ChevronRight className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <FieldError id="agreements" error={errors.agreements} />
          {notice ? (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <div className="flex flex-col items-start gap-2">
        <EnterButton busy={busy} />
        <FormError message={formError} />
      </div>
    </form>
  );
}
