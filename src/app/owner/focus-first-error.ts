// 저장이 막혔을 때 처음 틀린 칸으로 옮기기(MENU-15). 칸이 많아 오류가 화면 밖에 있으면 눌러도 아무 일이 없는 것처럼 보인다.
// 틀린 칸은 fieldA11y(form-field.tsx)가 붙이는 aria-invalid로 찾는다. 화면에 놓인 차례가 곧 위에서부터의 차례다

/** 폼 안에서 처음 틀린 칸이 보이게 옮기고 바로 고칠 수 있게 초점을 둔다. 틀린 칸이 없으면 아무것도 하지 않는다 */
export function focusFirstError(form: HTMLElement | null): void {
  const field = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (!field) return;
  field.scrollIntoView({ behavior: 'smooth', block: 'center' });
  field.focus({ preventScroll: true });
}
