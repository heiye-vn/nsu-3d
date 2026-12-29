import * as THREE from 'three'
import type { BuildContext } from '../core/build-context.ts'
import type { Point2D } from '../core/geo.ts'

/** 川西建筑默认色板（全数值 hex，便于 BuildContext 合批为单一 vertexColors 网格）。 */
export const CHUANXI_COLORS = {
  tile: 0x36404a,
  tileDark: 0x2e3740,
  ridge: 0x252d36,
  rafter: 0x6b422a,
  timber: 0x5c3624,
  woodLight: 0x7a4e32,
  stone: 0x9c988e,
  stoneLight: 0xb6b0a6,
  bronze: 0x8c7344,
  plaster: 0xe6e0d4,
} as const

type Vec3 = [number, number, number]

export interface ChuanxiRoofOptions {
  x?: number
  z?: number
  baseY: number
  width: number
  depth: number
  height?: number
  eave?: number
  yaw?: number
  tileColor?: number
  ridgeColor?: number
  rafterColor?: number
  doubleEave?: boolean
  upturn?: number
  disposables?: THREE.BufferGeometry[]
}

export interface CorridorBayOptions {
  x?: number
  z?: number
  baseY: number
  length: number
  width?: number
  eaveHeight?: number
  roofHeight?: number
  bays?: number
  yaw?: number
  foundationDepth?: number
  railingSides?: 'both' | 'front' | 'back' | 'none'
  gapBays?: readonly number[]
  withBenches?: boolean
  disposables?: THREE.BufferGeometry[]
}

export interface ChuanxiPavilionOptions {
  x?: number
  z?: number
  baseY: number
  radius?: number
  sides?: 4 | 6 | 8
  columnHeight?: number
  roofHeight?: number
  doubleEave?: boolean
  yaw?: number
  foundationDepth?: number
  /** 留空不设栏杆的入口边索引（默认 0）；传 -1 表示全部围栏。 */
  entranceSide?: number
  disposables?: THREE.BufferGeometry[]
}

export interface StoneStepsOptions {
  x?: number
  z?: number
  baseY: number
  width: number
  rise: number
  run: number
  steps?: number
  yaw?: number
  foundationDepth?: number
  color?: number
  cheekWallColor?: number
  withCheekWalls?: boolean
}

function localToParentXZ(
  ox: number,
  oz: number,
  yaw: number,
  lx: number,
  lz: number,
): Point2D {
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  return {
    x: ox + lx * cosY + lz * sinY,
    z: oz - lx * sinY + lz * cosY,
  }
}

function placeLocalBox(
  ctx: BuildContext,
  ox: number,
  oz: number,
  baseY: number,
  yaw: number,
  lx: number,
  ly: number,
  lz: number,
  w: number,
  h: number,
  d: number,
  material: number,
  extraYaw = 0,
): void {
  const p = localToParentXZ(ox, oz, yaw, lx, lz)
  ctx.box({
    x: p.x,
    y: baseY + ly,
    z: p.z,
    w,
    h,
    d,
    yaw: yaw + extraYaw,
    material,
  })
}

function pushTriOutward(
  positions: number[],
  normals: number[],
  uvs: number[],
  a: Vec3,
  b: Vec3,
  c: Vec3,
  expectedOut: Vec3,
  uvA: [number, number] = [0, 0],
  uvB: [number, number] = [1, 0],
  uvC: [number, number] = [1, 1],
): void {
  const abx = b[0] - a[0]
  const aby = b[1] - a[1]
  const abz = b[2] - a[2]
  const acx = c[0] - a[0]
  const acy = c[1] - a[1]
  const acz = c[2] - a[2]
  let nx = aby * acz - abz * acy
  let ny = abz * acx - abx * acz
  let nz = abx * acy - aby * acx

  const areaSq = nx * nx + ny * ny + nz * nz
  if (areaSq < 1e-12) return

  const dot = nx * expectedOut[0] + ny * expectedOut[1] + nz * expectedOut[2]
  let p1 = b
  let p2 = c
  let t1 = uvB
  let t2 = uvC
  if (dot < 0) {
    nx = -nx
    ny = -ny
    nz = -nz
    p1 = c
    p2 = b
    t1 = uvC
    t2 = uvB
  }
  const len = Math.sqrt(areaSq)
  nx /= len
  ny /= len
  nz /= len

  positions.push(a[0], a[1], a[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2])
  normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz)
  uvs.push(uvA[0], uvA[1], t1[0], t1[1], t2[0], t2[1])
}

function pushQuadOutward(
  positions: number[],
  normals: number[],
  uvs: number[],
  a: Vec3,
  b: Vec3,
  c: Vec3,
  d: Vec3,
  expectedOut: Vec3,
): void {
  pushTriOutward(positions, normals, uvs, a, b, c, expectedOut, [0, 0], [1, 0], [1, 1])
  pushTriOutward(positions, normals, uvs, a, c, d, expectedOut, [0, 0], [1, 1], [0, 1])
}

function createGeometryFromArrays(
  positions: number[],
  normals: number[],
  uvs: number[],
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  return geom
}

