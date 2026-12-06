import { getStoredUser } from './session'

export type Language = 'vi' | 'en'
export type Theme = 'light' | 'dark'

export const readLanguage = (): Language => localStorage.getItem('taskflow-language') === 'en' ? 'en' : 'vi'
export const readTheme = (): Theme => localStorage.getItem('taskflow-theme') === 'dark' ? 'dark' : 'light'

const chatbotKeyStorageId = () => `taskflow-chatbot-key:${getStoredUser().id}`

export const readChatbotKey = () => sessionStorage.getItem(chatbotKeyStorageId()) ?? ''

export function saveChatbotKey(value: string) {
  if (value) sessionStorage.setItem(chatbotKeyStorageId(), value)
  else sessionStorage.removeItem(chatbotKeyStorageId())
}
