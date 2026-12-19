// The phone screens in the Google Business Profile walkthrough. Google's real screens aren't ours to record, so
// these are plain, high-contrast stand-ins: Google's own words and the order things come in, without its logos.
// The Genisys screens follow /gbp-setup/<token> (src/app/gbp-setup/[token]/setup-view.tsx).
// Everything is laid out in the phone's CSS pixels (390 × 844, status bar included); the boxes exported here are
// where the walkthrough taps, highlights and zooms.
import React from 'react'
import { AbsoluteFill } from 'remotion'
import { StatusBar } from '../../kit/walkthrough'
import { C, FONT, MONO } from '../../kit/theme'

const G = C.g
/** The Hub's dark palette, as the setup page shows it. */
const N = { bg: '#0b0c0f', card: '#131519', line: '#262a31', text: '#f2f3f5', soft: '#9aa0aa', green: '#059669', greenSoft: 'rgba(16,185,129,0.14)' }

export type Box = { x: number; y: number; w: number; h: number }
export const mid = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })

const abs = (b: Box): React.CSSProperties => ({ position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h })
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** How much of `text` is typed by `t`, typing from `from` at `cps` characters a second. */
export const typed = (text: string, t: number, from: number, cps = 22) => text.slice(0, Math.max(0, Math.floor((t - from) * cps)))

// ---------------------------------------------------------------------------------------------------------------
// The Genisys setup page
// ---------------------------------------------------------------------------------------------------------------

export const GN = {
  claimCard: { x: 16, y: 224, w: 358, h: 136 },
  newCard: { x: 16, y: 374, w: 358, h: 150 },
  newButton: { x: 32, y: 464, w: 326, h: 44 },
  row: (i: number): Box => ({ x: 16, y: 224 + i * 106, w: 358, h: 94 }),
  copy: (i: number): Box => ({ x: 266, y: 224 + i * 106 + 24, w: 94, h: 46 }),
  email: { x: 16, y: 318, w: 358, h: 112 },
  emailCopy: { x: 32, y: 370, w: 326, h: 48 },
  link: { x: 16, y: 262, w: 358, h: 56 },
  done: { x: 16, y: 332, w: 358, h: 56 },
  next: { x: 138, y: 770, w: 236, h: 54 },
}

const STEP_TITLES = ['Find your business on Google', 'Copy in your answers', 'Add Genisys as a manager', 'Verify with Google', 'Send us your profile link']

const ROWS = [
  { label: 'Business name', value: 'Summit Ridge Roofing' },
  { label: 'Business category', value: 'Roofing contractor' },
  { label: 'Where you work', value: 'Springfield, MA · Chicopee, MA · Holyoke, MA' },
  { label: 'Phone', value: '(617) 555-0142', mono: true },
  { label: 'Website', value: 'summitridge.example.com', mono: true },
]

const CopyButton: React.FC<{ box: Box; copied?: boolean }> = ({ box, copied }) => (
  <div
    style={{
      ...abs(box),
      borderRadius: 12,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      fontSize: 15.5,
      fontWeight: 650,
      background: copied ? N.green : '#1d2027',
      border: `1px solid ${copied ? N.green : '#343944'}`,
      color: '#fff',
    }}
  >
    {copied ? '✓ Copied' : '⧉ Copy'}
  </div>
)

