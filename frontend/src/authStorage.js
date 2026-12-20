const CURRENT_TOKEN_KEY = 'dealpulse_token'
const CURRENT_USER_KEY = 'dealpulse_user'
const LEGACY_TOKEN_KEY = 'salespilot_token'
const LEGACY_USER_KEY = 'salespilot_user'

export const getAuthToken = (storage = localStorage) =>
  storage.getItem(CURRENT_TOKEN_KEY) || storage.getItem(LEGACY_TOKEN_KEY)

export const getAuthUser = (storage = localStorage) => {
  const storedUser = storage.getItem(CURRENT_USER_KEY) || storage.getItem(LEGACY_USER_KEY)
  try {
    return JSON.parse(storedUser || 'null')
  } catch {
    return null
  }
}

export const clearAuthStorage = (storage = localStorage) => {
  storage.removeItem(CURRENT_TOKEN_KEY)
  storage.removeItem(CURRENT_USER_KEY)
  storage.removeItem(LEGACY_TOKEN_KEY)
  storage.removeItem(LEGACY_USER_KEY)
}

export const saveAuthUser = (user, storage = localStorage) => {
  storage.removeItem(LEGACY_USER_KEY)
  storage.setItem(CURRENT_USER_KEY, JSON.stringify(user))
}

export const saveAuthSession = (token, user, storage = localStorage) => {
  clearAuthStorage(storage)
  storage.setItem(CURRENT_TOKEN_KEY, token)
  saveAuthUser(user, storage)
}
