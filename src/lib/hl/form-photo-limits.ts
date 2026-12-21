/**
 * What the photo picker on a website form and the server that takes the photos agree on
 * (./form-photos.ts, components/genisys-os/photo-field.tsx). No imports: the browser loads this.
 */

/** Photos one submission can carry. */
export const MAX_FORM_PHOTOS = 6
/** The multipart field the photos post as, repeated. The underscore keeps it clear of a form field called "Photos". */
export const FORM_PHOTOS_KEY = '_photos'
/** Longest side the browser shrinks a photo to before sending, so a phone's 5 MB photo goes up as a few hundred KB. */
export const PHOTO_SIDE = 1600
/** Named types, not image/*: iPhones then hand over a JPEG in place of their own HEIC, which few browsers open. */
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp'
export const DEFAULT_PHOTO_LABEL = 'Photos (optional)'
