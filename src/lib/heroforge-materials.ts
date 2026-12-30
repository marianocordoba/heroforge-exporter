/**
 * HeroForge draws its parts with custom shaders: no three.js material property holds
 * the final maps. This module rebuilds glTF textures from what those shaders sample.
 *
 * UV convention of the exported file:
 *   TEXCOORD_0: region of the part in the shared atlases (color, roughness, metal, glow)
 *   TEXCOORD_1: the mesh's own UVs (normal map, baked occlusion, eyes)
 * Every image produced here has v = 1 on its first row, so both sets use v' = 1 - v.
 */

interface RenderTarget {
  width: number
  height: number
  texture: unknown
}

interface Texture {
  image?: (CanvasImageSource & { width: number; height: number; data?: ArrayLike<number> }) | null
  flipY?: boolean
  _width?: number
  _height?: number
}

declare const CK: {
  activeDisplay: {
    colorBake?: { targetsRGBA?: Record<'color' | 'physical' | 'emissive', RenderTarget | undefined> }
  }
  renderManager: {
    renderer: {
      readRenderTargetPixels(t: RenderTarget, x: number, y: number, w: number, h: number, buffer: Uint8Array): void
      getContext(): WebGLRenderingContext
      properties: { get(texture: unknown): { __webglTexture?: WebGLTexture } }
    }
  }
}

export interface Region {
  x: number
  y: number
  z: number
  w: number
}

