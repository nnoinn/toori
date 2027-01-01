'use client';

// 내 디자이너 프로필 양식 (S-415, #795). 사진·직급·소개를 고치고, 이름은 보여 주기만 한다(원장님·매니저가 정한다).
// 사진은 원장님 디자이너 창과 같은 사진 칸(designer-photo-picker)을 쓰고, [저장]할 때 내 디자이너 폴더 업로드 주소로 올린다.
// 본인 사진이라 원장님 창의 동의 9-3 체크칸은 없다. 옆(좁으면 아래)에 손님에게 보일 모습을 보여 준다(#839 ③).
// 들어가자마자 보는 단계(welcome)면 [저장하고 시작하기]로 저장한 뒤 원장님 화면으로 가고, [나중에 하기]로 건너뛴다.

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from 'cn';
import { DESIGNER_INTRO_MAX, DESIGNER_TITLE_MAX } from '@/server/policy';
import { shopImageUrl } from '@/server/storage/browser';
import { createMyDesignerPhotoUploadUrl } from '@/server/storage/upload';

import { fieldA11y, FormField } from '../../../form-field';
import { RESULT_UNKNOWN_MESSAGE } from '../../../result-unknown';
import {
  DesignerPhotoPicker,
  uploadPickedPhoto,
  usePickedPhoto,
} from '../../settings/designers/designer-photo-picker';
import { DesignerPreviewPanel } from '../../settings/designers/designer-preview-panel';
import {
  type DesignerFieldErrors,
  type DesignerPhotoChange,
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
  // 사진: 새로 고른 사진(picked), 지금 사진을 뺌(removed). 둘 다 아니면 그대로
  const [picked, setPicked] = usePickedPhoto();
  const [removed, setRemoved] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const currentPhoto = designer.photoPath && !removed ? shopImageUrl(designer.photoPath) : null;

  function update(field: ProfileField, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setStatus(null);
  }

  /** 화면에서 먼저 검사하고, 새 사진이 있으면 올린 뒤 저장한다. 서버도 다시 검사한다 */
  function save() {
    setStatus(null);
    // 앞에서 사진 올리기에 실패했어도 다시 저장하면 그 문구를 지운다. 이번에도 실패하면 아래에서 다시 보여 준다
    setPhotoError(null);
    const checked = validateDesignerProfile(form);
    if (!checked.ok) {
      setErrors(checked.fieldErrors);
      return;
    }
    setErrors({});
    startTransition(async () => {
      try {
        let photo: DesignerPhotoChange = { kind: removed ? 'remove' : 'keep' };
        if (picked) {
          const uploaded = await uploadPickedPhoto(picked, createMyDesignerPhotoUploadUrl);
          if ('error' in uploaded) {
            setPhotoError(uploaded.error);
            return;
          }
          photo = { kind: 'set', path: uploaded.path, consent: false };
        }
        const result = await saveMyDesignerProfile(form, photo);
        if (result.ok) {
          if (welcome) {
            router.push(AFTER_PROFILE_PATH);
            return;
          }
          // 저장한 사진은 서버가 화면을 새로 그려(refresh) 지금 사진으로 보인다
          setPicked(null);
          setRemoved(false);
          setForm({ title: checked.data.title ?? '', intro: checked.data.intro ?? '' });
          setStatus({ kind: 'saved', text: MY_PROFILE_TEXT.saved });
          return;
        }
        setErrors(result.error.fieldErrors ?? {});
        setStatus({ kind: 'error', text: result.error.message });
      } catch {
        // 사진을 올리다 끊겨도 고른 사진과 적은 값은 그대로 두고, 다시 누르면 처음부터 저장한다
        setStatus({ kind: 'error', text: RESULT_UNKNOWN_MESSAGE });
      }
    });
  }

  const fieldProps = (field: ProfileField) => fieldA11y(`profile-${field}`, errors[field]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start">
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
            <div className="flex flex-col gap-1 text-sm">
              <p>
                <span className="text-muted-foreground">이름 </span>
                <span className="font-semibold">{designer.name}</span>
              </p>
              <p className="text-muted-foreground">{MY_PROFILE_TEXT.nameHint}</p>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">사진 (선택)</legend>
              <DesignerPhotoPicker
                currentSrc={currentPhoto}
                currentAlt={`${designer.name} 사진`}
                picked={picked}
                error={photoError}
                disabled={pending}
                onPick={(photo) => {
                  setPicked(photo);
                  setStatus(null);
                }}
                onClear={() => {
                  setPicked(null);
                  setPhotoError(null);
                  setRemoved(Boolean(designer.photoPath));
                  setStatus(null);
                }}
                onError={setPhotoError}
              />
            </fieldset>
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
                {pending
                  ? '저장 중…'
                  : welcome
                    ? MY_PROFILE_TEXT.saveAndStart
                    : MY_PROFILE_TEXT.save}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
      <DesignerPreviewPanel
        name={designer.name}
        {...form}
        photoUrl={picked?.previewUrl ?? currentPhoto}
        className="lg:sticky lg:top-4"
      />
    </div>
  );
}
