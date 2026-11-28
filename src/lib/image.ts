// Photos straight from a phone camera are 4-12 MB. Before upload they are
// scaled down and saved as JPEG: a few hundred kB, still sharp on a phone.

const MAX_SIDE = 1600
const QUALITY = 0.82

export async function shrinkImage(file: Blob): Promise<Blob> {
  const source = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = source
    await img.decode()
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')!
    // JPEG has no transparency: see-through parts become white, not black.
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('toBlob gave nothing'))),
        'image/jpeg',
        QUALITY,
      ),
    )
  } finally {
    URL.revokeObjectURL(source)
  }
}