export const GenisysPage: React.FC<{ step: 1 | 2 | 3 | 5; copied?: number | 'email'; link?: string; done?: boolean }> = ({ step, copied, link = '', done }) => (
  <AbsoluteFill style={{ background: N.bg, color: N.text, fontFamily: FONT }}>
    <StatusBar dark />
    <div style={{ position: 'absolute', left: 20, top: 58, fontFamily: MONO, fontSize: 10.5, letterSpacing: 2.4, color: N.soft }}>GENISYS</div>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 76, fontSize: 23, fontWeight: 650, lineHeight: 1.15, letterSpacing: -0.4 }}>Set up your Google Business Profile</div>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 144 }}>
      <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: 1.4, color: '#34d399' }}>STEP {step} OF 5</div>
      <div style={{ fontSize: 17, fontWeight: 650, marginTop: 3 }}>{STEP_TITLES[step - 1]}</div>
      <div style={{ display: 'flex', gap: 4, marginTop: 10 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} style={{ flex: 1, height: 5, borderRadius: 9, background: n <= step ? '#10b981' : '#262a31' }} />
        ))}
      </div>
    </div>

    {step === 1 && (
      <>
        <div style={{ ...abs(GN.claimCard), borderRadius: 16, background: N.card, border: `1px solid ${N.line}`, padding: 16 }}>
          <div style={{ fontSize: 16.5, fontWeight: 650 }}>📍 Google already lists us</div>
          <div style={{ fontSize: 13.5, color: N.soft, marginTop: 6, lineHeight: 1.4 }}>Open your listing on Google Maps and tap Claim this business.</div>
          <div style={{ marginTop: 12, height: 40, borderRadius: 11, border: `1px solid #343944`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14.5, fontWeight: 650 }}>Open Google Maps ↗</div>
        </div>
        <div style={{ ...abs(GN.newCard), borderRadius: 16, background: N.card, border: `1px solid ${N.line}`, padding: 16 }}>
          <div style={{ fontSize: 16.5, fontWeight: 650 }}>✨ We’re not on Google yet</div>
          <div style={{ fontSize: 13.5, color: N.soft, marginTop: 6, lineHeight: 1.4 }}>Start a new profile, signed in with your own Google account. It will belong to you.</div>
        </div>
        <div style={{ ...abs(GN.newButton), borderRadius: 11, background: N.green, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, fontWeight: 700 }}>Start a new profile ↗</div>
      </>
    )}

    {step === 2 &&
      ROWS.map((r, i) => (
        <div key={r.label} style={{ ...abs(GN.row(i)), borderRadius: 16, background: N.card, border: `1px solid ${N.line}`, padding: '14px 16px' }}>
          <div style={{ fontSize: 12.5, color: N.soft, fontWeight: 600 }}>{r.label}</div>
          <div style={{ fontSize: r.mono ? 15 : 16.5, fontWeight: 600, marginTop: 6, width: 228, lineHeight: 1.3, fontFamily: r.mono ? MONO : FONT }}>{r.value}</div>
        </div>
      ))}
    {step === 2 && ROWS.map((r, i) => <CopyButton key={r.label} box={GN.copy(i)} copied={copied === i} />)}

    {step === 3 && (
      <>
        <div style={{ position: 'absolute', left: 16, right: 16, top: 226, display: 'flex', flexWrap: 'wrap', gap: 7, alignItems: 'center' }}>
          {['⋮ menu', 'Business Profile settings', 'People and access', 'Add', 'Manager'].map((c, i, all) => (
            <React.Fragment key={c}>
              <span style={{ fontSize: 13, fontWeight: 650, padding: '7px 11px', borderRadius: 99, background: '#1d2027', border: '1px solid #343944' }}>{c}</span>
              {i < all.length - 1 ? <span style={{ color: N.soft, fontSize: 13 }}>→</span> : null}
            </React.Fragment>
          ))}
        </div>
        <div style={{ ...abs(GN.email), borderRadius: 16, background: N.card, border: `1px solid ${N.line}`, padding: '12px 16px' }}>
          <div style={{ fontSize: 12.5, color: N.soft, fontWeight: 600 }}>Genisys email</div>
          <div style={{ fontFamily: MONO, fontSize: 16, marginTop: 4 }}>alex@leadgenisys.com</div>
        </div>
        <CopyButton box={GN.emailCopy} copied={copied === 'email'} />
      </>
    )}

    {step === 5 &&
      (done ? (
        <div style={{ position: 'absolute', left: 16, right: 16, top: 232, borderRadius: 16, border: '1px solid rgba(16,185,129,0.45)', background: N.greenSoft, padding: 18, color: '#6ee7b7', fontSize: 17, fontWeight: 650, lineHeight: 1.35 }}>
          ✓ Got it, thank you!
          <div style={{ fontSize: 14.5, fontWeight: 500, color: '#a7f3d0', marginTop: 4 }}>We’ll take it from here.</div>
        </div>
      ) : (
        <>
          <div style={{ position: 'absolute', left: 20, right: 20, top: 222, fontSize: 14, color: N.soft, lineHeight: 1.4 }}>On your profile, tap Share, copy the link, and paste it here.</div>
          <div style={{ ...abs(GN.link), borderRadius: 13, border: `1.5px solid ${link ? '#10b981' : '#343944'}`, background: '#101216', display: 'flex', alignItems: 'center', padding: '0 14px', fontSize: 15, color: link ? N.text : '#6b7280', fontFamily: link ? MONO : FONT }}>
            {link || 'https://maps.app.goo.gl/…'}
          </div>
          <div style={{ ...abs(GN.done), borderRadius: 13, background: link ? '#f2f3f5' : '#2a2d33', color: link ? '#0b0c0f' : '#6b7280', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16.5, fontWeight: 700 }}>✓ I’m done</div>
        </>
      ))}

    {/* Back / Next */}
    {!done && (
      <>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 754, height: 90, background: N.bg, borderTop: `1px solid ${N.line}` }} />
        <div style={{ position: 'absolute', left: 16, top: 770, width: 110, height: 54, borderRadius: 13, border: '1px solid #343944', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, fontWeight: 650, color: step === 1 ? '#555b66' : N.text }}>← Back</div>
        <div style={{ ...abs(GN.next), borderRadius: 13, background: step === 5 ? '#2a2d33' : N.green, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16.5, fontWeight: 700, color: step === 5 ? '#6b7280' : '#fff' }}>Next →</div>
      </>
    )}
  </AbsoluteFill>
)