function appendBoxToArrays(
  positions: number[],
  normals: number[],
  uvs: number[],
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
): void {
  const hx = w * 0.5
  const hy = h * 0.5
  const hz = d * 0.5
  const p000: Vec3 = [cx - hx, cy - hy, cz - hz]
  const p100: Vec3 = [cx + hx, cy - hy, cz - hz]
  const p110: Vec3 = [cx + hx, cy + hy, cz - hz]
  const p010: Vec3 = [cx - hx, cy + hy, cz - hz]
  const p001: Vec3 = [cx - hx, cy - hy, cz + hz]
  const p101: Vec3 = [cx + hx, cy - hy, cz + hz]
  const p111: Vec3 = [cx + hx, cy + hy, cz + hz]
  const p011: Vec3 = [cx - hx, cy + hy, cz + hz]

  pushQuadOutward(positions, normals, uvs, p001, p101, p111, p011, [0, 0, 1])
  pushQuadOutward(positions, normals, uvs, p100, p000, p010, p110, [0, 0, -1])
  pushQuadOutward(positions, normals, uvs, p101, p100, p110, p111, [1, 0, 0])
  pushQuadOutward(positions, normals, uvs, p000, p001, p011, p010, [-1, 0, 0])
  pushQuadOutward(positions, normals, uvs, p011, p111, p110, p010, [0, 1, 0])
  pushQuadOutward(positions, normals, uvs, p000, p100, p101, p001, [0, -1, 0])
}

/** 生成沿屋檐坡度贴合封底木檐的倾斜椽条棱柱（消除翘角处脱离悬空）。 */
function appendSlopedRafter(
  positions: number[],
  normals: number[],
  uvs: number[],
  start: Vec3,
  end: Vec3,
  halfWidth: number,
  thickness: number,
): void {
  const dx = end[0] - start[0]
  const dz = end[2] - start[2]
  const len = Math.hypot(dx, dz)
  if (len < 0.05) return

  const px = (-dz / len) * halfWidth
  const pz = (dx / len) * halfWidth
  // 顶面略嵌入封底木檐 0.01 m，底面向下延伸 thickness
  const topLift = 0.01
  const botDrop = thickness - topLift

  const stl: Vec3 = [start[0] + px, start[1] + topLift, start[2] + pz]
  const str: Vec3 = [start[0] - px, start[1] + topLift, start[2] - pz]
  const sbl: Vec3 = [start[0] + px, start[1] - botDrop, start[2] + pz]
  const sbr: Vec3 = [start[0] - px, start[1] - botDrop, start[2] - pz]

  const etl: Vec3 = [end[0] + px, end[1] + topLift, end[2] + pz]
  const etr: Vec3 = [end[0] - px, end[1] + topLift, end[2] - pz]
  const ebl: Vec3 = [end[0] + px, end[1] - botDrop, end[2] + pz]
  const ebr: Vec3 = [end[0] - px, end[1] - botDrop, end[2] - pz]

  pushQuadOutward(positions, normals, uvs, stl, etl, etr, str, [0, 1, 0])
  pushQuadOutward(positions, normals, uvs, sbl, sbr, ebr, ebl, [0, -1, 0])
  pushQuadOutward(positions, normals, uvs, sbl, ebl, etl, stl, [px, 0, pz])
  pushQuadOutward(positions, normals, uvs, ebr, sbr, str, etr, [-px, 0, -pz])
  pushQuadOutward(positions, normals, uvs, sbr, sbl, stl, str, [-dx, 0, -dz])
  pushQuadOutward(positions, normals, uvs, ebl, ebr, etr, etl, [dx, 0, dz])
}

/** 沿垂脊曲线生成带高度与宽度的脊条棱柱。 */
function appendCurvedRidge(
  positions: number[],
  normals: number[],
  uvs: number[],
  pts: Vec3[],
  halfW: number,
  ridgeH: number,
): void {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    const dx = b[0] - a[0]
    const dz = b[2] - a[2]
    const len = Math.hypot(dx, dz) || 1
    const px = (-dz / len) * halfW
    const pz = (dx / len) * halfW

    const al: Vec3 = [a[0] + px, a[1], a[2] + pz]
    const ar: Vec3 = [a[0] - px, a[1], a[2] - pz]
    const bl: Vec3 = [b[0] + px, b[1], b[2] + pz]
    const br: Vec3 = [b[0] - px, b[1], b[2] - pz]
    const atl: Vec3 = [al[0], al[1] + ridgeH, al[2]]
    const atr: Vec3 = [ar[0], ar[1] + ridgeH, ar[2]]
    const btl: Vec3 = [bl[0], bl[1] + ridgeH, bl[2]]
    const btr: Vec3 = [br[0], br[1] + ridgeH, br[2]]

    pushQuadOutward(positions, normals, uvs, atl, btl, btr, atr, [0, 1, 0])
    pushQuadOutward(positions, normals, uvs, al, bl, btl, atl, [px, 0.2, pz])
    pushQuadOutward(positions, normals, uvs, br, ar, atr, btr, [-px, 0.2, -pz])
    if (i === 0) {
      pushQuadOutward(positions, normals, uvs, ar, al, atl, atr, [-dx, 0.1, -dz])
    }
    if (i === pts.length - 2) {
      pushQuadOutward(positions, normals, uvs, bl, br, btr, btl, [dx, 0.1, dz])
    }
  }
}

