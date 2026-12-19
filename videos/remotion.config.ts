// Remotion settings for `npm run studio`; scripts/render.mjs passes the same ones to the renderer.
import { Config } from '@remotion/cli/config'

Config.setVideoImageFormat('jpeg')
Config.setJpegQuality(92)
Config.setOverwriteOutput(true)
