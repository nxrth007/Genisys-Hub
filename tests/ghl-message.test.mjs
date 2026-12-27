import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emailHtml, messageBody } from '../src/lib/ghl-message.ts'

const sendAt = new Date('2026-12-28T10:00:00-05:00')

test('a held text carries the time in seconds and keeps its own number', () => {
  assert.deepEqual(
    messageBody({ conversationId: 'c', contactId: 'k', message: 'Hey', type: 'SMS', fromNumber: '+15594183922', sendAt }),
    { type: 'SMS', conversationId: 'c', contactId: 'k', message: 'Hey', fromNumber: '+15594183922', scheduledTimestamp: 1798470000 },
  )
})

test('a plain reply is sent as before', () => {
  assert.deepEqual(messageBody({ conversationId: 'c', message: 'Hey' }), {
    type: 'Email',
    conversationId: 'c',
    contactId: undefined,
    message: 'Hey',
  })
  assert.ok(!('subject' in messageBody({ conversationId: 'c', message: 'Hey', type: 'SMS', subject: 'x' })))
})

test('an email keeps its lines, and only its links click', () => {
  assert.equal(
    emailHtml('Hi <b> & "you",\n\n- one\n- two https://a.com/pay/x-1.\n'),
    '<p style="margin:0 0 14px">Hi &lt;b&gt; &amp; &quot;you&quot;,</p>' +
      '<p style="margin:0 0 14px">- one<br>- two <a href="https://a.com/pay/x-1">https://a.com/pay/x-1</a>.</p>',
  )
})
