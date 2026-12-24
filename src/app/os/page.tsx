import type { Metadata, Viewport } from 'next'
import { ArrowRight, Flame } from 'lucide-react'
import '@/app/genisys-os/os.css'
import { HeroStage } from './hero-stage'
import { Scenarios } from './scenarios'
import s from './os-page.module.css'

/**
 * /os — the public page that shows what Genisys OS is, at leadgenisys.com/os. That site is another Render
 * service, which passes /os (and the /_next files it needs) through to here, so the page lives beside the product, wears the
 * product's own look (genisys-os/os.css) and shows its real screens.
 *
 * What it says must stay true: the automatic texts are quoted from src/lib/hl/client-kit.ts and
 * owner-text-plan.ts, the rest is what the client help guide says (components/genisys-os/help-guide.ts).
 * The screens are the real app filled in for a made-up roofer (videos/capture/seed.mjs), never a client.
 * No prices, reviews or results of ours: only what the product does.
 */

// Per request, so nothing in front of it keeps an old copy that asks for script files a deploy has replaced.
export const dynamic = 'force-dynamic'

const SITE = 'https://www.leadgenisys.com'
const TITLE = 'Genisys OS: miss the call, keep the job'
const DESCRIPTION = 'The back office Lead Genisys runs for your contracting business. It texts back the calls you miss, sends every lead to your phone, and keeps your jobs, calendar and customers in one place.'

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/os' },
  openGraph: { type: 'website', url: '/os', siteName: 'Lead Genisys', title: TITLE, description: DESCRIPTION, images: [{ url: '/os/share.png', width: 1200, height: 630, alt: 'Genisys OS' }] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/os/share.png'] },
}
export const viewport: Viewport = { themeColor: '#060606' }

const BY_TEXT: { send: string; photo?: boolean; does: string; detail: string }[] = [
  { send: 'New deck in Springfield', photo: true, does: 'It’s on your website.', detail: 'The photo goes straight into Recent Work, with your words as the caption. Location and other hidden details come off first.' },
  { send: 'DONE 413-555-0178 Robert', does: 'Robert gets asked for a review.', detail: 'About 20 minutes later, from your business number. Text UNDO before then and nothing goes out.' },
  { send: 'On my way, see you at 3', does: 'Your last lead gets it.', detail: 'It goes from your business number to whoever you were last alerted about. Put a number first to pick someone else.' },
]

const WE_DO = ['Set up your business number and file it for texting approval', 'Connect your website’s form and chat', 'Write the automatic texts and switch them on', 'Put up your booking calendar', 'Change any of it when you ask']
const YOU_DO = ['Answer the leads', 'Move each job along the board', 'Send a photo when the work looks good']

const QUESTIONS: { q: string; a: string }[] = [
  { q: 'Do customers see my cell number?', a: 'Not when you text. Everything goes out from your business number, even when you answer from your own phone’s texts. If you press Call in the app, it calls from the phone you’re holding, so they see that number.' },
  { q: 'What if I miss a call in the middle of the night?', a: 'You hear about it right away. The text to the caller waits until 9 in the morning, so nobody gets woken up.' },
  { q: 'When does it start texting?', a: 'Calls ring through right away. Phone carriers have to approve a business number before it can text customers. We file that for you, and it usually takes a few business days.' },
  { q: 'Is there an app to download?', a: 'Not from an app store. Sign in on your phone, add it to your home screen, and it opens full screen from its own icon. It works in the browser on any computer too.' },
  { q: 'Can my crew use it?', a: 'Yes. Everyone gets their own login to your business. Tell us who, and we’ll send the invite.' },
]

