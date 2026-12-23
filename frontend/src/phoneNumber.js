export const normalizeWhatsAppNumber = (address) => {
  const number = String(address || '')
    .trim()
    .replace(/^whatsapp:/i, '')
  if (!/^\+?[\d\s().-]+$/.test(number)) return number

  const compact = number.replace(/[()\s.-]/g, '')
  if (/^\+[1-9]\d{1,14}$/.test(compact)) return compact
  if (/^[6-9]\d{9}$/.test(compact)) return `+91${compact}`
  if (/^0[6-9]\d{9}$/.test(compact)) return `+91${compact.slice(1)}`

  return compact
}

export const isValidWhatsAppNumber = (number) => /^\+[1-9]\d{1,14}$/.test(number)
