// A dialog's lifecycle (ADR-0109): every module's dialogs open fresh and close through it.
export { useDialog, useDialogMutation, type DialogHandle, type DialogState } from './useDialog';