function buildCurvedHipRoofTier(
  ctx: BuildContext,
  ox: number,
  oz: number,
  baseY: number,
  yaw: number,
  width: number,
  depth: number,
  height: number,
  eave: number,
  upturn: number,
  tileColor: number,
  ridgeColor: number,
  rafterColor: number,
  disposables?: THREE.BufferGeometry[],
): void {
  // 自动使正脊沿较长水平轴延伸
  const rotated = depth > width
  const spanL = Math.max(width, depth)
  const spanS = Math.min(width, depth)
  const roofYaw = rotated ? yaw + Math.PI * 0.5 : yaw

  const hL = spanL * 0.5 + eave
  const hS = spanS * 0.5 + eave
  const ridgeHalf = Math.max(0.18, hL - hS * 0.65)
  const thickness = 0.2
  const uSteps = 8
  const vSteps = 5

  const yCurve = (t: number): number => height * (0.66 * t + 0.34 * t * t)
  const uHip = (t: number): number => hL + (ridgeHalf - hL) * t
  const vHip = (t: number): number => hS * (1 - t)
  const cornerLift = (sAbs: number, t: number): number =>
    upturn * Math.pow(1 - t, 2.2) * Math.pow(sAbs, 2.8)

  const tilePos: number[] = []
  const tileNorm: number[] = []
  const tileUv: number[] = []
  const soffitPos: number[] = []
  const soffitNorm: number[] = []
  const soffitUv: number[] = []

  // 前后梯形坡面（±Z）
  for (const signZ of [1, -1] as const) {
    for (let iv = 0; iv < vSteps; iv++) {
      const t0 = iv / vSteps
      const t1 = (iv + 1) / vSteps
      const u0 = uHip(t0)
      const u1 = uHip(t1)
      const z0 = signZ * vHip(t0)
      const z1 = signZ * vHip(t1)
      const yb0 = yCurve(t0)
      const yb1 = yCurve(t1)

      for (let iu = 0; iu < uSteps; iu++) {
        const s0 = -1 + (2 * iu) / uSteps
        const s1 = -1 + (2 * (iu + 1)) / uSteps
        const y00 = yb0 + cornerLift(Math.abs(s0), t0)
        const y10 = yb0 + cornerLift(Math.abs(s1), t0)
        const y11 = yb1 + cornerLift(Math.abs(s1), t1)
        const y01 = yb1 + cornerLift(Math.abs(s0), t1)

        const a: Vec3 = [s0 * u0, y00 + thickness, z0]
        const b: Vec3 = [s1 * u0, y10 + thickness, z0]
        const c: Vec3 = [s1 * u1, y11 + thickness, z1]
        const d: Vec3 = [s0 * u1, y01 + thickness, z1]
        pushQuadOutward(tilePos, tileNorm, tileUv, a, b, c, d, [0, 1, signZ * 0.8])

        // 封底椽檐面（法线朝下）
        const sa: Vec3 = [s0 * u0, y00, z0]
        const sb: Vec3 = [s1 * u0, y10, z0]
        const sc: Vec3 = [s1 * u1, y11, z1]
        const sd: Vec3 = [s0 * u1, y01, z1]
        pushQuadOutward(soffitPos, soffitNorm, soffitUv, sa, sb, sc, sd, [0, -1, -signZ * 0.4])

        // 挑檐封边裙带
        if (iv === 0) {
          pushQuadOutward(soffitPos, soffitNorm, soffitUv, sa, sb, b, a, [0, 0, signZ])
        }
      }
    }
  }

  // 左右三角坡面（±X，t=1 收敛到 ±ridgeHalf）
  for (const signX of [1, -1] as const) {
    for (let iv = 0; iv < vSteps; iv++) {
      const t0 = iv / vSteps
      const t1 = (iv + 1) / vSteps
      const x0 = signX * uHip(t0)
      const x1 = signX * uHip(t1)
      const v0 = vHip(t0)
      const v1 = vHip(t1)
      const yb0 = yCurve(t0)
      const yb1 = yCurve(t1)

      for (let iu = 0; iu < uSteps; iu++) {
        const s0 = -1 + (2 * iu) / uSteps
        const s1 = -1 + (2 * (iu + 1)) / uSteps
        const y00 = yb0 + cornerLift(Math.abs(s0), t0)
        const y10 = yb0 + cornerLift(Math.abs(s1), t0)
        const y11 = yb1 + cornerLift(Math.abs(s1), t1)
        const y01 = yb1 + cornerLift(Math.abs(s0), t1)

        const a: Vec3 = [x0, y00 + thickness, s0 * v0]
        const b: Vec3 = [x0, y10 + thickness, s1 * v0]
        const c: Vec3 = [x1, y11 + thickness, s1 * v1]
        const d: Vec3 = [x1, y01 + thickness, s0 * v1]
        pushQuadOutward(tilePos, tileNorm, tileUv, a, b, c, d, [signX * 0.85, 1, 0])

        const sa: Vec3 = [x0, y00, s0 * v0]
        const sb: Vec3 = [x0, y10, s1 * v0]
        const sc: Vec3 = [x1, y11, s1 * v1]
        const sd: Vec3 = [x1, y01, s0 * v1]
        pushQuadOutward(soffitPos, soffitNorm, soffitUv, sa, sb, sc, sd, [-signX * 0.4, -1, 0])

        if (iv === 0) {
          pushQuadOutward(soffitPos, soffitNorm, soffitUv, sa, sb, b, a, [signX, 0, 0])
        }
      }
    }
  }

  // 正脊与两端鸱吻翘饰 + 四条曲线垂脊
  const ridgePos: number[] = []
  const ridgeNorm: number[] = []
  const ridgeUv: number[] = []
  const ridgeLen = ridgeHalf * 2 + 0.36
  appendBoxToArrays(ridgePos, ridgeNorm, ridgeUv, 0, height + thickness + 0.16, 0, ridgeLen, 0.34, 0.34)
  for (const sx of [-1, 1] as const) {
    appendBoxToArrays(
      ridgePos,
      ridgeNorm,
      ridgeUv,
      sx * (ridgeHalf + 0.12),
      height + thickness + 0.42,
      0,
      0.24,
      0.42,
      0.38,
    )
  }
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const hipPts: Vec3[] = []
      for (let i = 0; i <= 6; i++) {
        const t = i / 6
        hipPts.push([
          sx * uHip(t),
          yCurve(t) + cornerLift(1, t) + thickness - 0.02,
          sz * vHip(t),
        ])
      }
      appendCurvedRidge(ridgePos, ridgeNorm, ridgeUv, hipPts, 0.12, 0.22)
    }
  }

  // 挑檐椽条（按屋檐曲线与翘角同步抬升贴合封底木檐，并在垂脊内侧收束避免穿出邻坡）
  const rafterSpacing = 0.9
  const rafterLen = Math.max(0.5, eave * 0.9)
  const hipSpanU = Math.max(0.2, hL - ridgeHalf)
  const frontCount = Math.max(3, Math.floor((hL * 1.88) / rafterSpacing))
  for (const sz of [-1, 1] as const) {
    for (let i = 0; i <= frontCount; i++) {
      const frac = -1 + (2 * i) / frontCount
      const rx = frac * (hL - 0.35)
      const absRx = Math.abs(rx)
      const tMax = (hL - absRx) / hipSpanU
      const tInner = Math.min(0.9, Math.min(rafterLen / hS, tMax))
      if (tInner < 0.01) continue

      const sOuter = Math.min(1, absRx / hL)
      const yOuter = yCurve(0) + cornerLift(sOuter, 0)
      const uIn = uHip(tInner)
      const sInner = Math.min(1, absRx / uIn)
      const yInner = yCurve(tInner) + cornerLift(sInner, tInner)

      appendSlopedRafter(
        soffitPos,
        soffitNorm,
        soffitUv,
        [rx, yInner, sz * vHip(tInner)],
        [rx, yOuter, sz * (hS - 0.04)],
        0.05,
        0.12,
      )
    }
  }
  const sideCount = Math.max(2, Math.floor((hS * 1.82) / rafterSpacing))
  for (const sx of [-1, 1] as const) {
    for (let i = 0; i <= sideCount; i++) {
      const frac = -1 + (2 * i) / sideCount
      const rz = frac * (hS - 0.35)
      const absRz = Math.abs(rz)
      const tMax = (hS - absRz) / hS
      const tInner = Math.min(0.9, Math.min(rafterLen / hipSpanU, tMax))
      if (tInner < 0.01) continue

      const sOuter = Math.min(1, absRz / hS)
      const yOuter = yCurve(0) + cornerLift(sOuter, 0)
      const vIn = Math.max(0.2, vHip(tInner))
      const sInner = Math.min(1, absRz / vIn)
      const yInner = yCurve(tInner) + cornerLift(sInner, tInner)

      appendSlopedRafter(
        soffitPos,
        soffitNorm,
        soffitUv,
        [sx * uHip(tInner), yInner, rz],
        [sx * (hL - 0.04), yOuter, rz],
        0.05,
        0.12,
      )
    }
  }

  const tileGeom = createGeometryFromArrays(tilePos, tileNorm, tileUv)
  const soffitGeom = createGeometryFromArrays(soffitPos, soffitNorm, soffitUv)
  const ridgeGeom = createGeometryFromArrays(ridgePos, ridgeNorm, ridgeUv)

  const pose = { x: ox, y: baseY, z: oz, yaw: roofYaw }
  ctx.mesh(tileGeom, tileColor, pose)
  ctx.mesh(soffitGeom, rafterColor, pose)
  ctx.mesh(ridgeGeom, ridgeColor, pose)
  disposables?.push(tileGeom, soffitGeom, ridgeGeom)
}

