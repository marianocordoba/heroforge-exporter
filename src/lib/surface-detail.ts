/**
 * HeroForge meshes are coarse: fine details only exist in the normal maps, which
 * printers ignore. This turns them into geometry: subdivide and round the mesh,
 * find the vertex heights whose slopes best match the normal map, deepen the
 * creases from the baked occlusion, then displace.
 */

export interface NormalMap {
  width: number
  height: number
  /** RGBA, first row at v = 1. R and G hold the tangent space normal, B the baked occlusion */
  data: ArrayLike<number>
  flip: boolean
}

export interface DetailInput {
  /** World space x, y, z of each vertex */
  positions: number[]
  indices: ArrayLike<number>
  /** u, v of each vertex */
  uvs: number[]
  normalMap: NormalMap
  /** The mesh is mirrored, so its winding points inwards */
  mirrored: boolean
}

/** Subdivide until edges are about this long (world units)... */
const EDGE_LENGTH = 0.005
const MAX_LEVEL = 4
/** ...without going over this many triangles per mesh */
const MAX_TRIANGLES = 220_000
/** How much the flat faces are rounded (0 = not at all, 1 = fully) */
const ROUNDING = 0.6
/** Faces meeting at a sharper angle than this stay a hard edge */
const CREASE = Math.cos(Math.PI / 3)
/** Relief wider than this (world units) is flattened: only details, not the overall shape, change */
const DETAIL_SIZE = 0.25
/** Share of the normal map relief turned into geometry: 1 looks too harsh without textures */
const STRENGTH = 0.7
/** How deep fully occluded creases are pushed, in world units */
const CAVITY = 0.008
/** Largest displacement, in world units */
const MAX_HEIGHT = 0.03
const ITERATIONS = 400
/** Stop once the squared error has shrunk this much */
const TOLERANCE = 1e-5
const SMOOTHING_PASSES = 8

/** One normal per triangle corner, averaged over the neighbouring faces that are not across a crease */
function cornerNormals(points: number[], corners: number[]): number[][] {
  const faces: number[][] = []
  const around: number[][] = Array.from({ length: points.length / 3 }, () => [])
  for (let t = 0; t < corners.length; t += 3) {
    const [i, j, k] = [corners[t], corners[t + 1], corners[t + 2]]
    const e1 = [0, 1, 2].map((c) => points[j * 3 + c] - points[i * 3 + c])
    const e2 = [0, 1, 2].map((c) => points[k * 3 + c] - points[i * 3 + c])
    const face = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
    faces.push(face)
    for (const id of [i, j, k]) around[id].push(t / 3)
  }

  const unit = faces.map((face) => {
    const length = Math.hypot(...face) || 1
    return face.map((c) => c / length)
  })
  return corners.map((id, corner) => {
    const own = unit[Math.floor(corner / 3)]
    const sum = [0, 0, 0]
    for (const face of around[id]) {
      if (own[0] * unit[face][0] + own[1] * unit[face][1] + own[2] * unit[face][2] < CREASE) continue
      for (let c = 0; c < 3; c++) sum[c] += faces[face][c]
    }
    const length = Math.hypot(...sum)
    return length ? sum.map((c) => c / length) : own
  })
}