// ---------------------------------------------------------------------------------------------------------------
// Google Maps
// ---------------------------------------------------------------------------------------------------------------

export const MAPS = {
  search: { x: 14, y: 56, w: 362, h: 50 },
  result: { x: 16, y: 620, w: 358, h: 92 },
  claim: { x: 20, y: 640, w: 350, h: 52 },
}

const MapBackdrop: React.FC = () => (
  <AbsoluteFill style={{ background: '#eef0ec', overflow: 'hidden' }}>
    <div style={{ position: 'absolute', left: -40, top: 380, width: 520, height: 120, background: '#aadaff', transform: 'rotate(-8deg)' }} />
    <div style={{ position: 'absolute', left: 230, top: 140, width: 190, height: 150, borderRadius: 24, background: '#c8e6c9' }} />
    {[
      [0, 220, 470, 14, -12],
      [-20, 300, 470, 10, 18],
      [140, 0, 14, 900, 6],
      [290, 0, 10, 900, -4],
      [0, 540, 470, 12, 4],
      [40, 0, 9, 900, 28],
    ].map(([x, y, w, h, r], i) => (
      <div key={i} style={{ position: 'absolute', left: x, top: y, width: w, height: h, background: '#fff', boxShadow: '0 0 0 1px #dfe3e8', transform: `rotate(${r}deg)` }} />
    ))}
  </AbsoluteFill>
)

