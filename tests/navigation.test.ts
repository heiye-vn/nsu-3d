import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import type { LandmarkAnchor } from '../src/core/campus-schema'
import { CollisionWorld } from '../src/core/collision'
import { Navigator, type NavPose } from '../src/core/navigation'
import type { TerrainSampler } from '../src/core/terrain'
import { createVirtualJoystick } from '../src/ui/joystick'

const EYE_HEIGHT = 1.65
const PLAYER_RADIUS = 0.38

function createMockTerrain(options?: {
  minX?: number
  maxX?: number
  minZ?: number
  maxZ?: number
  heightFn?: (x: number, z: number) => number
}): TerrainSampler {
  const minX = options?.minX ?? -200
  const maxX = options?.maxX ?? 200
  const minZ = options?.minZ ?? -200
  const maxZ = options?.maxZ ?? 200
  const heightFn = options?.heightFn ?? (() => 0)
  const spanX = maxX - minX
  const spanZ = maxZ - minZ

  const clampFinite = (v: number, lo: number, hi: number): number => {
    if (!Number.isFinite(v)) return (lo + hi) * 0.5
    if (v <= lo) return lo
    if (v >= hi) return hi
    return v
  }

  return {
    meta: {
      width: 64,
      height: 64,
      minX,
      maxX,
      minZ,
      maxZ,
      minElev: 500,
      maxElev: 600,
      campusOriginElev: 500,
    },
    inBounds(x: number, z: number): boolean {
      return Number.isFinite(x) && Number.isFinite(z) && x >= minX && x <= maxX && z >= minZ && z <= maxZ
    },
    clampToBounds(x: number, z: number, margin = 0) {
      const m = Number.isFinite(margin) && margin > 0 ? margin : 0
      const mx = Math.min(m, spanX * 0.5)
      const mz = Math.min(m, spanZ * 0.5)
      return {
        x: clampFinite(x, minX + mx, maxX - mx),
        z: clampFinite(z, minZ + mz, maxZ - mz),
      }
    },
    heightAt(x: number, z: number): number {
      const cx = clampFinite(x, minX, maxX)
      const cz = clampFinite(z, minZ, maxZ)
      return heightFn(cx, cz)
    },
    slopeAt(): number {
      return 0
    },
  }
}

const TEST_LANDMARKS: LandmarkAnchor[] = [
  {
    id: 'gate',
    name: '学校正门',
    aliases: ['正门'],
    tier: 'hero',
    center: { x: 0, z: 120 },
    landingPoint: { x: 0, z: 138 },
    landingYaw: 0,
  },
  {
    id: 'library',
    name: '图书馆',
    aliases: ['lib'],
    tier: 'hero',
    center: { x: 40, z: -20 },
    landingPoint: { x: 40, z: 10 },
    landingYaw: Math.PI / 4,
  },
]

function createNav(opts?: {
  terrain?: TerrainSampler
  collision?: CollisionWorld
  landmarks?: LandmarkAnchor[]
  onChange?: (pose: NavPose) => void
}) {
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 5000)
  const terrain = opts?.terrain ?? createMockTerrain()
  const collision = opts?.collision ?? new CollisionWorld(16)
  const landmarks = opts?.landmarks ?? TEST_LANDMARKS
  const nav = new Navigator({
    camera,
    terrain,
    collision,
    landmarks,
    onChange: opts?.onChange,
  })
  return { nav, camera, terrain, collision }
}

function expectPoseFinite(pose: {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  radius: number
}) {
  expect(Number.isFinite(pose.x)).toBe(true)
  expect(Number.isFinite(pose.y)).toBe(true)
  expect(Number.isFinite(pose.z)).toBe(true)
  expect(Number.isFinite(pose.yaw)).toBe(true)
  expect(Number.isFinite(pose.pitch)).toBe(true)
  expect(Number.isFinite(pose.radius)).toBe(true)
}

