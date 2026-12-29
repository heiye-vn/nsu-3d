import type * as THREE from 'three'
import type { Viewpoint } from '../landmarks/types.ts'
import type { LandmarkAnchor } from './campus-schema.ts'
import type { CollisionWorld } from './collision.ts'
import type { TerrainSampler } from './terrain.ts'

export type NavMode = 'aerial' | 'walk'

export interface NavPose {
  mode: NavMode
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  radius: number
}

export interface NavigationOptions {
  camera: THREE.PerspectiveCamera
  terrain: TerrainSampler
  collision: CollisionWorld
  landmarks: LandmarkAnchor[]
  onChange?: (pose: NavPose) => void
}

export const WALK_SPEED = 4.2
export const SPRINT_SPEED = 8.0
export const EYE_HEIGHT = 1.65
export const PLAYER_RADIUS = 0.38

const MAX_DT = 0.1
const MAX_SUBSTEP = 0.25
const BOUNDARY_MARGIN = 2

const DEFAULT_AERIAL_YAW = 0.35
const DEFAULT_AERIAL_PITCH = -0.68
const LANDMARK_AERIAL_PITCH = -0.58
const AERIAL_MIN_PITCH = -1.42
const AERIAL_MAX_PITCH = -0.15
const WALK_MIN_PITCH = -1.35
const WALK_MAX_PITCH = 1.35
const AERIAL_MIN_RADIUS = 18
const AERIAL_GROUND_CLEARANCE = 2.0
const WALK_FLIGHT_START_RADIUS = 18

interface MoveInput {
  forward: number
  right: number
  sprint: boolean
}

interface ActiveFlight {
  fromX: number
  fromZ: number
  fromYaw: number
  fromPitch: number
  fromRadius: number
  toX: number
  toZ: number
  toYaw: number
  toPitch: number
  toRadius: number
  elapsed: number
  duration: number
  walkOnArrive: boolean
  walkArrivePitch: number
}

function clamp(value: number, lo: number, hi: number): number {
  if (value <= lo) return lo
  if (value >= hi) return hi
  return value
}

function wrapAngle(rad: number): number {
  let a = rad % (Math.PI * 2)
  if (a > Math.PI) a -= Math.PI * 2
  else if (a < -Math.PI) a += Math.PI * 2
  return a
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value
}

/**
 * 俯瞰与第一人称步行双模导航控制器（与 DOM 事件解耦，可在 Node/Vitest 下精确驱动）。
 *
 * 朝向约定与 `campus-schema.ts` 的 `LandmarkAnchor.landingYaw` 完全一致：
 * - `yaw = 0 rad` 朝正北（`-Z`），俯视顺时针为正；
 * - 水平前向单位向量 `(Math.sin(yaw), -Math.cos(yaw))`，右向单位向量 `(Math.cos(yaw), Math.sin(yaw))`；
 * - 对应 Three.js（`camera.rotation.order = 'YXZ'`）的 `camera.rotation.y = -yaw`。
 */
export class Navigator {
  private readonly camera: THREE.PerspectiveCamera
  private readonly terrain: TerrainSampler
  private collision: CollisionWorld
  private readonly landmarkMap: Map<string, LandmarkAnchor>
  private readonly onChange?: (pose: NavPose) => void
  private readonly defaultRadius: number
  private readonly aerialMaxRadius: number

  private _mode: NavMode = 'aerial'
  private _pose: NavPose
  private _input: MoveInput = { forward: 0, right: 0, sprint: false }
  private _flight: ActiveFlight | null = null

  constructor(opts: NavigationOptions) {
    this.camera = opts.camera
    this.terrain = opts.terrain
    this.collision = opts.collision
    this.onChange = opts.onChange
    this.landmarkMap = new Map()
    for (const lm of opts.landmarks) {
      this.landmarkMap.set(lm.id, lm)
    }

    const { minX, maxX, minZ, maxZ } = this.terrain.meta
    const spanX = Math.max(0, maxX - minX)
    const spanZ = Math.max(0, maxZ - minZ)
    this.aerialMaxRadius = Math.max(900, Math.hypot(spanX, spanZ) * 0.6)
    this.defaultRadius = Math.max(
      AERIAL_MIN_RADIUS,
      Math.min(320, Math.min(spanX, spanZ) * 0.45),
    )

    this._pose = this.createDefaultOverviewPose()
    this.syncCamera()
  }

