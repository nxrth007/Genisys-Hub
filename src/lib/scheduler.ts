/**
 * In-process cron scheduler for recurring jobs.
 *
 * Started via src/instrumentation.ts when the server boots. Runs inside the
 * same Node process as Next.js — no separate worker, no external cron service.
 *
 * Jobs:
 *   - Morning brief: checks every minute, sends Slack DM to users whose
 *     ScheduledSms.timeOfDay matches the current time in their timezone.
 *     (Named ScheduledSms from the Prisma model, but delivery is now via Slack.)
 *   - Appointment SMS reminders: every minute syncs reminder rows from the
 *     master sheet + dispatches anything due. Master enable + per-client
 *     templates live in the RemindersConfig + ReminderTemplate tables.
 */
import cron from 'node-cron'
import { scanSubaccounts } from './subaccount-autolink'
import { syncClientBilling } from './client-billing'
import { installWorkerLifecycle, runGhlSubaccountWorkerTick } from './ghl-subaccount-worker/queue'
import { prisma } from './prisma'
import { buildAndSendBrief, buildAndSendSmsBrief } from './morning-brief'
import {
  syncRemindersFromSheet,
  dispatchDueReminders,
} from './reminders'
import { syncClientDeliveriesFromSheet } from './client-delivery'
import {
  syncClientAlertsFromSheet,
  dispatchPendingClientAlerts,
} from './client-alert'
import {
  syncClientEmailAlertsFromSheet,
  dispatchPendingClientEmailAlerts,
} from './client-email-alert'
import { syncClientMessageAlerts } from './client-message-alert'
import { syncReminderReplyAlerts } from './reminder-reply-alert'
import { snapshotAllVicidialLists } from './vicidial-snapshots'
import { syncSheetAppointmentsToDb } from './sheet-appointment-import'
import { backfillMissingCounties } from './county-lookup'
import { syncInbox, syncSent, listConnectedAccounts } from './gmail'
import { maybeRunScheduledBulkCredentials } from './bulk-credentials-scheduled-run'
import { processPpaInvoicingForAllClients } from './ppa-invoicing'
import { expireOldChatAttachments } from './chat-attachment-expiry'
import { runSeoTick } from './seo/engine'
import { maybeRunLovableGitWatch } from './seo/lovable-git-watch'
import { maybeCheckStalePublishes, maybeRunSeoWatch } from './seo/site-watch'
import { reconcileOnboardingSheet } from './onboarding-sheet'
import { backfillFromSheet, sheetSyncEnabled } from './tracker/sheet-sync'
import { sweepLeadAlertInstalls } from './lead-alert-install'
import { maybeSyncGoogleProfiles } from './gbp-connect'
import { maybeCheckListings, maybeSendGbpReminders, maybeSendQueuedSetups } from './gbp-setup'
import { maybeAlertWhopSignups } from './whop-signup-alerts'
import { maybeAlertTagadaPayments } from './tagada-signup-alerts'
import { maybePollStripeSignups } from './stripe-signup-alerts'
import { maybeSendOnboardingReminders } from './onboarding-emails'
import { maybeTagOnboarded } from './onboarded-tag'
import { maybeCheckStripeOnboarding } from './stripe-onboarding'
import { maybeReconcileDisputes } from './disputes/run'
import { redactSecrets } from './disputes/plan'
import { maybeRunRenderMonitor } from './render-monitor-run'
import { maybeWatchTwilio } from './hl/twilio-watch'
import { twilioWarning } from './hl/twilio-watch-plan'
import { maybeHealLovableSync } from './seo/lovable-sync-heal'
import { maybeRunDomainGuard } from './seo/domain-guard'
import { maybeRunChurnSites } from './churn-site'
import { maybeSyncAllSeoWork } from './disputes/seo-work'
import { recoverStuckRuns, resumeDueRuns } from './hl/automation'
import { sweepScreening } from './hl/form-screen'
import { maybeRefreshVerifications } from './hl/verification'
import { maybeFinishFirstLogins } from './hl/first-login'
import { maybeSweepNumberRequests } from './hl/number-request'
import { maybeSweepDomainRequests } from './hl/domain-request'
import { maybeSweepSiteRequests } from './hl/site-request'
import { maybeRunPhotoTexts } from './hl/photo-texts'
import { maybeRunPhotoEmails } from './hl/photo-emails'
import { maybeScanSiteChanges } from './site-changes/scan'
import { maybeSweepImplements } from './site-changes/implement'
import { maybeSweepWidgetSwaps } from './hl/widget-swap'
import { maybeAdvanceA2p } from './hl/a2p'
import { maybeSendCalendarReminders } from './hl/calendar-notify'
import { maybeResumeImports } from './hl/ghl-import'
import { maybeFillGoogleProfileLinks, maybeHideQuoteFormLegalLinks, maybeUpgradeClientAccounts, maybeWebsitesFollowSites } from './hl/accounts'
import { maybeRenameSavedNotes } from './hl/rename-notes'
import { maybeFixReviewWorkflows } from './hl/review-fixes'
import { maybeFixOptoutTriggers } from './hl/optout-fixes'
import { maybeFixMissedCallAlerts } from './hl/missed-call-fixes'
import { maybeSyncLegalLinks } from './hl/legal-links'
import { maybeUpgradeWebhookTriggers } from './hl/webhooks'
import { maybeSyncGoogleCalendars } from './hl/google-sync'
import { maybeFillLogos } from './hl/logo'
import { checkPendingEmail } from './hl/email'
import { maybeRefreshDomains } from './hl/domains'
import { maybeRunWinback } from './winback/dispatch'
import { maybeSendCardUpdateTexts } from './card-update-texts'
import { maybeChaseInvoices } from './renewals/chase'
import { maybeSendRenewalInvoices } from './renewals/send'
import { maybeRunSupport } from './support/notify'
import { maybeSweepHolds } from './card-hold'

let initialized = false

// Loads the lead-alert snapshot into No EIN clients' sub-accounts.
const LEAD_ALERT_INSTALL_INTERVAL_MS = 5 * 60 * 1000
let lastLeadAlertInstallAt = 0
let leadAlertInstallInFlight = false

// Sync the sheet less aggressively than we dispatch — reading every
// minute hammers the Drive API for no benefit. 5-minute cadence still
// picks up new appointments well within the 30-min reminder window.
const REMINDER_SYNC_INTERVAL_MS = 5 * 60 * 1000
let lastReminderSyncAt = 0

// Sheet→DB appointment import — same 5-min cadence. Brings sheet-only
// appointments (e.g. Brighton Capital's) into the DB so the client
// dashboard + status updates work on them. Never queues reminders, so
// the reminder engine stays unaware of imported rows (no double-fire).
const SHEET_IMPORT_INTERVAL_MS = 5 * 60 * 1000
let lastSheetImportAt = 0
let sheetImportInFlight = false

// Client-channel delivery sync runs on the same cadence as the
// reminder sync — both read the same sheet, so co-locating them
// would be a small win, but keeping them separate makes cron logs
// + per-feature failure isolation cleaner.
const CLIENT_DELIVERY_SYNC_INTERVAL_MS = 5 * 60 * 1000
let lastClientDeliverySyncAt = 0

