export const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
export const fmt = (n: number) => n.toLocaleString('ru-RU')
export const rub = (n: number) => fmt(n) + ' ₽'
export const date = (ms: number) =>
  new Date(ms).toLocaleDateString('ru-RU', { year: 'numeric', month: 'long', day: 'numeric' })
