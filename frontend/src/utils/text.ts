/** Chuẩn hóa để so khớp: bỏ dấu tiếng Việt, đ -> d, chữ thường. "Tiếng" khớp "tieng", "TIENG"... */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')
}
