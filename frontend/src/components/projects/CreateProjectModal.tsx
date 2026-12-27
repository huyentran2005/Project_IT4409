import { t } from '../../utils/i18n'
import { useState } from 'react'
import type { CreateProjectInput, ProjectSummary } from '../../types/task'
import { ApiError } from '../../services/apiClient'
import { normalizeText } from '../../utils/text'
import { Icon } from '../ui/Icon'
import { FormDialog } from '../ui/FormDialog'

const projectColors = ['#5b5ce2', '#2563eb', '#0f9f8f', '#d97706', '#dc4c64', '#8b5cf6']

function suggestProjectKey(name: string): string {
  const words = normalizeText(name).match(/[a-z0-9]+/g) ?? []
  const initials = words.length > 1 ? words.map((word) => word[0]).join('') : words[0]
  return (initials || 'PRJ').slice(0, 8).toUpperCase()
}

function availableProjectKey(key: string, taken: Set<string>): string {
  let candidate = key
  for (let number = 2; taken.has(candidate); number += 1) {
    const suffix = String(number)
    candidate = `${key.slice(0, 8 - suffix.length)}${suffix}`
  }
  return candidate
}

interface CreateProjectModalProps {
  projects: ProjectSummary[]
  onClose: () => void
  onCreate: (input: CreateProjectInput) => void | Promise<void>
}

export function CreateProjectModal({ projects, onClose, onCreate }: CreateProjectModalProps) {
  const [name, setName] = useState('')
  const [manualKey, setManualKey] = useState<string | null>(null)
  const [conflictingKeys, setConflictingKeys] = useState<string[]>([])
  const [description, setDescription] = useState('')
  const [color, setColor] = useState(projectColors[0])
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const suggestedKey = suggestProjectKey(name)
  const key = manualKey ?? suggestedKey
  const taken = new Set([...projects.filter((project) => project.isOwner).map((project) => project.key.toUpperCase()), ...conflictingKeys])
  const conflict = taken.has(key)
  const alternative = conflict ? availableProjectKey(key, taken) : null

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim() || !/^[A-Z0-9]{1,8}$/.test(key) || !description.trim() || conflict) return
    setSubmitting(true)
    setError('')
    try {
      await onCreate({ name: name.trim(), key: key.trim().toUpperCase(), description: description.trim(), color })
      onClose()
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictingKeys((current) => [...current, key])
      } else {
        setError(err instanceof Error ? err.message : t("Không thể tạo dự án. Vui lòng thử lại."))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <FormDialog label={t("Tạo dự án")} onClose={onClose}>
      <form className="create-modal create-project-modal" onSubmit={submit}>
        <div className="create-modal__header"><div><span>{t("DỰ ÁN MỚI")}</span><h2>{t("Tạo dự án")}</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label={t("Đóng")}><Icon name="close" /></button></div>
        <label>
          {t("Tên dự án")}
          <input
            data-dialog-autofocus
            required
            value={name}
            onInput={(event) => setName(event.currentTarget.value)}
            onCompositionEnd={(event) => setName(event.currentTarget.value)}
            placeholder={t("Ví dụ: Website thương mại điện tử")}
          />
        </label>
        <label className="project-description-field">{t("Mô tả")}<textarea required value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t("Mục tiêu và phạm vi của dự án")} /></label>
        <div className="create-modal__fields">
          <div>
            <label htmlFor="create-project-key">{t("Mã dự án")}</label>
            <input
              id="create-project-key"
              required
              pattern="[A-Z0-9]{1,8}"
              maxLength={8}
              value={key}
              onChange={(event) => setManualKey(event.currentTarget.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase())}
              onBlur={() => { if (manualKey === '') setManualKey(null) }}
              placeholder={suggestedKey}
              aria-invalid={conflict}
              aria-describedby={conflict ? 'create-project-key-error' : undefined}
            />
            {alternative && <p id="create-project-key-error" className="auth-error" role="alert">{t("Bạn đã dùng mã {0}.", key)} <button type="button" className="create-project-key-suggestion" onClick={() => setManualKey(alternative)}>{t("Dùng mã {0}", alternative)}</button></p>}
          </div>
          <fieldset className="project-color-picker"><legend>{t("Màu dự án")}</legend><div>{projectColors.map((item) => <button type="button" className={color === item ? 'selected' : ''} style={{ background: item }} onClick={() => setColor(item)} aria-label={t("Chọn màu {0}", item)} key={item}>{color === item ? '✓' : ''}</button>)}</div></fieldset>
        </div>
        {error && <p role="alert" style={{ color: '#dc2626', fontSize: 13, margin: 0 }}>{error}</p>}
        <div className="create-modal__actions"><button type="button" className="secondary-button" onClick={onClose}>{t("Hủy")}</button><button className="primary-button" type="submit" disabled={submitting || conflict}>{submitting ? t("Đang tạo...") : t("Tạo dự án")}</button></div>
      </form>
    </FormDialog>
  )
}
