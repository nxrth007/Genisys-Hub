import { BookOpen, CalendarDays, Contact, LayoutDashboard, LifeBuoy, MessageCircle, MessageSquareText, Network, Phone, Smartphone, Sparkles, type LucideIcon } from 'lucide-react'

/**
 * The words of Genisys OS's help guide (the ? at the top right,
 * /genisys-os/<id>/help). Written for the client: a contractor signed in to
 * their own sub-account, who sees Dashboard, Conversations, Calendars,
 * Contacts and Opportunities (src/lib/hl/member-access.ts). Keep it to what
 * they can see and do, in plain words; when a screen, a text or an
 * automation changes, change its answer here.
 *
 * Calendars rewritten 2027-01-01, when clients could set up their own (src/lib/hl/own-calendar-plan.ts).
 * The rest checked against the code on 2026-12-18: the screens' labels, the call
 * flow (src/lib/hl/calls.ts), the owner's text commands
 * (src/lib/hl/owner-text-plan.ts) and the client kit's automations
 * (src/lib/hl/client-kit.ts).
 *
 * **words** are what's on the screen (a button, a tab, a label) and show in
 * bold. {login} becomes this Hub's sign-in address.
 */

export type HelpBlock =
  | string
  | { steps: string[] }
  | { bullets: string[] }
  | { tip: string }
  | { warn: string }
  /** A text message as the owner would type it. */
  | { text: string; label?: string }

export type HelpEntry = { id: string; q: string; a: HelpBlock[]; keywords?: string }

/** A short walkthrough at the top of a topic. The files are built in videos/ (see videos/README.md); keep `duration` in step when one is re-rendered. */
export type HelpVideo = { src: string; poster?: string; duration: string; title: string }

export type HelpTopic = {
  id: string
  title: string
  icon: LucideIcon
  blurb: string
  /** The screen it's about, under /genisys-os/<id>/ (an "Open …" link). */
  path?: string
  pathLabel?: string
  video?: HelpVideo
  entries: HelpEntry[]
}

const video = (name: string, title: string, duration: string): HelpVideo => ({ src: `/videos/genisys-os/${name}.mp4`, poster: `/videos/genisys-os/${name}.jpg`, duration, title })

/** Where a client reaches the Genisys team: Alex's email (his pick, 2026-12-18); the phone is the one in Genisys's Terms of Service. */
export const HELP_CONTACT = { email: 'alex@leadgenisys.com', phone: '+16038034828', phoneLabel: '(603) 803-4828' }

