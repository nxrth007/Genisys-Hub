// What each Genisys OS walkthrough does on the real screens, step by step, and which shot it takes after each step.
// Shot and box names are what the compositions (src/videos/*.tsx) refer to, so rename both together.
import { DEMO_TIMEZONE } from './seed.mjs'

const REPLY = 'Hi Sarah, sorry about the leak! I can come take a look Monday at 10. Does that work?'

/** YYYY-MM-DD for tomorrow where the demo business is. */
function tomorrow() {
  const d = new Date(Date.now() + 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: DEMO_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

async function open(page, base, account, path, ready) {
  await page.goto(`${base}/genisys-os/${account}/${path}`, { waitUntil: 'domcontentloaded', timeout: 5 * 60_000 })
  await page.getByText(ready, { exact: false }).first().waitFor({ timeout: 3 * 60_000 })
  await page.waitForTimeout(600)
}

/** Type into a field a few letters at a time, taking a shot after each burst (the search results follow along). */
async function typeInto(rec, field, text, name, steps, boxes = () => ({}), settle = 250) {
  const cuts = Array.from({ length: steps }, (_, i) => Math.round(((i + 1) / steps) * text.length))
  for (let i = 0; i < cuts.length; i++) {
    await field.fill(text.slice(0, cuts[i]))
    await rec.page.waitForTimeout(settle)
    await rec.shot(`${name}-${i + 1}`, i === cuts.length - 1 ? boxes() : {})
  }
}

/** Scroll the board so this card's stage column sits at the left edge, as a swipe would. */
async function reveal(page, locator) {
  await locator.evaluate((el) => el.scrollIntoView({ inline: 'start', block: 'nearest', behavior: 'instant' }))
  await page.waitForTimeout(700)
}

/** The bottom tab bar's tab (the slide-in menu has links with the same words, off-screen). */
const tab = (page, name) => page.locator('nav.gos-tabbar a').filter({ hasText: name })

export const FLOWS = {
  'manual-appointment': {
    async run({ page, rec, base, account }) {
      await open(page, base, account, 'conversations', 'Sarah Mitchell')
      await rec.shot('start', { calendarTab: tab(page, 'Calendar') })
      await tab(page, 'Calendar').click()
      await page.waitForURL(/\/calendars/, { timeout: 3 * 60_000 })
      await page.getByRole('button', { name: 'New appointment' }).waitFor({ timeout: 3 * 60_000 })
      await page.getByText('Dana Reyes').first().waitFor()
      await rec.shot('calendar', { newButton: page.getByRole('button', { name: 'New appointment' }), day: page.getByText('Dana Reyes').first(), tenAm: page.getByText('10 AM', { exact: true }).filter({ visible: true }).first(), noon: page.getByText('12 PM', { exact: true }).filter({ visible: true }).first() })
      await page.getByRole('button', { name: 'New appointment' }).click()
      const search = page.getByPlaceholder('First or last name, phone or email')
      await search.waitFor()
      await rec.shot('form', { contact: search, newContact: page.getByRole('button', { name: '+ New contact' }) })
      await typeInto(rec, search, 'Sarah', 'search', 3, () => ({ result: page.getByRole('button', { name: /Sarah Mitchell/ }), contact: search, newContact: page.getByRole('button', { name: '+ New contact' }) }), 700)
      await page.getByRole('button', { name: /Sarah Mitchell/ }).click()
      const date = page.locator('input[type=date]')
      const time = page.locator('input[type=time]')
      const length = page.locator('label', { hasText: 'Length' }).locator('select')
      const fields = () => ({ date, time, length, book: page.getByRole('button', { name: 'Book appointment' }) })
      await rec.shot('picked', { ...fields(), contactCard: page.getByText('Sarah Mitchell').first() })
      await date.fill(tomorrow())
      await date.blur()
      await rec.shot('date', fields())
      await time.fill('11:00')
      await time.blur()
      await rec.shot('time', fields())
      await length.selectOption({ label: '1 hr' })
      await rec.shot('length', fields())
      await page.getByRole('button', { name: 'Book appointment' }).click()
      await page.getByRole('button', { name: 'Book appointment' }).waitFor({ state: 'detached' })
      await page.getByRole('button', { name: 'Next' }).first().click()
      await page.getByText('Sarah Mitchell').first().waitFor()
      await rec.shot('booked', { appointment: page.getByRole('button', { name: /Sarah Mitchell/ }).first() })
    },
  },

  conversations: {
    async run({ page, rec, base, account }) {
      // The reply is answered here, never sent: the app's send route (and Twilio) never see it.
      let sentAt = null
      await page.route('**/api/hl/accounts/*/contacts/c_sarah/messages', (route) =>
        route.request().method() === 'POST' ? ((sentAt = new Date()), route.fulfill({ json: { ok: true, detail: 'Sent' } })) : route.continue(),
      )
      await page.route('**/api/hl/accounts/*/contacts/c_sarah', async (route) => {
        if (route.request().method() !== 'GET' || !sentAt) return route.continue()
        const res = await route.fetch()
        const body = await res.json()
        const at = sentAt.toISOString()
        body.messages.push({ ...body.messages.at(-1), id: 'msg_walkthrough_reply', direction: 'outbound', channel: 'sms', body: REPLY, status: 'delivered', from: '+16175550142', to: '+14135550123', by: 'mike@summitridge.example.com', meta: {}, error: null, createdAt: at, updatedAt: at })
        body.contact.lastMessage = REPLY
        body.contact.lastMessageAt = at
        await route.fulfill({ response: res, json: body })
      })
      await open(page, base, account, 'conversations', 'Sarah Mitchell')
      const row = page.getByRole('button', { name: /Sarah Mitchell/ }).first()
      await rec.shot('list', { sarah: row, james: page.getByRole('button', { name: /James Carter/ }).first(), messagesTab: tab(page, 'Messages') })
      await row.click()
      const latest = page.getByText(/leak over my kitchen/).last()
      await latest.waitFor()
      const composer = page.locator('textarea').last()
      const send = page.getByRole('button', { name: 'Send', exact: true })
      await rec.shot('thread', { latest, form: page.getByText('Submitted the website form').last(), auto: page.getByText(/thanks for reaching out/).last(), composer, send })
      await typeInto(rec, composer, REPLY, 'typing', 4, () => ({ composer, send }), 120)
      await send.click()
      await page.getByText(/I can come take a look Monday/).last().waitFor()
      await page.getByText('Delivered').last().waitFor()
      await rec.shot('sent', { reply: page.getByText(/I can come take a look Monday/).last(), delivered: page.getByText('Delivered').last(), from: page.getByText(/^From \(617\)/).filter({ visible: true }).first() })
    },
  },

  'contacts-pipeline': {
    async run({ page, rec, base, account }) {
      await open(page, base, account, 'contacts', 'Sarah Mitchell')
      const search = page.getByPlaceholder('Search by name, phone or email')
      await rec.shot('contacts', { search, first: page.getByText('Sarah Mitchell').first(), sources: page.getByText('Website form').first(), contactsTab: tab(page, 'Contacts') })
      await typeInto(rec, search, 'Linda', 'search', 3, () => ({ search, linda: page.getByText('Linda Brooks').first() }), 700)
      await page.getByText('Linda Brooks').first().click()
      await page.getByText(/shingles are 25 years old/).last().waitFor()
      await rec.shot('linda', { latest: page.getByText(/I can come by Thursday/).last() })

      await open(page, base, account, 'opportunities', 'Missed Call Lead')
      await rec.shot('board', { first: page.getByText('Missed Call Lead').first(), pipelineTab: tab(page, 'Pipeline') })
      const card = (name) => page.getByText(name, { exact: true }).first()
      await reveal(page, page.getByText('New Lead', { exact: true }).first())
      await rec.shot('board-new', { sarah: card('Sarah Mitchell'), column: page.getByText('New Lead', { exact: true }).first() })
      await card('Sarah Mitchell').click()
      const stage = page.locator('label', { hasText: 'Stage' }).locator('select')
      await stage.waitFor()
      await rec.shot('edit', { stage, save: page.getByRole('button', { name: 'Save' }) })
      await stage.selectOption({ label: 'Quote Given' })
      await rec.shot('edit-stage', { stage, save: page.getByRole('button', { name: 'Save' }) })
      await page.getByRole('button', { name: 'Save' }).click()
      await stage.waitFor({ state: 'detached' })
      await reveal(page, page.getByText('Quote Given', { exact: true }).first())
      await rec.shot('moved', { sarah: card('Sarah Mitchell'), column: page.getByText('Quote Given', { exact: true }).first() })
      await reveal(page, page.getByText('Job Completed', { exact: true }).first())
      await rec.shot('completed', { robert: card('Robert Nguyen'), column: page.getByText('Job Completed', { exact: true }).first() })
    },
  },

  'install-app': {
    devices: ['iphone', 'android'],
    async run({ page, rec, base, account, device }) {
      const card = () => page.getByText('Put Genisys OS on your home screen').locator('xpath=ancestor::div[contains(@class,"rounded")][1]')
      if (device === 'iphone') {
        await open(page, base, account, 'dashboard', 'Put Genisys OS on your home screen')
        await rec.shot('iphone-dashboard', { card: card(), hint: page.getByText(/tap Share/).first() })
        return
      }
      await page.addInitScript(() => {
        if (new URLSearchParams(location.search).has('installed')) {
          // Opened from the home-screen icon: the app runs standalone, so the install card steps aside.
          const real = window.matchMedia.bind(window)
          window.matchMedia = (q) =>
            q.includes('display-mode: standalone')
              ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }
              : real(q)
          if (new URLSearchParams(location.search).has('allowed')) {
            // After tapping Allow: this phone has a push subscription (a stand-in; nothing is ever pushed to it).
            const sub = { endpoint: 'https://push.invalid/walkthrough', options: {}, toJSON: () => ({}) }
            navigator.serviceWorker.getRegistration = async () => ({ pushManager: { getSubscription: async () => sub } })
          }
          return
        }
        // Chrome on Android offers its own install prompt; stand one in so the card shows its Install button.
        window.addEventListener('load', () =>
          setTimeout(() => {
            const e = new Event('beforeinstallprompt')
            Object.assign(e, { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) })
            window.dispatchEvent(e)
          }, 300),
        )
      })
      await open(page, base, account, 'dashboard', 'Put Genisys OS on your home screen')
      await page.getByRole('button', { name: 'Install' }).waitFor({ timeout: 20_000 })
      await rec.shot('android-dashboard', { install: page.getByRole('button', { name: 'Install' }), card: card() })

      await open(page, base, account, 'dashboard?installed=1', 'Know the moment a lead reaches out')
      const notifyCard = page.getByText('Know the moment a lead reaches out').locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')
      await rec.shot('installed', { card: notifyCard, turnOn: page.getByRole('button', { name: 'Turn on notifications' }), menu: page.getByRole('button', { name: 'Menu' }) })

      // Tapped Allow: the browser has the permission, and the Hub reports this phone's notifications on.
      await page.context().grantPermissions(['notifications'])
      await page.route('**/api/hl/push?*', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { on: true } }) : route.abort()))
      await open(page, base, account, 'dashboard?installed=1&allowed=1', 'What Genisys OS did for the business')
      await page.getByText('Know the moment a lead reaches out').waitFor({ state: 'detached' })
      await rec.shot('allowed', { menu: page.getByRole('button', { name: 'Menu' }) })
      await page.getByRole('button', { name: 'Menu' }).click()
      const toggle = page.getByRole('switch', { name: 'Notifications', exact: true }).filter({ visible: true }).first()
      await toggle.waitFor()
      await page.getByText('On for this device.').filter({ visible: true }).first().waitFor()
      await page.waitForTimeout(500)
      await rec.shot('menu', { toggle, row: page.getByText('On for this device.').filter({ visible: true }).first() })
    },
  },
}