describe('Navigator', () => {
  it('converges consistently across 24 / 30 / 60 / 144 Hz frame rates over 2 seconds', () => {
    const rates = [24, 30, 60, 144]
    const finalPositions: Array<{ x: number; z: number; dist: number }> = []

    for (const hz of rates) {
      const { nav, camera } = createNav()
      nav.setMode('walk', { x: 0, z: 0, yaw: Math.PI / 6 })
      nav.setInput({ forward: 1, right: 0, sprint: false })

      const frames = hz * 2
      const dt = 1 / hz
      for (let i = 0; i < frames; i++) {
        nav.tick(dt)
      }

      const pose = nav.pose
      expectPoseFinite(pose)
      // 校验 camera.rotation.y === -yaw（0 rad 朝 -Z，顺时针为正）
      expect(camera.rotation.order).toBe('YXZ')
      expect(camera.rotation.y).toBeCloseTo(-pose.yaw, 5)
      finalPositions.push({ x: pose.x, z: pose.z, dist: Math.hypot(pose.x, pose.z) })
    }

    // 预期位移 4.2 m/s * 2 s = 8.4 m，方向 (sin(30°), -cos(30°))
    for (const p of finalPositions) {
      expect(p.dist).toBeCloseTo(8.4, 2)
      expect(p.x).toBeGreaterThan(4.1)
      expect(p.z).toBeLessThan(-7.2)
    }
    const maxSpread = Math.max(
      ...finalPositions.flatMap((a) =>
        finalPositions.map((b) => Math.hypot(a.x - b.x, a.z - b.z)),
      ),
    )
    expect(maxSpread).toBeLessThan(0.15)
  })

  it('prevents wall tunneling on huge dt spikes via dt clamping and collision substeps', () => {
    const collision = new CollisionWorld(16)
    // 北侧墙体：中心 z = -1.5，半厚 0.5 -> 南墙面在 z = -1.0
    collision.add({
      kind: 'obb',
      id: 'north-wall',
      x: 0,
      z: -1.5,
      halfW: 10,
      halfD: 0.5,
      yaw: 0,
      minY: -1,
      maxY: 6,
    })

    // 场景 A：距墙面 1 m（z = 0），传入单次 dt = 5.0 s
    const a = createNav({ collision })
    a.nav.setMode('walk', { x: 0, z: 0, yaw: 0 })
    a.nav.setInput({ forward: 1, right: 0, sprint: false })
    a.nav.tick(5.0)
    expect(a.nav.pose.z).toBeGreaterThanOrEqual(-1.0 + PLAYER_RADIUS - 1e-3)
    expect(a.nav.pose.z).toBeGreaterThan(-0.5)
    expect(a.nav.pose.z).toBeLessThan(0) // 仍按钳位后的 0.1 s 正常前进

    // 场景 B：距薄墙 0.2 m 且冲刺 + 单次 dt = 5.0 s（0.8 m > 墙厚 0.3 m）
    const thinCollision = new CollisionWorld(16)
    thinCollision.add({
      kind: 'obb',
      id: 'thin-wall',
      x: 0,
      z: -0.35,
      halfW: 10,
      halfD: 0.15,
      yaw: 0,
      minY: -1,
      maxY: 6,
    })
    const b = createNav({ collision: thinCollision })
    b.nav.setMode('walk', { x: 0, z: 0.38, yaw: 0 })
    b.nav.setInput({ forward: 1, right: 0, sprint: true })
    b.nav.tick(5.0)
    expect(b.nav.pose.z).toBeGreaterThanOrEqual(-0.2 + PLAYER_RADIUS - 1e-3)
    expect(thinCollision.isBlocked(b.nav.pose.x, b.nav.pose.z, PLAYER_RADIUS, 0)).toBe(false)
  })

  it('safely falls back to default aerial overview for invalid URL params and lands on valid landmark', () => {
    const terrain = createMockTerrain({
      minX: -200,
      maxX: 200,
      minZ: -200,
      maxZ: 200,
      heightFn: (x, z) => 2 + 0.01 * x - 0.005 * z,
    })
    const { nav, camera } = createNav({ terrain })

    // 非法 spot
    nav.applyUrlParams('?spot=does-not-exist&walk')
    expect(nav.mode).toBe('aerial')
    expectPoseFinite(nav.pose)
    expect(nav.pose.x).toBeCloseTo(0, 3)
    expect(nav.pose.z).toBeCloseTo(0, 3)
    expect(nav.pose.radius).toBeGreaterThan(0)

    // 空 spot
    nav.applyUrlParams('?spot=')
    expect(nav.mode).toBe('aerial')
    expectPoseFinite(nav.pose)

    // 合法 spot + walk
    nav.applyUrlParams('?spot=library&walk')
    expect(nav.mode).toBe('walk')
    expectPoseFinite(nav.pose)
    expect(nav.pose.x).toBeCloseTo(40, 3)
    expect(nav.pose.z).toBeCloseTo(10, 3)
    expect(nav.pose.yaw).toBeCloseTo(Math.PI / 4, 4)
    expect(nav.pose.y).toBeCloseTo(terrain.heightAt(40, 10) + EYE_HEIGHT, 4)
    expect(camera.rotation.y).toBeCloseTo(-Math.PI / 4, 4)

    // 合法 spot（默认俯瞰）
    nav.applyUrlParams('?spot=gate')
    expect(nav.mode).toBe('aerial')
    expectPoseFinite(nav.pose)
    expect(nav.pose.x).toBeCloseTo(0, 3)
    expect(nav.pose.z).toBeCloseTo(120, 3)
    expect(nav.pose.radius).toBeGreaterThan(0)
  })

  it('blocks walking out of terrain bounds and into water while keeping exact ground eye height', () => {
    const terrain = createMockTerrain({
      minX: -20,
      maxX: 20,
      minZ: -20,
      maxZ: 20,
      heightFn: (x, z) => 3 + Math.sin(x * 0.1) + Math.cos(z * 0.1),
    })
    const collision = new CollisionWorld(16)
    // 水体在北侧 z ∈ [-14, -6], x ∈ [-8, 8]
    collision.add({
      kind: 'polygon',
      id: 'pond',
      ring: [
        { x: -8, z: -14 },
        { x: 8, z: -14 },
        { x: 8, z: -6 },
        { x: -8, z: -6 },
      ],
      minY: -5,
      maxY: 10,
      isWater: true,
    })

    const { nav } = createNav({ terrain, collision })
    // 1) 向东冲出地形边界
    nav.setMode('walk', { x: 16, z: 0, yaw: Math.PI / 2 })
    nav.setInput({ forward: 1, right: 0, sprint: true })
    for (let i = 0; i < 40; i++) {
      nav.tick(0.05)
    }
    expect(nav.pose.x).toBeLessThanOrEqual(20 - 2 + 1e-4)
    expect(nav.pose.y).toBeCloseTo(terrain.heightAt(nav.pose.x, nav.pose.z) + EYE_HEIGHT, 6)
    expectPoseFinite(nav.pose)

    // 2) 向北走入水体，应被阻挡在南岸外
    nav.setMode('walk', { x: 0, z: -2, yaw: 0 })
    nav.setInput({ forward: 1, right: 0, sprint: false })
    for (let i = 0; i < 60; i++) {
      nav.tick(0.05)
    }
    expect(nav.pose.z).toBeGreaterThanOrEqual(-6 + PLAYER_RADIUS - 1e-3)
    expect(collision.isBlocked(nav.pose.x, nav.pose.z, PLAYER_RADIUS, terrain.heightAt(nav.pose.x, nav.pose.z))).toBe(false)
    expect(nav.pose.y).toBeCloseTo(terrain.heightAt(nav.pose.x, nav.pose.z) + EYE_HEIGHT, 6)
    expectPoseFinite(nav.pose)
  })

  it('flies smoothly from aerial view to a point and lands in walk mode on arrival', () => {
    const terrain = createMockTerrain({
      heightFn: (x, z) => 1.5 + x * 0.02 + z * 0.01,
    })
    const { nav, camera } = createNav({ terrain })
    expect(nav.mode).toBe('aerial')

    nav.flyToPoint(30, -40, true)
    // 中途仍在飞行态
    nav.tick(0.1)
    expect(nav.mode).toBe('aerial')
    expectPoseFinite(nav.pose)

    // 持续推进直到抵达
    for (let i = 0; i < 30; i++) {
      nav.tick(0.1)
    }
    expect(nav.mode).toBe('walk')
    expect(nav.pose.x).toBeCloseTo(30, 3)
    expect(nav.pose.z).toBeCloseTo(-40, 3)
    expect(nav.pose.y).toBeCloseTo(terrain.heightAt(30, -40) + EYE_HEIGHT, 5)
    expect(camera.position.y).toBeCloseTo(nav.pose.y, 5)
  })

  it('supports aerial rotate/zoom/pan, cancels flights on user input, and ignores invalid inputs', () => {
    const { nav } = createNav()
    const startPose = nav.pose

    nav.rotate(0.5, -0.2)
    expect(nav.pose.yaw).toBeCloseTo(startPose.yaw + 0.5, 4)
    expect(nav.pose.pitch).toBeCloseTo(startPose.pitch - 0.2, 4)

    nav.zoom(-20)
    expect(nav.pose.radius).toBeCloseTo(startPose.radius - 20, 4)

    nav.pan(15, -10)
    expect(nav.pose.x).toBeCloseTo(startPose.x + 15, 3)
    expect(nav.pose.z).toBeCloseTo(startPose.z - 10, 3)

    // 飞行时用户平移应立即取消飞行
    expect(nav.flyToLandmark('library', true, false)).toBe(true)
    nav.tick(0.1)
    const midX = nav.pose.x
    nav.pan(5, 0)
    nav.tick(0.5)
    expect(nav.mode).toBe('aerial')
    expect(nav.pose.x).toBeCloseTo(midX + 5, 3)

    // 不存在的地标返回 false
    expect(nav.flyToLandmark('non-existent')).toBe(false)

    // 非法输入不得产生 NaN
    nav.tick(0)
    nav.tick(-1)
    nav.tick(Number.NaN)
    nav.tick(Number.POSITIVE_INFINITY)
    nav.rotate(Number.NaN, Number.POSITIVE_INFINITY)
    nav.zoom(Number.NaN)
    nav.pan(Number.NaN, 1)
    nav.flyToPoint(Number.NaN, 10, true)
    nav.setInput({ forward: Number.NaN, right: 2, sprint: false })
    expectPoseFinite(nav.pose)
  })

  it('keeps valid non-degenerate aerial state when cancelling a flight started from walk mode before first tick', () => {
    const terrain = createMockTerrain({
      heightFn: (x, z) => 2 + 0.01 * x + 0.01 * z,
    })
    const onChange = vi.fn()
    const cases: Array<{
      label: string
      trigger: (nav: Navigator) => void
      cancel: (nav: Navigator) => void
    }> = [
      {
        label: 'flyToLandmark + rotate',
        trigger: (nav) => {
          expect(nav.flyToLandmark('library', false, false)).toBe(true)
        },
        cancel: (nav) => nav.rotate(0.2, 0),
      },
      {
        label: 'flyToPoint + zoom',
        trigger: (nav) => nav.flyToPoint(50, -30, false),
        cancel: (nav) => nav.zoom(5),
      },
      {
        label: 'flyToPoint + pan',
        trigger: (nav) => nav.flyToPoint(50, -30, false),
        cancel: (nav) => nav.pan(4, -3),
      },
      {
        label: 'flyToLandmark + setInput',
        trigger: (nav) => {
          expect(nav.flyToLandmark('library', false, false)).toBe(true)
        },
        cancel: (nav) => nav.setInput({ forward: 1, right: 0, sprint: false }),
      },
    ]

    for (const testCase of cases) {
      onChange.mockClear()
      const { nav, camera } = createNav({ terrain, onChange })
      nav.setMode('walk', { x: 10, z: 20, yaw: 0.3 })
      nav.setInput({ forward: 1, right: 0, sprint: true })
      onChange.mockClear()

      testCase.trigger(nav)
      // 未 tick() 即取消飞行
      expect(onChange).toHaveBeenCalled()
      testCase.cancel(nav)
      nav.tick(0.5)

      const pose = nav.pose
      expect(pose.mode).toBe('aerial')
      expectPoseFinite(pose)
      expect(pose.radius).toBeGreaterThanOrEqual(18)
      expect(pose.pitch).toBeLessThanOrEqual(-0.15)
      expect(pose.pitch).toBeGreaterThanOrEqual(-1.42)
      expect(pose.y).toBeCloseTo(terrain.heightAt(pose.x, pose.z), 5)

      expect(Number.isFinite(camera.position.x)).toBe(true)
      expect(Number.isFinite(camera.position.y)).toBe(true)
      expect(Number.isFinite(camera.position.z)).toBe(true)
      const horizDist = Math.hypot(camera.position.x - pose.x, camera.position.z - pose.z)
      expect(horizDist).toBeGreaterThan(1)
    }
  })

  it('clears buffered movement input when an aerial flight arrives with walkOnArrive=false', () => {
    const { nav } = createNav()
    nav.flyToPoint(20, -15, false)
    // 模拟飞行结束前存在残留输入（不经过 setInput 以免取消飞行），抵达俯瞰态时应清零
    ;(nav as unknown as { _input: { forward: number; right: number; sprint: boolean } })._input = {
      forward: 1,
      right: 0,
      sprint: true,
    }
    for (let i = 0; i < 30; i++) {
      nav.tick(0.1)
    }
    expect(nav.pose.mode).toBe('aerial')
    const xBefore = nav.pose.x
    const zBefore = nav.pose.z
    nav.setMode('walk')
    nav.tick(0.1)
    expect(nav.pose.x).toBeCloseTo(xBefore, 5)
    expect(nav.pose.z).toBeCloseTo(zBefore, 5)
  })
})