// Client Alerts SMS sync — independent from the Slack channel sync
// so a Slack outage doesn't suppress the SMS and vice versa. Same
// 5-min cadence; cheap no-op when ClientAlertsConfig.enabled is false
// (the singleton check inside the sync exits before the sheet read).
const CLIENT_ALERT_SYNC_INTERVAL_MS = 5 * 60 * 1000
let lastClientAlertSyncAt = 0

// Client Email Alerts sync — third channel parallel to Slack + SMS.
// Same 5-min cadence; cheap no-op when ClientEmailAlertsConfig.enabled
// is false OR no client has emailAlertsEnabled=true. Spring Solar is
// the only seeded opt-in today.
const CLIENT_EMAIL_ALERT_SYNC_INTERVAL_MS = 5 * 60 * 1000
let lastClientEmailAlertSyncAt = 0

// Inbound-client-message Slack alerts. Tighter cadence (1 min) than
// the appointment syncs because the value here is "respond fast";
// 5 min is too long to wait for a client message ping.
const CLIENT_MESSAGE_ALERT_INTERVAL_MS = 60 * 1000
let lastClientMessageAlertAt = 0

// Gmail Inbox/Outbox auto-sync. Runs every 12 hours per Alex's spec —
// the "Sync" button on /inbox is still there for manual pulls, but
// the cron means new emails land in the DB without anyone having to
// click. The two-per-day cadence is light enough that the Gmail API
// quota is never a concern even with many connected accounts.
// On a process cold-start (fresh deploy) lastGmailSyncAt resets to 0
// so the first tick fires the sync within a minute — gives every
// deploy a free fresh-mail pull as a side effect.
const GMAIL_SYNC_INTERVAL_MS = 12 * 60 * 60 * 1000
let lastGmailSyncAt = 0
// In-flight guard. A first-time sync on a busy account can take
// 30-60s per folder per account; if a tick somehow fires while a
// previous run is still going (clock skew on a deploy boundary,
// for instance) we skip silently rather than stack a second pull
// on top.
let gmailSyncInFlight = false
// In-flight guard. node-cron's '* * * * *' fires every minute
// regardless of whether the previous tick finished — when a GHL fetch
// + 100-conversation scan takes >60s, two ticks of syncClientMessageAlerts
// run concurrently and race on the (conversationId, lastMessageId)
// dedup insert. This flag skips the new tick if the previous one is
// still running. Symptom we're fixing: occasional prisma:error
// "Unique constraint failed" stacks in the Render logs even after the
// findFirst pre-check — pure race, app-level dedup still correct, but
// noisy. Same pattern would help the other long-running jobs but only
// the client-msg alert was hot enough to spam logs in practice.
let clientMessageAlertInFlight = false

// Reminder-reply alerts — same GHL recent-100 scan shape as the
// client-msg alert, so it gets the same in-flight protection.
const REMINDER_REPLY_ALERT_INTERVAL_MS = 60 * 1000
let lastReminderReplyAlertAt = 0
let reminderReplyAlertInFlight = false

// PPA bi-weekly invoicing — fires once daily during a fixed window
// (14:00–14:59 UTC = 10–11 AM EDT). We don't want a Render cold-
// start during that hour to fire the run a second time, so we
// track the YYYY-MM-DD of the last successful run in memory + the
// in-flight flag.
//
// AppSetting (bulkCredentialsScheduledRun.ts pattern) would be
// more robust across deploys, but a redundant fire here is
// harmless: every per-client step is wrapped in a transaction that
// advances lastInvoicedAt before sending email/SMS, so the second
// run sees the advanced timestamp and bails on every client.
let ppaInvoicingInFlight = false
let lastPpaInvoicingDayUtc: string | null = null
const PPA_INVOICING_HOUR_UTC = 14 // 10 AM EDT, 7 AM PDT

// Chat attachment expiry — same once-per-UTC-day gate as PPA but
// at a different hour so they don't pile up on a single tick. The
// query is cheap (single bounded deleteMany), no in-flight guard
// needed.
let lastChatExpiryDayUtc: string | null = null
const CHAT_EXPIRY_HOUR_UTC = 7 // 3 AM EDT — off-peak

// Vicidial list burn-down snapshots — once daily, off-peak for the
// dialer (the BPO's shifts run US daytime; 10:00 UTC = 6 AM EDT is
// before the floor fills up). One stats-page fetch per list.
let lastVicidialSnapshotDayUtc: string | null = null
let vicidialSnapshotInFlight = false
const VICIDIAL_SNAPSHOT_HOUR_UTC = 10

// Stripe disputes: list anything still open so a dropped webhook is caught,
// and compile the packet. Dry-run does not call Stripe's update endpoint.
const DISPUTE_RECONCILE_MS = 15 * 60 * 1000
let lastDisputeReconcileAt = 0
let disputeReconcileInFlight = false

// County backfill — geocode appointments that have an address but no
// county yet, a small batch per tick, until the backlog drains. Runs
// fire-and-forget (concurrent with the rest of the tick) so it never
// delays reminder dispatch, and in-flight guarded so two ticks can't
// overlap. ONLY writes Appointment.county — never touches reminders,
// client alerts, or dispatch.
let countyBackfillInFlight = false

// Onboarding sheet reconcile — the form writes every submission to its
// Google Sheet before it tries the Hub's webhook, and the webhook step is
// skipped silently when the form's forwarding address isn't set. Reading
// the sheet on a schedule means a client is never missed either way.
const ONBOARDING_SHEET_INTERVAL_MS = 10 * 60 * 1000
let lastOnboardingSheetAt = 0
let onboardingSheetInFlight = false
/** DB tracker <- tracker sheet, only when TRACKER_SHEET_SYNC=1. */
const TRACKER_SHEET_INTERVAL_MS = 15 * 60 * 1000
let lastTrackerSheetAt = 0
let trackerSheetInFlight = false
const COUNTY_BACKFILL_BATCH = 20

/**
 * Solar-era jobs: master-sheet reminders, the sheet→DB appointment
 * import, every client-alert channel, the Slack message alerts, and the
 * Vicidial snapshots.
 *
 * Genisys stopped selling solar appointment-setting, so these scanned
 * sheets and hit Slack every minute to deliver nothing — and their
 * output buried anything real in the Render logs. Off by default; set
 * LEGACY_SOLAR_JOBS=on to bring them back.
 *
 * Set it to on / true / 1 / yes / enabled — case and surrounding
 * whitespace don't matter. An exact-match check would have meant typing
 * "On" left everything stopped with no indication why.
 */
const SUBACCOUNT_AUTOLINK_ENABLED = ['on', 'true', '1', 'yes', 'enabled'].includes(
  (process.env.SUBACCOUNT_AUTOLINK_ENABLED ?? '').trim().toLowerCase(),
)

const LEGACY_SOLAR_JOBS = ['on', 'true', '1', 'yes', 'enabled'].includes(
  (process.env.LEGACY_SOLAR_JOBS ?? '').trim().toLowerCase(),
)

