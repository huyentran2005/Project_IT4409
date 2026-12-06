import { english } from './english'
import { readLanguage } from './preferences'

export function t(message: string, ...values: (string | number)[]): string {
  const template = readLanguage() === 'en' && Object.hasOwn(english, message) ? english[message] : message
  if (!values.length) return template
  return template.replace(/\{(\d+)\}/g, (placeholder, index: string) => String(values[Number(index)] ?? placeholder))
}

export const getLocale = () => readLanguage() === 'en' ? 'en-US' : 'vi-VN'

const vietnameseWeekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
const englishWeekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export const getWeekdayLabels = () => readLanguage() === 'en' ? englishWeekdays : vietnameseWeekdays