export const MapsScreen: React.FC<{ query: string; result: number; sheet: number }> = ({ query, result, sheet }) => {
  // sheet: 0 = the result peeking at the bottom, 1 = the listing pulled up.
  const sheetTop = 600 - sheet * 330
  return (
    <AbsoluteFill style={{ fontFamily: FONT, color: G.text }}>
      <MapBackdrop />
      <StatusBar />
      <div style={{ ...abs(MAPS.search), borderRadius: 99, background: '#fff', boxShadow: '0 2px 10px rgba(0,0,0,0.18)', display: 'flex', alignItems: 'center', gap: 10, padding: '0 18px', fontSize: 16.5 }}>
        <span style={{ fontSize: 18, color: G.soft }}>⌕</span>
        <span style={{ color: query ? G.text : G.soft }}>{query || 'Search here'}</span>
      </div>
      {result > 0 && (
        <div style={{ position: 'absolute', left: 178, top: 300 - (1 - result) * 20, opacity: result, width: 34, height: 34, borderRadius: '50% 50% 50% 0', transform: 'rotate(-45deg)', background: '#ea4335', boxShadow: '0 3px 8px rgba(0,0,0,0.3)' }} />
      )}
      {result > 0 && (
        <div style={{ position: 'absolute', left: 0, right: 0, top: sheetTop + (1 - result) * 260, bottom: 0, background: '#fff', borderRadius: '22px 22px 0 0', boxShadow: '0 -4px 18px rgba(0,0,0,0.16)', padding: '10px 20px' }}>
          <div style={{ width: 40, height: 5, borderRadius: 9, background: G.line, margin: '0 auto 14px' }} />
          <div style={{ fontSize: 22, fontWeight: 650 }}>Summit Ridge Roofing</div>
          <div style={{ fontSize: 14.5, color: G.soft, marginTop: 4 }}>Roofing contractor · Springfield, MA</div>
          <div style={{ fontSize: 14.5, color: '#188038', marginTop: 4 }}>Open · Closes 6 PM</div>
          {sheet > 0.5 && (
            <div style={{ opacity: clamp01((sheet - 0.5) * 2) }}>
              <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
                {['Directions', 'Call', 'Save', 'Share'].map((a, i) => (
                  <div key={a} style={{ flex: 1, textAlign: 'center' }}>
                    <div style={{ height: 40, borderRadius: 99, background: i === 0 ? G.blue : G.blueSoft, color: i === 0 ? '#fff' : G.blue, display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 600 }}>{a}</div>
                  </div>
                ))}
              </div>
              <div style={{ borderTop: `1px solid ${G.line}`, margin: '20px -20px 0', padding: '16px 20px 0', fontSize: 15, color: G.text, lineHeight: 2 }}>
                <div>📞 (617) 555-0142</div>
                <div>🕘 Mon–Fri 8 AM–6 PM</div>
              </div>
              <div style={{ position: 'absolute', left: 20, right: 20, top: 640 - sheetTop - 42, fontSize: 14, color: G.soft }}>Own this business?</div>
            </div>
          )}
        </div>
      )}
      {sheet > 0.5 && (
        <div style={{ ...abs(MAPS.claim), opacity: clamp01((sheet - 0.5) * 2), borderRadius: 12, border: `1.5px solid ${G.line}`, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, fontWeight: 650, color: G.blue }}>
          Claim this business
        </div>
      )}
    </AbsoluteFill>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Google's setup questions
// ---------------------------------------------------------------------------------------------------------------

export const GF = {
  input: { x: 20, y: 246, w: 350, h: 58 },
  paste: { x: 34, y: 196, w: 84, h: 40 },
  yes: { x: 20, y: 318, w: 350, h: 58 },
  no: { x: 20, y: 388, w: 350, h: 58 },
  question: { x: 20, y: 106, w: 350, h: 190 },
  next: { x: 262, y: 768, w: 108, h: 48 },
  areaInput: { x: 20, y: 214, w: 350, h: 58 },
  chips: { x: 20, y: 290, w: 350, h: 120 },
}

const GoogleFrame: React.FC<{ children: React.ReactNode; next?: boolean }> = ({ children, next = true }) => (
  <AbsoluteFill style={{ background: G.bg, color: G.text, fontFamily: FONT }}>
    <StatusBar />
    <div style={{ position: 'absolute', left: 20, top: 58, fontSize: 24, color: G.soft }}>×</div>
    <div style={{ position: 'absolute', left: 0, right: 0, top: 58, textAlign: 'center', fontSize: 14, fontWeight: 600, color: G.soft }}>Business Profile</div>
    {children}
    {next && (
      <>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 752, borderTop: `1px solid ${G.line}` }} />
        <div style={{ ...abs(GF.next), borderRadius: 99, background: G.blue, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 16, fontWeight: 600 }}>Next</div>
      </>
    )}
  </AbsoluteFill>
)

const Field: React.FC<{ box: Box; label: string; value: string; focus?: boolean }> = ({ box, label, value, focus }) => (
  <div style={{ ...abs(box), borderRadius: 8, border: `${focus ? 2 : 1}px solid ${focus ? G.blue : '#747775'}`, display: 'flex', alignItems: 'center', padding: '0 16px', fontSize: 17 }}>
    <span style={{ position: 'absolute', left: 12, top: -10, background: '#fff', padding: '0 5px', fontSize: 12.5, color: focus ? G.blue : G.soft }}>{label}</span>
    {value}
    {focus ? <span style={{ width: 2, height: 22, background: G.blue, marginLeft: 1 }} /> : null}
  </div>
)

