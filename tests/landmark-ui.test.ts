import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import type { LandmarkAnchor } from '../src/core/campus-schema'
import { CollisionWorld } from '../src/core/collision'
import { Navigator } from '../src/core/navigation'
import type { TerrainSampler } from '../src/core/terrain'
import type { LandmarkCard, Viewpoint } from '../src/landmarks/types'
import { mountLandmarkCard } from '../src/ui/landmark-card'
import { mountPins, projectPinToScreen, type PinItem } from '../src/ui/pins'

function createStrictStubElement(tag: string) {
  const listeners = new Map<string, Set<(ev: any) => void>>()
  const classSet = new Set<string>()
  const attrs = new Map<string, string>()
  const children: any[] = []
  let _text = ''
  let parent: any = null

  const syncClassName = (): void => {
    el._className = [...classSet].join(' ')
  }

  const el: any = {
    tagName: tag.toUpperCase(),
    _className: '',
    hidden: false,
    type: '',
    title: '',
    dataset: {} as Record<string, string>,
    style: {} as Record<string, string>,
    children,
    get className() {
      return el._className
    },
    set className(val: string) {
      classSet.clear()
      for (const token of val.split(/\s+/)) {
        if (token) classSet.add(token)
      }
      el._className = val
    },
    classList: {
      add: (...names: string[]) => {
        names.forEach((n) => {
          if (n) classSet.add(n)
        })
        syncClassName()
      },
      remove: (...names: string[]) => {
        names.forEach((n) => classSet.delete(n))
        syncClassName()
      },
      toggle: (name: string, force?: boolean) => {
        const shouldAdd = force ?? !classSet.has(name)
        if (shouldAdd) classSet.add(name)
        else classSet.delete(name)
        syncClassName()
        return shouldAdd
      },
      contains: (name: string) => classSet.has(name),
    },
    get textContent() {
      return _text
    },
    set textContent(v: string) {
      _text = v
      if (v === '') {
        children.length = 0
      }
    },
    get innerHTML() {
      throw new Error('严禁读取 innerHTML')
    },
    set innerHTML(_v: string) {
      throw new Error('严禁写入 innerHTML')
    },
    setAttribute(name: string, value: string) {
      attrs.set(name, value)
      if (name.startsWith('data-')) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
        el.dataset[camel] = value
      }
    },
    getAttribute(name: string) {
      return attrs.get(name) ?? null
    },
    append(...nodes: any[]) {
      for (const node of nodes) {
        node.parentNode = el
        children.push(node)
      }
    },
    appendChild(node: any) {
      node.parentNode = el
      children.push(node)
      return node
    },
    remove() {
      if (parent && Array.isArray(parent.children)) {
        const idx = parent.children.indexOf(el)
        if (idx >= 0) parent.children.splice(idx, 1)
      }
      parent = null
    },
    get parentNode() {
      return parent
    },
    set parentNode(p: any) {
      parent = p
    },
    addEventListener(type: string, fn: (ev: any) => void) {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type: string, fn: (ev: any) => void) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type: string, ev: any = {}) {
      const eventObj = {
        stopPropagation: vi.fn(),
        preventDefault: vi.fn(),
        ...ev,
      }
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn(eventObj)
      }
    },
  }
  return el
}

function findByClass(root: any, cls: string): any[] {
  const found: any[] = []
  const walk = (node: any) => {
    if (!node) return
    if (node.classList?.contains(cls)) {
      found.push(node)
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child)
    }
  }
  walk(root)
  return found
}

function collectAllText(root: any): string {
  const parts: string[] = []
  const walk = (node: any) => {
    if (!node) return
    if (typeof node.textContent === 'string' && node.textContent.length > 0) {
      parts.push(node.textContent)
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child)
    }
  }
  walk(root)
  return parts.join(' | ')
}

function withStubDom(fn: () => void): void {
  const origDocument = (globalThis as any).document
  ;(globalThis as any).document = {
    createElement: (tag: string) => createStrictStubElement(tag),
    createElementNS: (_ns: string, tag: string) => createStrictStubElement(tag),
  }
  try {
    fn()
  } finally {
    ;(globalThis as any).document = origDocument
  }
}

