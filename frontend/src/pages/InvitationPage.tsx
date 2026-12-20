import { getLocale, t } from '../utils/i18n'
import { useEffect, useState } from 'react'

import { ApiError } from '../services/apiClient'
import { projectApi } from '../services/projectApi'
import { Icon } from '../components/ui/Icon'
import { getStoredUser } from '../utils/session'
import type { AuthMode } from './AuthPage'


interface InvitationPageProps {
  token: string
  authenticated: boolean
  onChooseAuth: (mode: AuthMode) => Promise<void>
}

type InvitationResult =
  | { kind: 'success' | 'error'; message: string }
  | { kind: 'account'; registrationRequired: boolean | null; message?: string }

async function accountPrompt(token: string, mismatchMessage?: string): Promise<InvitationResult> {
  try {
    const { registrationRequired } = await projectApi.getInvitationAccountStatus(token)
    return { kind: 'account', registrationRequired, message: mismatchMessage }
  } catch (error) {
    if (error instanceof ApiError && [404, 409, 410].includes(error.status)) {
      return { kind: 'error', message: error.message }
    }
    return { kind: 'account', registrationRequired: null, message: mismatchMessage }
  }
}

async function invitationFailure(token: string, error: unknown, fallback: string): Promise<InvitationResult> {
  if (error instanceof ApiError && error.status === 403) return accountPrompt(token, error.message)
  return { kind: 'error', message: error instanceof ApiError ? error.message : fallback }
}

