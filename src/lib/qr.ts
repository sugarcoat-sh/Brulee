/** QR decoding (jsQR) from camera frames and image files. Runs on-device only. */
import jsQR from 'jsqr'

const canvas = () => document.createElement('canvas')

function decodeCanvas(c: HTMLCanvasElement) {
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  const image = ctx.getImageData(0, 0, c.width, c.height)
  return jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' })?.data ?? null
}

/** One video frame, scaled down so decoding stays fast. */
export function decodeVideoFrame(video: HTMLVideoElement, scratch: HTMLCanvasElement) {
  if (!video.videoWidth) return null
  const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight))
  scratch.width = Math.round(video.videoWidth * scale)
  scratch.height = Math.round(video.videoHeight * scale)
  scratch.getContext('2d', { willReadFrequently: true })!.drawImage(video, 0, 0, scratch.width, scratch.height)
  return decodeCanvas(scratch)
}

/** A screenshot or photo of a QR code. Tries a few sizes (big screenshots decode better scaled down). */
export async function decodeImageFile(file: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(file)
  try {
    for (const target of [1200, 800, 2000, Math.max(bitmap.width, bitmap.height)]) {
      const scale = Math.min(1, target / Math.max(bitmap.width, bitmap.height))
      const c = canvas()
      c.width = Math.round(bitmap.width * scale)
      c.height = Math.round(bitmap.height * scale)
      c.getContext('2d', { willReadFrequently: true })!.drawImage(bitmap, 0, 0, c.width, c.height)
      const text = decodeCanvas(c)
      if (text) return text
    }
    return null
  }
  finally {
    bitmap.close()
  }
}