  get mode(): NavMode {
    return this._mode
  }

  get pose(): NavPose {
    return { ...this._pose }
  }

  /** 热切换碰撞世界（画质重建场景后复用同一 Navigator 实例）。 */
  setCollision(collision: CollisionWorld): void {
    this.collision = collision
  }

  private safeHeight(x: number, z: number): number {
    const h = this.terrain.heightAt(x, z)
    return Number.isFinite(h) ? h : 0
  }

  private clampPoint(x: number, z: number): { x: number; z: number } {
    const pt = this.terrain.clampToBounds(x, z, BOUNDARY_MARGIN)
    return {
      x: Number.isFinite(pt.x) ? pt.x : 0,
      z: Number.isFinite(pt.z) ? pt.z : 0,
    }
  }

  private createDefaultOverviewPose(): NavPose {
    const { minX, maxX, minZ, maxZ } = this.terrain.meta
    const cx = (minX + maxX) * 0.5
    const cz = (minZ + maxZ) * 0.5
    const target = this.clampPoint(cx, cz)
    return {
      mode: 'aerial',
      x: target.x,
      y: this.safeHeight(target.x, target.z),
      z: target.z,
      yaw: DEFAULT_AERIAL_YAW,
      pitch: DEFAULT_AERIAL_PITCH,
      radius: this.defaultRadius,
    }
  }

  private resetToDefaultOverview(): void {
    this._flight = null
    this._mode = 'aerial'
    this._input.forward = 0
    this._input.right = 0
    this._input.sprint = false
    this._pose = this.createDefaultOverviewPose()
    this.syncCamera()
    this.emitChange()
  }

  private emitChange(): void {
    this.onChange?.(this.pose)
  }

  private syncCamera(): void {
    this.camera.rotation.order = 'YXZ'
    const { mode, x, y, z, yaw, pitch, radius } = this._pose
    if (mode === 'walk') {
      this.camera.position.set(x, y, z)
      this.camera.rotation.set(pitch, -yaw, 0)
      return
    }

    const cosP = Math.cos(pitch)
    const camX = x - Math.sin(yaw) * cosP * radius
    const camZ = z + Math.cos(yaw) * cosP * radius
    const rawCamY = y - Math.sin(pitch) * radius
    const minCamY = this.safeHeight(camX, camZ) + AERIAL_GROUND_CLEARANCE
    const camY = Math.max(rawCamY, minCamY)

    this.camera.position.set(camX, camY, camZ)
    if (camY > rawCamY + 1e-4) {
      this.camera.lookAt(x, y, z)
    } else {
      this.camera.rotation.set(pitch, -yaw, 0)
    }
  }

  private startFlight(
    toX: number,
    toZ: number,
    toYaw: number,
    toPitch: number,
    toRadius: number,
    walkOnArrive: boolean,
    walkArrivePitch = 0,
  ): void {
    const target = this.clampPoint(toX, toZ)
    const fromX = this._pose.x
    const fromZ = this._pose.z
    const fromYaw = wrapAngle(this._pose.yaw)
    const wasWalk = this._mode === 'walk'
    const fromPitch = clamp(this._pose.pitch, AERIAL_MIN_PITCH, AERIAL_MAX_PITCH)
    const fromRadius = wasWalk
      ? WALK_FLIGHT_START_RADIUS
      : clamp(this._pose.radius, AERIAL_MIN_RADIUS, this.aerialMaxRadius)

    const dist = Math.hypot(target.x - fromX, target.z - fromZ)
    const duration = clamp(0.6 + dist / 400, 0.6, 1.4)

    this._mode = 'aerial'
    this._input.forward = 0
    this._input.right = 0
    this._input.sprint = false
    this._pose = {
      mode: 'aerial',
      x: fromX,
      y: this.safeHeight(fromX, fromZ),
      z: fromZ,
      yaw: fromYaw,
      pitch: fromPitch,
      radius: fromRadius,
    }
    this._flight = {
      fromX,
      fromZ,
      fromYaw,
      fromPitch,
      fromRadius,
      toX: target.x,
      toZ: target.z,
      toYaw: wrapAngle(toYaw),
      toPitch: clamp(toPitch, AERIAL_MIN_PITCH, AERIAL_MAX_PITCH),
      toRadius: clamp(toRadius, AERIAL_MIN_RADIUS, this.aerialMaxRadius),
      elapsed: 0,
      duration,
      walkOnArrive,
      walkArrivePitch: clamp(walkArrivePitch, WALK_MIN_PITCH, WALK_MAX_PITCH),
    }
    this.syncCamera()
    this.emitChange()
  }

