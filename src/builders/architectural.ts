import * as THREE from 'three'
import type { BuildContext } from '../core/build-context.ts'
import type { Point2D } from '../core/geo.ts'

export interface SignTextureOptions {
  text: string
  subtext?: string
  bgColor: string
  fgColor: string
  accentColor?: string
  width?: number
  height?: number
}

export interface SignBoardOptions {
  x?: number
  y: number
  z?: number
  width: number
  height: number
  depth?: number
  yaw?: number
  text: string
  subtext?: string
  bgColor?: string
  fgColor?: string
  accentColor?: string
  frameColor?: number
  doubleSided?: boolean
  disposables?: THREE.BufferGeometry[]
  textures?: THREE.CanvasTexture[]
  materials?: THREE.Material[]
}

export interface CurtainWallBlockOptions {
  x?: number
  z?: number
  baseY: number
  width: number
  depth: number
  height: number
  floors?: number
  bayWidth?: number
  yaw?: number
  glassColor?: number
  spandrelColor?: number
  mullionColor?: number
  faces?: readonly ('front' | 'back' | 'left' | 'right')[]
  parapetHeight?: number
}

export interface EntranceCanopyOptions {
  x?: number
  z?: number
  y: number
  width: number
  depth: number
  thickness?: number
  yaw?: number
  roofColor?: number
  trimColor?: number
  columnColor?: number
  withColumns?: boolean
  columnHeight?: number
}

export interface LampPostOptions {
  x?: number
  z?: number
  baseY: number
  height?: number
  yaw?: number
  poleColor?: number
  glowColor?: number
  style?: 'modern' | 'chuanxi'
}

