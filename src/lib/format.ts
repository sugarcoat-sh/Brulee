const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

export function timeAgo(ts: number, now = Date.now()) {
  const s = Math.round((ts - now) / 1000)
  const abs = Math.abs(s)
  if (abs < 45) return 'just now'
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute')
  if (abs < 86_400) return rtf.format(Math.round(s / 3600), 'hour')
  if (abs < 30 * 86_400) return rtf.format(Math.round(s / 86_400), 'day')
  return rtf.format(Math.round(s / (30 * 86_400)), 'month')
}
