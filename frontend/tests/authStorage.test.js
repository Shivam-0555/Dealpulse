import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearAuthStorage,
  getAuthToken,
  getAuthUser,
  saveAuthSession,
  saveAuthUser,
} from '../src/authStorage.js'

const createStorage = (initialValues = {}) => {
  const values = new Map(Object.entries(initialValues))
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }
}

test('legacy sessions remain readable until migrated', () => {
  const storage = createStorage({
    salespilot_token: 'legacy-token',
    salespilot_user: JSON.stringify({ id: 'legacy-user' }),
  })

  assert.equal(getAuthToken(storage), 'legacy-token')
  assert.deepEqual(getAuthUser(storage), { id: 'legacy-user' })
})

test('saving a login migrates auth keys and preserves unrelated storage', () => {
  const storage = createStorage({
    salespilot_token: 'expired-token',
    salespilot_user: JSON.stringify({ id: 'old-user' }),
    theme: 'cream',
  })
  const user = { id: 'current-user' }

  saveAuthSession('current-token', user, storage)

  assert.equal(getAuthToken(storage), 'current-token')
  assert.deepEqual(getAuthUser(storage), user)
  assert.equal(storage.getItem('salespilot_token'), null)
  assert.equal(storage.getItem('salespilot_user'), null)
  assert.equal(storage.getItem('theme'), 'cream')
})

test('saving a profile migrates the user key without removing the session', () => {
  const storage = createStorage({
    dealpulse_token: 'current-token',
    salespilot_user: JSON.stringify({ id: 'old-user' }),
  })
  const user = { id: 'current-user' }

  saveAuthUser(user, storage)

  assert.equal(getAuthToken(storage), 'current-token')
  assert.deepEqual(getAuthUser(storage), user)
  assert.equal(storage.getItem('salespilot_user'), null)
})

test('clearing auth removes current and legacy keys only', () => {
  const storage = createStorage({
    dealpulse_token: 'current-token',
    dealpulse_user: JSON.stringify({ id: 'current-user' }),
    salespilot_token: 'legacy-token',
    salespilot_user: JSON.stringify({ id: 'legacy-user' }),
    theme: 'cream',
  })

  clearAuthStorage(storage)

  assert.equal(getAuthToken(storage), null)
  assert.equal(getAuthUser(storage), null)
  assert.equal(storage.getItem('theme'), 'cream')
})
