'use client';

// 내 디자이너 프로필 양식 (S-415, #795). 직급·소개를 고치고, 이름과 사진은 보여 주기만 한다.
// 들어가자마자 보는 단계(welcome)면 [저장하고 시작하기]로 저장한 뒤 원장님 화면으로 가고, [나중에 하기]로 건너뛴다.

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PhotoFrame } from '@/components/ui/photo-frame';
import { Textarea } from '@/components/ui/textarea';
import { cn } from 'cn';
import { DESIGNER_INTRO_MAX, DESIGNER_TITLE_MAX } from '@/server/policy';
import { shopImageUrl } from '@/server/storage/browser';

import { fieldA11y, FormField } from '../../../form-field';
import {
  type DesignerFieldErrors,
  validateDesignerProfile,
} from '../../settings/designers/designers';
import { saveMyDesignerProfile } from './actions';
import { AFTER_PROFILE_PATH, MY_PROFILE_TEXT } from './profile-rules';

type ProfileField = 'title' | 'intro';

export function MyProfileForm({
  welcome,
  designer,
}: {
  welcome: boolean;
  designer: { name: string; title: string | null; intro: string | null; photoPath: string | null };
}) {
  const router = useRouter();
  const [form, setForm] = useState<Record<ProfileField, string>>({
    title: designer.title ?? '',
    intro: designer.intro ?? '',
  });
  const [errors, setErrors] = useState<DesignerFieldErrors>({});
  const [status, setStatus] = useState<{ kind: 'saved' | 'error'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const photo = designer.photoPath ? shopImageUrl(designer.photoPath) : null;

  function update(field: ProfileField, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setStatus(null);
  }

  /** 화면에서 먼저 검사하고 저장한다. 서버도 다시 검사한다 */
  function save() {
    setStatus(null);
    const checked = validateDesignerProfile(form);
    if (!checked.ok) {
      setErrors(checked.fieldErrors);
      return;
    }
    setErrors({});
    startTransition(async () => {
      const result = await saveMyDesignerProfile(form);
      if (result.ok) {
        if (welcome) {
          router.push(AFTER_PROFILE_PATH);
          return;
        }
        setForm({ title: checked.data.title ?? '', intro: checked.data.intro ?? '' });
        setStatus({ kind: 'saved', text: MY_PROFILE_TEXT.saved });
        return;
      }
      setErrors(result.error.fieldErrors ?? {});
      setStatus({ kind: 'error', text: result.error.message });
    });
  }

  const fieldProps = (field: ProfileField) => fieldA11y(`profile-${field}`, errors[field]);

  return (
    <Card>
      <CardHeader>
        {welcome ? (
          <>
            <CardTitle>{MY_PROFILE_TEXT.welcome}</CardTitle>
            <p className="text-sm text-muted-foreground">{MY_PROFILE_TEXT.welcomeHint}</p>
          </>
        ) : (
          <CardTitle>{designer.name}</CardTitle>
        )}
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="flex items-center gap-4">
            <PhotoFrame
              src={photo}
              alt={photo ? `${designer.name} 사진` : MY_PROFILE_TEXT.noPhoto}
              sizes="96px"
              className="size-24 shrink-0 rounded-xl"
            />
            <div className="flex flex-col gap-1 text-sm">
              <p>
                <span className="text-muted-foreground">이름 </span>
                <span className="font-semibold">{designer.name}</span>
              </p>
              <p className="text-muted-foreground">{MY_PROFILE_TEXT.nameHint}</p>
              <p className="text-muted-foreground">{MY_PROFILE_TEXT.photoHint}</p>
            </div>
          </div>
          <FormField label="직급 (선택)" id="profile-title" error={errors.title}>
            <Input
              {...fieldProps('title')}
              placeholder="예: 실장"
              maxLength={DESIGNER_TITLE_MAX}
              value={form.title}
              onChange={(event) => update('title', event.target.value)}
            />
          </FormField>
          <FormField label="소개 (선택)" id="profile-intro" error={errors.intro}>
            <Textarea
              {...fieldProps('intro')}
              rows={3}
              placeholder="예: 펌·염색 10년, 손상모 케어를 잘해요"
              maxLength={DESIGNER_INTRO_MAX}
              value={form.intro}
              onChange={(event) => update('intro', event.target.value)}
            />
          </FormField>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {status ? (
              <span
                role={status.kind === 'error' ? 'alert' : 'status'}
                className={cn(
                  'text-sm',
                  status.kind === 'error' ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {status.text}
              </span>
            ) : null}
            {welcome ? (
              <Link
                href={AFTER_PROFILE_PATH}
                className={buttonVariants({ variant: 'outline', size: 'lg' })}
              >
                {MY_PROFILE_TEXT.later}
              </Link>
            ) : null}
            <Button type="submit" size="lg" disabled={pending}>
              {pending ? '저장 중…' : welcome ? MY_PROFILE_TEXT.saveAndStart : MY_PROFILE_TEXT.save}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