export const HELP_QUICK_START: { title: string; text: string; path?: string; anchor?: string }[] = [
  { title: 'Put it on your phone', text: 'Add Genisys OS to your home screen so it opens like an app.', anchor: 'phone-app' },
  { title: 'Turn on notifications', text: 'Get a buzz when a lead texts, fills out your website form, or calls and you miss it.', anchor: 'phone-app' },
  { title: 'Answer your leads', text: 'Every text, call and website lead lands in Conversations.', path: 'conversations' },
  { title: 'Set up your calendar', text: 'Pick the days and hours you work, then book customers in or block off time.', path: 'calendars' },
  { title: 'Move your jobs along', text: 'Drag each job to its next stage. Job Completed asks the customer for a review.', path: 'opportunities' },
  { title: 'Text your business number', text: 'Send a job photo, ask for a review, or answer a lead, right from your phone’s texts.', anchor: 'text-commands' },
]

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'basics',
    title: 'Getting started',
    icon: BookOpen,
    blurb: 'What Genisys OS is, signing in, and finding your way around.',
    entries: [
      {
        id: 'what-is-it',
        q: 'What is Genisys OS?',
        a: [
          'Genisys OS is your business’s back office. Leads from your website, texts and calls to your business number, your appointments, your customers and your jobs all land in one place.',
          'Genisys sets it up and runs the automatic parts for you, like texting back a missed call, letting a website lead know you got their message, and asking a happy customer for a review. You use it to see what came in, answer people, and keep track of your jobs.',
        ],
      },
      {
        id: 'get-around',
        q: 'How do I get around?',
        keywords: 'menu navigation tabs bell sidebar',
        a: [
          {
            bullets: [
              '**On a computer:** the menu down the left has **Dashboard**, **Conversations**, **Calendars**, **Contacts** and **Opportunities**. Some screens have tabs across the top, like **Calendar View** and **Appointment List View**.',
              '**On a phone:** your five screens are along the bottom: **Dashboard**, **Messages**, **Calendar**, **Contacts** and **Pipeline**. Tap the menu button at the top left for the full menu.',
              '**Top right:** the bell opens your unread conversations (the number on it is how many are waiting). The **?** opens this help page.',
              '**Support** (in the menu) is where you ask the Genisys team a question or for a change to your website.',
              '**Search** (in the menu, under your business name) finds a customer by name, phone or email.',
            ],
          },
        ],
      },
      {
        id: 'sign-in',
        q: 'How do I sign in?',
        keywords: 'login log in email password invite',
        a: [
          'Go to {login} and enter the **Email** and **Password** for your login, then press **Sign in**. Save that page as a bookmark, or put Genisys OS on your home screen (see **On your phone**).',
          'Your first time, use the link Genisys sent you by email (and by text, if we have your number) to choose your password. That link works once, for 7 days. Your password needs at least 8 characters.',
          { tip: 'Ignore **Genisys team? Continue with Google** on the sign-in page. That button is for the Genisys staff only.' },
        ],
      },
      {
        id: 'forgot-password',
        q: 'I forgot my password, or my invite link expired',
        keywords: 'reset password link expired used too many tries locked',
        a: [
          { steps: ['On the sign-in page, press **Forgot password?**', 'Enter the email you sign in with and press **Send reset link**.', 'Open the link we email you (and text you, if we have your number) and choose a new password. The link works for one hour.'] },
          'Seeing **Too many tries**? Wait 15 minutes, or reset your password as above.',
          'Seeing **Your login isn’t on a sub-account anymore**? Ask Genisys to add you back.',
        ],
      },
      {
        id: 'sign-out',
        q: 'How do I sign out?',
        keywords: 'log out logout',
        a: ['Open the menu. At the very bottom, next to your name, press the arrow button (**Sign out**). Signing out also turns off notifications on that device, so the next person to use it won’t see your leads.'],
      },
    ],
  },
  {
    id: 'phone-app',
    video: video('install-app', 'Put Genisys OS on your phone', '0:44'),
    title: 'On your phone',
    icon: Smartphone,
    blurb: 'Put Genisys OS on your home screen and get notified the moment a lead reaches out.',
    entries: [
      {
        id: 'install',
        q: 'How do I put Genisys OS on my phone like an app?',
        keywords: 'install home screen app store iphone android',
        a: [
          'You don’t download it from an app store. You add it from your phone’s web browser, and from then on it opens full screen from its own icon, like any other app.',
          '**On an iPhone (use Safari):**',
          { steps: ['Open Safari and sign in.', 'Tap the **Share** button (the square with an arrow pointing up).', 'Tap **Add to Home Screen**, then **Add**.', 'From now on, open Genisys OS from the new icon on your home screen.'] },
          '**On an Android phone (use Chrome):**',
          { steps: ['Open Chrome and sign in.', 'On the **Dashboard**, the card **Put Genisys OS on your home screen** has an **Install** button. Tap it and confirm.', 'No card? Open Chrome’s menu (the three dots) and tap **Add to Home screen** or **Install app**.'] },
        ],
      },
      {
        id: 'notifications-on',
        q: 'How do I get notified when a lead comes in?',
        keywords: 'notifications alerts push buzz turn on',
        a: [
          'Genisys OS can notify your phone when a lead texts you, fills out your website form or chat, or calls and you miss it.',
          { steps: ['**iPhone:** put Genisys OS on your home screen first (see above) and open it from that icon. iPhones only allow notifications that way.', 'Open the menu. At the bottom, switch on **Notifications**.', 'When your phone asks, tap **Allow**.'] },
          'On a phone the **Dashboard** may also show a card, **Know the moment a lead reaches out**, with a **Turn on notifications** button. It does the same thing.',
          'On a computer, the **Notifications** switch is at the bottom of the left menu.',
          { tip: 'Notifications are set per device. Turn them on on each phone or computer you want them on.' },
        ],
      },
      {
        id: 'notifications-what',
        q: 'What do the notifications tell me?',
        a: [
          { bullets: ['A new text from a lead or customer.', 'A new lead from your website form or chat.', 'A missed call.'] },
          'Tap a notification to open that conversation. On phones that support it, the Genisys OS icon on your home screen shows how many conversations are unread.',
        ],
      },
      {
        id: 'phone-tips',
        q: 'Tips for using it on a phone',
        keywords: 'mobile swipe back',
        a: [
          {
            bullets: [
              'Open a conversation and the bottom tabs step aside so the message box has room. Swipe back (or tap the back arrow) to return to the list.',
              'Your lists refresh on their own when you come back to the app.',
              'On a phone the **Calendar** starts on the **Day** view. Tap **Week** or **Month** to see more.',
              'On the **Pipeline**, swipe sideways across the stages. Tap a job to change it, or press and hold it to drag it.',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'dashboard',
    title: 'Dashboard',
    icon: LayoutDashboard,
    path: 'dashboard',
    blurb: 'A quick look at how the business is doing: new leads, calls, texts, appointments, reviews and your jobs.',
    entries: [
      {
        id: 'dash-what',
        q: 'What’s on the Dashboard?',
        keywords: 'stats numbers tiles results',
        a: [
          'The top row counts what came in, and what Genisys OS did for you, over the dates you pick:',
          {
            bullets: [
              '**New leads**: customers who reached out and said who they are or what they need. Your own tests, sales pitches and callers who left no name aren’t counted.',
              '**Website form & chat**: leads from your website’s form and chat box.',
              '**Calls answered**, with how many were missed underneath.',
              '**Missed calls texted back**: how many missed callers got an automatic text from your business number.',
              '**Texts sent**, with how many leads replied (and any that failed).',
              '**Appointments booked** and **Review requests sent**.',
              '**Seen on Google**: how many times your website showed up in Google searches in the last 28 days, and how many people clicked through to it.',
            ],
          },
          'Is somebody counted who isn’t a customer? Open their contact and add the tag **not a lead**. If a caller turns out to be a customer, add their name and they count.',
          'Most tiles also compare with the days before, for example **+3 vs the 30 days before**.',
          'Below that you’ll find **Upcoming appointments**, **Latest leads** (tap one to open the conversation), **Tasks**, **Where leads came from**, **New leads per day**, and your **Pipeline**: how many jobs are in each stage and what they’re worth.',
        ],
      },
      {
        id: 'dash-range',
        q: 'How do I change the dates?',
        a: ['Use the dropdown at the top right of the Dashboard: **Last 7 days**, **Last 30 days** (the default) or **Last 90 days**. **Seen on Google** always covers the last 28 days, because that’s what Google reports.'],
      },
      {
        id: 'dash-texting',
        q: 'It says “Texting isn’t approved yet”',
        keywords: 'missed calls texted back pending approval',
        a: ['Your business number is still waiting for texting approval (see **Texting approval** under **Your business number**). Until then, missed callers can’t get the automatic text back. Calls still ring through to you as normal.'],
      },
      {
        id: 'dash-google',
        q: '“Seen on Google” says the website isn’t on Search Console yet',
        keywords: 'seo search console impressions clicks',
        a: ['Search Console is Google’s tool that reports how your website shows up in searches. Genisys connects it for you; until then that tile stays empty. It doesn’t mean anything is wrong with your website.'],
      },
    ],
  },
  {
    id: 'conversations',
    video: video('conversations', 'Answer a new lead', '0:32'),
    title: 'Conversations',
    icon: MessageCircle,
    path: 'conversations',
    blurb: 'Every text, call and website lead, one conversation per customer. This is where you answer people.',
    entries: [
      {
        id: 'conv-what',
        q: 'What shows up in Conversations?',
        a: [
          {
            bullets: [
              'Texts to and from your business number. Texts the system sends for you are marked **Automation**.',
              'Calls: a green phone for an answered call, a red one for a missed call.',
              'Website form and chat messages, and appointment updates, as cards across the middle. If your form takes photos, the ones they sent are on the card: tap one to see it full size.',
              'Emails, once email is set up for your business.',
              'Notes from your team, with a yellow edge. Customers never see these.',
            ],
          },
        ],
      },
      {
        id: 'conv-find',
        q: 'How do I find a conversation?',
        keywords: 'search unread starred filter',
        a: [
          {
            bullets: [
              'Use the tabs above the list: **Unread**, **Recents** (the default), **Starred** and **All**.',
              'Search by name, phone or email in the box above the list.',
              'The bell at the top right takes you straight to your unread ones.',
              'Tap the star at the top of a conversation to keep it under **Starred**.',
            ],
          },
          'A bold name with a white dot means unread. A conversation counts as read once you open it.',
        ],
      },
      {
        id: 'conv-reply',
        q: 'How do I text a customer back?',
        keywords: 'reply send sms message',
        a: [
          { steps: ['Open their conversation.', 'Make sure **SMS** is picked under the messages.', 'Type your message and press **Send**. On a computer, Enter sends too (Shift+Enter starts a new line).'] },
          'Your text goes out from your business number, the same number the customer texted or called.',
          'Under each text you send you’ll see **Sending**, then **Sent**, then **Delivered**. If it turns red and says **Failed**, it didn’t go through, and the reason is shown next to it.',
          { tip: 'Long texts are sent in parts of about 153 characters. The counter under the box shows how many parts yours will take.' },
        ],
      },
      {
        id: 'conv-cant-send',
        q: 'Why can’t I press Send?',
        keywords: 'greyed out disabled blocked yellow warning',
        a: [
          'A yellow note above the message box says why:',
          {
            bullets: [
              '**This contact has no phone number.** Add one with **Edit details** on their contact card.',
              '**This contact texted STOP.** They asked for no more texts. Nothing goes out until they text START.',
              '**This sub-account has no phone number yet.** Genisys sets this up for you.',
              '**Texting isn’t approved yet.** Your number is still waiting for texting approval. Call them, or text from your own phone for now.',
              '**No texting consent recorded.** See the next question.',
            ],
          },
        ],
      },
      {
        id: 'conv-consent',
        q: 'What does “No texting consent recorded” mean?',
        keywords: 'agreed to texts permission opt in law',
        a: [
          'The rules for business texting say you can only text people who agreed to get texts from you. Genisys OS only texts contacts marked **Agreed to texts**.',
          'If the customer did agree (for example, they asked you to text them), open their contact card and switch on **Agreed to texts**. Then **Send** works.',
          { warn: 'Only switch it on if they really said yes. Texting people who didn’t agree breaks the texting rules and can get your number blocked.' },
        ],
      },
      {
        id: 'conv-call',
        q: 'How do I call a customer?',
        a: ['Tap **Call** at the top of their conversation. It opens your phone’s dialer and calls from the phone you’re holding, so the customer sees that phone’s number, not your business number. On a computer it opens your computer’s calling app, if you have one.'],
      },
      {
        id: 'conv-note',
        q: 'How do I leave a note for my team?',
        keywords: 'internal note private',
        a: ['Pick **Internal note** under the messages, type it and press **Save note**. Notes stay inside Genisys OS; the customer never sees them.'],
      },
      {
        id: 'conv-email',
        q: 'Can I email a customer?',
        a: ['Yes, once email is set up for your business: an **Email** tab appears next to **SMS**. Add a **Subject**, write your email and press **Send** (Enter doesn’t send emails). No **Email** tab means email isn’t set up yet; ask Genisys.'],
      },
      {
        id: 'conv-contact-card',
        q: 'What’s on the contact card?',
        keywords: 'contact details edit tags automations dnd',
        a: [
          'On a big screen the contact card sits to the right of the conversation. On a phone or smaller screen, tap the info button at the top of the conversation.',
          {
            bullets: [
              '**Edit details**: fix their name, phone or email, then **Save**.',
              '**Agreed to texts**: switch on only if they agreed to get texts from you.',
              '**No texts**: on when they texted STOP (or someone switched it on). No text goes to them while it’s on.',
              '**No email** (once email is set up): on when they unsubscribed or emails to them bounce.',
              '**Tags**: short labels, like a job type. Type one in **Add a tag** and press **Add**; the × removes it.',
              '**Opportunities**: their jobs, and the stage each one is in.',
              '**Automations**: automatic follow-ups this person is in. The × next to one stops it for them.',
            ],
          },
          { warn: 'Some tags start an automatic text campaign. If you’re not sure what a tag does, ask Genisys before adding it.' },
        ],
      },
      {
        id: 'conv-stop',
        q: 'A customer texted STOP. What now?',
        keywords: 'opt out unsubscribe dnd start',
        a: ['They’ve asked for no more texts, so Genisys OS stops texting them: their card shows **No texts** and the contacts list shows a **DND** tag. If they text START, texts can go to them again. Don’t switch **No texts** off yourself unless they clearly asked to hear from you again.'],
      },
    ],
  },
  {
    id: 'calendars',
    video: video('manual-appointment', 'Book an appointment yourself', '0:36'),
    title: 'Calendars',
    icon: CalendarDays,
    path: 'calendars',
    blurb: 'Set up your calendar, book customers in, block off time, and mark how each appointment went.',
    entries: [
      {
        id: 'cal-setup',
        q: 'How do I set up my calendar?',
        keywords: 'start create make days hours working estimate length no calendar yet first time',
        a: [
          'It takes about a minute, and you only do it once:',
          {
            steps: [
              'Open **Calendars** and press **Set up my calendar**.',
              'Tap the days you work. A check mark means you work that day. **Off** means you don’t.',
              'Set your hours, **From** and **Until**. If Saturday is shorter, press **Different hours on some days**.',
              'Pick how long an estimate usually takes.',
              'Press **Set up my calendar**.',
            ],
          },
          'That’s it. Now you can book customers in and block off time. It’s your calendar: customers can’t see it or book themselves into it.',
        ],
      },
      {
        id: 'cal-hours',
        q: 'How do I change my days or hours?',
        keywords: 'edit schedule working hours saturday weekend',
        a: [
          'In **Calendar View**, press **Change hours** next to **Your hours**, change what you need, and press **Save hours**. Appointments you already booked stay where they are.',
          { tip: 'Away for a day or a week? Don’t change your hours. Use **Block time** instead.' },
        ],
      },
      {
        id: 'cal-views',
        q: 'How do I read the calendar?',
        keywords: 'day week month view list',
        a: [
          {
            bullets: [
              '**Calendar View** shows your appointments by **Day**, **Week** or **Month**. Use **Today** and the arrows to move around.',
              '**Appointment List View** lists them: **Upcoming** (the next 6 months) or **Past** (the last year). Click one to open it.',
              'With more than one calendar or team member, the **All calendars** and **All users** filters narrow it down.',
              'Grey striped blocks are time that’s blocked off. Faint bands marked **Busy** are times from a team member’s Google Calendar.',
              'Cancelled appointments are faded and crossed out.',
              'In **Month** view, click a day to see it in full.',
            ],
          },
        ],
      },
      {
        id: 'cal-book',
        q: 'How do I book an appointment?',
        keywords: 'new appointment schedule',
        a: [
          {
            steps: [
              'In **Calendar View**, press **New appointment** (or click an empty time in Day or Week view).',
              'Pick the **Calendar**, and a **Team member** if you have more than one.',
              'Under **Contact**, search for the customer by name, phone or email, or press **+ New contact** to add them.',
              'Set the **Date**, **Starts** time and **Length** (up to 8 hours). **Title**, **Location** and **Notes** are optional.',
              'Choose whether to text them (see **Does my customer get a reminder?**).',
              'Press **Book appointment**.',
            ],
          },
          {
            bullets: [
              '**Unconfirmed**: tick it if the time isn’t settled yet.',
              '**Book anyway**: books outside your hours or on top of another booking. Without it, Genisys OS won’t let you double-book.',
            ],
          },
        ],
      },
      {
        id: 'cal-texts',
        q: 'Does my customer get a reminder?',
        keywords: 'confirmation text sms reminder agreed consent',
        a: [
          'Yes, if you tick the text box when you book them. They get two texts from your business number:',
          { bullets: ['A confirmation right away, with the day and time.', 'A reminder the day before. If the appointment is less than a day away, they only get the confirmation.'] },
          'If they haven’t agreed to texts yet, the box says **They said texts are OK**. Only tick it if they told you so. If they already agreed, it’s ticked for you.',
          'When they reply, it lands in **Conversations**. No box? The form tells you why, for example your number is still waiting on texting approval. Call them to confirm instead.',
          'If you move or cancel an appointment, you choose whether we text them about it. See **How do I move an appointment to another time?** and **How do I cancel an appointment?**',
          { warn: 'If a customer replies with just the word CANCEL or STOP, the phone company counts that as turning texts off, and we can’t text them anymore. Call them to sort out the appointment.' },
        ],
      },
      {
        id: 'cal-block',
        q: 'How do I block off time?',
        keywords: 'busy unavailable time off vacation',
        a: [
          { steps: ['Press **Block time**.', 'Pick the **Calendar** (or **No calendar (just the team member)**) and who it’s for.', 'Set the **Date**, **From** and **Until**, and a **Title** if you like.', 'Press **Block it off**.'] },
          'Blocked time counts as busy, so nobody can book you then. To remove it, click the block and press **Delete**.',
        ],
      },
      {
        id: 'cal-status',
        q: 'How do I mark how an appointment went?',
        keywords: 'showed no-show confirmed status',
        a: ['Click the appointment. At the top, press **Confirmed**, **Showed** or **No-show**. It saves right away. Marking these can start follow-ups Genisys set up for your business.'],
      },
      {
        id: 'cal-move',
        q: 'How do I move an appointment to another time?',
        keywords: 'reschedule change time',
        a: [
          { steps: ['Click the appointment.', 'Change the **Date**, **Starts** or **Length**.', 'Press **Save**.'] },
          'If the new time isn’t free, tick **Move it anyway** to move it there regardless.',
          'To tell the customer, tick **Text them the new time** before you press **Save**. Leave it empty and we don’t text them, so let them know yourself.',
          'If they were getting a reminder, it goes out the day before the new time. Moved to less than a day away? No reminder goes out.',
        ],
      },
      {
        id: 'cal-cancel',
        q: 'How do I cancel an appointment?',
        keywords: 'cancel delete remove',
        a: [
          'Click the appointment, press **Cancel**, then **Cancel appointment** to confirm. Its reminders stop. Appointments are cancelled rather than deleted, so you keep the record.',
          'To tell the customer, tick **Text them that it’s cancelled** before you confirm. Leave it empty and we don’t text them, so let them know yourself.',
          'For a repeating appointment, **Cancel the rest of the series** cancels this one and every one after it.',
        ],
      },
      {
        id: 'cal-link',
        q: 'Can my customer book, move or cancel on their own?',
        keywords: 'online booking website reschedule link',
        a: ['No. You stay in charge of your calendar. They call you or reply to the text, and you book, move or cancel it for them.'],
      },
    ],
  },
  {
    id: 'contacts',
    video: video('contacts-pipeline', 'Contacts and your jobs board', '0:38'),
    title: 'Contacts & tasks',
    icon: Contact,
    path: 'contacts',
    pathLabel: 'Contacts',
    blurb: 'Everyone who has filled out your form, chatted, called or texted, plus anyone you add. Your to-do list lives here too.',
    entries: [
      {
        id: 'contacts-find',
        q: 'How do I find a customer?',
        keywords: 'search list tag source',
        a: [
          'Go to **Contacts** (the **All contacts** tab). Search by name, phone or email, or pick a tag under **All tags**. The newest are at the top, 50 to a page. Click anyone to open their conversation and contact card.',
          '**Source** shows how they found you: **Website form**, **Chat widget**, **Phone call**, **Text message** or **Added by hand**. A **DND** tag means they asked for no texts.',
        ],
      },
      {
        id: 'contacts-add',
        q: 'How do I add a customer by hand?',
        keywords: 'new contact create',
        a: [
          {
            steps: [
              'Press **Add contact**.',
              'Fill in their name and a **Phone** or **Email** (you need at least one of the two).',
              'Switch on **They agreed to receive texts** only if they said yes.',
              'Press **Add contact**. Their conversation opens, ready for you to text them.',
            ],
          },
          'If someone with that phone or email is already in your contacts, Genisys OS uses that contact instead of making a copy. Adding a contact can start the automations Genisys set up for new contacts.',
        ],
      },
      {
        id: 'contacts-edit',
        q: 'How do I change a customer’s name, phone or email?',
        a: ['Open their conversation, then press **Edit details** on their contact card. Change what you need and press **Save**.'],
      },
      {
        id: 'contacts-delete',
        q: 'Can I delete a contact?',
        a: ['Not from your login; ask Genisys if a contact should go. To stop texting someone, switch on **No texts** on their contact card instead.'],
      },
      {
        id: 'tasks',
        q: 'How do I use Tasks?',
        keywords: 'to-do todo reminder due',
        a: [
          '**Contacts** → **Tasks** is your team’s to-do list.',
          {
            bullets: [
              'Press **Add task**, give it a **Title**, add **Details** and a **Due** date and time if you like, then press **Add**. Tasks you add are assigned to you.',
              'Tick the box to mark a task done. Untick it to reopen it.',
              'Switch between **Pending**, **Completed** and **All**.',
              'An overdue task shows a red mark by its due date.',
            ],
          },
          'Your pending tasks also show on the **Dashboard**.',
        ],
      },
    ],
  },
  {
    id: 'opportunities',
    video: video('contacts-pipeline', 'Contacts and your jobs board', '0:38'),
    title: 'Opportunities (your jobs)',
    icon: Network,
    path: 'opportunities',
    pathLabel: 'Opportunities',
    blurb: 'Your jobs as cards, moving across stages from first contact to finished. Moving a job to Job Completed asks the customer for a review.',
    entries: [
      {
        id: 'opp-what',
        q: 'What is an opportunity?',
        keywords: 'pipeline board stages deal job',
        a: [
          'An opportunity is one job (or possible job) for one customer. Each column is a stage, such as **Missed Call Lead**, **New Lead**, **Quote Given**, **Job Booked** and **Job Completed**. New leads land on the board by themselves; you move each job along as it happens.',
          'Each column shows how many jobs are in it and what they’re worth. Use **Open**, **Won**, **Lost** and **All** to choose which jobs you see.',
        ],
      },
      {
        id: 'opp-move',
        q: 'How do I move a job to the next stage?',
        keywords: 'drag stage',
        a: [
          {
            bullets: [
              '**On a computer:** drag the card into the next column.',
              '**On a phone:** swipe across to the stage and press and hold a card to drag it. Or tap the card, pick its **Stage**, and press **Save**.',
            ],
          },
        ],
      },
      {
        id: 'opp-add',
        q: 'How do I add a job?',
        keywords: 'new opportunity create',
        a: [
          {
            steps: [
              'Press **Add opportunity** (or the **+** at the top of a column to add it straight into that stage).',
              'Fill in the customer’s name and a **Phone** or **Email**. If they’re already a contact, they’re matched by that phone or email.',
              'Optional: an **Opportunity name** (left blank, it uses their name) and a **Value ($)**.',
              'Pick the **Stage** and press **Add**.',
            ],
          },
        ],
      },
      {
        id: 'opp-edit',
        q: 'How do I set the price, or mark a job won or lost?',
        keywords: 'value price won lost status',
        a: [
          'Click the card to open **Edit opportunity**. Set the **Value ($)** in whole dollars, change **Status** to **Won** or **Lost**, or pick a different **Stage**, then press **Save**.',
          'Won and lost jobs leave the **Open** view; pick **All**, **Won** or **Lost** to see them. You can’t delete a job from your login. Mark it **Lost** instead.',
        ],
      },
      {
        id: 'opp-review',
        q: 'What happens when I move a job to Job Completed?',
        keywords: 'review request google reviews',
        a: [
          'Genisys OS asks that customer for a review. About 20 minutes after you move the job, they get a text (and an email, if we have their address) asking how it went, with a link to leave a review. If they don’t click it, a reminder follows a day later and another a week after that.',
          { tip: 'Moved it by mistake? Move the job back out of **Job Completed** within 20 minutes and nothing is sent.' },
          'The text only goes out once your number is approved for texting. You can also do this without opening the app: text **DONE** and the customer’s cell to your business number (see **Run it by text**).',
        ],
      },
    ],
  },
  {
    id: 'business-number',
    title: 'Your business number',
    icon: Phone,
    blurb: 'The phone number Genisys set up for your business: on your website, ringing your phone, and texting your leads.',
    entries: [
      {
        id: 'number-calls',
        q: 'What happens when a customer calls my business number?',
        keywords: 'call forward ring press any key whisper',
        a: [
          'The call rings through to your phone for about 25 seconds. When you pick up, you hear **“Call from your business line. Press any key to connect.”** Press any key and you’re talking to the customer.',
          'Pressing a key is how Genisys OS knows a person answered, not your voicemail. If your voicemail picks up, the call still counts as missed, so the customer still gets a text back.',
          'Every call shows up in that customer’s conversation, and new callers are added to your contacts.',
        ],
      },
      {
        id: 'number-missed',
        q: 'What happens when I miss a call?',
        keywords: 'missed call text back voicemail',
        a: [
          {
            bullets: [
              'The caller hears “Sorry we missed your call. We will text you right back.”',
              'Within about a minute you get a text and an email, day or night: “You just missed a call from…” with their number.',
              'They get a text from your business number saying you’ll get back to them, with a link to your website for a free quote. If they don’t reply, a short follow-up goes 2 minutes later.',
              'The call shows as missed in Conversations, and the caller lands on your Opportunities board as a **Missed Call Lead**.',
            ],
          },
          'Late at night, the text back to the caller waits until the morning so nobody gets woken up. Your own alert still comes right away. There’s no voicemail box on the business number: the text back is how missed callers are looked after.',
        ],
      },
      {
        id: 'number-texts',
        q: 'What happens when a lead texts my business number?',
        keywords: 'forward text alert reply',
        a: [
          'The text lands in their conversation in Genisys OS, and a copy is forwarded to your cell phone saying who wrote and what they said.',
          { bullets: ['**Once your number is approved for texting**, the copy comes from your business number. Just reply to it, and your answer goes to the lead from your business number.', '**Before then**, the copy comes from the Genisys number and ends with the lead’s number. Call or text them back from your own phone.'] },
        ],
      },
      {
        id: 'number-lead-alerts',
        q: 'How do I hear about new website leads?',
        keywords: 'form chat alert new lead',
        a: ['When someone fills out the form or chat on your website, you get a text (“New lead from website!”) and an email with their name, phone, email and what they need. The customer gets a text telling them you got their request and will be in touch soon. They also show up in **Conversations** and on your **Opportunities** board.'],
      },
      {
        id: 'texting-approval',
        q: 'What is texting approval, and why are my texts waiting on it?',
        keywords: 'toll-free verification pending approved carrier',
        a: [
          'Before a business number may text customers, the phone carriers have to approve it. Genisys files this for you, and it usually takes a few business days.',
          'While it’s pending:',
          {
            bullets: [
              'Calls work as normal.',
              'Your lead alerts still reach you, from the Genisys number.',
              'Texts to your leads and customers can’t go out from your business number. That includes the missed-call text back, website lead replies and review requests, and **Send** in Conversations stays greyed out.',
            ],
          },
          'Texts that couldn’t go out while approval was pending show as **Failed** and aren’t sent later, so call or text anyone important from your own phone in the meantime. Once it’s approved, everything works by itself.',
        ],
      },
      {
        id: 'number-change',
        q: 'How do I change where calls ring or texts are forwarded?',
        keywords: 'forwarding settings change phone',
        a: ['Ask Genisys. Where calls ring, where texts get forwarded, and your number itself are set up by the Genisys team.'],
      },
    ],
  },
  {
    id: 'text-commands',
    title: 'Run it by text',
    icon: MessageSquareText,
    blurb: 'Text your own business number from your cell to put job photos on your website, ask for reviews, and answer leads. No app needed.',
    entries: [
      {
        id: 'cmd-who',
        q: 'Who can use these?',
        a: ['Texts from your own phone, the one your calls ring to or your alerts go to, count as commands. Text them to your business number. Any of these words on their own: **HELP**, **?** or **menu** sends you this list by text.'],
      },
      {
        id: 'cmd-photo',
        q: 'Put a job photo on my website',
        keywords: 'photo picture gallery recent work website',
        a: [
          'Text a photo of your work to your business number. It goes into the **Recent Work** section of your website right away, and you get a reply with the link.',
          { text: '[photo] New deck in Springfield', label: 'For example' },
          {
            bullets: [
              'Any words you send with the photo become its caption.',
              'Up to 6 photos per text (JPEG, PNG, GIF or WebP).',
              'Location and other hidden details are taken out of the photo first.',
              'To take a photo down, ask Genisys.',
            ],
          },
        ],
      },
      {
        id: 'cmd-done',
        q: 'Ask a customer for a review',
        keywords: 'done review request finished completed',
        a: [
          'When a job is finished, text **DONE**, the customer’s cell number and their name:',
          { text: 'DONE 555-123-4567 Jane', label: 'For example' },
          'About 20 minutes later the customer gets your review request, then a reminder or two if they don’t click. You get a reply confirming it.',
          'Changed your mind? Text **UNDO** within 20 minutes and nothing is sent.',
          { tip: 'Keep it short: DONE, one phone number and a name. A longer message is treated as a reply to a lead instead.' },
        ],
      },
      {
        id: 'cmd-reply',
        q: 'Answer a lead by text',
        keywords: 'reply relay lead',
        a: [
          'Reply to a lead alert, and your text goes to that lead from your business number. Anything you text (that isn’t a command) goes to the lead you were last alerted about in the past 48 hours.',
          'To pick a different lead, put their number first:',
          { text: '555-123-4567: On my way, see you at 3', label: 'For example' },
          'You get **Sent to …** back once it’s gone. This needs your number to be approved for texting; before then, text the lead from your own phone.',
        ],
      },
    ],
  },
  {
    id: 'genisys',
    title: 'What Genisys does for you',
    icon: Sparkles,
    blurb: 'The parts that run on their own, and what to ask the Genisys team to change.',
    entries: [
      {
        id: 'genisys-auto',
        q: 'What runs automatically?',
        keywords: 'automations workflows automatic',
        a: [
          {
            bullets: [
              '**Missed-call text back:** missed callers get a text from your business number, and you get an alert.',
              '**Website leads:** people who fill out your website form or chat get a text back, and you get their details by text and email.',
              '**Review requests:** customers whose job moves to **Job Completed** are asked for a review.',
              '**Your board:** new leads land on your **Opportunities** board by themselves.',
            ],
          },
          'You can see which automations a customer is in on their contact card, under **Automations**.',
        ],
      },
      {
        id: 'genisys-google',
        q: 'Can Genisys keep my Google profile up to date?',
        keywords: 'google business profile maps listing connect disconnect photos post website button',
        a: [
          'Yes, once we open it for your business. A card, **Connect your Google profile**, then shows at the top of your **Dashboard**.',
          { steps: ['Press **Connect Google**.', 'Read what we’ll keep up to date and press **Agree and sign in with Google**.', 'Use the Google account that manages your listing, and leave the Business Profile box ticked.'] },
          'We set your website button, add the services and towns you gave us, add the job photos you send, and post one update a week. We email you whenever we change something. We never answer reviews or change your name, address, phone or hours.',
          'To stop it, press **Manage** on the Dashboard, then **Disconnect**.',
        ],
      },
      {
        id: 'genisys-support',
        q: 'How do I ask Genisys a question or for a change?',
        keywords: 'support ticket help contact question request problem reply',
        a: [
          {
            steps: [
              'Open **Support** in the menu (on a phone, tap the menu button at the top left first) and press **New ticket**.',
              'Pick what it’s about: **CRM / OS Question**, **Site Update / Requests** or **Other**.',
              'Type your message, add photos if they help, and press **Send to Genisys**.',
            ],
          },
          'We answer on the ticket, and email and text you when we do. Write back on the same ticket; a reply to the email or the text doesn’t reach it.',
          {
            bullets: [
              '**Sent:** we have it.',
              '**Working on it:** someone is on it.',
              '**Need your reply:** we asked you something.',
              '**Done:** finished. Write back and it opens again.',
            ],
          },
        ],
      },
      {
        id: 'genisys-ask',
        q: 'What should I ask Genisys to change?',
        keywords: 'settings website change support',
        a: [
          'Your login covers the day-to-day screens. For anything else, send the Genisys team a ticket from **Support** in the menu:',
          {
            bullets: [
              'Your website: text, photos, services or your logo.',
              'Where calls ring and where texts get forwarded.',
              'What the automatic texts say, or when they go out.',
              'A login for someone else on your team.',
              'Sending email from your own business address.',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'troubleshooting',
    title: 'Fixing common problems',
    icon: LifeBuoy,
    blurb: 'Quick answers when something doesn’t look right.',
    entries: [
      {
        id: 'fix-notifications',
        q: 'I’m not getting notifications',
        keywords: 'notifications not working blocked',
        a: [
          {
            bullets: [
              'Check the **Notifications** switch at the bottom of the menu is on, on this device.',
              'On an iPhone, open Genisys OS from its home screen icon, not from Safari. If the menu says **Add Genisys OS to your Home Screen to turn these on**, do that first (see **On your phone**).',
              'If it says **Blocked for this site in the browser’s settings**, your phone was told not to allow them. Allow notifications for Genisys OS in your phone’s settings (iPhone: **Settings → Notifications → Genisys OS**; Android: in Chrome, **Settings → Site settings → Notifications**), then switch it on again.',
              'Signing out turns notifications off on that device. Switch them on again after you sign back in.',
              'Check your phone isn’t on Do Not Disturb or a Focus mode.',
            ],
          },
        ],
      },
      {
        id: 'fix-text-not-received',
        q: 'A customer says they didn’t get my text',
        keywords: 'failed delivered not received',
        a: [
          {
            bullets: [
              'Open their conversation and look under your text. **Delivered** means it reached their phone. Red **Failed** means it didn’t, and the reason is shown.',
              'If their card shows **No texts** (or **DND** in the list), they texted STOP at some point. They need to text START first.',
              'If your number is still waiting for texting approval, texts can’t go out yet. Call them instead.',
            ],
          },
        ],
      },
      {
        id: 'fix-cant-see',
        q: 'I can’t find Settings, or a screen someone mentioned',
        a: ['Your login shows the day-to-day screens: **Dashboard**, **Conversations**, **Calendars**, **Contacts** and **Opportunities**. Setup, like your number, website and automations, is handled by Genisys. Your calendar’s days and hours are yours to set, in **Calendars**. Ask us for any change.'],
      },
      {
        id: 'fix-stale',
        q: 'Something looks out of date or won’t load',
        keywords: 'refresh reload stuck loading',
        a: ['Lists refresh on their own every few seconds. If something still looks wrong, reload the page (or close and reopen the app on your phone). If it keeps happening, sign out and back in, then let us know.'],
      },
    ],
  },
]

/** Everything an entry says, for the search box. */
export function helpEntryText(e: HelpEntry): string {
  const blocks = e.a.map((b) => (typeof b === 'string' ? b : 'steps' in b ? b.steps.join(' ') : 'bullets' in b ? b.bullets.join(' ') : 'tip' in b ? b.tip : 'warn' in b ? b.warn : `${b.label ?? ''} ${b.text}`))
  return [e.q, e.keywords ?? '', ...blocks].join(' ').replace(/\*\*/g, '')
}