type EventHandler = (ev: any) => void

function createFakeElement(tag = 'div') {
  const listeners = new Map<string, Set<EventHandler>>()
  const children: any[] = []
  const attrs = new Map<string, string>()
  const style: Record<string, string> = {}
  const el: any = {
    tagName: tag.toUpperCase(),
    style,
    hidden: false,
    children,
    parentNode: null as any,
    setAttribute(k: string, v: string) {
      attrs.set(k, v)
    },
    getAttribute(k: string) {
      return attrs.get(k) ?? null
    },
    appendChild(child: any) {
      child.parentNode = el
      children.push(child)
      return child
    },
    remove() {
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el)
        if (idx >= 0) el.parentNode.children.splice(idx, 1)
        el.parentNode = null
      }
    },
    addEventListener(type: string, fn: EventHandler) {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type: string, fn: EventHandler) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type: string, ev: any) {
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn(ev)
      }
    },
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 112, height: 112, right: 112, bottom: 112 }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0
    },
  }
  return el
}

describe('createVirtualJoystick', () => {
  it('handles pointer capture, deadzone, normalized vectors, hide reset, and dispose cleanup', () => {
    const origDocument = (globalThis as any).document
    ;(globalThis as any).document = {
      createElement: (tag: string) => createFakeElement(tag),
    }

    try {
      const container = createFakeElement('div')
      const onMove = vi.fn()
      const joystick = createVirtualJoystick(container as unknown as HTMLElement, onMove)
      expect(container.children.length).toBe(1)

      const root = container.children[0]
      expect(root.hidden).toBe(true)
      expect(root.getAttribute('aria-hidden')).toBe('true')

      // 初始隐藏态重复 setVisible(false) 不应触发多余的归零回调
      joystick.setVisible(false)
      expect(onMove).not.toHaveBeenCalled()

      joystick.setVisible(true)
      expect(root.hidden).toBe(false)
      expect(root.getAttribute('aria-hidden')).toBe('false')

      // 中心按下（死区内）
      root.dispatch('pointerdown', { pointerId: 1, clientX: 56, clientY: 56, preventDefault: vi.fn() })
      expect(root.setPointerCapture).toHaveBeenCalledWith(1)
      expect(onMove).toHaveBeenLastCalledWith({ forward: 0, right: 0 })

      // 另一个手指移动不应劫持
      root.dispatch('pointermove', { pointerId: 2, clientX: 120, clientY: 56 })
      expect(onMove).toHaveBeenLastCalledWith({ forward: 0, right: 0 })

      // 死区边缘以内仍归零
      root.dispatch('pointermove', { pointerId: 1, clientX: 58, clientY: 55 })
      expect(onMove).toHaveBeenLastCalledWith({ forward: 0, right: 0 })

      // 右上斜拉满 -> 归一化分量 <= 1 且方向正确
      root.dispatch('pointermove', { pointerId: 1, clientX: 120, clientY: -8 })
      const diagVec = onMove.mock.calls.at(-1)?.[0]
      expect(Math.hypot(diagVec.forward, diagVec.right)).toBeCloseTo(1, 5)
      expect(diagVec.forward).toBeGreaterThan(0.5)
      expect(diagVec.right).toBeGreaterThan(0.5)

      // 向上拉满 -> forward = 1, right = 0
      root.dispatch('pointermove', { pointerId: 1, clientX: 56, clientY: -20 })
      const upVec = onMove.mock.calls.at(-1)?.[0]
      expect(upVec.forward).toBeCloseTo(1, 5)
      expect(upVec.right).toBeCloseTo(0, 5)

      // 向右拉满 -> forward = 0, right = 1
      root.dispatch('pointermove', { pointerId: 1, clientX: 140, clientY: 56 })
      const rightVec = onMove.mock.calls.at(-1)?.[0]
      expect(rightVec.forward).toBeCloseTo(0, 5)
      expect(rightVec.right).toBeCloseTo(1, 5)

      // 隐藏时必须归零
      joystick.setVisible(false)
      expect(root.hidden).toBe(true)
      expect(onMove).toHaveBeenLastCalledWith({ forward: 0, right: 0 })

      // 再次显示并测试松开归零
      joystick.setVisible(true)
      root.dispatch('pointerdown', { pointerId: 3, clientX: 56, clientY: 56, preventDefault: vi.fn() })
      root.dispatch('pointermove', { pointerId: 3, clientX: 56, clientY: 0 })
      root.dispatch('pointercancel', { pointerId: 3 })
      expect(onMove).toHaveBeenLastCalledWith({ forward: 0, right: 0 })

      // 释放并确认 DOM 与监听清理
      joystick.dispose()
      expect(container.children.length).toBe(0)
      expect(root.listenerCount('pointerdown')).toBe(0)
      expect(root.listenerCount('pointermove')).toBe(0)
      expect(root.listenerCount('pointerup')).toBe(0)
      expect(root.listenerCount('pointercancel')).toBe(0)
      expect(root.listenerCount('lostpointercapture')).toBe(0)
    } finally {
      ;(globalThis as any).document = origDocument
    }
  })
})