export interface BenchOptions {
  x?: number
  z?: number
  baseY: number
  length?: number
  depth?: number
  yaw?: number
  woodColor?: number
  legColor?: number
  withBackrest?: boolean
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

function parseHexColor(css: string, fallback: number): number {
  const trimmed = css.trim()
  if (trimmed.startsWith('#')) {
    const raw = trimmed.slice(1)
    if (raw.length === 3) {
      const expanded = raw
        .split('')
        .map((ch) => ch + ch)
        .join('')
      const val = Number.parseInt(expanded, 16)
      return Number.isFinite(val) ? val : fallback
    }
    if (raw.length === 6) {
      const val = Number.parseInt(raw, 16)
      return Number.isFinite(val) ? val : fallback
    }
  }
  return fallback
}

/**
 * 按牌匾几何宽高比计算 Canvas 2D 像素尺寸（钳位在 128..1024），避免狭长或方形牌匾文字拉伸。
 */
export function computeSignTextureSize(
  width: number,
  height: number,
): { width: number; height: number } {
  const safeW = Math.max(0.1, Number.isFinite(width) ? width : 1)
  const safeH = Math.max(0.1, Number.isFinite(height) ? height : 1)
  const aspect = safeW / safeH
  const MIN_DIM = 128
  const MAX_DIM = 1024

  if (aspect >= 1) {
    let texW = aspect > 4 ? MAX_DIM : 512
    let texH = Math.round(texW / aspect)
    if (texH < MIN_DIM) {
      texH = MIN_DIM
      texW = Math.min(MAX_DIM, Math.round(MIN_DIM * aspect))
    }
    return { width: texW, height: texH }
  }

  let texH = 512
  let texW = Math.round(texH * aspect)
  if (texW < MIN_DIM) {
    texW = MIN_DIM
    texH = Math.min(MAX_DIM, Math.round(MIN_DIM / aspect))
  }
  return { width: texW, height: texH }
}

/**
 * 使用 Canvas 2D 生成中英文牌匾/标识贴图（不含校徽）；Node 无 DOM 环境安全返回 null。
 */
export function createSignTexture(opts: SignTextureOptions): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') {
    return null
  }
  const width = opts.width ?? 512
  const height = opts.height ?? 160
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return null
  }

  ctx.fillStyle = opts.bgColor
  ctx.fillRect(0, 0, width, height)

  if (opts.accentColor) {
    const barH = Math.max(4, Math.round(height * 0.055))
    ctx.fillStyle = opts.accentColor
    ctx.fillRect(0, 0, width, barH)
    ctx.fillRect(0, height - barH, width, barH)

    ctx.strokeStyle = opts.accentColor
    ctx.lineWidth = Math.max(2, Math.round(height * 0.02))
    const pad = Math.round(height * 0.1)
    ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2)
  }

  ctx.fillStyle = opts.fgColor
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const hasSub = Boolean(opts.subtext && opts.subtext.trim().length > 0)
  const mainFontSize = Math.round(height * (hasSub ? 0.34 : 0.44))
  ctx.font = `600 ${mainFontSize}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`
  ctx.fillText(opts.text, width * 0.5, hasSub ? height * 0.4 : height * 0.5, width * 0.88)

  if (hasSub && opts.subtext) {
    const subFontSize = Math.max(12, Math.round(height * 0.15))
    ctx.font = `500 ${subFontSize}px "Helvetica Neue", Arial, "PingFang SC", sans-serif`
    ctx.globalAlpha = 0.88
    ctx.fillText(opts.subtext, width * 0.5, height * 0.72, width * 0.86)
    ctx.globalAlpha = 1
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

/**
 * 绘制中英文牌匾/标识牌（含外框与底板；浏览器下自动贴附 Canvas 2D 文字贴图）。
 */
export function addSignBoard(ctx: BuildContext, opts: SignBoardOptions): void {
  const ox = opts.x ?? 0
  const oz = opts.z ?? 0
  const yaw = opts.yaw ?? 0
  const depth = opts.depth ?? 0.22
  const bgColor = opts.bgColor ?? '#1e3a5f'
  const fgColor = opts.fgColor ?? '#f5f0e6'
  const frameColor = opts.frameColor ?? 0x3b4248
  const bgHex = parseHexColor(bgColor, 0x1e3a5f)

  // 外框与背板（Node 下依然保持清晰体块与配色）
  placeLocalBox(ctx, ox, oz, opts.y, yaw, 0, 0, 0, opts.width + 0.18, opts.height + 0.18, depth, frameColor)
  placeLocalBox(ctx, ox, oz, opts.y, yaw, 0, 0, 0, opts.width, opts.height, depth + 0.03, bgHex)

  const texSize = computeSignTextureSize(opts.width, opts.height)
  const tex = createSignTexture({
    text: opts.text,
    subtext: opts.subtext,
    bgColor,
    fgColor,
    accentColor: opts.accentColor,
    width: texSize.width,
    height: texSize.height,
  })
  if (!tex) return

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.45,
    metalness: 0.08,
  })
  opts.textures?.push(tex)
  opts.materials?.push(mat)

  const faceW = Math.max(0.1, opts.width - 0.06)
  const faceH = Math.max(0.1, opts.height - 0.06)
  const frontGeom = new THREE.PlaneGeometry(faceW, faceH)
  const frontPos = localToParentXZ(ox, oz, yaw, 0, depth * 0.5 + 0.03)
  ctx.mesh(frontGeom, mat, { x: frontPos.x, y: opts.y, z: frontPos.z, yaw })
  opts.disposables?.push(frontGeom)

  if (opts.doubleSided) {
    const backGeom = new THREE.PlaneGeometry(faceW, faceH)
    const backPos = localToParentXZ(ox, oz, yaw, 0, -(depth * 0.5 + 0.03))
    ctx.mesh(backGeom, mat, { x: backPos.x, y: opts.y, z: backPos.z, yaw: yaw + Math.PI })
    opts.disposables?.push(backGeom)
  }
}

/**
 * 绘制现代玻璃幕墙体块（退进深蓝灰玻璃芯体 + 凸出楼层裙墙 + 铝框竖梃 + 女儿墙压顶）。
 */
