// What the narrator says in each video, line by line. This is the script: edit a line here and
// `npm run render:all` records it again and re-times the video around it. The captions are these same words.
// Each line id is a scene in the video's composition (src/videos/*.tsx), so keep ids when you reword.
// Written for a contractor on a phone: short sentences, the exact words on the screen, no jargon.

/** @type {Record<string, { id: string, text: string }[]>} */
export const NARRATION = {
  'gbp-setup': [
    { id: 'intro', text: 'Setting up your Google Business Profile takes about ten minutes. Keep your Genisys page open, and follow along.' },
    { id: 'claim', text: 'First, if Google already lists your business, tap Claim it on Google. Type your business name, and pick it from the list.' },
    { id: 'taken', text: 'If Google says someone else manages it, tap Request access. Or text us, and we’ll sort it out.' },
    { id: 'create', text: 'Not on Google yet? Tap Start a new profile, and sign in with your own Google account.' },
    { id: 'copy', text: 'Google asks a few questions. For each one, tap Copy on your Genisys page, switch to Google, and paste.' },
    { id: 'storefront', text: 'Here’s the big one. When Google asks about a location customers can visit, tap No if you go to them. Then add only the towns you really drive to, up to twenty. Your home address stays private.' },
    { id: 'manager', text: 'Next, add Genisys as a manager. On your profile, tap the three dots, then Business Profile settings, then People and access.' },
    { id: 'invite', text: 'Tap Add, paste our email, choose Manager, and tap Invite.' },
    { id: 'verify', text: 'Google then asks you to verify, usually with a short video. Record one clip, with no cuts. Show a street sign where you are, your truck or sign, and your tools. Then prove it’s yours: unlock your truck, or show your business license.' },
    { id: 'finish', text: 'Last, tap Share on your profile and copy the link. Paste it on your Genisys page, and tap I’m done. That’s it. Google can take a few days to check your video, so don’t worry if your profile doesn’t show up right away. We’ll take it from here.' },
  ],
  'manual-appointment': [
    { id: 'open', text: 'To book a customer in yourself, tap Calendar at the bottom of the screen.' },
    { id: 'new', text: 'Tap New at the top. You can also tap an empty time on the calendar.' },
    { id: 'contact', text: 'Under Contact, search for your customer by name or phone. New customer? Tap New contact.' },
    { id: 'time', text: 'Set the date, the start time, and how long the job takes.' },
    { id: 'book', text: 'Then tap Book appointment. It’s on your calendar, right where you put it.' },
  ],
  conversations: [
    { id: 'open', text: 'Every text, call, and website lead lands in Messages.' },
    { id: 'unread', text: 'New ones are in bold, with a blue dot. Tap one to open it.' },
    { id: 'read', text: 'Read what they sent. Missed calls and website forms show up here too.' },
    { id: 'reply', text: 'Type your reply in the box at the bottom, and tap Send.' },
    { id: 'sent', text: 'It goes out from your business number, and you’ll see it change to Delivered.' },
  ],
  'contacts-pipeline': [
    { id: 'contacts', text: 'Contacts lists everyone who called, texted, or filled out your website form.' },
    { id: 'search', text: 'Search by name, phone, or email, and tap anyone to see their conversation.' },
    { id: 'board', text: 'Pipeline is your jobs board. Each column is a stage, from a missed call to a finished job.' },
    { id: 'move', text: 'When a job moves forward, tap its card, pick the new stage, and tap Save.' },
    { id: 'review', text: 'Move a job to Job Completed, and Genisys asks that customer for a review.' },
  ],
  'install-app': [
    { id: 'intro', text: 'Put Genisys OS on your home screen, so it opens like an app.' },
    { id: 'iphone', text: 'On an iPhone, open it in Safari and sign in. Tap the Share button, then Add to Home Screen, then Add.' },
    { id: 'android', text: 'On Android, open it in Chrome. Tap Install on the Dashboard card, or open Chrome’s menu and tap Add to Home screen.' },
    { id: 'notify', text: 'Open it from the new icon. Tap Turn on notifications, then tap Allow, so you know the moment a lead reaches out.' },
    { id: 'menu', text: 'You can switch them off or on any time, under Notifications in the menu.' },
  ],
}

/** The title card and the label over each scene. */
export const TITLES = {
  'gbp-setup': 'Set up your Google Business Profile',
  'manual-appointment': 'Book an appointment yourself',
  conversations: 'Answer a new lead',
  'contacts-pipeline': 'Contacts and your jobs board',
  'install-app': 'Put Genisys OS on your phone',
}
