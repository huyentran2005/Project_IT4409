import { useEffect, useRef, useState, type FormEvent } from 'react'
import { readChatbotKey, type Language, type Theme } from '../../utils/preferences'
import { Icon } from '../ui/Icon'
import '../../styles/account-settings.css'

interface AccountSettingsProps {
  language: Language
  theme: Theme
  onClose: () => void
  onSave: (language: Language, theme: Theme, apiKey: string) => void
}

export function AccountSettings({ language, theme, onClose, onSave }: AccountSettingsProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selectedLanguage, setSelectedLanguage] = useState(language)
  const [selectedTheme, setSelectedTheme] = useState(theme)
  const [apiKey, setApiKey] = useState(readChatbotKey)
  const [showKey, setShowKey] = useState(false)
  const english = selectedLanguage === 'en'
  const keyVisibilityLabel = showKey ? (english ? 'Hide key' : 'Ẩn key') : (english ? 'Show key' : 'Hiện key')

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSave(selectedLanguage, selectedTheme, apiKey.trim())
  }

  return (
    <dialog ref={dialog} className="account-settings create-modal" aria-labelledby="account-settings-title" onCancel={(event) => { event.preventDefault(); onClose() }}>
      <form onSubmit={submit}>
        <header className="create-modal__header">
          <h2 id="account-settings-title">{english ? 'Settings' : 'Cài đặt'}</h2>
          <button className="icon-button" type="button" onClick={onClose} aria-label={english ? 'Close settings' : 'Đóng cài đặt'}><Icon name="close" size={19} /></button>
        </header>
        <div className="account-settings__fields">
          <label>
            {english ? 'Language' : 'Ngôn ngữ'}
            <select value={selectedLanguage} onChange={(event) => setSelectedLanguage(event.target.value as Language)}>
              <option value="vi" lang="vi">Tiếng Việt</option>
              <option value="en" lang="en">English</option>
            </select>
          </label>
          <label>
            {english ? 'Theme' : 'Giao diện'}
            <select value={selectedTheme} onChange={(event) => setSelectedTheme(event.target.value as Theme)}>
              <option value="light">{english ? 'Light' : 'Sáng'}</option>
              <option value="dark">{english ? 'Dark' : 'Tối'}</option>
            </select>
          </label>
        </div>
        <div className="account-settings__key">
          <label htmlFor="chatbot-api-key">{english ? 'Chatbot API key' : 'API key cho chatbot'}</label>
          <div>
            <input id="chatbot-api-key" type={showKey ? 'text' : 'password'} value={apiKey}
              onChange={(event) => setApiKey(event.target.value)} maxLength={512}
              pattern="[!-~]+"
              autoComplete="off" spellCheck={false} aria-describedby="chatbot-api-key-help" />
            <button className="secondary-button" type="button" aria-controls="chatbot-api-key"
              aria-label={keyVisibilityLabel} title={keyVisibilityLabel} onClick={() => setShowKey((visible) => !visible)}>
              <Icon name={showKey ? 'eye-off' : 'eye'} size={19} />
            </button>
          </div>
          <p id="chatbot-api-key-help">{english
            ? 'Enter your Gemini or OpenRouter API key. The chatbot selects its models automatically, and the key is kept for this browser session.'
            : 'Nhập API key Gemini hoặc OpenRouter của bạn. Chatbot tự chọn model theo key và lưu key trong phiên trình duyệt này.'}</p>
        </div>
        <footer className="create-modal__actions">
          <button className="secondary-button" type="button" onClick={onClose}>{english ? 'Cancel' : 'Hủy'}</button>
          <button className="primary-button" type="submit">{english ? 'Save changes' : 'Lưu thay đổi'}</button>
        </footer>
      </form>
    </dialog>
  )
}