export function InvitationPage({ token, authenticated, onChooseAuth }: InvitationPageProps) {
  const [invitation, setInvitation] = useState<Awaited<ReturnType<typeof projectApi.getInvitation>> | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState<'accept' | 'reject' | null>(null)
  const [result, setResult] = useState<InvitationResult | null>(null)
  const [choosingAuth, setChoosingAuth] = useState<AuthMode | null>(null)
  const [accountError, setAccountError] = useState('')
  const registrationRequired = result?.kind === 'account' ? result.registrationRequired : null
  const currentEmail = authenticated ? getStoredUser().email : ''

  useEffect(() => {
    let active = true
    const load = async () => {
      if (!authenticated) {
        const prompt = await accountPrompt(token)
        if (!active) return
        setResult(prompt)
        if (prompt.kind === 'account') {
          try {
            await onChooseAuth(prompt.registrationRequired ? 'register' : 'login')
          } catch {
            if (active) setAccountError(t('Không thể mở trang đăng nhập. Vui lòng thử lại.'))
          }
        }
        return
      }
      try {
        const data = await projectApi.getInvitation(token)
        if (!active) return
        setInvitation(data)
        if (data.status === 'accepted') {
          setResult({ kind: 'success', message: t("Lời mời này đã được chấp nhận.") })
        } else if (data.status === 'expired') {
          setResult({ kind: 'error', message: t("Lời mời này đã hết hạn.") })
        }
      } catch (error) {
        const failure = await invitationFailure(token, error, t("Không thể tải thông tin lời mời"))
        if (active) setResult(failure)
      }
    }
    void load().finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [authenticated, token, onChooseAuth])

  const chooseAuth = async (mode: AuthMode) => {
    setChoosingAuth(mode)
    setAccountError('')
    try {
      await onChooseAuth(mode)
    } catch (error) {
      setAccountError(error instanceof ApiError ? error.message : t('Không thể chuyển tài khoản. Vui lòng thử lại.'))
    } finally {
      setChoosingAuth(null)
    }
  }

  const act = async (action: 'accept' | 'reject') => {
    setSubmitting(action)
    setResult(null)
    try {
      const response = action === 'accept'
        ? await projectApi.acceptInvitation(token)
        : await projectApi.rejectInvitation(token)
      setResult({ kind: 'success', message: response.message })
    } catch (error) {
      setResult(await invitationFailure(token, error, t("Không thể xử lý lời mời")))
    } finally {
      setSubmitting(null)
    }
  }

  return (
    <main className="invitation-page">
      <section className={`invitation-card${!loading && result?.kind === 'account' ? ' invitation-card--account' : ''}`}>
        <header className="invitation-card__header">
          <span className="invitation-card__brand">TF</span>
          <span>TaskFlow</span>
        </header>

        {loading ? (
          <div className="invitation-loading">{t("Đang tải thông tin lời mời...")}</div>
        ) : result?.kind === 'account' ? (
          <div className="invitation-account">
            <span className="invitation-account__icon"><Icon name="mail" size={26} /></span>
            <p className="invitation-card__eyebrow">{t("Lời mời tham gia dự án")}</p>
            <h1>{t('Tham gia cùng nhóm của bạn')}</h1>
            <p className="invitation-card__intro">{t(registrationRequired
              ? ''
              : registrationRequired === false
                ? 'Đăng nhập bằng email nhận lời mời để tiếp tục.'
                : '')}</p>
            {currentEmail && <div className="invitation-account__current">
              <span className="invitation-account__user"><Icon name="user" size={19} /></span>
              <span><small>{t('Tài khoản hiện tại')}</small><strong>{currentEmail}</strong></span>
            </div>}
            {authenticated && result.message && <p className="invitation-account__notice" role="status">
              {t('')}
            </p>}
          </div>
        ) : invitation ? (
          <>
            <p className="invitation-card__eyebrow">{t("Lời mời tham gia dự án")}</p>
            <h1>{t("Bạn được mời cộng tác")}</h1>
            <p className="invitation-card__intro">
              <strong>{invitation.inviterName}</strong> {t("đã mời bạn tham gia dự án với vai trò")} <strong>{t(invitation.roleName)}</strong>.
            </p>

            <div className="invitation-project">
              <span className="invitation-project__icon" style={{ background: invitation.projectColor }}>
                {invitation.projectKey.slice(0, 2).toUpperCase()}
              </span>
              <span className="invitation-project__content">
                <small>{t("Dự án")}</small>
                <strong>{invitation.projectName}</strong>
                <span>{invitation.projectKey} · {t(invitation.roleName)}</span>
              </span>
            </div>

            <dl className="invitation-meta">
              <div><dt>{t("Tài khoản nhận lời mời")}</dt><dd>{invitation.email}</dd></div>
              <div><dt>{t("Hết hạn")}</dt><dd>{new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(invitation.expiresAt))}</dd></div>
            </dl>
          </>
        ) : (
          <>
            <p className="invitation-card__eyebrow">{t("Lời mời tham gia dự án")}</p>
            <h1>{t("Không thể mở lời mời")}</h1>
          </>
        )}

        {result?.kind !== 'account' && result?.message && <div className={`invitation-result invitation-result--${result.kind === 'success' ? 'success' : 'error'}`}>{result.message}</div>}
        {accountError && <div className="invitation-result invitation-result--error" role="alert">{accountError}</div>}

        {!loading && result?.kind === 'account' ? (
          <div className={`invitation-actions${registrationRequired === null ? '' : ' invitation-actions--single'}`}>
            {registrationRequired !== true && <button className={registrationRequired === false ? 'primary-button' : 'secondary-button'}
              type="button" disabled={choosingAuth !== null} onClick={() => void chooseAuth('login')}>
              {t(choosingAuth === 'login' ? 'Đang xử lý...' : authenticated ? 'Đổi tài khoản' : 'Đăng nhập')}
            </button>}
            {registrationRequired !== false && <button className="primary-button" type="button" disabled={choosingAuth !== null} onClick={() => void chooseAuth('register')}>
              {t(choosingAuth === 'register' ? 'Đang xử lý...' : 'Đăng ký để tiếp tục')}
              {choosingAuth !== 'register' && <Icon name="chevron" size={16} />}
            </button>}
          </div>
        ) : invitation?.status === 'pending' && result?.kind !== 'success' ? (
          <div className="invitation-actions">
            <button className="secondary-button" disabled={submitting !== null} onClick={() => void act('reject')}>
              {submitting === 'reject' ? t("Đang xử lý...") : t("Từ chối")}
            </button>
            <button className="primary-button" disabled={submitting !== null} onClick={() => void act('accept')}>
              {submitting === 'accept' ? t("Đang xử lý...") : t("Chấp nhận")}
            </button>
          </div>
        ) : invitation && result?.kind === 'success' ? (
          <button className="primary-button" onClick={() => window.location.assign('/')}>{t("Về trang chính")}</button>
        ) : null}
        {!loading && result?.kind === 'account' && <p className="invitation-card__footnote">
          {t('Đăng nhập hoặc đăng ký xong, bạn sẽ tự quay lại lời mời này.')}
        </p>}
      </section>
    </main>
  )
}