export function initScheduler() {
  if (initialized) return
  initialized = true

  installWorkerLifecycle()
  console.log('[scheduler] Starting cron jobs (every minute)')

  // Hourly GHL sub-account auto-link scan. OFF unless
  // SUBACCOUNT_AUTOLINK_ENABLED=1 so a deploy changes nothing by itself.
  if (SUBACCOUNT_AUTOLINK_ENABLED) {
    let autolinkInFlight = false
    cron.schedule('17 * * * *', async () => {
      if (autolinkInFlight) return
      autolinkInFlight = true
      try {
        const r = await scanSubaccounts()
        console.log(`[scheduler] sub-account scan: linked ${r.linked.length}, needs review ${r.needsReview.length}, failed ${r.failed.length}`)
      } catch (err) {
        console.error('[scheduler] sub-account scan failed:', err)
      } finally {
        autolinkInFlight = false
      }
    })
  }

  // Hourly: copy each client's Whop billing onto Client.billingStatus
  // (src/lib/client-billing.ts). Read-only on Whop; one run at a time.
  cron.schedule('41 * * * *', async () => {
    try {
      const r = await syncClientBilling()
      if (!r.ok) console.warn(`[scheduler] client billing sync skipped: ${r.error}`)
      else console.log(`[scheduler] client billing sync: ${r.clients} clients, ${r.memberships} memberships, ${r.changed} changed`)
    } catch (err) {
      console.error('[scheduler] client billing sync failed:', err)
    }
  })

  // Tick every minute, check if any user's brief is due.
  cron.schedule('* * * * *', async () => {
    // One-time scheduled bulk-credential provisioning. Reads the
    // BULK_CREDENTIALS_FIRE_AT env var and an AppSetting record to
    // decide whether to fire. No-op when the env var is unset
    // (which is the steady-state after the 2026-06-01 roll-out).
    // Wrapped in its own try/catch so a failure here can't block
    // the rest of the tick — briefs, dispatches, syncs all
    // independent.
    try {
      await maybeRunScheduledBulkCredentials()
    } catch (err) {
      console.error('[scheduler] scheduled bulk-credentials check failed:', err)
    }

    if (Date.now() - lastDisputeReconcileAt >= DISPUTE_RECONCILE_MS && !disputeReconcileInFlight) {
      disputeReconcileInFlight = true
      lastDisputeReconcileAt = Date.now()
      void maybeReconcileDisputes()
        .catch((err) => console.error('[scheduler] dispute reconcile failed:', redactSecrets(err instanceof Error ? err.message : String(err))))
        .finally(() => {
          disputeReconcileInFlight = false
        })
    }

    // PPA bi-weekly invoicing — fire once during the 14:00 UTC hour
    // each day. Cheap no-op every other minute. Per-day key uses UTC
    // so the gate is deterministic regardless of which Render
    // instance handles the tick.
    try {
      const now = new Date()
      const utcHour = now.getUTCHours()
      const utcDay = now.toISOString().slice(0, 10) // YYYY-MM-DD
      if (
        utcHour === PPA_INVOICING_HOUR_UTC &&
        lastPpaInvoicingDayUtc !== utcDay &&
        !ppaInvoicingInFlight
      ) {
        ppaInvoicingInFlight = true
        try {
          const summary = await processPpaInvoicingForAllClients()
          lastPpaInvoicingDayUtc = utcDay
          console.log(
            `[scheduler] PPA invoicing run done: checked=${summary.clientsChecked} invoiced=${summary.clientsInvoiced} overflow=${summary.clientsOverflowed} empty=${summary.clientsEmpty} errors=${summary.errors.length}`,
          )
        } finally {
          ppaInvoicingInFlight = false
        }
      }
    } catch (err) {
      console.error('[scheduler] PPA invoicing tick failed:', err)
    }

    // Chat attachment expiry — fires once per UTC day at the
    // CHAT_EXPIRY_HOUR_UTC hour. Cheap query gated by the same
    // day-key pattern.
    try {
      const now = new Date()
      const utcHour = now.getUTCHours()
      const utcDay = now.toISOString().slice(0, 10)
      if (
        utcHour === CHAT_EXPIRY_HOUR_UTC &&
        lastChatExpiryDayUtc !== utcDay
      ) {
        const { deleted } = await expireOldChatAttachments()
        lastChatExpiryDayUtc = utcDay
        if (deleted > 0) {
          console.log(
            `[scheduler] chat attachment expiry done: deleted=${deleted}`,
          )
        }
      }
    } catch (err) {
      console.error('[scheduler] chat attachment expiry tick failed:', err)
    }

    if (LEGACY_SOLAR_JOBS) {
      // Vicidial list burn-down snapshots — once per UTC day. Walks
      // every dialer list and records its status counts so /leads can
      // chart depletion. In-flight guarded: N lists = N stats-page
      // fetches, which can outlive a tick on a slow dialer day.
      try {
        const now = new Date()
        const utcHour = now.getUTCHours()
        const utcDay = now.toISOString().slice(0, 10)
        if (
          utcHour === VICIDIAL_SNAPSHOT_HOUR_UTC &&
          lastVicidialSnapshotDayUtc !== utcDay &&
          !vicidialSnapshotInFlight
        ) {
          lastVicidialSnapshotDayUtc = utcDay
          vicidialSnapshotInFlight = true
          try {
            const result = await snapshotAllVicidialLists()
            console.log(
              `[scheduler] vicidial snapshots: ${result.snapshotted} written, ${result.failed} failed`,
            )
          } finally {
            vicidialSnapshotInFlight = false
          }
        }
      } catch (err) {
        console.error('[scheduler] vicidial snapshot tick failed:', err)
      }
    }

    try {
      await checkAndSendBriefs()
    } catch (err) {
      console.error('[scheduler] Brief check failed:', err)
    }

    if (LEGACY_SOLAR_JOBS) {
      // Reminder sync (every 5 min) + dispatch (every minute). Wrapped
      // in their own try/catch so a sheet read failure doesn't kill
      // the brief tick or the dispatch tick.
      try {
        const now = Date.now()
        if (now - lastReminderSyncAt >= REMINDER_SYNC_INTERVAL_MS) {
          lastReminderSyncAt = now
          const result = await syncRemindersFromSheet()
          if (
            result.upserted > 0 ||
            result.cancelled > 0 ||
            result.skippedDuplicatePhone > 0
          ) {
            console.log(
              `[scheduler] reminders sync: ${result.upserted} new, ${result.skippedPast} past, ${result.skippedDuplicatePhone} dupe-phone skipped, ${result.cancelled} cancelled (of ${result.scanned} scanned)`
            )
          }
        }
      } catch (err) {
        console.error('[scheduler] reminders sync failed:', err)
      }

      // Sheet→DB appointment import (every 5 min). In-flight guarded —
      // a full sheet read + per-row client resolution can outlast a
      // tick on a big sheet. Never touches reminders.
      if (!sheetImportInFlight) {
        const now = Date.now()
        if (now - lastSheetImportAt >= SHEET_IMPORT_INTERVAL_MS) {
          lastSheetImportAt = now
          sheetImportInFlight = true
          try {
            const result = await syncSheetAppointmentsToDb()
            if (result.imported > 0) {
              console.log(
                `[scheduler] sheet-import: ${result.imported} new appointments imported (${result.skippedExisting} already, ${result.skippedNoClient} no-client, ${result.skippedHubBooked} hub-booked) of ${result.scanned} scanned`,
              )
            }
          } catch (err) {
            console.error('[scheduler] sheet-import failed:', err)
          } finally {
            sheetImportInFlight = false
          }
        }
      }
    }

    // Tracker sheet -> DB tracker (src/lib/tracker). Off unless
    // TRACKER_SHEET_SYNC=1; read-only on the sheet; never throws.
    if (sheetSyncEnabled()) {
      const now = Date.now()
      if (now - lastTrackerSheetAt >= TRACKER_SHEET_INTERVAL_MS && !trackerSheetInFlight) {
        lastTrackerSheetAt = now
        trackerSheetInFlight = true
        void backfillFromSheet({ dryRun: false, actor: 'sheet-sync' })
          .then((r) => {
            if (r.error) console.warn(`[scheduler] tracker sheet sync: ${r.error}`)
            else if (r.counts.create || r.counts.update) console.log(`[scheduler] tracker sheet sync: ${r.counts.create} created, ${r.counts.update} updated`)
          })
          .catch((err) => console.error('[scheduler] tracker sheet sync failed:', err))
          .finally(() => {
            trackerSheetInFlight = false
          })
      }
    }

    // Onboarding sheet -> Hub (fire-and-forget; never throws).
    {
      const now = Date.now()
      if (now - lastOnboardingSheetAt >= ONBOARDING_SHEET_INTERVAL_MS && !onboardingSheetInFlight) {
        lastOnboardingSheetAt = now
        onboardingSheetInFlight = true
        void reconcileOnboardingSheet()
          .then((r) => {
            if (r.imported.length) {
              console.log(`[scheduler] onboarding sheet: recovered ${r.imported.length} submission(s) the webhook never delivered`)
            } else if (r.error) {
              console.warn(`[scheduler] onboarding sheet: ${r.error}`)
            }
          })
          .catch((err) => console.error('[scheduler] onboarding sheet reconcile failed:', err))
          .finally(() => {
            onboardingSheetInFlight = false
          })
      }
    }

    // Lead-alert snapshot -> No EIN sub-accounts (fire-and-forget).
    {
      const now = Date.now()
      if (now - lastLeadAlertInstallAt >= LEAD_ALERT_INSTALL_INTERVAL_MS && !leadAlertInstallInFlight) {
        lastLeadAlertInstallAt = now
        leadAlertInstallInFlight = true
        void sweepLeadAlertInstalls()
          .then((r) => {
            if (r.attempted) {
              console.log(`[scheduler] lead-alert install: ${r.installed} installed, ${r.failed} failed (of ${r.attempted})`)
            }
          })
          .catch((err) => console.error('[scheduler] lead-alert install failed:', err))
          .finally(() => {
            leadAlertInstallInFlight = false
          })
      }
    }

    // GHL sub-account browser worker. Off unless
    // GHL_SUBACCOUNT_WORKER_ENABLED is set; a no-op tick otherwise.
    // Fire-and-forget so a multi-minute browser run doesn't hold the
    // rest of this minute's jobs. One in-flight tick per process.
    void runGhlSubaccountWorkerTick()
      .then((r) => {
        if (r.claimed || r.enqueued || r.outcome) {
          console.log(`[scheduler] ghl sub-account worker: ${JSON.stringify(r)}`)
        }
      })
      .catch((err) => console.error('[scheduler] ghl sub-account worker failed:', err))

    // SEO engine (Hub -> SEO). Every tick: enqueue the week's runs once the
    // schedule is due (off by default, set in the Hub), poll runs waiting on
    // a build or a publish, and advance one run. Fire-and-forget; the engine
    // shares one in-flight tick per process and leases each run in the DB.
    void runSeoTick()
      .then((r) => {
        if (r.enqueued || r.failed) {
          console.log(`[scheduler] seo: ${r.enqueued} enqueued, ${r.advanced} advanced, ${r.failed} failed`)
        }
      })
      .catch((err) => console.error('[scheduler] seo tick failed:', err))

    // New Lovable projects -> GitHub: once a day from 13:00 UTC, flag the ones
    // not connected yet and link the repos of the ones that are. Fire-and-forget.
    void maybeRunLovableGitWatch()
      .then((r) => {
        if (r) {
          console.log(
            `[scheduler] lovable git watch: ${r.error ? `failed: ${r.error}` : r.started ? 'baseline taken' : `${r.newProjects} new, ${r.needsGithub} need GitHub, ${r.connected} connected, ${r.attached} linked`}`,
          )
        }
      })
      .catch((err) => console.error('[scheduler] lovable git watch failed:', err))

    // SEO site watch: once a day from 14:00 UTC, re-check every live site and
    // its posts from the outside plus Search Console, and post one digest.
    // Every half hour, alert once per merged run that still isn't live a day later.
    void maybeRunSeoWatch()
      .then((r) => {
        if (r) console.log(`[scheduler] seo watch: ${r.sites} sites, ${r.problems.length} problems (${r.newCount} new)`)
      })
      .catch((err) => console.error('[scheduler] seo watch failed:', err))
    // Google Business Profile: look on Google Maps for clients who need one (a few a
    // minute until all are checked), and send the setup pages people queued (daytime there).
    void maybeCheckListings()
      .then((n) => {
        if (n) console.log(`[scheduler] google profile: ${n} client(s) checked on Google Maps`)
      })
      .catch((err) => console.error('[scheduler] google profile Maps check failed:', err))
    void maybeSendQueuedSetups()
      .then((n) => {
        if (n) console.log(`[scheduler] google profile: ${n} setup page(s) sent`)
      })
      .catch((err) => console.error('[scheduler] google profile setup pages failed:', err))
    // Google Business Profile: remind owners who were texted the verification
    // checklist and still haven't verified (every 3 days, daytime where they are).
    void maybeSendGbpReminders()
      .then((n) => {
        if (n) console.log(`[scheduler] google profile: ${n} verification reminder(s) texted`)
      })
      .catch((err) => console.error('[scheduler] google profile reminders failed:', err))
    // Connect Google: keep the profiles owners connected up to date, each once a day (nothing while it's switched off).
    void maybeSyncGoogleProfiles()
      .then((r) => {
        if (r) console.log(`[scheduler] google connect: ${r.synced} profile(s) checked, ${r.changes} change(s)`)
      })
      .catch((err) => console.error('[scheduler] google connect failed:', err))
    // Lovable ↔ GitHub: nudge Lovable when it misses an engine merge, and merge
    // edits it parked on lovable-sync back into main (every 10 min).
    void maybeHealLovableSync()
      .then((r) => {
        if (r.nudged || r.merged || r.conflicts) console.log(`[scheduler] lovable sync: ${r.nudged} nudged, ${r.merged} merged, ${r.conflicts} conflict(s)`)
      })
      .catch((err) => console.error('[scheduler] lovable sync check failed:', err))
    // Domain guard: every live client site names its own domain in its canonical
    // links and sitemap; fixes the code and publishes it when not (free, no Claude).
    void maybeRunDomainGuard()
      .then((r) => {
        if (r?.fixed) console.log(`[scheduler] domain guard: ${r.fixed} site(s) now name their own domain`)
      })
      .catch((err) => console.error('[scheduler] domain guard failed:', err))
    // Churn's redirect in a site's code (domains not on Porkbun): publish it in Lovable once
    // Lovable has the merge, then check the domain answers 302 (or the site, after Un-churn).
    void maybeRunChurnSites()
      .then((n) => {
        if (n) console.log(`[scheduler] churn site redirects: ${n} stepped`)
      })
      .catch((err) => console.error('[scheduler] churn site redirects failed:', err))
    // SEO work log: once a day, copy our SEO commits on each client's site repo into the
    // hashed service ledger, so dispute packets can show the work (read-only on GitHub), then
    // look up every logged blog post on its site, so one that's gone is no longer called published.
    void maybeSyncAllSeoWork()
      .then((r) => {
        if (r) console.log(`[scheduler] seo work log: ${r.added} new entr${r.added === 1 ? 'y' : 'ies'} across ${r.clients} client(s); ${r.posts} posts checked, ${r.gone} no longer live, ${r.changed} changed`)
      })
      .catch((err) => console.error('[scheduler] seo work log failed:', err))
    // Whop: text Alex and Ethan about new memberships (checks every 5 min).
    void maybeAlertWhopSignups()
      .then((n) => {
        if (n) console.log(`[scheduler] whop: ${n} new sign-up(s) texted`)
      })
      .catch((err) => console.error('[scheduler] whop sign-up check failed:', err))
    // Tagada: the same for new subscriptions there (its own five minutes).
    void maybeAlertTagadaPayments()
      .then((n) => {
        if (n) console.log(`[scheduler] tagada: ${n} new payment(s) texted`)
      })
      .catch((err) => console.error('[scheduler] tagada payment check failed:', err))
    // Stripe: the net under the sign-up webhook. A completed trial checkout nobody announced is texted within 5 minutes.
    void maybePollStripeSignups()
      .then((n) => {
        if (n) console.log(`[scheduler] stripe: ${n} sign-up(s) the webhook missed, texted`)
      })
      .catch((err) => console.error('[scheduler] stripe sign-up poll failed:', err))
    // Trials with no onboarding form: reminder emails from alex@leadgenisys.com on days 3, 6 and 10 (every 30 min, 9 AM–6 PM ET).
    void maybeSendOnboardingReminders()
      .then((n) => {
        if (n) console.log(`[scheduler] onboarding: ${n} reminder email(s) sent`)
      })
      .catch((err) => console.error('[scheduler] onboarding reminder emails failed:', err))
    // Clients who've filled out onboarding: their contact in Lead Genisys's GHL gets the "onboarded" tag (every 5 min, off until switched on).
    void maybeTagOnboarded()
      .then((n) => {
        if (n) console.log(`[scheduler] onboarded tag: ${n} GHL contact(s) tagged`)
      })
      .catch((err) => console.error('[scheduler] onboarded tag failed:', err))
    // New clients' first Genisys OS logins that a restart cut off between the form and the messages (every 2 min; none while it's switched off).
    void maybeFinishFirstLogins()
      .then((n) => {
        if (n) console.log(`[scheduler] first logins: ${n} picked up`)
      })
      .catch((err) => console.error('[scheduler] first logins failed:', err))
    // Stripe sign-up gate: can the Hub ask Stripe, are the Vault entries there (every 6 h; says so in Slack once it works, and when it breaks).
    void maybeCheckStripeOnboarding().catch((err) => console.error('[stripe-onboarding] self-check:', err))
    // Win-back: messages due on failed trial-end conversions, behind every gate
    // (approval, dry run, kill switch, 9 AM–7 PM ET). A no-op until WINBACK_ENABLED=true.
    void maybeRunWinback()
      .then((r) => {
        if (r && (r.sent || r.dryRun)) console.log(`[scheduler] winback: ${r.sent} sent, ${r.dryRun} dry-run, ${r.deferred} deferred, ${r.held} held`)
      })
      .catch((err) => console.error('[scheduler] winback failed:', err))
    // Failed subscription payments: one text per invoice with Stripe's payment page (every 5 min, 11 AM–8 PM ET). Off until switched on.
    void maybeSendCardUpdateTexts()
      .then((n) => {
        if (n) console.log(`[scheduler] card texts: ${n} sent`)
      })
      .catch((err) => console.error('[scheduler] card texts failed:', err))
    // The $297 invoices on the day a client's trial or month ends, paid on Whop (every 5 min; sends 11 AM–8 PM ET, only once switched on).
    void maybeSendRenewalInvoices()
      .then((r) => {
        if (r?.sent) console.log(`[scheduler] renewal invoices: ${r.sent} sent, ${r.held} held`)
      })
      .catch((err) => console.error('[scheduler] renewal invoices failed:', err instanceof Error ? err.message : String(err)))
    // Follow-ups on the unpaid ones: two the next day, a last notice the day after (every 5 min, 11 AM–8 PM ET, its own switch).
    void maybeChaseInvoices()
      .then((n) => {
        if (n) console.log(`[scheduler] renewal follow-ups: ${n} sent`)
      })
      .catch((err) => console.error('[scheduler] renewal follow-ups failed:', err instanceof Error ? err.message : String(err)))
    // Support tickets: texts to clients kept for their morning, and one reminder to Alex and Ethan per ticket waiting a business day (every 5 min).
    void maybeRunSupport()
      .then((r) => {
        if (r && (r.texts || r.reminded)) console.log(`[scheduler] support: ${r.texts} held texts sent, ${r.reminded} tickets reminded about`)
      })
      .catch((err) => console.error('[scheduler] support failed:', err instanceof Error ? err.message : String(err)))
    // Free trials on Tagada: finish any $1 card check left halfway (cancel the $1, start the trial), and the email a week before the first $297 (every 2 min; nothing to do while sign-ups are on Whop).
    void maybeSweepHolds()
      .then((r) => {
        if (r && (r.finished || r.reminded)) console.log(`[scheduler] card checks: ${r.finished} finished, ${r.reminded} trial-ending emails`)
      })
      .catch((err) => console.error('[scheduler] card checks failed:', err instanceof Error ? err.message : String(err)))
    // Render monitor: failed deploys, error logs, health check → text Ethan (every 5 min, RENDER_MONITOR_ENABLED=1).
    void maybeRunRenderMonitor()
      .then((r) => {
        if (r?.problems.length) console.log(`[scheduler] render monitor: ${r.problems.length} problem(s), ${r.sent} text(s) sent`)
      })
      .catch((err) => console.error('[scheduler] render monitor failed:', err instanceof Error ? err.message : String(err)))
    // Twilio: is our account active, and how much money is left? (every 15 min; the Office shows the warning)
    void maybeWatchTwilio()
      .then((w) => {
        const warning = w && twilioWarning(w, new Date())
        if (warning) console.warn(`[scheduler] twilio: ${warning.text}`)
      })
      .catch((err) => console.error('[scheduler] twilio watch failed:', err instanceof Error ? err.message : String(err)))
    // Genisys OS: resume automation runs whose wait is over, and check
    // toll-free verifications Twilio is still reviewing (every 30 min).
    void recoverStuckRuns()
      .then(() => resumeDueRuns())
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} automation run(s) resumed`)
      })
      .catch((err) => console.error('[scheduler] genisys-os runs failed:', err))
    // Website form submissions still waiting for the spam screen (a restart dropped them, or Claude was down).
    void sweepScreening()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} form submission(s) screened`)
      })
      .catch((err) => console.error('[scheduler] genisys-os form screen failed:', err))
    void maybeResumeImports()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: resumed ${n} GoHighLevel import(s)`)
      })
      .catch((err) => console.error('[scheduler] genisys-os import resume failed:', err))
    // Client sub-accounts brought up to the client kit, once per kit version.
    void maybeUpgradeClientAccounts()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} client sub-account(s) brought up to the client kit`)
      })
      .catch((err) => console.error('[scheduler] genisys-os client kit upgrade failed:', err))
    // Once: each sub-account's Business Profile gets the Google Business Profile link the Hub already knows.
    void maybeFillGoogleProfileLinks()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} sub-account(s) given their Google Business Profile link`)
      })
      .catch((err) => console.error('[scheduler] genisys-os Google profile links failed:', err))
    // Once: each sub-account's Website (the free-quote link in its texts) becomes the site linked in Clients.
    void maybeWebsitesFollowSites()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} sub-account(s) now link the site we built in their texts`)
      })
      .catch((err) => console.error('[scheduler] genisys-os websites → site failed:', err))
    // Once: existing review workflows get the 2026-11-16 fixes (Job Completed starts the request, no gift-card draw, promotions marked).
    void maybeFixReviewWorkflows()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} review workflow(s) updated`)
      })
      .catch((err) => console.error('[scheduler] genisys-os review workflow update failed:', err))
    // Once: the kit's opt-out workflow stops switching texting off on any reply with "no" in it (2026-11-24).
    void maybeFixOptoutTriggers()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} opt-out workflow(s) updated`)
      })
      .catch((err) => console.error('[scheduler] genisys-os opt-out workflow update failed:', err))
    // Once: the kit's missed-call workflow tells the owner first, so a night-time call isn't held for the morning (2026-12-21).
    void maybeFixMissedCallAlerts()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} missed-call workflow(s) now tell the owner first`)
      })
      .catch((err) => console.error('[scheduler] genisys-os missed-call workflow update failed:', err))
    // Once: notes saved under the old name (Hell-level) read Genisys OS, and hidden Office items stay hidden.
    void maybeRenameSavedNotes()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} saved note(s) renamed from the old name`)
      })
      .catch((err) => console.error('[scheduler] genisys-os saved notes rename failed:', err))
    // Once: client quote forms drop the "Privacy policy · Texting terms" line under the form (now off by default).
    void maybeHideQuoteFormLegalLinks()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} quote form(s) no longer show the links under the form`)
      })
      .catch((err) => console.error('[scheduler] genisys-os quote form links failed:', err))
    // Twice a day: privacy and terms links follow the site set for the client in Clients.
    void maybeSyncLegalLinks()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} sub-account(s) now link their site's privacy and terms pages`)
      })
      .catch((err) => console.error('[scheduler] genisys-os legal links failed:', err))
    // Google Calendar changes (moves, deletions, new busy time), read every 10 minutes in case a push went missing.
    void maybeSyncGoogleCalendars()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} Google Calendar change(s) read`)
      })
      .catch((err) => console.error('[scheduler] genisys-os google calendar sync failed:', err))
    // GHL webhook triggers imported before Genisys OS had them get URLs of their own, once.
    void maybeUpgradeWebhookTriggers()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} workflow(s) given inbound webhook URLs`)
      })
      .catch((err) => console.error('[scheduler] genisys-os webhook trigger upgrade failed:', err))
    // Email set up on a domain whose records aren't through yet: checked every 5 minutes.
    void checkPendingEmail().catch((err) => console.error('[scheduler] genisys-os email check failed:', err))
    // Sub-accounts with a website and no logo get their site's, and every logo is kept the Hub's own copy (twice a day).
    void maybeFillLogos()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} logo(s) found or copied from client websites`)
      })
      .catch((err) => console.error('[scheduler] genisys-os logos failed:', err))
    void maybeRefreshVerifications()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} toll-free verification(s) changed status`)
      })
      .catch((err) => console.error('[scheduler] genisys-os verification check failed:', err))
    // Toll-free number questions for new clients, interrupted purchases, and texting verification once a site is in.
    void maybeSweepNumberRequests()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} toll-free number request(s) moved on`)
      })
      .catch((err) => console.error('[scheduler] genisys-os number requests failed:', err))
    // Domain questions for new clients the onboarding hook missed, and purchases a restart interrupted.
    void maybeSweepDomainRequests()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} domain question(s) moved on`)
      })
      .catch((err) => console.error('[scheduler] genisys-os domain requests failed:', err))
    // Website builds: carry each on (a step a restart cut off, Lovable to check on), and ask about new sub-accounts the onboarding hook missed.
    void maybeSweepSiteRequests()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} website build(s) moved on`)
      })
      .catch((err) => console.error('[scheduler] genisys-os website builds failed:', err))
    // Photos clients text to Lead Genisys's GHL line: read every 2 minutes (live Hub only), asked about in the Office.
    void maybeRunPhotoTexts().catch((err) => console.error('[scheduler] photo texts failed:', err))
    // And the ones they email (attached, or as Drive links): same question, same feed.
    void maybeRunPhotoEmails().catch((err) => console.error('[scheduler] photo emails failed:', err))
    // Sites → Changes Board: once a day from 7 AM ET, read alex@'s email and clients' texts to the GHL line for website changes they asked for (live Hub only).
    void maybeScanSiteChanges().catch((err) => console.error('[scheduler] site changes scan failed:', err))
    // Changes Board tickets sent to Lovable: ask Lovable where it is, check GitHub when it's done (live Hub only).
    void maybeSweepImplements()
      .then((n) => {
        if (n) console.log(`[scheduler] site changes: ${n} ticket(s) moved on by Lovable`)
      })
      .catch((err) => console.error('[scheduler] site changes implement sweep failed:', err))
    // Client sites moving from GoHighLevel's form and chat to Genisys OS's: only the ones a person queued.
    void maybeSweepWidgetSwaps()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} site form-and-chat swap(s) moved on`)
      })
      .catch((err) => console.error('[scheduler] genisys-os form-and-chat swaps failed:', err))
    // Calendar notifications: reminders before appointments and follow-ups after.
    void maybeSendCalendarReminders()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} calendar reminder(s) sent`)
      })
      .catch((err) => console.error('[scheduler] genisys-os calendar reminders failed:', err))
    // A2P registrations for local numbers: brand next, then the campaign, then the carriers' answer.
    void maybeAdvanceA2p()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} A2P registration(s) moved on`)
      })
      .catch((err) => console.error('[scheduler] genisys-os A2P check failed:', err))
    // Domain transfers in progress (every 30 min) and expiry dates (twice a day).
    void maybeRefreshDomains()
      .then((n) => {
        if (n) console.log(`[scheduler] genisys-os: ${n} domain transfer(s) moved on`)
      })
      .catch((err) => console.error('[scheduler] genisys-os domain check failed:', err))
    void maybeCheckStalePublishes()
      .then((n) => {
        if (n) console.log(`[scheduler] seo: ${n} merged run(s) still not live after a day`)
      })
      .catch((err) => console.error('[scheduler] seo publish check failed:', err))

    // County backfill (fire-and-forget) — drains existing appointments
    // missing a county a batch at a time. Concurrent with the rest of
    // the tick so it never delays reminder dispatch; no-op once the
    // backlog is empty. Writes only the county field.
    if (!countyBackfillInFlight) {
      countyBackfillInFlight = true
      void backfillMissingCounties(COUNTY_BACKFILL_BATCH)
        .then((r) => {
          if (r.filled > 0 || r.unresolved > 0) {
            console.log(
              `[scheduler] county backfill: ${r.filled} filled, ${r.unresolved} no-county, ${r.remaining} remaining`,
            )
          }
          if (r.likelyConfigError) {
            console.error(
              '[scheduler] county backfill: whole batch failed to geocode — check "Google Maps Key" vault entry + Geocoding API enablement',
            )
          }
        })
        .catch((err) =>
          console.error('[scheduler] county backfill failed:', err),
        )
        .finally(() => {
          countyBackfillInFlight = false
        })
    }

    if (LEGACY_SOLAR_JOBS) {
      try {
        const result = await dispatchDueReminders()
        if (result.attempted > 0) {
          // quietHoursHeld + staleSkipped surface in every tick log so
          // I can spot "lots of rows holding overnight, then a spike of
          // stale skips at 08:00" patterns without needing a separate
          // admin panel. Hiding the zeroes would help nothing.
          console.log(
            `[scheduler] reminders dispatch: ${result.sent} sent, ${result.failed} failed, ${result.quietHoursHeld} held (quiet hours), ${result.staleSkipped} skipped (stale) (of ${result.attempted} attempted)`,
          )
        }
      } catch (err) {
        console.error('[scheduler] reminders dispatch failed:', err)
      }

      // Client-channel delivery sync — posts new sheet rows to the
      // configured Slack channel for each client. Cheap no-op when
      // no client has slackChannelId set.
      try {
        const now = Date.now()
        if (now - lastClientDeliverySyncAt >= CLIENT_DELIVERY_SYNC_INTERVAL_MS) {
          lastClientDeliverySyncAt = now
          const result = await syncClientDeliveriesFromSheet()
          // Heartbeat-log every 5-min tick (not just on activity) so a
          // test "I made a new appointment, will it auto-deliver?" has
          // a clear log line to grep for in Render. Without it, a
          // silently-skipped row was indistinguishable from a cron
          // that never ran.
          console.log(
            `[scheduler] client-delivery sync: ${result.delivered} delivered (${result.inferred} via state inference), ${result.failed} failed, ${result.skipped} skipped, ${result.unrouted} unrouted, ${result.ambiguous} ambiguous (of ${result.scanned} scanned)`
          )
        }
      } catch (err) {
        console.error('[scheduler] client-delivery sync failed:', err)
      }

      // Client Alerts SMS sync — sends an SMS to each client's
      // contactPhone when new appointments land. Independent from the
      // Slack tick above so a Slack outage doesn't suppress SMS, and
      // an SMS / GHL outage doesn't suppress Slack. The sync itself
      // exits early when ClientAlertsConfig.enabled is false, so the
      // heartbeat will read all-zeros until admin flips it on.
      try {
        const now = Date.now()
        if (now - lastClientAlertSyncAt >= CLIENT_ALERT_SYNC_INTERVAL_MS) {
          lastClientAlertSyncAt = now
          const result = await syncClientAlertsFromSheet()
          console.log(
            `[scheduler] client-alert sync: ${result.delivered} delivered (${result.inferred} via state inference), ${result.failed} failed, ${result.skipped} skipped, ${result.unrouted} unrouted, ${result.ambiguous} ambiguous (of ${result.scanned} scanned)`
          )
        }
      } catch (err) {
        console.error('[scheduler] client-alert sync failed:', err)
      }

      // Pending-alert dispatch (every minute). Fires DB-driven alerts
      // whose 30-min buffer expired — gives Mary a window to fix typos
      // / re-edit before the client gets pinged. Independent from the
      // sheet sync above so neither path can starve the other.
      try {
        const result = await dispatchPendingClientAlerts()
        if (result.attempted > 0) {
          console.log(
            `[scheduler] client-alert dispatch: ${result.delivered} delivered, ${result.failed} failed, ${result.skipped} skipped (of ${result.attempted} due)`,
          )
        }
      } catch (err) {
        console.error('[scheduler] client-alert dispatch failed:', err)
      }

      // Client Email Alerts — third channel (Slack + SMS + email). Same
      // 5-min sheet sync cadence as the other two; the sync exits early
      // when the master toggle is off OR no client has opted in, so
      // the heartbeat reads all-zeros when only Spring Solar is on
      // and no new bookings landed this tick.
      try {
        const now = Date.now()
        if (now - lastClientEmailAlertSyncAt >= CLIENT_EMAIL_ALERT_SYNC_INTERVAL_MS) {
          lastClientEmailAlertSyncAt = now
          const result = await syncClientEmailAlertsFromSheet()
          console.log(
            `[scheduler] client-email-alert sync: ${result.delivered} delivered (${result.inferred} via state inference), ${result.failed} failed, ${result.skipped} skipped, ${result.unrouted} unrouted, ${result.ambiguous} ambiguous (of ${result.scanned} scanned)`,
          )
        }
      } catch (err) {
        console.error('[scheduler] client-email-alert sync failed:', err)
      }

      // Pending email-alert dispatch (every minute) — mirror of the
      // SMS dispatcher. Fires queued alerts whose 30-min buffer expired.
      try {
        const result = await dispatchPendingClientEmailAlerts()
        if (result.attempted > 0) {
          console.log(
            `[scheduler] client-email-alert dispatch: ${result.delivered} delivered, ${result.failed} failed, ${result.skipped} skipped (of ${result.attempted} due)`,
          )
        }
      } catch (err) {
        console.error('[scheduler] client-email-alert dispatch failed:', err)
      }

      // Client message Slack alerts. Scans the Genisys GHL sub-account
      // every minute for new inbound messages from registered clients
      // and posts a one-line ping to #genisys-alerts so the team can
      // respond fast. Reminder-system threads are excluded server-side.
      //
      // Wrapped in clientMessageAlertInFlight guard so a slow GHL fetch
      // (which can push one tick past the 60s mark) doesn't cause the
      // next tick to start a second concurrent scan — that race was the
      // source of the "Unique constraint failed" prisma:error stacks we
      // were chasing in the logs.
      if (clientMessageAlertInFlight) {
        // Previous tick still running. Skip silently — no log line so we
        // don't spam under sustained slowness; the next free tick will
        // pick things up.
      } else {
        const now = Date.now()
        if (
          now - lastClientMessageAlertAt >=
          CLIENT_MESSAGE_ALERT_INTERVAL_MS
        ) {
          lastClientMessageAlertAt = now
          clientMessageAlertInFlight = true
          try {
            const result = await syncClientMessageAlerts()
            if (result.alerted > 0 || result.failed > 0) {
              console.log(
                `[scheduler] client-msg alert: ${result.alerted} new, ${result.skipped} already-alerted, ${result.outbound} our-replies, ${result.unmatched} non-client, ${result.failed} failed (of ${result.scanned} scanned)`,
              )
            }
          } catch (err) {
            console.error('[scheduler] client-msg alert failed:', err)
          } finally {
            clientMessageAlertInFlight = false
          }
        }
      }

      // Reminder-reply alerts — customer replies (especially the
      // day-before "Reply Y/N" ask) on reminder SMS threads. Mirror
      // image of the client-msg alert stream: that one excludes
      // reminder conversations, this one alerts only on them. Kept as
      // separate jobs so each stream's failures + logs stay isolated.
      if (!reminderReplyAlertInFlight) {
        const now = Date.now()
        if (now - lastReminderReplyAlertAt >= REMINDER_REPLY_ALERT_INTERVAL_MS) {
          lastReminderReplyAlertAt = now
          reminderReplyAlertInFlight = true
          try {
            const result = await syncReminderReplyAlerts()
            if (result.alerted > 0 || result.failed > 0) {
              console.log(
                `[scheduler] reminder-reply alert: ${result.alerted} new (${result.negative} negative), ${result.skipped} already-alerted, ${result.outbound} our-sends, ${result.failed} failed (of ${result.watched} watched)`,
              )
            }
          } catch (err) {
            console.error('[scheduler] reminder-reply alert failed:', err)
          } finally {
            reminderReplyAlertInFlight = false
          }
        }
      }
    }

    // Gmail Inbox + Sent auto-sync (every 12h). Pulls fresh messages
    // for every connected Gmail account into the Email table so the
    // /inbox + /outbox views don't depend on someone clicking Sync.
    // Same per-account error isolation as the manual /api/gmail/sync
    // route — one account's auth failure (e.g. expired refresh token)
    // never blocks the others.
    if (!gmailSyncInFlight) {
      const now = Date.now()
      if (now - lastGmailSyncAt >= GMAIL_SYNC_INTERVAL_MS) {
        lastGmailSyncAt = now
        gmailSyncInFlight = true
        // Fire-and-forget — Gmail sync can take 30-60s on first-pull
        // accounts, and we don't want to block the rest of the cron
        // tick (briefs, dispatch, etc.) waiting on it. The next
        // tick's in-flight guard prevents overlap.
        ;(async () => {
          try {
            const accounts = await listConnectedAccounts()
            if (accounts.length === 0) return
            // Bump maxResults from the API default (50) to give
            // headroom for high-volume accounts between syncs. 100
            // is well under Gmail's rate limit and covers ~12h on
            // even the busiest inboxes we have.
            const MAX = 100
            let totalInboxNew = 0
            let totalSentNew = 0
            const errors: Array<{ email: string; error: string }> = []
            for (const acct of accounts) {
              try {
                const inboxResult = await syncInbox(acct.email, MAX)
                const sentResult = await syncSent(acct.email, MAX)
                // syncInbox / syncSent currently return { synced,
                // skipped } — defensive about that contract so a
                // future refactor doesn't crash the cron.
                const inboxNew = (inboxResult as { synced?: number })
                  ?.synced ?? 0
                const sentNew = (sentResult as { synced?: number })
                  ?.synced ?? 0
                totalInboxNew += inboxNew
                totalSentNew += sentNew
              } catch (err) {
                const message =
                  err instanceof Error ? err.message : 'sync failed'
                errors.push({ email: acct.email, error: message })
                console.error(
                  `[scheduler] gmail sync failed for ${acct.email}:`,
                  message,
                )
              }
            }
            console.log(
              `[scheduler] gmail sync: ${totalInboxNew} new inbox + ${totalSentNew} new sent across ${accounts.length} account${accounts.length === 1 ? '' : 's'}${errors.length ? `, ${errors.length} failed` : ''}`,
            )
          } catch (err) {
            console.error('[scheduler] gmail sync (outer) failed:', err)
          } finally {
            gmailSyncInFlight = false
          }
        })()
      }
    }
  })
}