/** RGBA pixels, first row at the top */
interface Pixels {
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface MapSource {
  key: string
  texCoord: 0 | 1
  load: () => Promise<Uint8Array | undefined>
}

export interface HeroForgeSurface {
  region?: Region
  baseColorFactor: [number, number, number, number]
  metallicFactor: number
  roughnessFactor: number
  baseColor?: MapSource
  metallicRoughness?: MapSource
  emissive?: MapSource
  normal?: MapSource
  occlusion?: MapSource
}

type Uniforms = Record<string, { value?: unknown } | undefined>

const ids = new WeakMap<object, number>()
let nextId = 0
function idOf(value: object): number {
  let id = ids.get(value)
  if (id === undefined) {
    id = nextId++
    ids.set(value, id)
  }
  return id
}

function flipRows(data: ArrayLike<number> & { subarray(a: number, b: number): ArrayLike<number> }, width: number) {
  const out = new Uint8ClampedArray(data.length)
  const row = width * 4
  const height = data.length / row
  for (let y = 0; y < height; y++) out.set(data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row)
  return out
}

function readTarget(target: RenderTarget): Pixels {
  const { width, height } = target
  const buffer = new Uint8Array(width * height * 4)
  CK.renderManager.renderer.readRenderTargetPixels(target, 0, 0, width, height, buffer)
  return { width, height, data: flipRows(buffer, width) }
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

async function toPNG(pixels: Pixels): Promise<Uint8Array | undefined> {
  const canvas = document.createElement('canvas')
  canvas.width = pixels.width
  canvas.height = pixels.height
  const context = canvas.getContext('2d')
  if (!context) return undefined
  const image = context.createImageData(pixels.width, pixels.height)
  image.data.set(pixels.data)
  // None of these maps uses alpha, and the canvas would lose the color of transparent pixels
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255
  context.putImageData(image, 0, 0)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined
}

function mapPixels(source: Pixels, convert: (r: number, g: number, b: number) => [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(source.data.length)
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = convert(source.data[i], source.data[i + 1], source.data[i + 2])
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
  }
  return { ...source, data }
}

function source(key: string, texCoord: 0 | 1, read: () => Pixels | undefined): MapSource {
  return {
    key,
    texCoord,
    load: async () => {
      const pixels = read()
      return pixels && toPNG(pixels)
    },
  }
}

function hasLight(target: RenderTarget, region: Region): boolean {
  const pixels = readTarget(target)
  const { width, height, data } = pixels
  const right = Math.min(width, Math.ceil((region.x + region.z) * width))
  const bottom = Math.min(height, Math.ceil((1 - region.y) * height))
  for (let y = Math.max(0, Math.floor((1 - region.y - region.w) * height)); y < bottom; y++) {
    for (let x = Math.max(0, Math.floor(region.x * width)); x < right; x++) {
      const i = (y * width + x) * 4
      if (data[i] > 2 || data[i + 1] > 2 || data[i + 2] > 2) return true
    }
  }
  return false
}

/** A color uniform, as sRGB bytes */
function rgb(value: unknown): [number, number, number] {
  const v = value as { r?: number; g?: number; b?: number; x?: number; y?: number; z?: number }
  return [(v.r ?? v.x ?? 0) * 255, (v.g ?? v.y ?? 0) * 255, (v.b ?? v.z ?? 0) * 255]
}

/** Three-color gradient used by the eye shader: 0 -> a, 0.5 -> b, 1 -> c */
function ramp(t: number, a: number[], b: number[], c: number[]): number[] {
  const w0 = Math.min(Math.max(1 - 2 * t, 0), 1)
  const w1 = Math.min(Math.max(1 - Math.abs(1 - 2 * t), 0), 1)
  const w2 = Math.min(Math.max(2 * t - 1, 0), 1)
  return [0, 1, 2].map((i) => a[i] * w0 + b[i] * w1 + c[i] * w2)
}

/** Port of the sclera + iris + pupil composition of the eye shader */
function composeEye(uniforms: Uniforms): Pixels | undefined {
  const sclera = readTexture(uniforms.scleraTexture?.value as Texture)
  const iris = readTexture(uniforms.irisAndDistanceTexture?.value as Texture)
  if (!sclera || !iris) return undefined

  const color = (name: string) => rgb(uniforms[name]?.value)
  const [sclera0, sclera1, sclera2] = ['sclera0', 'sclera1', 'sclera2'].map(color)
  const [iris0, iris1, iris2] = ['iris0', 'iris1', 'iris2'].map(color)
  const pupil = color('pupil')
  const irisSize = Number(uniforms.irisSize?.value)
  const rotate = Number(uniforms.irisRotate?.value ?? 0)
  const limbus = Math.max(Number(uniforms.limbus?.value ?? 0), 1e-3)
  const sin = Math.sin(rotate)
  const cos = Math.cos(rotate)

  // Sample with GL coordinates (v = 0 at the bottom)
  const sample = (map: Pixels, u: number, v: number): number => {
    const x = Math.min(map.width - 1, Math.max(0, Math.floor(u * map.width)))
    const y = Math.min(map.height - 1, Math.max(0, Math.floor((1 - v) * map.height)))
    return (y * map.width + x) * 4
  }

  const size = 512
  const data = new Uint8ClampedArray(size * size * 4)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size
      const v = 1 - (py + 0.5) / size
      let out = ramp(sclera.data[sample(sclera, u, v)] / 255, sclera0, sclera1, sclera2)

      const iu = (cos * (u - 0.5) + sin * (v - 0.5)) / irisSize + 0.5
      const iv = (-sin * (u - 0.5) + cos * (v - 0.5)) / irisSize + 0.5
      if (iu > 0 && iv > 0 && iu < 1 && iv < 1) {
        // Lower half of the texture: colors and mask. Upper half: distance to the center.
        const at = sample(iris, iu, iv * 0.5)
        const radius = 1 - (iris.data[sample(iris, iu, iv * 0.5 + 0.5)] / 255) * 2
        const mask = iris.data[at + 3] / 255
        if (mask > 0.55) out = pupil
        const limbusBlend = Math.min(Math.max(1 + (radius - 1) / limbus, 0), 1)
        const shadow = Math.min(Math.max(1 + (radius - 1) / (2 * limbus), 0), 1)
        const alpha = Math.min(Math.max(1 - Math.abs(1 - 2 * mask), 0), 1) * (1 - limbusBlend)
        const irisColor = ramp(iris.data[at] / 255, iris0, iris1, iris2)
        out = out.map((c, i) => c * (1 - alpha) + irisColor[i] * (1 - shadow) * alpha)
      }
      data.set([out[0], out[1], out[2], 255], (py * size + px) * 4)
    }
  }
  return { width: size, height: size, data }
}

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

