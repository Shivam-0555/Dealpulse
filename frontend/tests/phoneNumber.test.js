import assert from 'node:assert/strict'
import test from 'node:test'
import { isValidWhatsAppNumber, normalizeWhatsAppNumber } from '../src/phoneNumber.js'

test('normalizes valid Indian local numbers and leading-zero numbers', () => {
  assert.equal(normalizeWhatsAppNumber('9155961586'), '+919155961586')
  assert.equal(normalizeWhatsAppNumber('09155961586'), '+919155961586')
  assert.equal(normalizeWhatsAppNumber('09155 961 586'), '+919155961586')
})

test('preserves valid international E.164 numbers and rejects ambiguous numbers', () => {
  assert.equal(normalizeWhatsAppNumber('+14155552671'), '+14155552671')
  assert.equal(normalizeWhatsAppNumber('+44 20 7946 0958'), '+442079460958')
  assert.equal(isValidWhatsAppNumber(normalizeWhatsAppNumber('+14155552671')), true)
  assert.equal(isValidWhatsAppNumber(normalizeWhatsAppNumber('911234567890')), false)
  assert.equal(isValidWhatsAppNumber(normalizeWhatsAppNumber('0123456789')), false)
  assert.equal(isValidWhatsAppNumber(normalizeWhatsAppNumber('12345')), false)
})