async function checkAndSendBriefs() {
  const schedules = await prisma.scheduledSms.findMany({
    where: { enabled: true },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          name: true,
          timezone: true,
          phoneNumber: true,
        },
      },
    },
  })

  for (const schedule of schedules) {
    const { user } = schedule
    if (!user.email) continue

    const now = new Date()
    // Per-schedule timezone overrides the owner's — critical when admin
    // and recipient live in different time zones (e.g. Alex in ET
    // scheduling Ethan's brief at 9 AM PT).
    const effectiveTz =
      schedule.timezone || user.timezone || 'America/New_York'
    const userTime = now.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: effectiveTz,
    })
    if (userTime !== schedule.timeOfDay) continue

    // Atomic claim before send — prevents double-delivery when two
    // scheduler instances overlap during a rolling deploy, or when a
    // container restart replays the same minute. Only one updateMany
    // call per schedule-per-UTC-day can match (lastSentAt < todayStart).
    // Whoever wins the update actually sends; losers see count=0 and skip.
    const todayStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    )
    const claim = await prisma.scheduledSms.updateMany({
      where: {
        id: schedule.id,
        OR: [
          { lastSentAt: null },
          { lastSentAt: { lt: todayStart } },
        ],
      },
      data: { lastSentAt: now },
    })
    if (claim.count === 0) continue

    try {
      if (schedule.channel === 'ghl_sms') {
        const phone = schedule.recipientPhone || user.phoneNumber
        if (!phone) {
          console.warn(
            `[scheduler] Skipping GHL SMS brief for ${user.email}: no phone configured`
          )
          continue
        }
        // SMS greeting uses the recipient's name, not the schedule owner's.
        // Prefer the Notion assignee (it IS the recipient in the common case),
        // fall back to the owner's first name when the schedule has no assignee.
        const firstName =
          schedule.notionAssignee?.trim().split(/\s+/)[0] ||
          user.name?.trim().split(/\s+/)[0]
        console.log(
          `[scheduler] Sending GHL SMS brief to ${phone} (owner: ${user.email})`
        )
        await buildAndSendSmsBrief({
          phone,
          firstName,
          notionAssignee: schedule.notionAssignee,
          // Prefer the schedule's explicit timezone (set when admin schedules
          // for a recipient in a different tz than themselves), fall back to
          // the owner's profile timezone. Matches how fire-time is computed.
          timeZone: schedule.timezone || user.timezone,
        })
      } else {
        console.log(`[scheduler] Sending Slack brief to ${user.email}`)
        await buildAndSendBrief(user.email)
      }
      console.log(`[scheduler] Brief sent for ${user.email}`)
    } catch (err) {
      console.error(
        `[scheduler] Failed to send brief for ${user.email}:`,
        err
      )
      // We've already claimed today's slot. Intentional trade-off: a
      // failed send loses that day's brief rather than risk a double-send
      // by rolling back the claim (if the send started but the response
      // was lost, we can't tell whether the SMS actually went out).
    }
  }
}