/** Describe the glTF maps of a HeroForge material, or undefined for any other material */
export function heroForgeSurface(material: object | undefined): HeroForgeSurface | undefined {
  const uniforms = (material as { uniforms?: Uniforms } | undefined)?.uniforms
  const colorMap = uniforms?.colorAtlasMap?.value as Texture | undefined
  if (!material || !uniforms || !colorMap) return undefined

  const targets = CK.activeDisplay?.colorBake?.targetsRGBA
  const region = uniforms.uvPosScl?.value as Region | undefined
  const surface: HeroForgeSurface = {
    region,
    baseColorFactor: [1, 1, 1, 1],
    metallicFactor: 0,
    roughnessFactor: 0.8,
  }
  // Parts without a baked map use a 1x1 texture instead of the atlas
  const flat = (texture: unknown) => {
    const data = (texture as Texture | undefined)?.image?.data
    return data?.length === 4 ? data : undefined
  }

  const color = flat(colorMap)
  if (color) {
    const [r, g, b] = [0, 1, 2].map((i) => srgbToLinear(color[i] / 255))
    surface.baseColorFactor = [r, g, b, 1]
  } else if (region && targets?.color && colorMap === targets.color.texture) {
    const target = targets.color
    surface.baseColor = source('atlas-color', 0, () => readTarget(target))
  }

  const physicalMap = uniforms.physicalAtlasMap?.value
  const physical = flat(physicalMap)
  if (physical) {
    surface.roughnessFactor = physical[0] / 255
    surface.metallicFactor = physical[1] / 255
  } else if (region && targets?.physical && physicalMap === targets.physical.texture) {
    const target = targets.physical
    surface.roughnessFactor = 1
    surface.metallicFactor = 1
    // HeroForge stores roughness in R and metalness in G, glTF expects them in G and B
    surface.metallicRoughness = source('atlas-physical', 0, () => mapPixels(readTarget(target), (r, g) => [255, r, g]))
  }

  const emissive = targets?.emissive
  if (region && emissive && uniforms.emissiveAtlasMap?.value === emissive.texture && hasLight(emissive, region)) {
    surface.emissive = source('atlas-emissive', 0, () => readTarget(emissive))
  }

  if (uniforms.irisAndDistanceTexture?.value && uniforms.scleraTexture?.value) {
    surface.baseColor = source(`eye-${idOf(material)}`, 1, () => composeEye(uniforms))
    surface.baseColorFactor = [1, 1, 1, 1]
    // The eye shader ignores the emissive atlas
    surface.emissive = undefined
    // The eye shader adds a glossy cornea on top of the iris
    surface.metallicRoughness = undefined
    surface.roughnessFactor = 0.15
    surface.metallicFactor = 0
  }

  const normalMap = uniforms.normalMap?.value as Texture | undefined
  if (normalMap) {
    const flip = uniforms.flipNormalMap?.value === 1
    const key = `${idOf(normalMap)}-${flip}`
    // HeroForge stores the normal in R and G, and a baked occlusion in B
    surface.normal = source(`normal-${key}`, 1, () => {
      const pixels = readTexture(normalMap)
      return (
        pixels &&
        mapPixels(pixels, (r, g) => {
          const x = ((flip ? 255 - r : r) / 255) * 2 - 1
          const y = ((flip ? 255 - g : g) / 255) * 2 - 1
          const z = Math.sqrt(Math.max(1 - x * x - y * y, 0))
          return [(x + 1) * 127.5, (y + 1) * 127.5, (z + 1) * 127.5]
        })
      )
    })
    surface.occlusion = source(`occlusion-${idOf(normalMap)}`, 1, () => {
      const pixels = readTexture(normalMap)
      return pixels && mapPixels(pixels, (_r, _g, b) => [b, b, b])
    })
  }

  return surface
}