export function addCurtainWallBlock(ctx: BuildContext, opts: CurtainWallBlockOptions): void {
  const ox = opts.x ?? 0
  const oz = opts.z ?? 0
  const yaw = opts.yaw ?? 0
  const floors = opts.floors ?? Math.max(1, Math.round(opts.height / 3.6))
  const floorH = opts.height / floors
  const bayWidth = opts.bayWidth ?? 3.4
  const glassColor = opts.glassColor ?? 0x45637a
  const spandrelColor = opts.spandrelColor ?? 0xd8dee4
  const mullionColor = opts.mullionColor ?? 0x8b96a0
  const parapetH = opts.parapetHeight ?? 0.45
  const faces = new Set(opts.faces ?? ['front', 'back', 'left', 'right'])

  // 退进玻璃幕墙核心体（上下内收于首顶层裙墙之内，避免与屋顶面/底面共面产生 Z-fighting）
  const spandrelH = Math.min(0.68, floorH * 0.22)
  const glassH = Math.max(0.1, opts.height - spandrelH * 0.6)
  placeLocalBox(
    ctx,
    ox,
    oz,
    opts.baseY,
    yaw,
    0,
    opts.height * 0.5,
    0,
    Math.max(0.2, opts.width - 0.14),
    glassH,
    Math.max(0.2, opts.depth - 0.14),
    glassColor,
  )

  // 楼层裙墙水平线条
  for (let f = 0; f <= floors; f++) {
    const y = f === floors ? opts.height - spandrelH * 0.5 : Math.max(spandrelH * 0.5, f * floorH)
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, y, 0, opts.width + 0.08, spandrelH, opts.depth + 0.08, spandrelColor)
  }

  // 竖向铝框竖梃（上下略内收于裙墙边缘，避免与屋顶面共面闪烁）
  const mullionW = 0.14
  const mullionD = 0.16
  const mullionH = Math.max(0.1, opts.height - 0.08)
  if (faces.has('front') || faces.has('back')) {
    const cols = Math.max(2, Math.round(opts.width / bayWidth))
    for (let i = 0; i <= cols; i++) {
      const lx = -opts.width * 0.5 + (opts.width * i) / cols
      if (faces.has('front')) {
        placeLocalBox(ctx, ox, oz, opts.baseY, yaw, lx, opts.height * 0.5, opts.depth * 0.5, mullionW, mullionH, mullionD, mullionColor)
      }
      if (faces.has('back')) {
        placeLocalBox(ctx, ox, oz, opts.baseY, yaw, lx, opts.height * 0.5, -opts.depth * 0.5, mullionW, mullionH, mullionD, mullionColor)
      }
    }
  }
  if (faces.has('left') || faces.has('right')) {
    const cols = Math.max(2, Math.round(opts.depth / bayWidth))
    for (let i = 0; i <= cols; i++) {
      const lz = -opts.depth * 0.5 + (opts.depth * i) / cols
      if (faces.has('right')) {
        placeLocalBox(ctx, ox, oz, opts.baseY, yaw, opts.width * 0.5, opts.height * 0.5, lz, mullionD, mullionH, mullionW, mullionColor)
      }
      if (faces.has('left')) {
        placeLocalBox(ctx, ox, oz, opts.baseY, yaw, -opts.width * 0.5, opts.height * 0.5, lz, mullionD, mullionH, mullionW, mullionColor)
      }
    }
  }

  // 屋顶女儿墙压顶
  if (parapetH > 0) {
    const py = opts.height + parapetH * 0.5
    const pt = 0.32
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, py, opts.depth * 0.5 - pt * 0.5, opts.width + 0.14, parapetH, pt, spandrelColor)
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, py, -opts.depth * 0.5 + pt * 0.5, opts.width + 0.14, parapetH, pt, spandrelColor)
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, opts.width * 0.5 - pt * 0.5, py, 0, pt, parapetH, opts.depth, spandrelColor)
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, -opts.width * 0.5 + pt * 0.5, py, 0, pt, parapetH, opts.depth, spandrelColor)
  }
}

/**
 * 绘制入口雨棚（挑檐顶盖、深色包边与可选支撑钢柱）。
 */