/**
 * 绘制川西歇山翘角青瓦屋顶（含曲面举折、飞檐翘角、正脊/垂脊、挑檐椽条与可选重檐）。
 */
export function addChuanxiRoof(ctx: BuildContext, opts: ChuanxiRoofOptions): void {
  const ox = opts.x ?? 0
  const oz = opts.z ?? 0
  const yaw = opts.yaw ?? 0
  const eave = opts.eave ?? 1.2
  const spanS = Math.min(opts.width, opts.depth)
  const height = opts.height ?? Math.min(5.2, Math.max(1.8, spanS * 0.36))
  const upturn = opts.upturn ?? Math.min(0.85, Math.max(0.28, eave * 0.48))
  const tileColor = opts.tileColor ?? CHUANXI_COLORS.tile
  const ridgeColor = opts.ridgeColor ?? CHUANXI_COLORS.ridge
  const rafterColor = opts.rafterColor ?? CHUANXI_COLORS.rafter

  if (opts.doubleEave) {
    // 下层重檐裙顶
    buildCurvedHipRoofTier(
      ctx,
      ox,
      oz,
      opts.baseY,
      yaw,
      opts.width + 0.9,
      opts.depth + 0.9,
      height * 0.42,
      eave * 1.15,
      upturn * 0.85,
      tileColor,
      ridgeColor,
      rafterColor,
      opts.disposables,
    )
    // 重檐间束腰颈墙
    placeLocalBox(
      ctx,
      ox,
      oz,
      opts.baseY,
      yaw,
      0,
      height * 0.45,
      0,
      opts.width * 0.88,
      height * 0.36,
      opts.depth * 0.88,
      CHUANXI_COLORS.timber,
    )
    // 上层主屋顶
    buildCurvedHipRoofTier(
      ctx,
      ox,
      oz,
      opts.baseY + height * 0.6,
      yaw,
      opts.width * 0.9,
      opts.depth * 0.9,
      height * 0.85,
      eave * 0.9,
      upturn,
      tileColor,
      ridgeColor,
      rafterColor,
      opts.disposables,
    )
    return
  }

  buildCurvedHipRoofTier(
    ctx,
    ox,
    oz,
    opts.baseY,
    yaw,
    opts.width,
    opts.depth,
    height,
    eave,
    upturn,
    tileColor,
    ridgeColor,
    rafterColor,
    opts.disposables,
  )
}

