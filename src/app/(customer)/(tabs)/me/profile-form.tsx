'use client';

import { useId, useLayoutEffect, useState } from 'react';

import { unstable_rethrow } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PhoneInput } from '@/components/ui/phone-input';
import { useLeavableTask } from '@/components/ui/use-leavable-task';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { CUSTOMER_NAME_MAX_LENGTH } from '@/server/auth/customer-name';

import { updateMyProfile } from './actions';
import {
  BOOKER_NAME_HELP,
  changedFields,
  CHECK_INPUT_MESSAGE,
  NICKNAME_HELP,
  NICKNAME_MAX_LENGTH,
  pickFields,
  PROFILE_FIELDS,
  type ProfileField,
  type ProfileInput,
  profileSchema,
} from './profile-rules';

// 공통 Input은 h-9·text-sm이다. 이 화면은 손가락으로도 누르기 쉽게 조금 크게 쓴다
const FIELD_SIZE = 'h-11 text-base';

/** 서버에 닿지 못했을 때(인터넷 끊김 등). 예약 확인의 연락처 저장과 같은 문구 */
const SAVE_FAILED_MESSAGE = '저장하지 못했어요. 잠시 후 다시 시도해 주세요';

/** 이름·닉네임·연락처 고치기 (C-103, 이름은 #375). 저장 전에 화면에서도 같은 규칙으로 먼저 확인하고, 고친 칸만 저장한다 */
export function ProfileForm({ name, nickname, phone }: ProfileInput) {
  const id = useId();
  const saved: ProfileInput = { name, nickname, phone };
  const [values, setValues] = useState(saved);
  const [message, setMessage] = useState<{ kind: 'error' | 'done'; text: string } | null>(null);
  // 화면 확인에서 틀린 칸. 그 칸에 빨간 테두리를 준다
  const [invalidField, setInvalidField] = useState<ProfileField | null>(null);
  const { pending, run } = useLeavableTask({ keepWaiting: true });
  // 화면을 떠났다 와도 Next.js는 이 화면의 입력값을 그대로 남겨 둔다(Activity).
  // 다른 화면(예약 확인)이나 다른 탭에서 바꿔 서버 값이 달라진 칸은 입력칸도 맞춘다. 적고 있던 다른 칸은 그대로 둔다
  const [server, setServer] = useState(saved);
  const moved = changedFields(saved, server);
  if (moved.length > 0) {
    setServer(saved);
    setValues((prev) => ({ ...prev, ...pickFields(saved, moved) }));
  }
  const edited = changedFields(values, saved);
  // 지난번 저장 안내는 화면을 떠날 때 지운다. 적고 있던 것은 그대로 둔다
  useLayoutEffect(
    () => () => {
      setMessage(null);
      setInvalidField(null);
    },
    [],
  );

  function change(field: ProfileField, value: string) {
    setValues((prev) => ({ ...prev, [field]: value }));
    if (invalidField === field) setInvalidField(null);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = profileSchema.safeParse(values);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = PROFILE_FIELDS.find((key) => key === issue?.path[0]);
      setInvalidField(field ?? null);
      setMessage({ kind: 'error', text: issue?.message ?? CHECK_INPUT_MESSAGE });
      return;
    }
    setInvalidField(null);
    setMessage(null);
    run(async () => {
      try {
        const result = await updateMyProfile(pickFields(values, edited));
        if (!result.ok) {
          setMessage({ kind: 'error', text: result.error.message });
          return;
        }
        // 저장한 칸을 저장된 모양(앞뒤 공백 뺌, 010-1234-5678)으로 맞춘다
        const stored = { ...parsed.data, phone: parsed.data.phone ?? '' };
        setValues((prev) => ({ ...prev, ...pickFields(stored, edited) }));
        setMessage({ kind: 'done', text: '저장했어요' });
      } catch (caught) {
        // 인터넷이 끊기는 등 서버에 닿지 못하면 화면 전체가 오류로 바뀌지 않게 여기서 잡는다(#1012)
        unstable_rethrow(caught);
        setMessage({ kind: 'error', text: maintenanceMessageOf(caught) ?? SAVE_FAILED_MESSAGE });
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" aria-label="내 정보 고치기">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-name`}>이름</Label>
        <Input
          id={`${id}-name`}
          className={FIELD_SIZE}
          value={values.name}
          maxLength={CUSTOMER_NAME_MAX_LENGTH}
          autoComplete="name"
          aria-describedby={`${id}-name-help`}
          aria-invalid={invalidField === 'name' || undefined}
          onChange={(e) => change('name', e.target.value)}
        />
        <p id={`${id}-name-help`} className="text-xs text-muted-foreground">
          {BOOKER_NAME_HELP}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-nickname`}>닉네임</Label>
        <Input
          id={`${id}-nickname`}
          className={FIELD_SIZE}
          value={values.nickname}
          maxLength={NICKNAME_MAX_LENGTH}
          autoComplete="nickname"
          aria-describedby={`${id}-nickname-help`}
          aria-invalid={invalidField === 'nickname' || undefined}
          onChange={(e) => change('nickname', e.target.value)}
        />
        <p id={`${id}-nickname-help`} className="text-xs text-muted-foreground">
          {NICKNAME_HELP}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-phone`}>연락처</Label>
        {/* 숫자만 쳐도 하이픈이 붙는다(#183). 이름·닉네임과 같이 저장하는 화면이라 저장은 [저장]으로 */}
        <PhoneInput
          id={`${id}-phone`}
          className={FIELD_SIZE}
          value={values.phone}
          aria-describedby={`${id}-phone-help`}
          aria-invalid={invalidField === 'phone' || undefined}
          onValueChange={(value) => change('phone', value)}
        />
        <p id={`${id}-phone-help`} className="text-xs text-muted-foreground">
          예약 확인과 노쇼 연락에만 써요. 예약하기 전에 꼭 입력해 주세요.
        </p>
      </div>
      {message ? (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={message.kind === 'error' ? 'text-sm text-destructive' : 'text-sm text-primary'}
        >
          {message.text}
        </p>
      ) : null}
      <Button
        type="submit"
        size="lg"
        className="h-11 self-start"
        disabled={edited.length === 0 || pending}
      >
        {pending ? '저장하는 중…' : '저장'}
      </Button>
    </form>
  );
}
