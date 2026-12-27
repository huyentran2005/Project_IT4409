import { useState, type ReactNode } from 'react'
import { t } from '../../utils/i18n'
import { FormDialog } from './FormDialog'
import { Icon } from './Icon'

interface DeleteConfirmDialogProps {
  title: string
  description: ReactNode
  confirmLabel: string
  errorMessage: string
  onClose: () => void
  onConfirm: () => Promise<void>
}

export function DeleteConfirmDialog({ title, description, confirmLabel, errorMessage, onClose, onConfirm }: DeleteConfirmDialogProps) {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const close = () => { if (!deleting) onClose() }

  const submitDeletion = async () => {
    if (deleting) return
    setDeleting(true)
    setError('')
    try {
      await onConfirm()
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : errorMessage)
      setDeleting(false)
    }
  }

  return (
    <FormDialog label={title} onClose={close}>
      <div className="create-modal delete-task-modal" aria-busy={deleting}>
        <div className="create-modal__header">
          <div className="delete-task-modal__heading">
            <span className="delete-task-modal__icon" aria-hidden="true"><Icon name="trash" size={20} /></span>
            <h2>{title}</h2>
          </div>
          <button type="button" className="icon-button" onClick={close} disabled={deleting} aria-label={t("Đóng")}>
            <Icon name="close" />
          </button>
        </div>
        <p className="delete-task-modal__body">{description}</p>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <div className="create-modal__actions">
          <button type="button" className="secondary-button" data-dialog-autofocus onClick={close} disabled={deleting}>{t("Hủy")}</button>
          <button type="button" className="danger-button" onClick={() => void submitDeletion()} disabled={deleting}>
            <Icon name="trash" size={16} />{deleting ? t("Đang xóa...") : confirmLabel}
          </button>
        </div>
      </div>
    </FormDialog>
  )
}