/**
 * 绘制川西连廊（单跨/多跨：石质台基、柱础、木柱、额枋、美人靠坐凳/栏杆与青瓦翘角顶）。
 * 局部 +X 为连廊长度方向，±Z 为两侧开敞面。
 */
export function addCorridorBay(ctx: BuildContext, opts: CorridorBayOptions): void {
  const ox = opts.x ?? 0
  const oz = opts.z ?? 0
  const yaw = opts.yaw ?? 0
  const width = opts.width ?? 4.2
  const plinthH = 0.28
  const foundationDepth = opts.foundationDepth ?? 1.2
  const eaveHeight = opts.eaveHeight ?? 3.4
  const columnH = Math.max(2.0, eaveHeight - plinthH)
  const bays = opts.bays ?? Math.max(1, Math.round(opts.length / 4.2))
  const bayLen = opts.length / bays
  const halfLen = opts.length * 0.5
  const colZ = width * 0.5 - 0.28
  const railingSides = opts.railingSides ?? 'both'
  const withBenches = opts.withBenches !== false
  const gapSet = new Set<number>(opts.gapBays ?? [])

  // 石质台基（下探 foundationDepth 避免坡地悬空）
  const baseTotalH = plinthH + foundationDepth
  placeLocalBox(
    ctx,
    ox,
    oz,
    opts.baseY,
    yaw,
    0,
    plinthH - baseTotalH * 0.5,
    0,
    opts.length + 0.5,
    baseTotalH,
    width + 0.45,
    CHUANXI_COLORS.stone,
  )
  placeLocalBox(
    ctx,
    ox,
    oz,
    opts.baseY,
    yaw,
    0,
    plinthH + 0.02,
    0,
    opts.length + 0.28,
    0.06,
    width + 0.24,
    CHUANXI_COLORS.stoneLight,
  )

  // 木柱与石柱础
  for (let i = 0; i <= bays; i++) {
    const lx = -halfLen + i * bayLen
    for (const sz of [-1, 1] as const) {
      const lz = sz * colZ
      placeLocalBox(ctx, ox, oz, opts.baseY, yaw, lx, plinthH + 0.09, lz, 0.36, 0.18, 0.36, CHUANXI_COLORS.stoneLight)
      placeLocalBox(
        ctx,
        ox,
        oz,
        opts.baseY,
        yaw,
        lx,
        plinthH + columnH * 0.5,
        lz,
        0.24,
        columnH,
        0.24,
        CHUANXI_COLORS.timber,
      )
    }
    // 顶部横向穿枋
    placeLocalBox(
      ctx,
      ox,
      oz,
      opts.baseY,
      yaw,
      lx,
      plinthH + columnH - 0.18,
      0,
      0.2,
      0.26,
      width - 0.3,
      CHUANXI_COLORS.timber,
    )
  }

  // 纵向额枋与雀替挂落
  const beamY = plinthH + columnH - 0.14
  for (const sz of [-1, 1] as const) {
    placeLocalBox(
      ctx,
      ox,
      oz,
      opts.baseY,
      yaw,
      0,
      beamY,
      sz * colZ,
      opts.length + 0.3,
      0.28,
      0.24,
      CHUANXI_COLORS.timber,
    )
    placeLocalBox(
      ctx,
      ox,
      oz,
      opts.baseY,
      yaw,
      0,
      beamY - 0.28,
      sz * colZ,
      opts.length,
      0.16,
      0.1,
      CHUANXI_COLORS.woodLight,
    )
  }

  // 美人靠坐凳与木格栏杆
  const activeSides: (-1 | 1)[] = []
  if (railingSides === 'both' || railingSides === 'front') activeSides.push(1)
  if (railingSides === 'both' || railingSides === 'back') activeSides.push(-1)

  for (let b = 0; b < bays; b++) {
    if (gapSet.has(b)) continue
    const bx = -halfLen + (b + 0.5) * bayLen
    const innerSpan = Math.max(0.6, bayLen - 0.26)
    for (const sz of activeSides) {
      const rz = sz * colZ
      // 扶手横杆与底部地槛
      placeLocalBox(ctx, ox, oz, opts.baseY, yaw, bx, plinthH + 0.92, rz, innerSpan, 0.08, 0.1, CHUANXI_COLORS.woodLight)
      placeLocalBox(ctx, ox, oz, opts.baseY, yaw, bx, plinthH + 0.14, rz, innerSpan, 0.08, 0.1, CHUANXI_COLORS.timber)
      // 垂直木格棂条
      const pickets = Math.max(3, Math.floor(innerSpan / 0.32))
      for (let p = 1; p < pickets; p++) {
        const px = bx - innerSpan * 0.5 + (innerSpan * p) / pickets
        placeLocalBox(ctx, ox, oz, opts.baseY, yaw, px, plinthH + 0.53, rz, 0.05, 0.72, 0.05, CHUANXI_COLORS.woodLight)
      }
      // 美人靠坐凳面
      if (withBenches) {
        placeLocalBox(
          ctx,
          ox,
          oz,
          opts.baseY,
          yaw,
          bx,
          plinthH + 0.44,
          rz - sz * 0.22,
          innerSpan,
          0.07,
          0.42,
          CHUANXI_COLORS.woodLight,
        )
      }
    }
  }

  // 青瓦翘角双坡/歇山屋顶
  addChuanxiRoof(ctx, {
    x: ox,
    z: oz,
    baseY: opts.baseY + plinthH + columnH,
    width: opts.length,
    depth: width,
    height: opts.roofHeight ?? Math.max(1.5, width * 0.42),
    eave: 0.95,
    upturn: 0.42,
    yaw,
    disposables: opts.disposables,
  })
}