  setMode(mode: NavMode, landAt?: { x: number; z: number; yaw?: number }): void {
    this._flight = null
    const rawX = landAt && Number.isFinite(landAt.x) ? landAt.x : this._pose.x
    const rawZ = landAt && Number.isFinite(landAt.z) ? landAt.z : this._pose.z
    const target = this.clampPoint(rawX, rawZ)
    const nextYaw =
      landAt && landAt.yaw !== undefined && Number.isFinite(landAt.yaw)
        ? wrapAngle(landAt.yaw)
        : this._pose.yaw

    this._mode = mode
    if (mode === 'walk') {
      this._pose = {
        mode: 'walk',
        x: target.x,
        y: this.safeHeight(target.x, target.z) + EYE_HEIGHT,
        z: target.z,
        yaw: nextYaw,
        pitch: 0,
        radius: 0,
      }
    } else {
      this._input.forward = 0
      this._input.right = 0
      this._input.sprint = false
      const nextRadius =
        this._pose.radius > 0
          ? clamp(this._pose.radius, AERIAL_MIN_RADIUS, this.aerialMaxRadius)
          : this.defaultRadius
      const nextPitch = clamp(
        this._pose.pitch < 0 ? this._pose.pitch : DEFAULT_AERIAL_PITCH,
        AERIAL_MIN_PITCH,
        AERIAL_MAX_PITCH,
      )
      this._pose = {
        mode: 'aerial',
        x: target.x,
        y: this.safeHeight(target.x, target.z),
        z: target.z,
        yaw: nextYaw,
        pitch: nextPitch,
        radius: nextRadius,
      }
    }

    this.syncCamera()
    this.emitChange()
  }

  flyToLandmark(id: string, walkOnArrive = false, instant = false): boolean {
    const landmark = this.landmarkMap.get(id)
    if (!landmark) return false

    const rawPt = walkOnArrive ? landmark.landingPoint : landmark.center
    const target = this.clampPoint(rawPt.x, rawPt.z)
    const targetYaw = Number.isFinite(landmark.landingYaw) ? wrapAngle(landmark.landingYaw) : 0
    const targetRadius = clamp(
      landmark.tier === 'hero' ? 95 : 75,
      AERIAL_MIN_RADIUS,
      this.aerialMaxRadius,
    )

    if (instant) {
      if (walkOnArrive) {
        this.setMode('walk', { x: target.x, z: target.z, yaw: targetYaw })
      } else {
        this._flight = null
        this._mode = 'aerial'
        this._input.forward = 0
        this._input.right = 0
        this._input.sprint = false
        this._pose = {
          mode: 'aerial',
          x: target.x,
          y: this.safeHeight(target.x, target.z),
          z: target.z,
          yaw: targetYaw,
          pitch: LANDMARK_AERIAL_PITCH,
          radius: targetRadius,
        }
        this.syncCamera()
        this.emitChange()
      }
      return true
    }

    this.startFlight(
      target.x,
      target.z,
      targetYaw,
      LANDMARK_AERIAL_PITCH,
      targetRadius,
      walkOnArrive,
    )
    return true
  }

  flyToPoint(x: number, z: number, walkOnArrive = false): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return
    const approachRadius = walkOnArrive
      ? clamp(Math.min(this._pose.radius || 60, 48), AERIAL_MIN_RADIUS, this.aerialMaxRadius)
      : clamp(this._pose.radius || this.defaultRadius, AERIAL_MIN_RADIUS, this.aerialMaxRadius)
    const approachPitch = walkOnArrive ? -0.55 : this._pose.pitch