export default function OsPage() {
  // Where the app itself lives. An absolute address: on leadgenisys.com, "/login" would be that site's.
  const signIn = `${(process.env.AUTH_URL || 'https://genisys-hub.onrender.com').replace(/\/+$/, '')}/login`

  return (
    // h-auto!: on phones Genisys OS's own shell is held to the screen's height (globals.css); this page scrolls.
    <div className={`gos-app h-auto! min-h-dvh text-foreground ${s.page}`}>
      <a href="#main" className={s.skip}>
        Skip to the page
      </a>
      <header className={s.nav}>
        <div className={s.navIn}>
          <a href="#top" className={s.mark} aria-label="Genisys OS, top of the page">
            <Flame className={s.flame} strokeWidth={1.5} aria-hidden />
            <span className="gos-title">Genisys OS</span>
          </a>
          <nav className={s.links} aria-label="On this page">
            <a href="#does">What it does</a>
            <a href="#phone">On your phone</a>
            <a href="#questions">Questions</a>
          </nav>
          <a href={signIn} className={s.signIn}>
            <span>Sign in</span>
          </a>
        </div>
      </header>

      <main id="main">
        <section className={s.hero} id="top">
          <div className={s.heroCopy}>
            <h1 className={`gos-title ${s.h1}`}>
              <span>Miss the call.</span> <span>Keep the job.</span>
            </h1>
            <p className={s.lede}>Genisys OS is the back office we run for your business. It texts back the calls you miss, sends every lead to your phone, and keeps your jobs, calendar and customers in one place.</p>
            <div className={s.actions}>
              <a href={SITE} className={`gos-btn gos-btn-primary ${s.cta}`}>
                Get it for your business
                <ArrowRight aria-hidden />
              </a>
              <a href="#does" className={s.quiet}>
                See what it does
              </a>
            </div>
          </div>
          <HeroStage />
        </section>

        <section className={s.section} id="does">
          <div className={s.head}>
            <h2 className={`gos-title ${s.h2}`}>It texts back while you work</h2>
            <p className={s.sub}>Three things happen on their own. These are the actual texts it sends.</p>
          </div>
          <Scenarios />
        </section>

        <section className={s.section}>
          <div className={s.head}>
            <h2 className={`gos-title ${s.h2}`}>Or just text it</h2>
            <p className={s.sub}>Text your own business number from your cell. No app to open.</p>
          </div>
          <ul className={s.texts}>
            {BY_TEXT.map((t) => (
              <li key={t.send}>
                <div className={s.sendCol}>
                  <p className={s.sent}>
                    {t.photo && <JobPhoto />}
                    <span>{t.send}</span>
                  </p>
                </div>
                <div>
                  <p className={s.does}>{t.does}</p>
                  <p className={s.detail}>{t.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className={`${s.section} ${s.phoneSection}`} id="phone">
          <div className={s.phoneCopy}>
            <h2 className={`gos-title ${s.h2}`}>It rides in your pocket</h2>
            <p className={s.sub}>Add Genisys OS to your home screen and it opens like any other app. Turn on notifications and your phone buzzes when a lead texts, fills out your form, or calls and you miss it.</p>
            <p className={s.sub}>Tap the buzz and you’re in the conversation, ready to answer.</p>
          </div>
          <div className={s.phones}>
            {/* eslint-disable-next-line @next/next/no-img-element -- served as is, through leadgenisys.com */}
            <img src="/os/phone-dashboard.webp" width={780} height={1688} loading="lazy" alt="The Genisys OS dashboard on a phone: new leads, calls answered, missed calls texted back" />
            {/* eslint-disable-next-line @next/next/no-img-element -- served as is, through leadgenisys.com */}
            <img src="/os/phone-thread.webp" width={780} height={1688} loading="lazy" alt="A missed call on a phone, the automatic text that went back, and the customer’s reply" />
          </div>
        </section>

        <section className={s.section}>
          <div className={s.head}>
            <h2 className={`gos-title ${s.h2}`}>We set it up. You use it.</h2>
          </div>
          <div className={s.split}>
            <div>
              <h3>What we do</h3>
              <ul>
                {WE_DO.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3>What you do</h3>
              <ul>
                {YOU_DO.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className={`${s.section} ${s.asks}`} id="questions">
          <h2 className={`gos-title ${s.h2}`}>Questions</h2>
          <div>
            {QUESTIONS.map((x) => (
              <details key={x.q}>
                <summary>
                  {x.q}
                  <i aria-hidden />
                </summary>
                <p>{x.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className={s.close}>
          <h2 className={`gos-title ${s.closeTitle}`}>Genisys OS</h2>
          <p className={s.sub}>It comes with the website, the business number and the follow-up we build for you.</p>
          <div className={s.actions}>
            <a href={SITE} className={`gos-btn gos-btn-primary ${s.cta}`}>
              Get it for your business
              <ArrowRight aria-hidden />
            </a>
            <a href={signIn} className={s.quiet}>
              Already a client? Sign in
            </a>
          </div>
        </section>
      </main>

      <footer className={s.foot}>
        <p>© {new Date().getFullYear()} Lead Genisys</p>
        <nav aria-label="Lead Genisys">
          <a href={SITE}>leadgenisys.com</a>
          <a href={`${SITE}/privacy-policy`}>Privacy</a>
          <a href={`${SITE}/terms`}>Terms</a>
        </nav>
      </footer>
    </div>
  )
}

/** The job photo in the first text, drawn: a deck off the back of a house at dusk. */
function JobPhoto() {
  return (
    <svg className={s.photo} viewBox="0 0 220 132" role="img" aria-label="A photo of a finished deck">
      <defs>
        <linearGradient id="osSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3b3b3b" />
          <stop offset="1" stopColor="#a8a8a8" />
        </linearGradient>
        <linearGradient id="osDeck" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8d8d8d" />
          <stop offset="1" stopColor="#4a4a4a" />
        </linearGradient>
      </defs>
      <rect width="220" height="132" fill="url(#osSky)" />
      <path d="M0 74 30 58 62 70 100 52 142 68 184 54 220 66V96H0Z" fill="#2c2c2c" />
      <path d="M96 22 150 0H220V88H96Z" fill="#dcdcdc" />
      <path d="M88 27 148 0H168L92 34Z" fill="#1d1d1d" />
      <path d="M96 40H220M96 50H220M96 60H220M96 70H220M96 80H220" stroke="#c2c2c2" />
      <rect x="126" y="36" width="42" height="52" fill="#1b1b1b" />
      <path d="M129 39H146V88H129ZM149 39H165V88H149Z" fill="#f3f3f3" opacity=".8" />
      <rect x="184" y="40" width="24" height="24" fill="#f3f3f3" opacity=".7" stroke="#1b1b1b" strokeWidth="2" />
      <path d="M40 88H220V132H0Z" fill="url(#osDeck)" />
      <path d="M62 88 34 132M86 88 70 132M110 88 106 132M134 88 142 132M158 88 178 132M182 88 214 132" stroke="#2f2f2f" strokeWidth="1.4" />
      <path d="M8 98 40 62H96" stroke="#f0f0f0" strokeWidth="3" fill="none" />
      <path d="M12 96V128M20 86V119M28 77V110M36 68V101M46 63V90M56 63V89M66 63V89M76 63V89M86 63V89" stroke="#ececec" strokeWidth="1.8" />
    </svg>
  )
}