function buildPolygonalPyramidalRoofTier(
  ctx: BuildContext,
  ox: number,
  oz: number,
  baseY: number,
  yaw: number,
  sides: number,
  outerRadius: number,
  height: number,
  upturn: number,
  tileColor: number,
  ridgeColor: number,
  rafterColor: number,
  disposables?: THREE.BufferGeometry[],
): void {
  const ringSteps = 5
  const thickness = 0.16
  const startAngle = Math.PI / sides

  const tilePos: number[] = []
  const tileNorm: number[] = []
  const tileUv: number[] = []
  const soffitPos: number[] = []
  const soffitNorm: number[] = []
  const soffitUv: number[] = []
  const ridgePos: number[] = []
  const ridgeNorm: number[] = []
  const ridgeUv: number[] = []

  const cornerPt = (sideIdx: number, r: number, y: number): Vec3 => {
    const a = startAngle + (sideIdx / sides) * Math.PI * 2
    return [Math.cos(a) * r, y, Math.sin(a) * r]
  }

  const yCurve = (t: number): number => height * (0.62 * t + 0.38 * t * t)

  for (let s = 0; s < sides; s++) {
    const sNext = (s + 1) % sides
    const midAngle = startAngle + ((s + 0.5) / sides) * Math.PI * 2
    const outX = Math.cos(midAngle)
    const outZ = Math.sin(midAngle)

    // 垂脊沿每个角点从屋檐直通攒尖顶
    const hipPts: Vec3[] = []
    for (let i = 0; i <= ringSteps; i++) {
      const t = i / ringSteps
      const r = outerRadius * (1 - t)
      const y = yCurve(t) + upturn * Math.pow(1 - t, 2.2) + thickness - 0.02
      hipPts.push(cornerPt(s, r, y))
    }
    appendCurvedRidge(ridgePos, ridgeNorm, ridgeUv, hipPts, 0.09, 0.18)

    for (let iv = 0; iv < ringSteps; iv++) {
      const t0 = iv / ringSteps
      const t1 = (iv + 1) / ringSteps
      const r0 = outerRadius * (1 - t0)
      const r1 = outerRadius * (1 - t1)
      const base0 = yCurve(t0)
      const base1 = yCurve(t1)
      const lift0 = upturn * Math.pow(1 - t0, 2.2)
      const lift1 = upturn * Math.pow(1 - t1, 2.2)

      const uSegs = 4
      for (let iu = 0; iu < uSegs; iu++) {
        const f0 = iu / uSegs
        const f1 = (iu + 1) / uSegs
        const sag0 = Math.pow(Math.abs(f0 * 2 - 1), 2.4)
        const sag1 = Math.pow(Math.abs(f1 * 2 - 1), 2.4)

        const c0a = cornerPt(s, r0, 0)
        const c0b = cornerPt(sNext, r0, 0)
        const c1a = cornerPt(s, r1, 0)
        const c1b = cornerPt(sNext, r1, 0)

        const p00: Vec3 = [
          c0a[0] + (c0b[0] - c0a[0]) * f0,
          base0 + lift0 * sag0,
          c0a[2] + (c0b[2] - c0a[2]) * f0,
        ]
        const p10: Vec3 = [
          c0a[0] + (c0b[0] - c0a[0]) * f1,
          base0 + lift0 * sag1,
          c0a[2] + (c0b[2] - c0a[2]) * f1,
        ]
        const p11: Vec3 = [
          c1a[0] + (c1b[0] - c1a[0]) * f1,
          base1 + lift1 * sag1,
          c1a[2] + (c1b[2] - c1a[2]) * f1,
        ]
        const p01: Vec3 = [
          c1a[0] + (c1b[0] - c1a[0]) * f0,
          base1 + lift1 * sag0,
          c1a[2] + (c1b[2] - c1a[2]) * f0,
        ]

        const tp00: Vec3 = [p00[0], p00[1] + thickness, p00[2]]
        const tp10: Vec3 = [p10[0], p10[1] + thickness, p10[2]]
        const tp11: Vec3 = [p11[0], p11[1] + thickness, p11[2]]
        const tp01: Vec3 = [p01[0], p01[1] + thickness, p01[2]]

        pushQuadOutward(tilePos, tileNorm, tileUv, tp00, tp10, tp11, tp01, [outX, 1, outZ])
        pushQuadOutward(soffitPos, soffitNorm, soffitUv, p00, p10, p11, p01, [-outX * 0.3, -1, -outZ * 0.3])
        if (iv === 0) {
          pushQuadOutward(soffitPos, soffitNorm, soffitUv, p00, p10, tp10, tp00, [outX, 0, outZ])
        }
      }
    }
  }

  const tileGeom = createGeometryFromArrays(tilePos, tileNorm, tileUv)
  const soffitGeom = createGeometryFromArrays(soffitPos, soffitNorm, soffitUv)
  const ridgeGeom = createGeometryFromArrays(ridgePos, ridgeNorm, ridgeUv)
  const pose = { x: ox, y: baseY, z: oz, yaw }

  ctx.mesh(tileGeom, tileColor, pose)
  ctx.mesh(soffitGeom, rafterColor, pose)
  ctx.mesh(ridgeGeom, ridgeColor, pose)
  disposables?.push(tileGeom, soffitGeom, ridgeGeom)
}