    this.startFlight(x, z, this._pose.yaw, approachPitch, approachRadius, walkOnArrive)
  }

  /**
   * 飞往指定地标机位（支持 aerial 与 walk 双模式，校验坐标有限并确保相机高度不穿地）。
   */
  flyToViewpoint(vp: Viewpoint, instant = false): void {
    if (
      !vp ||
      !vp.target ||
      !Number.isFinite(vp.target.x) ||
      !Number.isFinite(vp.target.z) ||
      !Number.isFinite(vp.yaw) ||
      !Number.isFinite(vp.pitch) ||
      (vp.mode === 'aerial' && !Number.isFinite(vp.radius))
    ) {
      return
    }

    const target = this.clampPoint(vp.target.x, vp.target.z)
    const targetYaw = wrapAngle(vp.yaw)

    if (vp.mode === 'walk') {
      const targetPitch = clamp(vp.pitch, WALK_MIN_PITCH, WALK_MAX_PITCH)
      if (instant) {
        this._flight = null
        this._mode = 'walk'
        this._input.forward = 0
        this._input.right = 0
        this._input.sprint = false
        this._pose = {
          mode: 'walk',
          x: target.x,
          y: this.safeHeight(target.x, target.z) + EYE_HEIGHT,
          z: target.z,
          yaw: targetYaw,
          pitch: targetPitch,
          radius: 0,
        }
        this.syncCamera()
        this.emitChange()
        return
      }

      const approachRadius = clamp(
        Number.isFinite(vp.radius) && vp.radius > 0 ? vp.radius : 36,
        AERIAL_MIN_RADIUS,
        Math.min(48, this.aerialMaxRadius),
      )
      this.startFlight(target.x, target.z, targetYaw, -0.48, approachRadius, true, targetPitch)
      return
    }

    const targetPitch = clamp(vp.pitch, AERIAL_MIN_PITCH, AERIAL_MAX_PITCH)
    const targetRadius = clamp(vp.radius, AERIAL_MIN_RADIUS, this.aerialMaxRadius)

    if (instant) {
      this._flight = null
      this._mode = 'aerial'
      this._input.forward = 0
      this._input.right = 0
      this._input.sprint = false
      this._pose = {
        mode: 'aerial',
        x: target.x,
        y: this.safeHeight(target.x, target.z),
        z: target.z,
        yaw: targetYaw,
        pitch: targetPitch,
        radius: targetRadius,
      }
      this.syncCamera()
      this.emitChange()
      return
    }

    this.startFlight(target.x, target.z, targetYaw, targetPitch, targetRadius, false)
  }

  setInput(input: { forward: number; right: number; sprint: boolean }): void {
    const f = Number.isFinite(input.forward) ? clamp(input.forward, -1, 1) : 0
    const r = Number.isFinite(input.right) ? clamp(input.right, -1, 1) : 0
    this._input.forward = normalizeZero(f)
    this._input.right = normalizeZero(r)
    this._input.sprint = Boolean(input.sprint)

    if ((f !== 0 || r !== 0) && this._flight !== null) {
      this._flight = null
    }
  }

  rotate(dYaw: number, dPitch: number): void {
    const safeDYaw = Number.isFinite(dYaw) ? dYaw : 0
    const safeDPitch = Number.isFinite(dPitch) ? dPitch : 0
    if (safeDYaw === 0 && safeDPitch === 0) return

    this._flight = null
    this._pose.yaw = wrapAngle(this._pose.yaw + safeDYaw)
    const minPitch = this._mode === 'walk' ? WALK_MIN_PITCH : AERIAL_MIN_PITCH
    const maxPitch = this._mode === 'walk' ? WALK_MAX_PITCH : AERIAL_MAX_PITCH
    this._pose.pitch = clamp(this._pose.pitch + safeDPitch, minPitch, maxPitch)

    this.syncCamera()
    this.emitChange()
  }

  zoom(delta: number): void {
    if (!Number.isFinite(delta) || delta === 0 || this._mode !== 'aerial') return
    this._flight = null
    this._pose.radius = clamp(this._pose.radius + delta, AERIAL_MIN_RADIUS, this.aerialMaxRadius)
    this.syncCamera()
    this.emitChange()
  }

  pan(dx: number, dz: number): void {
    const safeDx = Number.isFinite(dx) ? dx : 0
    const safeDz = Number.isFinite(dz) ? dz : 0
    if ((safeDx === 0 && safeDz === 0) || this._mode !== 'aerial') return

    this._flight = null
    const next = this.clampPoint(this._pose.x + safeDx, this._pose.z + safeDz)
    this._pose.x = next.x
    this._pose.z = next.z
    this._pose.y = this.safeHeight(next.x, next.z)
    this.syncCamera()
    this.emitChange()
  }

  tick(dtSeconds: number): void {
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return
    const dt = Math.min(dtSeconds, MAX_DT)

    if (this._flight !== null) {
      const flight = this._flight
      flight.elapsed += dt
      const rawT = Math.min(1, flight.elapsed / flight.duration)
      const ease = 1 - Math.pow(1 - rawT, 3)

      const nextYaw = wrapAngle(flight.fromYaw + wrapAngle(flight.toYaw - flight.fromYaw) * ease)
      if (rawT >= 1) {
        this._flight = null
        if (flight.walkOnArrive) {
          this._mode = 'walk'
          this._pose = {
            mode: 'walk',
            x: flight.toX,
            y: this.safeHeight(flight.toX, flight.toZ) + EYE_HEIGHT,
            z: flight.toZ,
            yaw: flight.toYaw,
            pitch: flight.walkArrivePitch,
            radius: 0,
          }
          this.syncCamera()
          this.emitChange()
        } else {
          this._input.forward = 0
          this._input.right = 0
          this._input.sprint = false
          this._pose = {
            mode: 'aerial',
            x: flight.toX,
            y: this.safeHeight(flight.toX, flight.toZ),
            z: flight.toZ,
            yaw: flight.toYaw,
            pitch: flight.toPitch,
            radius: flight.toRadius,
          }
          this.syncCamera()
          this.emitChange()
        }
        return
      }

      const x = flight.fromX + (flight.toX - flight.fromX) * ease
      const z = flight.fromZ + (flight.toZ - flight.fromZ) * ease
      const pitch = flight.fromPitch + (flight.toPitch - flight.fromPitch) * ease
      const radius = flight.fromRadius + (flight.toRadius - flight.fromRadius) * ease
      this._pose = {
        mode: 'aerial',
        x,
        y: this.safeHeight(x, z),
        z,
        yaw: nextYaw,
        pitch,
        radius,
      }
      this.syncCamera()
      this.emitChange()
      return
    }

    if (this._mode !== 'walk') return

    const rawMag = Math.hypot(this._input.forward, this._input.right)
    if (rawMag < 1e-6) return

    const scale = rawMag > 1 ? 1 / rawMag : 1
    const f = this._input.forward * scale
    const r = this._input.right * scale
    const speed = this._input.sprint ? SPRINT_SPEED : WALK_SPEED

    const sinY = Math.sin(this._pose.yaw)
    const cosY = Math.cos(this._pose.yaw)
    const dirX = f * sinY + r * cosY
    const dirZ = -f * cosY + r * sinY
    const totalDx = dirX * speed * dt
    const totalDz = dirZ * speed * dt
    const totalDist = Math.hypot(totalDx, totalDz)

    // 按 <= 0.25 m 子步拆分位移，结合 dt 钳位彻底防止单帧长卡顿穿墙
    const steps = Math.max(1, Math.ceil(totalDist / MAX_SUBSTEP))
    const stepDx = totalDx / steps
    const stepDz = totalDz / steps

    let cx = this._pose.x
    let cz = this._pose.z
    for (let i = 0; i < steps; i++) {
      const candidate = this.clampPoint(cx + stepDx, cz + stepDz)
      const feetY = this.safeHeight(cx, cz)
      const resolved = this.collision.resolveMove(
        { x: cx, z: cz },
        candidate,
        PLAYER_RADIUS,
        feetY,
      )
      const next = this.clampPoint(resolved.x, resolved.z)
      const moved = Math.hypot(next.x - cx, next.z - cz)
      cx = next.x
      cz = next.z
      if (resolved.blocked && moved < 1e-6) {
        break
      }
    }

    this._pose.x = cx
    this._pose.z = cz
    this._pose.y = this.safeHeight(cx, cz) + EYE_HEIGHT
    this.syncCamera()
    this.emitChange()
  }

  applyUrlParams(search: string): void {
    const params = new URLSearchParams(search)
    const rawSpot = params.get('spot')
    const spot = rawSpot ? rawSpot.trim() : ''

    if (!spot || !this.flyToLandmark(spot, params.has('walk'), true)) {
      this.resetToDefaultOverview()
    }
  }
}
