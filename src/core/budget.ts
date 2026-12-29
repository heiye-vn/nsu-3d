export type QualityTier = 'high' | 'low'

export interface BudgetTarget {
  setPixelRatio(r: number): void
  setShadowMapSize(size: number): void
}

export interface RenderBudgetOptions {
  target: BudgetTarget
  devicePixelRatio: number
  width: number
  height: number
  initialQuality?: QualityTier
}

const NARROW_WIDTH_PX = 800

const HIGH_SHADOW_SIZE = 2048
const NARROW_HIGH_SHADOW_SIZE = 1536
const LOW_SHADOW_SIZE = 1024

const HIGH_PIXEL_BUDGET = 2_150_000
const LOW_PIXEL_BUDGET = 1_000_000
const HIGH_MAX_PIXEL_RATIO = 1.5
const LOW_MAX_PIXEL_RATIO = 1.0
const MIN_PIXEL_RATIO = 0.65

/** 超过该阈值的帧间隔视为切标签页/休眠等异常长帧，不计入降档统计。 */
const MAX_VALID_FRAME_MS = 250
const SLOW_FRAME_MS = 33.4
const FAST_FRAME_MS = 20
const SLOW_STREAK_TO_DROP = 12
const FAST_STREAK_TO_RECOVER = 25
const DOWNSCALE_STEP = 0.15
const UPSCALE_STEP = 0.15
const RATIO_EPSILON = 1e-6

function sanitizeSize(value: number): number {
  if (!Number.isFinite(value) || value < 1) {
    return 1
  }
  return value
}

function sanitizeDpr(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 1
  }
  return value
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * 与 DOM/WebGL 解耦的自适应渲染预算控制器。
 * 负责按画质档位与视口尺寸计算阴影贴图分辨率、像素比上限，
 * 并在移动态持续掉帧时平滑降档、在持续流畅时逐步回升。
 */
export class RenderBudget {
  private readonly target: BudgetTarget
  private width: number
  private height: number
  private dpr: number
  private _quality: QualityTier
  private _currentPixelRatio: number
  private lastPixelRatio: number | null
  private lastShadowSize: number | null
  private lastNowMs: number | null
  private slowStreak: number
  private fastStreak: number

  constructor(opts: RenderBudgetOptions) {
    this.target = opts.target
    this.width = sanitizeSize(opts.width)
    this.height = sanitizeSize(opts.height)
    this.dpr = sanitizeDpr(opts.devicePixelRatio)
    this._quality = opts.initialQuality ?? 'high'
    this._currentPixelRatio = this.computeCeiling()
    this.lastPixelRatio = null
    this.lastShadowSize = null
    this.lastNowMs = null
    this.slowStreak = 0
    this.fastStreak = 0

    this.applyShadowSize(this.computeShadowSize())
    this.applyPixelRatio(this._currentPixelRatio)
  }

  get quality(): QualityTier {
    return this._quality
  }

  get currentPixelRatio(): number {
    return this._currentPixelRatio
  }

  setQuality(q: QualityTier): void {
    this._quality = q
    this.slowStreak = 0
    this.fastStreak = 0
    this._currentPixelRatio = this.computeCeiling()
    this.applyShadowSize(this.computeShadowSize())
    this.applyPixelRatio(this._currentPixelRatio)
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = sanitizeSize(width)
    this.height = sanitizeSize(height)
    this.dpr = sanitizeDpr(dpr)
    this.slowStreak = 0
    this.fastStreak = 0

    const ceiling = this.computeCeiling()
    const floor = Math.min(ceiling, MIN_PIXEL_RATIO)
    this._currentPixelRatio = clamp(this._currentPixelRatio, floor, ceiling)

    this.applyShadowSize(this.computeShadowSize())
    this.applyPixelRatio(this._currentPixelRatio)
  }

  recordFrame(nowMs: number, moving: boolean): void {
    if (!Number.isFinite(nowMs)) {
      return
    }
    if (this.lastNowMs === null) {
      this.lastNowMs = nowMs
      return
    }

    const dt = nowMs - this.lastNowMs
    this.lastNowMs = nowMs

    if (dt <= 0) {
      return
    }

    // 切标签页、断点暂停或设备唤醒产生单帧尖峰，重置计数且不调整像素比
    if (dt > MAX_VALID_FRAME_MS) {
      this.slowStreak = 0
      this.fastStreak = 0
      return
    }

    const ceiling = this.computeCeiling()
    const floor = Math.min(ceiling, MIN_PIXEL_RATIO)

    if (moving && dt >= SLOW_FRAME_MS) {
      this.fastStreak = 0
      this.slowStreak += 1
      if (this.slowStreak >= SLOW_STREAK_TO_DROP) {
        this.slowStreak = 0
        const next = clamp(this._currentPixelRatio - DOWNSCALE_STEP, floor, ceiling)
        this._currentPixelRatio = next
        this.applyPixelRatio(next)
      }
      return
    }

    if (dt <= FAST_FRAME_MS) {
      this.slowStreak = 0
      if (this._currentPixelRatio >= ceiling - RATIO_EPSILON) {
        this.fastStreak = 0
        return
      }
      this.fastStreak += 1
      if (this.fastStreak >= FAST_STREAK_TO_RECOVER) {
        this.fastStreak = 0
        const next = clamp(this._currentPixelRatio + UPSCALE_STEP, floor, ceiling)
        this._currentPixelRatio = next
        this.applyPixelRatio(next)
      }
      return
    }

    // 中间帧间隔既不触发降档也不推进回升
    this.slowStreak = 0
    this.fastStreak = 0
  }

  private computeShadowSize(): number {
    if (this._quality === 'low') {
      return LOW_SHADOW_SIZE
    }
    return this.width < NARROW_WIDTH_PX ? NARROW_HIGH_SHADOW_SIZE : HIGH_SHADOW_SIZE
  }

  private computeCeiling(): number {
    const pixels = Math.max(1, this.width * this.height)
    if (this._quality === 'low') {
      return Math.min(
        this.dpr * 0.8,
        LOW_MAX_PIXEL_RATIO,
        Math.sqrt(LOW_PIXEL_BUDGET / pixels),
      )
    }
    return Math.min(
      this.dpr,
      HIGH_MAX_PIXEL_RATIO,
      Math.sqrt(HIGH_PIXEL_BUDGET / pixels),
    )
  }

  private applyPixelRatio(ratio: number): void {
    if (this.lastPixelRatio !== null && Math.abs(ratio - this.lastPixelRatio) <= RATIO_EPSILON) {
      return
    }
    this.lastPixelRatio = ratio
    this.target.setPixelRatio(ratio)
  }

  private applyShadowSize(size: number): void {
    if (this.lastShadowSize === size) {
      return
    }
    this.lastShadowSize = size
    this.target.setShadowMapSize(size)
  }
}