/** Returns 9 coordinates per triangle */
export function addSurfaceDetail(input: DetailInput): Float64Array {
  const { normalMap } = input

  // HeroForge hides vertices by sending them far away: leave those triangles out
  const hidden = (vertex: number) => [0, 1, 2].some((c) => !(Math.abs(input.positions[vertex * 3 + c]) < 100))
  const indices: number[] = []
  for (let t = 0; t + 2 < input.indices.length; t += 3) {
    const triangle = [input.indices[t], input.indices[t + 1], input.indices[t + 2]]
    if (!triangle.some(hidden)) indices.push(...triangle)
  }

  // Weld vertices split by UV seams, so that the displaced surface stays closed
  const points: number[] = []
  const welded = new Map<string, number>()
  const ids: number[] = []
  for (let i = 0; i < input.positions.length; i += 3) {
    const p = input.positions.slice(i, i + 3)
    const key = p.map((c) => Math.round(c * 1e5)).join(',')
    let id = welded.get(key)
    if (id === undefined) {
      id = points.length / 3
      welded.set(key, id)
      points.push(...p)
    }
    ids.push(id)
  }

  let corners: number[] = []
  let uvs: number[] = []
  for (let i = 0; i < indices.length; i++) {
    corners.push(ids[indices[i]])
    uvs.push(input.uvs[indices[i] * 2], input.uvs[indices[i] * 2 + 1])
  }

  const edgeKey = (a: number, b: number) => (a < b ? a * 0x4000000 + b : b * 0x4000000 + a)

  let total = 0
  for (let t = 0; t < corners.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = corners[t + k] * 3
      const b = corners[t + ((k + 1) % 3)] * 3
      total += Math.hypot(points[a] - points[b], points[a + 1] - points[b + 1], points[a + 2] - points[b + 2])
    }
  }
  const average = total / corners.length
  let level = Math.min(MAX_LEVEL, Math.max(0, Math.ceil(Math.log2(average / EDGE_LENGTH))))
  while (level > 0 && (indices.length / 3) * 4 ** level > MAX_TRIANGLES) level--

  let cornerNormal = cornerNormals(points, corners)
  for (let step = 0; step < level; step++) {
    const middles = new Map<number, { id: number; sum: number[]; sides: number[][] }>()
    for (let t = 0; t < corners.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const corner = t + k
        const next = t + ((k + 1) % 3)
        const a = corners[corner]
        const b = corners[next]
        const key = edgeKey(a, b)
        let middle = middles.get(key)
        if (middle === undefined) {
          middle = { id: points.length / 3, sum: [0, 0, 0], sides: [] }
          middles.set(key, middle)
          for (let c = 0; c < 3; c++) points.push((points[a * 3 + c] + points[b * 3 + c]) / 2)
        }
        // Phong tessellation: project the middle on the tangent planes of both ends
        const na = cornerNormal[corner]
        const nb = cornerNormal[next]
        let da = 0
        let db = 0
        for (let c = 0; c < 3; c++) {
          const half = (points[b * 3 + c] - points[a * 3 + c]) / 2
          da += half * na[c]
          db -= half * nb[c]
        }
        middle.sides.push([0, 1, 2].map((c) => (-ROUNDING * (da * na[c] + db * nb[c])) / 2))
      }
    }
    // Open borders stay straight, so parts still meet where they did
    for (const { id, sides } of middles.values()) {
      if (sides.length < 2) continue
      for (let c = 0; c < 3; c++) {
        points[id * 3 + c] += sides.reduce((sum, side) => sum + side[c], 0) / sides.length
      }
    }

    const nextCorners: number[] = []
    const nextUvs: number[] = []
    const nextNormals: number[][] = []
    for (let t = 0; t < corners.length; t += 3) {
      const id = [corners[t], corners[t + 1], corners[t + 2]]
      const uv = [0, 1, 2].map((k) => [uvs[(t + k) * 2], uvs[(t + k) * 2 + 1]])
      const normal = [cornerNormal[t], cornerNormal[t + 1], cornerNormal[t + 2]]
      for (let k = 0; k < 3; k++) {
        const next = (k + 1) % 3
        id.push((middles.get(edgeKey(id[k], id[next])) as { id: number }).id)
        uv.push([(uv[k][0] + uv[next][0]) / 2, (uv[k][1] + uv[next][1]) / 2])
        const sum = normal[k].map((c, i) => c + normal[next][i])
        const length = Math.hypot(...sum) || 1
        normal.push(sum.map((c) => c / length))
      }
      for (const k of [0, 3, 5, 3, 1, 4, 5, 4, 2, 3, 4, 5]) {
        nextCorners.push(id[k])
        nextUvs.push(uv[k][0], uv[k][1])
        nextNormals.push(normal[k])
      }
    }
    corners = nextCorners
    uvs = nextUvs
    cornerNormal = nextNormals
  }

  const count = points.length / 3
  // Weight of the pull towards zero height, independent of how finely the mesh is cut
  const anchor = (average / 2 ** level / DETAIL_SIZE) ** 2
  const normals = new Float64Array(count * 3)
  const edges = new Map<number, { a: number; b: number; rise: number; uses: number }>()

  const occlusion = new Float64Array(count)
  const samples = new Float64Array(count)

  /** Bilinear sample of the normal map */
  const sample = (u: number, v: number): number[] => {
    const { width, height, data } = normalMap
    const x = (u - Math.floor(u)) * width - 0.5
    const y = (1 - (v - Math.floor(v))) * height - 0.5
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const color = [0, 0, 0]
    for (let corner = 0; corner < 4; corner++) {
      const dx = corner % 2
      const dy = corner >> 1
      const weight = (dx ? x - x0 : 1 - x + x0) * (dy ? y - y0 : 1 - y + y0)
      const column = Math.min(width - 1, Math.max(0, x0 + dx))
      const row = Math.min(height - 1, Math.max(0, y0 + dy))
      for (let c = 0; c < 3; c++) color[c] += data[(row * width + column) * 4 + c] * weight
    }
    return color
  }

  // Height change per unit of distance along the tangent and bitangent
  const slope = ([red, green]: number[]): [number, number] => {
    const nx = ((normalMap.flip ? 255 - red : red) - 128) / 127
    const ny = ((normalMap.flip ? 255 - green : green) - 128) / 127
    const nz = Math.max(Math.sqrt(Math.max(1 - nx * nx - ny * ny, 0)), 0.3)
    return [-nx / nz, -ny / nz]
  }

  for (let t = 0; t < corners.length; t += 3) {
    const [i, j, k] = [corners[t], corners[t + 1], corners[t + 2]]
    const e1 = [0, 1, 2].map((c) => points[j * 3 + c] - points[i * 3 + c])
    const e2 = [0, 1, 2].map((c) => points[k * 3 + c] - points[i * 3 + c])
    const face = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
    for (const id of [i, j, k]) {
      for (let c = 0; c < 3; c++) normals[id * 3 + c] += face[c]
    }

    // Directions of increasing u and v on this triangle
    const du1 = uvs[(t + 1) * 2] - uvs[t * 2]
    const dv1 = uvs[(t + 1) * 2 + 1] - uvs[t * 2 + 1]
    const du2 = uvs[(t + 2) * 2] - uvs[t * 2]
    const dv2 = uvs[(t + 2) * 2 + 1] - uvs[t * 2 + 1]
    const det = du1 * dv2 - du2 * dv1
    let tangent = [0, 0, 0]
    let bitangent = [0, 0, 0]
    if (det !== 0) {
      tangent = e1.map((value, c) => (value * dv2 - e2[c] * dv1) / det)
      bitangent = e1.map((value, c) => (e2[c] * du1 - value * du2) / det)
      const length = Math.hypot(...tangent) || 1
      tangent = tangent.map((value) => value / length)
      const along = bitangent.reduce((sum, value, c) => sum + value * tangent[c], 0)
      bitangent = bitangent.map((value, c) => value - along * tangent[c])
      const height = Math.hypot(...bitangent) || 1
      bitangent = bitangent.map((value) => value / height)
    }

    const colors = [0, 1, 2].map((n) => sample(uvs[(t + n) * 2], uvs[(t + n) * 2 + 1]))
    const slopes = colors.map(slope)
    for (let n = 0; n < 3; n++) {
      occlusion[corners[t + n]] += colors[n][2] / 255
      samples[corners[t + n]]++
    }
    for (let n = 0; n < 3; n++) {
      const next = (n + 1) % 3
      let a = corners[t + n]
      let b = corners[t + next]
      let rise = 0
      for (let c = 0; c < 3; c++) {
        const along = points[b * 3 + c] - points[a * 3 + c]
        rise += along * tangent[c] * ((slopes[n][0] + slopes[next][0]) / 2)
        rise += along * bitangent[c] * ((slopes[n][1] + slopes[next][1]) / 2)
      }
      if (a > b) {
        ;[a, b] = [b, a]
        rise = -rise
      }
      const key = edgeKey(a, b)
      const edge = edges.get(key)
      if (edge) {
        edge.rise += rise
        edge.uses++
      } else {
        edges.set(key, { a, b, rise, uses: 1 })
      }
    }
  }

  // Open borders do not move, so parts still meet where they did
  const fixed = new Uint8Array(count)
  const list = [...edges.values()]
  for (const edge of list) {
    if (edge.uses === 1) fixed[edge.a] = fixed[edge.b] = 1
  }

  // Flat arrays: these loops run hundreds of times over every edge
  const from = Int32Array.from(list, (edge) => edge.a)
  const to = Int32Array.from(list, (edge) => edge.b)

  // Least squares heights (conjugate gradient on the graph Laplacian)
  const heights = new Float64Array(count)
  const residual = new Float64Array(count)
  for (const { a, b, rise, uses } of list) {
    residual[a] -= rise / uses
    residual[b] += rise / uses
  }
  for (let i = 0; i < count; i++) if (fixed[i]) residual[i] = 0
  const direction = Float64Array.from(residual)
  const applied = new Float64Array(count)
  const dot = (x: Float64Array, y: Float64Array) => {
    let sum = 0
    for (let i = 0; i < x.length; i++) sum += x[i] * y[i]
    return sum
  }
  let error = dot(residual, residual)
  const target = Math.max(1e-14, error * TOLERANCE)
  for (let iteration = 0; iteration < ITERATIONS && error > target; iteration++) {
    for (let i = 0; i < count; i++) applied[i] = anchor * direction[i]
    for (let e = 0; e < from.length; e++) {
      const a = from[e]
      const b = to[e]
      const difference = direction[a] - direction[b]
      applied[a] += difference
      applied[b] -= difference
    }
    for (let i = 0; i < count; i++) if (fixed[i]) applied[i] = 0
    const step = error / dot(direction, applied)
    for (let i = 0; i < count; i++) {
      heights[i] += step * direction[i]
      residual[i] -= step * applied[i]
    }
    const next = dot(residual, residual)
    for (let i = 0; i < count; i++) direction[i] = residual[i] + (next / error) * direction[i]
    error = next
  }

  let meanOcclusion = 0
  for (let i = 0; i < count; i++) {
    occlusion[i] /= samples[i] || 1
    meanOcclusion += occlusion[i] / count
  }

  const sign = input.mirrored ? -1 : 1
  for (let i = 0; i < count; i++) {
    if (fixed[i]) continue
    const length = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]) || 1
    const relief = heights[i] * STRENGTH + (occlusion[i] - meanOcclusion) * CAVITY
    const height = sign * Math.min(MAX_HEIGHT, Math.max(-MAX_HEIGHT, relief))
    for (let c = 0; c < 3; c++) points[i * 3 + c] += (normals[i * 3 + c] / length) * height
  }

  // Taubin smoothing: removes the stair steps without shrinking the model
  const sum = new Float64Array(count * 3)
  const degree = new Uint32Array(count)
  for (const { a, b } of list) {
    degree[a]++
    degree[b]++
  }
  for (let pass = 0; pass < SMOOTHING_PASSES * 2; pass++) {
    const factor = pass % 2 ? -0.53 : 0.5
    sum.fill(0)
    for (let e = 0; e < from.length; e++) {
      const a = from[e]
      const b = to[e]
      for (let c = 0; c < 3; c++) {
        sum[a * 3 + c] += points[b * 3 + c]
        sum[b * 3 + c] += points[a * 3 + c]
      }
    }
    for (let i = 0; i < count; i++) {
      if (fixed[i]) continue
      for (let c = 0; c < 3; c++) points[i * 3 + c] += factor * (sum[i * 3 + c] / degree[i] - points[i * 3 + c])
    }
  }

  const triangles = new Float64Array(corners.length * 3)
  corners.forEach((id, i) => {
    for (let c = 0; c < 3; c++) triangles[i * 3 + c] = points[id * 3 + c]
  })
  return triangles
}
