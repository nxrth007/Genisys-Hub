import { APP_NAME, CONTACT_EMAIL, CONTACT_PHONE, DocFrame } from '../frame'

export const metadata = { title: `${APP_NAME}: Privacy Policy` }

const a = 'font-medium text-[#155EEF] underline'

/** The privacy policy Google's review reads for Connect Google. Keep it true to src/lib/gbp-connect.ts. */
export default function GoogleProfilePrivacyPage() {
  return (
    <DocFrame>
      <h1 className="text-[30px] font-semibold tracking-[-0.01em] text-[#101828]">{APP_NAME} Privacy Policy</h1>
      <p className="mt-2 text-[14px] text-[#667085]">Effective December 23, 2026</p>
      <p>
        Lead Genisys LLC (“Lead Genisys”, “we”, “us”) runs {APP_NAME}, which keeps a client’s Business Profile on Google up to date with their permission. This policy explains what Google user data it
        accesses, how it’s used, stored and shared, and how to remove it. For our website and other services, see our{' '}
        <a href="https://www.leadgenisys.com/privacy-policy" className={a}>
          main privacy policy
        </a>
        .
      </p>

      <h2>Google user data we access</h2>
      <ul>
        <li>Your Google account’s email address.</li>
        <li>The Business Profiles your account manages: their names, towns, phone numbers and websites, to find the one that’s your business.</li>
        <li>On that profile: its website, services, service area, category, and whether it’s verified and open.</li>
      </ul>
      <p className="text-[14px] text-[#667085]">Google permissions requested: see, edit, create and delete your Google business listings; and see your email address. Google offers one permission for Business Profiles; we use only the parts described here.</p>

      <h2>How we use it</h2>
      <ul>
        <li>To set your profile’s website link to your website.</li>
        <li>To add the services and towns you gave us, and job photos you sent us.</li>
        <li>To post one update a week from the guides on your website.</li>
        <li>To email you what we changed.</li>
      </ul>
      <p>We use Google user data only for these features. We don’t use it for advertising, we don’t sell it, and we don’t use it to train AI or machine-learning models.</p>

      <h2>How we store and protect it</h2>
      <ul>
        <li>Your Google sign-in token is encrypted and stored on our servers, and used only for the features above. We never see your password.</li>
        <li>We read your profile from Google when we need it and don’t keep a copy. We keep your profile’s name, town and ID while you’re connected, refreshed from Google at least every 30 days.</li>
        <li>When we change something, we note what it said before for up to 30 days, so a mistake can be put right.</li>
        <li>We keep a record of what you agreed to and of the changes we made.</li>
        <li>Everything sent to and from Google travels over encrypted connections.</li>
      </ul>

      <h2>Sharing</h2>
      <p>We don’t share Google user data with anyone, except our hosting provider, which processes it for us to run the service, and when the law requires it. Lead Genisys staff who look after your account can see your connection and the changes made.</p>

      <h2>Limited Use</h2>
      <p>
        {APP_NAME}’s use and transfer to any other app of information received from Google APIs will adhere to the{' '}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" className={a}>
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>

      <h2>Keeping and deleting your data</h2>
      <p>
        Press Disconnect on your connect page and our access ends at once: we delete the stored sign-in token, your Google email address and your profile’s details. We disconnect you ourselves when you
        stop being a client. You can also remove our access at{' '}
        <a href="https://myaccount.google.com/permissions" className={a}>
          myaccount.google.com/permissions
        </a>
        . What’s already on your profile stays there. To ask us to delete anything else, email{' '}
        <a href={`mailto:${CONTACT_EMAIL}`} className={a}>
          {CONTACT_EMAIL}
        </a>
        .
      </p>

      <h2>Changes</h2>
      <p>If this policy changes, we’ll update this page and its effective date.</p>

      <h2>Contact</h2>
      <p>
        Lead Genisys LLC ·{' '}
        <a href={`mailto:${CONTACT_EMAIL}`} className={a}>
          {CONTACT_EMAIL}
        </a>{' '}
        · {CONTACT_PHONE}
      </p>
    </DocFrame>
  )
}