export const GoogleName: React.FC<{ value: string; paste?: number }> = ({ value, paste = 0 }) => (
  <GoogleFrame>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 104, fontSize: 26, lineHeight: 1.2 }}>Start building your Business Profile</div>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 172, fontSize: 14.5, color: G.soft }}>This will help customers find you on Search and Maps.</div>
    <Field box={GF.input} label="Business name" value={value} focus />
    {paste > 0 && (
      <div style={{ ...abs(GF.paste), opacity: paste, borderRadius: 10, background: '#2b2b2b', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 15, fontWeight: 600, boxShadow: '0 4px 12px rgba(0,0,0,0.3)' }}>Paste</div>
    )}
  </GoogleFrame>
)

const Radio: React.FC<{ box: Box; text: string; on: boolean }> = ({ box, text, on }) => (
  <div style={{ ...abs(box), borderRadius: 12, border: `${on ? 2 : 1}px solid ${on ? G.blue : G.line}`, background: on ? '#f0f5fe' : '#fff', display: 'flex', alignItems: 'center', gap: 14, padding: '0 16px', fontSize: 17 }}>
    <span style={{ width: 22, height: 22, borderRadius: 99, border: `2px solid ${on ? G.blue : '#747775'}`, display: 'grid', placeItems: 'center' }}>
      {on ? <span style={{ width: 11, height: 11, borderRadius: 99, background: G.blue }} /> : null}
    </span>
    {text}
  </div>
)

export const GoogleLocation: React.FC<{ choice: 'yes' | 'no' | null }> = ({ choice }) => (
  <GoogleFrame>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 104, fontSize: 24, lineHeight: 1.22 }}>Do you want to add a location customers can visit, like a store or office?</div>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 236, fontSize: 14.5, color: G.soft, lineHeight: 1.4 }}>This location will show on Google Maps and Search when people look for your business.</div>
    <Radio box={GF.yes} text="Yes" on={choice === 'yes'} />
    <Radio box={GF.no} text="No" on={choice === 'no'} />
  </GoogleFrame>
)

export const GoogleAreas: React.FC<{ chips: string[]; typing: string }> = ({ chips, typing }) => (
  <GoogleFrame>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 104, fontSize: 24, lineHeight: 1.22 }}>Add service areas</div>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 144, fontSize: 14.5, color: G.soft, lineHeight: 1.4 }}>Let customers know where your business provides deliveries or home and office visits.</div>
    <Field box={GF.areaInput} label="Search area" value={typing} focus />
    <div style={{ ...abs(GF.chips), display: 'flex', flexWrap: 'wrap', gap: 8, alignContent: 'flex-start' }}>
      {chips.map((c) => (
        <span key={c} style={{ fontSize: 15, padding: '9px 14px', borderRadius: 9, border: `1px solid ${G.line}`, background: G.chip }}>
          {c} ×
        </span>
      ))}
    </div>
  </GoogleFrame>
)

// ---------------------------------------------------------------------------------------------------------------
// The finished profile: its menu, settings, people, verification and Share
// ---------------------------------------------------------------------------------------------------------------

export const GP = {
  dots: { x: 330, y: 112, w: 44, h: 44 },
  settingsItem: { x: 148, y: 164, w: 226, h: 50 },
  share: { x: 200, y: 262, w: 174, h: 46 },
  peopleRow: { x: 0, y: 194, w: 390, h: 64 },
  add: { x: 16, y: 112, w: 104, h: 44 },
  email: { x: 30, y: 352, w: 330, h: 56 },
  access: { x: 30, y: 424, w: 330, h: 56 },
  manager: { x: 30, y: 486, w: 330, h: 50 },
  invite: { x: 252, y: 560, w: 108, h: 46 },
  copyLink: { x: 20, y: 676, w: 350, h: 54 },
}

