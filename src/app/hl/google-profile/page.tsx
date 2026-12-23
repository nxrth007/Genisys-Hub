import Link from 'next/link'
import { APP_NAME, CONTACT_EMAIL, DocFrame, PRIVACY_PATH } from './frame'

export const metadata = { title: `${APP_NAME}: keeps contractors’ Google Business Profiles up to date` }

const a = 'font-medium text-[#155EEF] underline'

/** The home page of the Google app owners sign in through on Connect Google (./frame.tsx). Keep it true to src/lib/gbp-connect.ts. */
export default function GoogleProfileAppPage() {
  return (
    <DocFrame>
      <h1 className="text-[30px] font-semibold tracking-[-0.01em] text-[#101828]">{APP_NAME}</h1>
      <p className="mt-2 text-[17px] text-[#475467]">Keeps a contractor’s Business Profile on Google up to date, with their permission.</p>
      <p>
        Lead Genisys builds and looks after websites for home-service contractors. A business owner who is our client can connect their own Business Profile, so their listing matches the website and
        details they gave us. Lead Genisys is an independent company, not part of Google.
      </p>

      <h2>What it does once an owner connects</h2>
      <ul>
        <li>Sets the profile’s website link to the owner’s own website.</li>
        <li>Adds the services and towns the owner gave us. It never removes one of theirs.</li>
        <li>Adds job photos the owner sent us.</li>
        <li>Posts one update a week from the guides on the owner’s website.</li>
      </ul>
      <p>
        The owner sees this list and agrees to it before signing in with Google. We email them whenever something changed, within 48 hours. If they or Google change something we set, we leave their
        version alone.
      </p>

      <h2>What it doesn’t do</h2>
      <p>
        It doesn’t create or verify profiles, answer reviews, or change a business’s name, address, phone number, category or hours. It never sees a Google password. Nobody can use it for a business
        that isn’t our client.
      </p>

      <h2>Connecting and disconnecting</h2>
      <p>
        We send the owner a private link. They read what we’ll do, sign in with Google and choose Allow. To stop, they open the same link and press Disconnect, which ends our access at once. They can
        also remove it at{' '}
        <a href="https://myaccount.google.com/permissions" className={a}>
          myaccount.google.com/permissions
        </a>{' '}
        or email{' '}
        <a href={`mailto:${CONTACT_EMAIL}`} className={a}>
          {CONTACT_EMAIL}
        </a>
        .
      </p>
      <p>
        How we handle the data is in the{' '}
        <Link href={PRIVACY_PATH} className={a}>
          privacy policy
        </Link>
        .
      </p>
    </DocFrame>
  )
}