export function addEntranceCanopy(ctx: BuildContext, opts: EntranceCanopyOptions): void {
  const ox = opts.x ?? 0
  const oz = opts.z ?? 0
  const yaw = opts.yaw ?? 0
  const thickness = opts.thickness ?? 0.32
  const roofColor = opts.roofColor ?? 0x7e9bb0
  const trimColor = opts.trimColor ?? 0x3b444d
  const columnColor = opts.columnColor ?? 0x454e57

  // 雨棚板与包边
  placeLocalBox(ctx, ox, oz, opts.y, yaw, 0, 0, 0, opts.width, thickness * 0.65, opts.depth, roofColor)
  placeLocalBox(ctx, ox, oz, opts.y, yaw, 0, 0, opts.depth * 0.5, opts.width + 0.16, thickness, 0.22, trimColor)
  placeLocalBox(ctx, ox, oz, opts.y, yaw, -opts.width * 0.5, 0, 0, 0.22, thickness, opts.depth + 0.12, trimColor)
  placeLocalBox(ctx, ox, oz, opts.y, yaw, opts.width * 0.5, 0, 0, 0.22, thickness, opts.depth + 0.12, trimColor)

  if (opts.withColumns !== false) {
    const colH = opts.columnHeight ?? 4.2
    const colZ = opts.depth * 0.5 - 0.38
    const colX = Math.max(0.6, opts.width * 0.5 - 0.48)
    for (const sx of [-1, 1] as const) {
      placeLocalBox(ctx, ox, oz, opts.y, yaw, sx * colX, -colH * 0.5 - thickness * 0.3, colZ, 0.24, colH, 0.24, columnColor)
      placeLocalBox(ctx, ox, oz, opts.y, yaw, sx * colX, -colH - 0.12, colZ, 0.46, 0.24, 0.46, 0x9c988e)
    }
  }
}

/**
 * 绘制校园庭院灯柱（支持 modern 现代极简灯与 chuanxi 川西宫灯两种样式）。
 */
export function addLampPost(ctx: BuildContext, opts: LampPostOptions): void {
  const ox = opts.x ?? 0
  const oz = opts.z ?? 0
  const yaw = opts.yaw ?? 0
  const h = opts.height ?? 3.6
  const poleColor = opts.poleColor ?? 0x383d42
  const glowColor = opts.glowColor ?? 0xf7e3b5
  const style = opts.style ?? 'modern'

  // 基座与灯杆
  placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, 0.18, 0, 0.34, 0.36, 0.34, 0x8f8c84)
  placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, h * 0.5, 0, 0.12, h, 0.12, poleColor)

  if (style === 'chuanxi') {
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, h + 0.14, 0, 0.44, 0.08, 0.44, poleColor)
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, h + 0.34, 0, 0.32, 0.34, 0.32, glowColor)
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, h + 0.56, 0, 0.56, 0.1, 0.56, 0x2f373f)
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, h + 0.66, 0, 0.24, 0.12, 0.24, 0x2f373f)
  } else {
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, h + 0.08, 0.22, 0.12, 0.1, 0.56, poleColor)
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, h + 0.02, 0.42, 0.26, 0.06, 0.38, glowColor)
  }
}

/**
 * 绘制校园休闲长椅（石质/铸铁腿架、木条坐板与可选靠背）。
 */
export function addBench(ctx: BuildContext, opts: BenchOptions): void {
  const ox = opts.x ?? 0
  const oz = opts.z ?? 0
  const yaw = opts.yaw ?? 0
  const length = opts.length ?? 2.2
  const depth = opts.depth ?? 0.56
  const woodColor = opts.woodColor ?? 0x8a5b38
  const legColor = opts.legColor ?? 0x4b4f54

  const legOffset = Math.max(0.35, length * 0.5 - 0.28)
  for (const sx of [-1, 1] as const) {
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, sx * legOffset, 0.22, 0, 0.1, 0.44, depth * 0.85, legColor)
  }

  // 三条木坐板
  for (let i = -1; i <= 1; i++) {
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, 0.46, i * 0.16, length, 0.06, 0.12, woodColor)
  }

  if (opts.withBackrest !== false) {
    for (const sx of [-1, 1] as const) {
      placeLocalBox(ctx, ox, oz, opts.baseY, yaw, sx * legOffset, 0.68, -depth * 0.4, 0.08, 0.46, 0.08, legColor)
    }
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, 0.72, -depth * 0.36, length, 0.14, 0.06, woodColor)
    placeLocalBox(ctx, ox, oz, opts.baseY, yaw, 0, 0.89, -depth * 0.36, length, 0.12, 0.06, woodColor)
  }
}