export const GoogleProfile: React.FC<{ menu?: number; sheet?: number; copied?: boolean }> = ({ menu = 0, sheet = 0, copied }) => (
  <AbsoluteFill style={{ background: G.bg, color: G.text, fontFamily: FONT }}>
    <StatusBar />
    <div style={{ position: 'absolute', left: 20, top: 62, fontSize: 14, fontWeight: 600, color: G.soft }}>Your business on Google</div>
    <div style={{ position: 'absolute', left: 20, right: 70, top: 108, fontSize: 25, fontWeight: 650, lineHeight: 1.15 }}>Summit Ridge Roofing</div>
    <div style={{ position: 'absolute', left: 20, top: 172, fontSize: 14.5, color: G.soft }}>Roofing contractor · Springfield, MA</div>
    <div style={{ ...abs(GP.dots), display: 'grid', placeItems: 'center', fontSize: 28, fontWeight: 700, color: G.soft, borderRadius: 99, background: menu > 0 ? G.chip : 'transparent' }}>⋮</div>
    <div style={{ position: 'absolute', left: 16, right: 16, top: 262, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
      {['Edit profile', 'Share profile', 'Read reviews', 'Add photos', 'Performance', 'Promote'].map((a) => (
        <div key={a} style={{ height: 46, borderRadius: 99, border: `1px solid ${G.line}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, fontWeight: 600, color: G.blue }}>
          {a}
        </div>
      ))}
    </div>
    <div style={{ position: 'absolute', left: 16, right: 16, top: 452, borderRadius: 16, background: '#fef7e0', padding: 16, fontSize: 14.5, lineHeight: 1.4, color: '#5f4400' }}>
      <b>Get verified</b> so your business shows on Google Maps and Search.
    </div>
    {menu > 0 && (
      <div style={{ position: 'absolute', left: 148, top: 160, width: 226, borderRadius: 12, background: '#fff', boxShadow: '0 6px 24px rgba(0,0,0,0.22)', opacity: menu, padding: '6px 0', fontSize: 15.5 }}>
        {['Business Profile settings', 'Get help', 'Send feedback'].map((m, i) => (
          <div key={m} style={{ height: 50, display: 'flex', alignItems: 'center', padding: '0 16px', fontWeight: i === 0 ? 600 : 400 }}>
            {m}
          </div>
        ))}
      </div>
    )}
    {sheet > 0 && (
      <>
        <AbsoluteFill style={{ background: `rgba(0,0,0,${0.35 * sheet})` }} />
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 330, transform: `translateY(${(1 - sheet) * 330}px)`, background: '#fff', borderRadius: '22px 22px 0 0', padding: '14px 20px' }}>
          <div style={{ width: 40, height: 5, borderRadius: 9, background: G.line, margin: '0 auto 18px' }} />
          <div style={{ fontSize: 20, fontWeight: 650 }}>Share your Business Profile</div>
          <div style={{ marginTop: 14, borderRadius: 10, background: G.chip, padding: '13px 14px', fontFamily: MONO, fontSize: 14.5, color: G.soft }}>https://maps.app.goo.gl/x7Rk2…</div>
        </div>
        <div style={{ ...abs(GP.copyLink), transform: `translateY(${(1 - sheet) * 330}px)`, borderRadius: 99, background: G.blue, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 16, fontWeight: 600 }}>
          {copied ? '✓ Link copied' : 'Copy link'}
        </div>
      </>
    )}
  </AbsoluteFill>
)

const Header: React.FC<{ title: string }> = ({ title }) => (
  <>
    <div style={{ position: 'absolute', left: 20, top: 58, fontSize: 24, color: G.text }}>←</div>
    <div style={{ position: 'absolute', left: 56, top: 60, fontSize: 19, fontWeight: 600 }}>{title}</div>
  </>
)

export const GoogleSettings: React.FC = () => (
  <AbsoluteFill style={{ background: G.bg, color: G.text, fontFamily: FONT }}>
    <StatusBar />
    <Header title="Business Profile settings" />
    {['Business Profile ID', 'People and access', 'Notifications', 'Linked accounts', 'Advanced settings'].map((m, i) => (
      <div key={m} style={{ position: 'absolute', left: 0, right: 0, top: 130 + i * 64, height: 64, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 20px', borderBottom: `1px solid ${G.line}`, fontSize: 17 }}>
        {m}
        <span style={{ color: G.soft }}>›</span>
      </div>
    ))}
  </AbsoluteFill>
)

export const GooglePeople: React.FC<{ dialog: number; email: string; open: boolean; role: boolean; sent: boolean }> = ({ dialog, email, open, role, sent }) => (
  <AbsoluteFill style={{ background: G.bg, color: G.text, fontFamily: FONT }}>
    <StatusBar />
    <Header title="People and access" />
    <div style={{ ...abs(GP.add), borderRadius: 99, border: `1px solid ${G.line}`, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 16, fontWeight: 600, color: G.blue }}>👤+ Add</div>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 186, fontSize: 13, color: G.soft, fontWeight: 600 }}>PEOPLE WITH ACCESS</div>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 214, display: 'flex', gap: 14, alignItems: 'center' }}>
      <span style={{ width: 40, height: 40, borderRadius: 99, background: '#1e8e3e', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700 }}>M</span>
      <span>
        <div style={{ fontSize: 16, fontWeight: 600 }}>Mike Daniels</div>
        <div style={{ fontSize: 13.5, color: G.soft }}>Primary owner</div>
      </span>
    </div>
    {sent && (
      <div style={{ position: 'absolute', left: 20, right: 20, top: 272, display: 'flex', gap: 14, alignItems: 'center' }}>
        <span style={{ width: 40, height: 40, borderRadius: 99, background: '#2b8fd6', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700 }}>A</span>
        <span>
          <div style={{ fontSize: 16, fontWeight: 600 }}>alex@leadgenisys.com</div>
          <div style={{ fontSize: 13.5, color: G.soft }}>Manager · Invitation sent</div>
        </span>
      </div>
    )}
    {dialog > 0 && !sent && (
      <>
        <AbsoluteFill style={{ background: `rgba(0,0,0,${0.4 * dialog})` }} />
        <div style={{ position: 'absolute', left: 14, right: 14, top: 286, height: 340, borderRadius: 26, background: '#fff', opacity: dialog, padding: '22px 16px' }}>
          <div style={{ fontSize: 21, fontWeight: 600 }}>Add new user</div>
        </div>
        <div style={{ opacity: dialog }}>
          <Field box={GP.email} label="Name or email" value={email} focus={!open && !role} />
          <div style={{ ...abs(GP.access), borderRadius: 8, border: `${open ? 2 : 1}px solid ${open ? G.blue : '#747775'}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px', fontSize: 17 }}>
            <span style={{ position: 'absolute', left: 12, top: -10, background: '#fff', padding: '0 5px', fontSize: 12.5, color: G.soft }}>Access</span>
            <span style={{ color: role ? G.text : G.soft }}>{role ? 'Manager' : 'Choose'}</span>
            <span style={{ color: G.soft }}>▾</span>
          </div>
          {open && (
            <div style={{ position: 'absolute', left: 30, top: 484, width: 330, borderRadius: 10, background: '#fff', boxShadow: '0 6px 24px rgba(0,0,0,0.25)', padding: '4px 0', fontSize: 16.5, zIndex: 3 }}>
              {['Manager', 'Owner'].map((r) => (
                <div key={r} style={{ height: 50, display: 'flex', alignItems: 'center', padding: '0 16px', fontWeight: r === 'Manager' ? 600 : 400 }}>
                  {r}
                </div>
              ))}
            </div>
          )}
          <div style={{ ...abs(GP.invite), borderRadius: 99, background: role ? G.blue : '#e3e3e3', color: role ? '#fff' : '#999', display: 'grid', placeItems: 'center', fontSize: 16, fontWeight: 600 }}>Invite</div>
        </div>
      </>
    )}
  </AbsoluteFill>
)

export const GV = { checks: { x: 16, y: 300, w: 358, h: 230 } }

export const GoogleVerify: React.FC<{ checks: number }> = ({ checks }) => (
  <AbsoluteFill style={{ background: G.bg, color: G.text, fontFamily: FONT }}>
    <StatusBar />
    <Header title="Verify your business" />
    <div style={{ position: 'absolute', left: 20, right: 20, top: 120, display: 'flex', gap: 16, alignItems: 'center' }}>
      <span style={{ width: 64, height: 64, borderRadius: 18, background: G.blueSoft, display: 'grid', placeItems: 'center', fontSize: 30 }}>🎥</span>
      <span style={{ fontSize: 22, fontWeight: 600, lineHeight: 1.2 }}>Record a short video</span>
    </div>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 210, fontSize: 15.5, color: G.soft, lineHeight: 1.45 }}>One continuous clip, no cuts or edits. Show:</div>
    <div style={{ ...abs(GV.checks), display: 'flex', flexDirection: 'column', gap: 12 }}>
      {['Your business name: truck, sign or paperwork', 'Your tools or equipment', 'You at work'].map((c, i) => {
        const on = clamp01(checks - i)
        return (
          <div key={c} style={{ display: 'flex', gap: 14, alignItems: 'center', borderRadius: 14, border: `1.5px solid ${on > 0.5 ? '#1e8e3e' : G.line}`, background: on > 0.5 ? '#e6f4ea' : '#fff', padding: '16px 16px', fontSize: 16.5, fontWeight: 500 }}>
            <span style={{ width: 28, height: 28, borderRadius: 99, flex: 'none', background: on > 0.5 ? '#1e8e3e' : '#fff', border: `2px solid ${on > 0.5 ? '#1e8e3e' : '#747775'}`, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 16, fontWeight: 800, transform: `scale(${on > 0 && on < 1 ? 1.15 : 1})` }}>
              {on > 0.5 ? '✓' : ''}
            </span>
            {c}
          </div>
        )
      })}
    </div>
    <div style={{ position: 'absolute', left: 20, right: 20, top: 560, height: 54, borderRadius: 99, background: G.blue, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 17, fontWeight: 600 }}>Start recording</div>
  </AbsoluteFill>
)

export const GoogleSignIn: React.FC = () => (
  <AbsoluteFill style={{ background: G.bg, color: G.text, fontFamily: FONT }}>
    <StatusBar />
    <div style={{ position: 'absolute', left: 24, right: 24, top: 120, fontSize: 28, lineHeight: 1.2 }}>Choose an account</div>
    <div style={{ position: 'absolute', left: 24, right: 24, top: 168, fontSize: 15.5, color: G.soft }}>to continue to Business Profile</div>
    <div style={{ position: 'absolute', left: 16, right: 16, top: 230, borderRadius: 16, border: `1px solid ${G.line}`, padding: 16, display: 'flex', gap: 14, alignItems: 'center' }}>
      <span style={{ width: 42, height: 42, borderRadius: 99, background: '#1e8e3e', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 18 }}>M</span>
      <span>
        <div style={{ fontSize: 16.5, fontWeight: 600 }}>Mike Daniels</div>
        <div style={{ fontSize: 14, color: G.soft }}>mike@summitridge.example.com</div>
      </span>
    </div>
    <div style={{ position: 'absolute', left: 16, right: 16, top: 318, borderRadius: 16, border: `1px solid ${G.line}`, padding: '18px 16px', fontSize: 16, color: G.blue, fontWeight: 600 }}>Use another account</div>
  </AbsoluteFill>
)

/** Switching apps: the old screen slides away left and dims, the new one comes in from the right. */
export const AppSwitch: React.FC<{ t: number; at: number; from: React.ReactNode; to: React.ReactNode; dur?: number }> = ({ t, at, from, to, dur = 0.5 }) => {
  const p = clamp01((t - at) / dur)
  const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2
  if (p <= 0) return <AbsoluteFill>{from}</AbsoluteFill>
  if (p >= 1) return <AbsoluteFill>{to}</AbsoluteFill>
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <AbsoluteFill style={{ transform: `translateX(${-e * 35}%) scale(${1 - e * 0.06})`, opacity: 1 - e * 0.6, borderRadius: 30, overflow: 'hidden' }}>{from}</AbsoluteFill>
      <AbsoluteFill style={{ transform: `translateX(${(1 - e) * 100}%)`, boxShadow: '-10px 0 30px rgba(0,0,0,0.4)' }}>{to}</AbsoluteFill>
    </AbsoluteFill>
  )
}
