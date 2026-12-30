/** Reads the normal maps HeroForge draws its parts with */

import type { NormalMap } from './surface-detail'

interface Texture {
  image?: (CanvasImageSource & { width: number; height: number; data?: ArrayLike<number> }) | null
  flipY?: boolean
  _width?: number
  _height?: number
}

/** RGBA pixels, first row at the top */
interface Pixels {
  width: number
  height: number
  data: Uint8ClampedArray
}

type Uniforms = Record<string, { value?: unknown } | undefined>

declare const CK: {
  renderManager: {
    renderer: {
      getContext(): WebGLRenderingContext
      properties: { get(texture: unknown): { __webglTexture?: WebGLTexture } }
    }
  }
}

function flipRows(data: ArrayLike<number> & { subarray(a: number, b: number): ArrayLike<number> }, width: number) {
  const out = new Uint8ClampedArray(data.length)
  const row = width * 4
  const height = data.length / row
  for (let y = 0; y < height; y++) out.set(data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row)
  return out
}

/** Read an image, or a texture that only exists on the GPU */
function readTexture(texture: Texture): Pixels | undefined {
  const { image } = texture

  if (image?.data) {
    const data = new Uint8ClampedArray(image.data)
    return { width: image.width, height: image.height, data: texture.flipY ? data : flipRows(data, image.width) }
  }

  if (image) {
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    if (!context) return undefined
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, image.width, image.height)
    return { width: image.width, height: image.height, data: texture.flipY ? data : flipRows(data, image.width) }
  }

  const { renderer } = CK.renderManager
  const gl = renderer.getContext()
  const handle = renderer.properties.get(texture).__webglTexture
  const { _width: width, _height: height } = texture
  if (!handle || !width || !height) return undefined

  const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING)
  const framebuffer = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, handle, 0)
  const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  const buffer = new Uint8Array(width * height * 4)
  if (complete) gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, buffer)
  gl.bindFramebuffer(gl.FRAMEBUFFER, previous)
  gl.deleteFramebuffer(framebuffer)
  return complete ? { width, height, data: flipRows(buffer, width) } : undefined
}

/** HeroForge displays 256px normal maps but also serves 512px ones, with more detail */
export async function loadSharpNormalMap(material: object | undefined): Promise<NormalMap | undefined> {
  const uniforms = (material as { uniforms?: Uniforms } | undefined)?.uniforms
  const texture = uniforms?.normalMap?.value as Texture | undefined
  const url = (texture?.image as { src?: string } | undefined)?.src
  if (!uniforms?.colorAtlasMap || !texture || !url?.includes('_nrml_256.')) return undefined
  try {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.src = url.replace('_nrml_256.', '_nrml_512.')
    await image.decode()
    const pixels = readTexture({ image, flipY: texture.flipY } as unknown as Texture)
    return pixels && { ...pixels, flip: uniforms.flipNormalMap?.value === 1 }
  } catch {
    // Not every part has a larger map: the displayed one is used instead
    return undefined
  }
}

/** The raw normal map of a HeroForge material, for turning it into geometry */
export function heroForgeNormalMap(material: object | undefined): NormalMap | undefined {
  const uniforms = (material as { uniforms?: Uniforms } | undefined)?.uniforms
  const texture = uniforms?.normalMap?.value as Texture | undefined
  if (!uniforms?.colorAtlasMap || !texture) return undefined
  const pixels = readTexture(texture)
  return pixels && { ...pixels, flip: uniforms.flipNormalMap?.value === 1 }
}
