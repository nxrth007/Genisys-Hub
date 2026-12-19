import React from 'react'
import { Composition } from 'remotion'
import { CapturedWalkthrough, type CapturedSpec } from './kit/captured'
import { buildTimeline, FPS, HEIGHT, loadCapture, loadVoice, WIDTH, type CaptureManifest, type VoiceIndex } from './kit/timeline'
import { TITLES } from './narration.js'
import { CONTACTS_PIPELINE } from './videos/ContactsPipeline'
import { CONVERSATIONS } from './videos/Conversations'
import { GBP_SCENES, GbpSetup } from './videos/GbpSetup'
import { INSTALL_APP } from './videos/InstallApp'
import { MANUAL_APPOINTMENT } from './videos/ManualAppointment'

type VoiceProps = { voice: VoiceIndex | null }
type CapturedProps = { voice: VoiceIndex | null; capture: CaptureManifest | null }

/** The Genisys OS videos: real screens (npm run capture) under the narration. */
const CAPTURED: Record<string, CapturedSpec> = {
  'manual-appointment': MANUAL_APPOINTMENT,
  conversations: CONVERSATIONS,
  'contacts-pipeline': CONTACTS_PIPELINE,
  'install-app': INSTALL_APP,
}

const titles = TITLES as Record<string, string>

const COMPONENTS: Record<string, React.FC<CapturedProps>> = Object.fromEntries(
  Object.entries(CAPTURED).map(([id, spec]) => {
    const Video: React.FC<CapturedProps> = ({ voice, capture }) => <CapturedWalkthrough spec={spec} title={titles[id]} voice={voice} capture={capture} />
    return [id, Video]
  }),
)

/** Each video is as long as its narration says: the scenes are timed from the recorded lines. */
export const Root: React.FC = () => (
  <>
    <Composition
      id="gbp-setup"
      component={GbpSetup}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
      durationInFrames={FPS * 60}
      defaultProps={{ voice: null } as VoiceProps}
      calculateMetadata={async () => {
        const voice = await loadVoice('gbp-setup')
        return { durationInFrames: Math.ceil(buildTimeline(voice, GBP_SCENES).total * FPS), props: { voice } }
      }}
    />
    {Object.entries(CAPTURED).map(([id, spec]) => (
      <Composition
        key={id}
        id={id}
        component={COMPONENTS[id]}
        fps={FPS}
        width={WIDTH}
        height={HEIGHT}
        durationInFrames={FPS * 40}
        defaultProps={{ voice: null, capture: null } as CapturedProps}
        calculateMetadata={async () => {
          const [voice, capture] = await Promise.all([loadVoice(id), loadCapture(id)])
          return { durationInFrames: Math.ceil(buildTimeline(voice, spec.scenes(capture)).total * FPS), props: { voice, capture } }
        }}
      />
    ))}
  </>
)