function createMockTerrain(heightFn: (x: number, z: number) => number = () => 0): TerrainSampler {
  const minX = -200
  const maxX = 200
  const minZ = -200
  const maxZ = 200
  const clampFinite = (v: number, lo: number, hi: number): number => {
    if (!Number.isFinite(v)) return (lo + hi) * 0.5
    return Math.min(hi, Math.max(lo, v))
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
    inBounds: (x, z) => Number.isFinite(x) && Number.isFinite(z) && x >= minX && x <= maxX && z >= minZ && z <= maxZ,
    clampToBounds: (x, z, margin = 0) => ({
      x: clampFinite(x, minX + margin, maxX - margin),
      z: clampFinite(z, minZ + margin, maxZ - margin),
    }),
    heightAt: (x, z) => heightFn(clampFinite(x, minX, maxX), clampFinite(z, minZ, maxZ)),
    slopeAt: () => 0,
  }
}

const TEST_LANDMARKS: LandmarkAnchor[] = [
  {
    id: 'gate',
    name: '东软大门',
    aliases: ['正门'],
    tier: 'hero',
    center: { x: 0, z: 100 },
    landingPoint: { x: 0, z: 120 },
    landingYaw: 0,
  },
]

describe('projectPinToScreen', () => {
  it('相机正前方目标返回 visible: true、中心附近屏幕坐标及精确距离', () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 500)
    camera.position.set(0, 10, 50)
    camera.lookAt(0, 10, 0)

    const result = projectPinToScreen(new THREE.Vector3(0, 10, 0), camera, 1280, 720)
    expect(result.visible).toBe(true)
    expect(result.x).toBeCloseTo(640, 1)
    expect(result.y).toBeCloseTo(360, 1)
    expect(result.distance).toBeCloseTo(50, 3)
  })

  it('严格剔除相机背后目标（NDC z > 1 / 相机前向点积 <= 0）', () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 500)
    camera.position.set(0, 10, 50)
    camera.lookAt(0, 10, 0)

    const behind = projectPinToScreen(new THREE.Vector3(0, 10, 90), camera, 1280, 720)
    expect(behind.visible).toBe(false)

    const slightlyBehindOffset = projectPinToScreen(new THREE.Vector3(12, 14, 120), camera, 1280, 720)
    expect(slightlyBehindOffset.visible).toBe(false)

    const onCameraPlane = projectPinToScreen(new THREE.Vector3(0, 10, 50), camera, 1280, 720)
    expect(onCameraPlane.visible).toBe(false)
  })

  it('剔除屏幕外、近裁面前与远裁面外目标，并防御无效参数', () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 1, 200)
    camera.position.set(0, 10, 50)
    camera.lookAt(0, 10, 0)

    expect(projectPinToScreen(new THREE.Vector3(150, 10, 0), camera, 1280, 720).visible).toBe(false)
    expect(projectPinToScreen(new THREE.Vector3(0, 150, 0), camera, 1280, 720).visible).toBe(false)
    expect(projectPinToScreen(new THREE.Vector3(0, 10, 49.6), camera, 1280, 720).visible).toBe(false)
    expect(projectPinToScreen(new THREE.Vector3(0, 10, -250), camera, 1280, 720).visible).toBe(false)
    expect(projectPinToScreen(new THREE.Vector3(Number.NaN, 0, 0), camera, 1280, 720).visible).toBe(false)
    expect(projectPinToScreen(new THREE.Vector3(0, 10, 0), camera, 0, 720).visible).toBe(false)
  })
})

