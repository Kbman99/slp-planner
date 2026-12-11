import { useDialogs } from './Dialog';

type Confirm = ReturnType<typeof useDialogs>['confirm'];

/** Close a drawer form; when it holds unsaved edits, ask before throwing them away. */
export async function requestDiscard(dirty: boolean, confirm: Confirm, onCancel: () => void, what: string): Promise<void> {
  if (dirty) {
    const ok = await confirm({
      title: 'Discard unsaved changes?',
      message: `Your edits to this ${what} haven’t been saved yet.`,
      confirmLabel: 'Discard changes',
      cancelLabel: 'Keep editing',
      danger: true,
    });
    if (!ok) return;
  }
  onCancel();
}

/** The close handler for a drawer form's `onCancel`. */
export function useDiscardGuard(dirty: boolean, onCancel: () => void, what: string): () => void {
  const { confirm } = useDialogs();
  return () => void requestDiscard(dirty, confirm, onCancel, what);
}