/**
 * 绘制四角/六角/八角川西观景亭（多边形石台基、红木柱、美人靠坐凳、单/重檐攒尖翘角顶与宝顶）。
 */
export function addChuanxiPavilion(ctx: BuildContext, opts: ChuanxiPavilionOptions): void {
  const ox = opts.x ?? 0
  const oz = opts.z ?? 0
  const yaw = opts.yaw ?? 0
  const sides = opts.sides ?? 4
  const radius = opts.radius ?? 4.0
  const columnH = opts.columnHeight ?? 3.4
  const roofH = opts.roofHeight ?? Math.max(2.2, radius * 0.72)
  const foundationDepth = opts.foundationDepth ?? 1.5
  const podiumH = 0.55
  const entranceSide = opts.entranceSide ?? 0
  const startAngle = Math.PI / sides

  const polyRing = (r: number): Point2D[] => {
    const pts: Point2D[] = []
    for (let i = 0; i < sides; i++) {
      const a = startAngle + (i / sides) * Math.PI * 2
      pts.push(localToParentXZ(ox, oz, yaw, Math.cos(a) * r, Math.sin(a) * r))
    }
    return pts
  }

  // 多边形石台基及包边盖板
  ctx.extrude({
    ring: polyRing(radius * 1.08),
    baseY: opts.baseY - foundationDepth,
    height: foundationDepth + podiumH,
    material: CHUANXI_COLORS.stone,
  })
  ctx.extrude({
    ring: polyRing(radius * 1.0),
    baseY: opts.baseY + podiumH,
    height: 0.08,
    material: CHUANXI_COLORS.stoneLight,
  })

  const colR = radius * 0.78
  const floorTopY = podiumH + 0.08
  const beamY = floorTopY + columnH - 0.16

  for (let i = 0; i < sides; i++) {
    const a0 = startAngle + (i / sides) * Math.PI * 2
    const a1 = startAngle + ((i + 1) / sides) * Math.PI * 2
    const x0 = Math.cos(a0) * colR
    const z0 = Math.sin(a0) * colR
    const x1 = Math.cos(a1) * colR
    const z1 = Math.sin(a1) * colR

    // 柱础与红木柱
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, x0, floorTopY + 0.09, z0, 0.36, 0.18, 0.36, CHUANXI_COLORS.stoneLight)
    placeLocalBox(
      ctx,
      ox,
      oz,
      opts.baseY,
      yaw,
      x0,
      floorTopY + columnH * 0.5,
      z0,
      0.24,
      columnH,
      0.24,
      CHUANXI_COLORS.timber,
    )

    // 相邻柱顶额枋
    const mx = (x0 + x1) * 0.5
    const mz = (z0 + z1) * 0.5
    const edgeLen = Math.hypot(x1 - x0, z1 - z0)
    const edgeYaw = Math.atan2(-(z1 - z0), x1 - x0)
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, mx, beamY, mz, edgeLen + 0.16, 0.28, 0.22, CHUANXI_COLORS.timber, edgeYaw)

    // 美人靠坐凳与护栏（跳过入口边）
    if (i !== entranceSide) {
      const innerSpan = Math.max(0.5, edgeLen - 0.28)
      placeLocalBox(ctx, ox, oz, opts.baseY, yaw, mx, floorTopY + 0.9, mz, innerSpan, 0.08, 0.1, CHUANXI_COLORS.woodLight, edgeYaw)
      placeLocalBox(ctx, ox, oz, opts.baseY, yaw, mx, floorTopY + 0.44, mz, innerSpan, 0.08, 0.4, CHUANXI_COLORS.woodLight, edgeYaw)
      placeLocalBox(ctx, ox, oz, opts.baseY, yaw, mx, floorTopY + 0.18, mz, innerSpan, 0.08, 0.1, CHUANXI_COLORS.timber, edgeYaw)
    }
  }

  const roofBaseY = opts.baseY + floorTopY + columnH
  let finialY = roofBaseY + roofH + 0.16

  if (opts.doubleEave) {
    buildPolygonalPyramidalRoofTier(
      ctx,
      ox,
      oz,
      roofBaseY,
      yaw,
      sides,
      radius * 1.38,
      roofH * 0.45,
      0.62,
      CHUANXI_COLORS.tile,
      CHUANXI_COLORS.ridge,
      CHUANXI_COLORS.rafter,
      opts.disposables,
    )
    // 重檐颈柱束腰
    placeLocalBox(
      ctx,
      ox,
      oz,
      roofBaseY,
      yaw,
      0,
      roofH * 0.44,
      0,
      radius * 0.98,
      roofH * 0.34,
      radius * 0.98,
      CHUANXI_COLORS.timber,
    )
    buildPolygonalPyramidalRoofTier(
      ctx,
      ox,
      oz,
      roofBaseY + roofH * 0.56,
      yaw,
      sides,
      radius * 1.05,
      roofH * 0.85,
      0.56,
      CHUANXI_COLORS.tile,
      CHUANXI_COLORS.ridge,
      CHUANXI_COLORS.rafter,
      opts.disposables,
    )
    finialY = roofBaseY + roofH * 0.56 + roofH * 0.85 + 0.16
  } else {
    buildPolygonalPyramidalRoofTier(
      ctx,
      ox,
      oz,
      roofBaseY,
      yaw,
      sides,
      radius * 1.32,
      roofH,
      0.62,
      CHUANXI_COLORS.tile,
      CHUANXI_COLORS.ridge,
      CHUANXI_COLORS.rafter,
      opts.disposables,
    )
  }

  // 攒尖宝顶
  placeLocalBox(ctx, ox, oz, finialY, yaw, 0, 0.12, 0, 0.46, 0.24, 0.46, CHUANXI_COLORS.ridge)
  placeLocalBox(ctx, ox, oz, finialY, yaw, 0, 0.42, 0, 0.26, 0.42, 0.26, CHUANXI_COLORS.bronze)
  placeLocalBox(ctx, ox, oz, finialY, yaw, 0, 0.72, 0, 0.12, 0.26, 0.12, CHUANXI_COLORS.bronze)
}

