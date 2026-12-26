export const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
export const fmt = (n: number) => n.toLocaleString('ru-RU')
export const rub = (n: number) => fmt(n) + ' ₽'
export const date = (ms: number) =>
  new Date(ms).toLocaleDateString('ru-RU', { year: 'numeric', month: 'long', day: 'numeric' })

export function parseAmount(raw: string, unit: 'rubles' | 'percent'): number | undefined {
  const cleaned = raw.trim().replace(',', '.')
  if (cleaned === '') return 0
  if (!(unit === 'rubles' ? /^\d+$/ : /^(\d+([.]\d*)?|[.]\d+)$/).test(cleaned)) return
  const value = Number(cleaned)
  if (unit === 'rubles' ? Number.isSafeInteger(value) : Number.isFinite(value)) return value
}