describe('mountPins', () => {
  it('零 innerHTML 渲染图钉、支持投影显隐、选中回调、高亮态与销毁', () => {
    withStubDom(() => {
      const container = createStrictStubElement('div')
      const onSelect = vi.fn()
      const items: PinItem[] = [
        { id: 'gate', title: '东软大门', tier: 'hero', worldPos: new THREE.Vector3(0, 10, 0) },
        { id: 'gym', title: '体育馆', tier: 'medium', worldPos: new THREE.Vector3(0, 10, 120) },
      ]

      const pins = mountPins({
        container: container as unknown as HTMLElement,
        items,
        onSelect,
      })

      const pinBtns = findByClass(container, 'campus-pin')
      expect(pinBtns).toHaveLength(2)
      expect(pinBtns[0].classList.contains('is-hero')).toBe(true)
      expect(pinBtns[1].classList.contains('is-medium')).toBe(true)

      const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 500)
      camera.position.set(0, 10, 60)
      camera.lookAt(0, 10, 0)

      pins.update(camera, 1280, 720)
      expect(pinBtns[0].hidden).toBe(false)
      expect(pinBtns[0].style.transform).toContain('translate3d(')
      expect(pinBtns[1].hidden).toBe(true)

      pinBtns[0].dispatch('click')
      expect(onSelect).toHaveBeenCalledWith('gate')

      pins.setActive('gate')
      expect(pinBtns[0].classList.contains('is-active')).toBe(true)
      expect(pinBtns[0].getAttribute('aria-pressed')).toBe('true')
      expect(pinBtns[1].classList.contains('is-active')).toBe(false)

      pins.setVisible(false)
      const layer = findByClass(container, 'pin-layer')[0]
      expect(layer.hidden).toBe(true)

      pins.dispose()
      expect(container.children).toHaveLength(0)
    })
  })
})

describe('mountLandmarkCard', () => {
  it('使用 textContent 安全渲染、支持多机位切换、落地步行与幂等关闭', () => {
    withStubDom(() => {
      const container = createStrictStubElement('div')
      const onSelectViewpoint = vi.fn()
      const onWalkHere = vi.fn()
      const onClose = vi.fn()

      const card = mountLandmarkCard({
        container: container as unknown as HTMLElement,
        onSelectViewpoint,
        onWalkHere,
        onClose,
      })

      expect(card.isOpen()).toBe(false)

      const sampleCard: LandmarkCard = {
        title: '华天图书馆 <script>alert(1)</script>',
        subtitle: 'A11 · 学术馆舍',
        tier: 'hero',
        intro: '通透玻璃幕墙与柱廊构成的校园知识地标。',
        highlights: ['挑高阅读中庭', '东侧亲水广场'],
      }
      const viewpoints: Viewpoint[] = [
        { id: 'vp-front', label: '正门远景', mode: 'aerial', target: { x: 0, z: 0 }, yaw: 0, pitch: -0.35, radius: 75 },
        { id: 'vp-near', label: '近景仰视', mode: 'aerial', target: { x: 10, z: 5 }, yaw: 0.4, pitch: -0.22, radius: 42 },
        { id: 'vp-walk', label: '落脚步行', mode: 'walk', target: { x: 0, z: 25 }, yaw: 0.1, pitch: 0.12, radius: 0 },
      ]

      card.show('library', sampleCard, viewpoints, 'vp-front')
      expect(card.isOpen()).toBe(true)

      const text = collectAllText(container)
      expect(text).toContain('核心地标')
      expect(text).toContain('华天图书馆 <script>alert(1)</script>')
      expect(text).toContain('A11 · 学术馆舍')
      expect(text).toContain('通透玻璃幕墙与柱廊构成的校园知识地标。')
      expect(text).toContain('挑高阅读中庭')
      expect(text).toContain('东侧亲水广场')

      const vpBtns = findByClass(container, 'landmark-card__vp-btn')
      expect(vpBtns).toHaveLength(3)
      expect(vpBtns[0].classList.contains('is-active')).toBe(true)
      expect(vpBtns[1].classList.contains('is-active')).toBe(false)

      vpBtns[1].dispatch('click')
      expect(onSelectViewpoint).toHaveBeenCalledWith(viewpoints[1])
      expect(vpBtns[0].classList.contains('is-active')).toBe(false)
      expect(vpBtns[1].classList.contains('is-active')).toBe(true)
      expect(vpBtns[1].getAttribute('aria-pressed')).toBe('true')

      const walkBtn = findByClass(container, 'landmark-card__walk-btn')[0]
      walkBtn.dispatch('click')
      expect(onWalkHere).toHaveBeenCalledWith('library')

      // 切换中精地标且无 viewpoints
      card.show(
        'gym',
        {
          title: '体育馆',
          subtitle: '室内综合馆',
          tier: 'medium',
          intro: '大跨度屋顶体育馆。',
          highlights: [],
        },
        [],
      )
      expect(collectAllText(container)).toContain('中精地标')
      expect(findByClass(container, 'landmark-card__vp-btn')).toHaveLength(0)

      const closeBtn = findByClass(container, 'landmark-card__close')[0]
      closeBtn.dispatch('click')
      expect(card.isOpen()).toBe(false)
      expect(onClose).toHaveBeenCalledTimes(1)

      card.hide()
      expect(onClose).toHaveBeenCalledTimes(1)

      card.dispose()
      expect(container.children).toHaveLength(0)
    })
  })
})