/**
 * 绘制石质踏步与侧栏（沿局部 +Z -> -Z 上行，实心下探防止坡地悬空）。
 */
export function addStoneSteps(ctx: BuildContext, opts: StoneStepsOptions): void {
  const ox = opts.x ?? 0
  const oz = opts.z ?? 0
  const yaw = opts.yaw ?? 0
  const foundationDepth = opts.foundationDepth ?? 0.15
  const steps = opts.steps ?? Math.max(2, Math.round(opts.rise / 0.18))
  const stepRise = opts.rise / steps
  const stepRun = opts.run / steps
  const color = opts.color ?? CHUANXI_COLORS.stoneLight
  const cheekColor = opts.cheekWallColor ?? CHUANXI_COLORS.stone
  const withCheekWalls = opts.withCheekWalls !== false

  for (let i = 0; i < steps; i++) {
    const topH = (i + 1) * stepRise
    const totalH = topH + foundationDepth
    const lz = opts.run * 0.5 - (i + 0.5) * stepRun
    placeLocalBox(
      ctx,
      ox,
      oz,
      opts.baseY,
      yaw,
      0,
      topH - totalH * 0.5,
      lz,
      opts.width,
      totalH,
      stepRun + 0.02,
      color,
    )
  }

  if (withCheekWalls) {
    const cheekW = 0.28
    const cheekSegments = Math.max(3, Math.ceil(steps / 2))
    const segRun = opts.run / cheekSegments
    for (const sx of [-1, 1] as const) {
      const lx = sx * (opts.width * 0.5 + cheekW * 0.5)
      for (let i = 0; i < cheekSegments; i++) {
        const segTop = ((i + 1) / cheekSegments) * opts.rise + 0.34
        const segTotal = segTop + foundationDepth
        const lz = opts.run * 0.5 - (i + 0.5) * segRun
        placeLocalBox(
          ctx,
          ox,
          oz,
          opts.baseY,
          yaw,
          lx,
          segTop - segTotal * 0.5,
          lz,
          cheekW,
          segTotal,
          segRun + 0.02,
          cheekColor,
        )
      }
    }
  }
}
