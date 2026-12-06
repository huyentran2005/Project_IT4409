import { t } from '../utils/i18n'
import { useEffect, useState } from 'react'
import { authApi } from '../services/authApi'
import { Avatar } from '../components/ui/Avatar'
import { Icon } from '../components/ui/Icon'
import { accountApi } from '../services/accountApi'
import { getStoredUser } from '../utils/session'

type ProfileTab = 'account' | 'security'

export function ProfilePage() {
  const savedUser = getStoredUser()
  const [tab, setTab] = useState<ProfileTab>('account')
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(savedUser.name)
  const [email, setEmail] = useState(savedUser.email)
  const [phone, setPhone] = useState('')
  const [profileReady, setProfileReady] = useState(false)//thêm state profile
  const [saving, setSaving] = useState(false)//thêm state saving
  const [message, setMessage] = useState('')
  const [showPasswords, setShowPasswords] = useState(false)
  const [savingPassword, setSavingPassword] = useState(false)

  // lấy hồ sơ từ backend
  useEffect(() => {
    let ignore = false

    const loadProfile = async () => {
      try {
        const token = localStorage.getItem('taskflow-token')
        if (!token) throw new Error(t("Bạn cần đăng nhập lại."))

        const user = await authApi.getMe(token)
        if (ignore) return

        localStorage.setItem(
          'taskflow-current-user',
          JSON.stringify(user),
        )

        setName(user.name)
        setEmail(user.email)
        setPhone(user.phone ?? '')
        setProfileReady(true)
      } catch {
        if (!ignore) {
          setMessage(t("Không tải được hồ sơ. Vui lòng đăng nhập lại."))
        }
      }
    }

    void loadProfile()

    return () => {
      ignore = true
    }
  }, [])
  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!profileReady || saving) return

    if (!/^[0-9]{10}$/.test(phone)) {
      setMessage(t("Số điện thoại phải gồm đúng 10 chữ số."))
      return
    }

    const token = localStorage.getItem('taskflow-token')
    if (!token) {
      setMessage(t("Bạn cần đăng nhập lại."))
      return
    }

    setSaving(true)
    setMessage('')

    try {
      const user = await authApi.updateMe(token, {
        name: name.trim(),
        phone,
      })

      localStorage.setItem(
        'taskflow-current-user',
        JSON.stringify(user),
      )

      setName(user.name)
      setEmail(user.email)
      setPhone(user.phone ?? '')
      setEditing(false)
      setMessage(t("Đã cập nhật thông tin tài khoản."))
    } catch {
      setMessage(t("Không thể lưu hồ sơ. Vui lòng kiểm tra và thử lại."))
    } finally {
      setSaving(false)
    }
  }

  const changePassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    const currentPassword = String(form.get('currentPassword') ?? '')
    const password = String(form.get('newPassword') ?? '')
    if (password !== String(form.get('confirmPassword') ?? '')) {
      setMessage(t("Mật khẩu nhập lại chưa khớp."))
      return
    }
    setSavingPassword(true)
    try {
      await accountApi.changePassword({
        currentPassword: currentPassword || undefined,
        newPassword: password,
        refreshToken: localStorage.getItem('taskflow-refresh-token') ?? undefined,
      })
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("Không thể đổi mật khẩu. Vui lòng thử lại."))
      return
    } finally {
      setSavingPassword(false)
    }
    formElement.reset()
    setMessage(t("Đã đổi mật khẩu thành công."))
  }

  return <main className="profile-page">
    <header className="profile-page-heading"><h1>{t("Hồ sơ")}</h1><p>{t("Thông tin tài khoản và thiết lập bảo mật của bạn.")}</p></header>
    <nav className="profile-tabs" aria-label={t("Hồ sơ cá nhân")}><button className={tab === 'account' ? 'active' : ''} onClick={() => { setTab('account'); setMessage('') }}><Icon name="user" />{t("Tài khoản")}</button><button className={tab === 'security' ? 'active' : ''} onClick={() => { setTab('security'); setMessage('') }}><Icon name="lock" />{t("Bảo mật")}</button></nav>
    {message && <div className="profile-message">{message}</div>}
    {tab === 'account' && <section className="profile-page-card">
      <div className="profile-page-summary"><Avatar user={savedUser} size={68} /><div><h2>{name}</h2><p>{email}</p><span className="profile-status">{t("Đang hoạt động")}</span></div><button className="primary-button" disabled={!profileReady || saving} onClick={() => { setEditing((value) => !value); setMessage('') }}><Icon name="user" />{editing ? t("Hủy chỉnh sửa") : t("Chỉnh sửa thông tin")}</button></div>
      <form className="profile-account-form" onSubmit={saveProfile}>
        <label>{t("Họ tên")}<input disabled={!editing || saving} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>Email<input type="email" value={email} readOnly /></label>
        <label>{t("Số điện thoại")}<input type="tel" required inputMode="numeric" minLength={10} pattern="[0-9]{10}" title={t("Số điện thoại phải gồm đúng 10 chữ số")} onInvalid={() => setMessage(t("Số điện thoại phải gồm đúng 10 chữ số."))} autoComplete="tel" disabled={!editing || saving} value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
        <label>{t("Vai trò")}<input disabled value={t("Thành viên")} /></label>
        <label>{t("Phương thức đăng nhập")}<input disabled value={t("Google / mật khẩu")} /></label>
        <label>{t("Trạng thái")}<input disabled value={t("Tài khoản đang hoạt động")} /></label>
        {editing && (
          <button
            className="primary-button"
            type="submit"
            disabled={!profileReady || saving}
          >
            {saving ? t("Đang lưu...") : t("Lưu thay đổi")}
          </button>
        )}
      </form>
    </section>}
    {tab === 'security' && <section className="profile-page-card security-card"><header><h2>{t("Đổi mật khẩu")}</h2><p>{t("Nhập mật khẩu hiện tại, sau đó đặt mật khẩu mới.")}</p></header><form onSubmit={changePassword}>
      <label>{t("Mật khẩu hiện tại")}<div><Icon name="lock" /><input name="currentPassword" type={showPasswords ? 'text' : 'password'} placeholder={t("Nhập mật khẩu hiện tại (bỏ trống nếu chưa có)")} autoComplete="current-password" /></div></label>
      <label>{t("Mật khẩu mới")}<div><Icon name="lock" /><input name="newPassword" required minLength={8} type={showPasswords ? 'text' : 'password'} placeholder={t("Nhập mật khẩu mới (tối thiểu 8 ký tự)")} autoComplete="new-password" /></div></label>
      <label>{t("Nhập lại mật khẩu mới")}<div><Icon name="lock" /><input name="confirmPassword" required minLength={8} type={showPasswords ? 'text' : 'password'} placeholder={t("Nhập lại mật khẩu mới")} autoComplete="new-password" /></div></label>
      <label className="show-passwords"><input type="checkbox" checked={showPasswords} onChange={(event) => setShowPasswords(event.target.checked)} />{t("Hiện mật khẩu")}</label>
      <button className="primary-button" type="submit" disabled={savingPassword}>{savingPassword ? t("Đang lưu...") : t("Đổi mật khẩu")}</button>
    </form></section>}
  </main>
}