describe('Navigator.flyToViewpoint', () => {
  it('支持 aerial 与 walk 两种机位精确飞行、高度防穿地、越界钳位与输入打断', () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 5000)
    const terrain = createMockTerrain((x, z) => (x > 20 && z < -20 ? 18 : 2))
    const collision = new CollisionWorld(16)
    const nav = new Navigator({ camera, terrain, collision, landmarks: TEST_LANDMARKS })

    const aerialVp: Viewpoint = {
      id: 'vp-aerial',
      label: '高点俯瞰',
      mode: 'aerial',
      target: { x: 40, z: -40 },
      yaw: 0.5,
      pitch: -0.2,
      radius: 45,
    }
    nav.flyToViewpoint(aerialVp, true)
    expect(nav.mode).toBe('aerial')
    expect(nav.pose.x).toBeCloseTo(40, 3)
    expect(nav.pose.z).toBeCloseTo(-40, 3)
    expect(nav.pose.yaw).toBeCloseTo(0.5, 3)
    expect(nav.pose.pitch).toBeCloseTo(-0.2, 3)
    expect(nav.pose.radius).toBeCloseTo(45, 3)
    expect(camera.position.y).toBeGreaterThanOrEqual(
      terrain.heightAt(camera.position.x, camera.position.z) + 2,
    )

    // 平滑飞往步行机位并保留抬头 pitch
    const walkVp: Viewpoint = {
      id: 'vp-walk',
      label: '入口仰视',
      mode: 'walk',
      target: { x: 0, z: 120 },
      yaw: -0.25,
      pitch: 0.14,
      radius: 0,
    }
    nav.flyToViewpoint(walkVp)
    for (let i = 0; i < 20; i++) nav.tick(0.1)
    expect(nav.mode).toBe('walk')
    expect(nav.pose.x).toBeCloseTo(0, 2)
    expect(nav.pose.z).toBeCloseTo(120, 2)
    expect(nav.pose.y).toBeCloseTo(terrain.heightAt(0, 120) + 1.65, 2)
    expect(nav.pose.yaw).toBeCloseTo(-0.25, 2)
    expect(nav.pose.pitch).toBeCloseTo(0.14, 2)

    // 飞行途中可被用户输入打断
    nav.flyToViewpoint({
      id: 'vp-far',
      label: '远端',
      mode: 'aerial',
      target: { x: 180, z: -180 },
      yaw: 1.2,
      pitch: -0.4,
      radius: 80,
    })
    nav.tick(0.1)
    const midX = nav.pose.x
    nav.rotate(0.1, 0)
    nav.tick(0.5)
    expect(nav.pose.x).toBeCloseTo(midX, 4)

    // 非有限值安全忽略
    const before = nav.pose
    nav.flyToViewpoint({
      id: 'vp-bad',
      label: '非法机位',
      mode: 'aerial',
      target: { x: Number.NaN, z: 10 },
      yaw: 0,
      pitch: -0.4,
      radius: 60,
    })
    expect(nav.pose).toEqual(before)

    // 越界目标安全钳位
    nav.flyToViewpoint(
      {
        id: 'vp-oob',
        label: '越界',
        mode: 'aerial',
        target: { x: 9999, z: -9999 },
        yaw: 0,
        pitch: -0.4,
        radius: 50,
      },
      true,
    )
    expect(nav.pose.x).toBe(198)
    expect(nav.pose.z).toBe(-198)

    // setCollision 切换碰撞世界立即生效
    const nextCollision = new CollisionWorld(16)
    nextCollision.add({
      kind: 'obb',
      id: 'wall',
      x: 0,
      z: 90,
      halfW: 5,
      halfD: 1,
      yaw: 0,
      minY: 0,
      maxY: 10,
    })
    nav.setCollision(nextCollision)
    nav.setMode('walk', { x: 0, z: 95, yaw: 0 })
    nav.setInput({ forward: 1, right: 0, sprint: true })
    for (let i = 0; i < 20; i++) nav.tick(0.05)
    expect(nav.pose.z).toBeGreaterThan(91)
  })
})
