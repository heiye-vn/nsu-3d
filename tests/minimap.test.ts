import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { parseCampusGeoJSON } from '../src/core/campus-schema'
import {
  layoutMinimapLabels,
  mountMinimap,
  searchCampus,
  type SearchItem,
} from '../src/ui/minimap'

function loadCampusSearchItems(): SearchItem[] {
  const raw = readFileSync(resolve(process.cwd(), 'data/campus.geojson'), 'utf8')
  const data = parseCampusGeoJSON(JSON.parse(raw))
  const landmarkItems: SearchItem[] = data.landmarks.map((lm) => ({
    id: lm.id,
    name: lm.name,
    aliases: lm.aliases,
    center: lm.center,
    isLandmark: true,
  }))
  const buildingItems: SearchItem[] = data.buildings
    .filter((b) => !b.landmark)
    .map((b) => ({
      id: b.id,
      name: b.name,
      aliases: b.aliases,
      center: b.center,
      isLandmark: false,
    }))
  return [...landmarkItems, ...buildingItems]
}

describe('searchCampus', () => {
  it('命中带前后空格和小写的英文别名（"  sovo " -> SOVO 创新创业中心）', () => {
    const items = loadCampusSearchItems()
    const hits = searchCampus(items, '  sovo ')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0].id).toBe('sovo')
    expect(hits[0].name).toContain('SOVO')
  })

  it('命中中文简称（"华天" -> 华天图书馆）', () => {
    const items = loadCampusSearchItems()
    const hits = searchCampus(items, '华天')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0].id).toBe('library')
    expect(hits[0].name).toBe('华天图书馆')
  })

  it('空字符串或纯空白返回全部列表且 11 个地标排在最前', () => {
    const items = loadCampusSearchItems()
    // 故意打乱顺序，确保排序不依赖输入顺序
    const shuffled = [...items.slice(11), ...items.slice(0, 11)]

    const emptyHits = searchCampus(shuffled, '')
    expect(emptyHits.length).toBe(items.length)
    expect(emptyHits.slice(0, 11).every((item) => item.isLandmark)).toBe(true)

    const spaceHits = searchCampus(shuffled, '   \t ')
    expect(spaceHits.length).toBe(items.length)
    expect(spaceHits.slice(0, 11).every((item) => item.isLandmark)).toBe(true)
  })

  it('不存在的关键词返回空数组且不抛异常', () => {
    const items = loadCampusSearchItems()
    expect(searchCampus(items, '完全不存在的楼栋')).toEqual([])
  })

  it('同匹配度下地标排在普通楼前面', () => {
    const synthetic: SearchItem[] = [
      {
        id: 'bldg-a',
        name: '实验中心附楼',
        aliases: ['实验'],
        center: { x: 10, z: 20 },
        isLandmark: false,
      },
      {
        id: 'lm-a',
        name: '实验中心主楼',
        aliases: ['实验'],
        center: { x: 30, z: 40 },
        isLandmark: true,
      },
    ]

    const prefixHits = searchCampus(synthetic, '实验中心')
    expect(prefixHits.map((i) => i.id)).toEqual(['lm-a', 'bldg-a'])

    const exactAliasHits = searchCampus(synthetic, '实验')
    expect(exactAliasHits.map((i) => i.id)).toEqual(['lm-a', 'bldg-a'])
  })

  it('不会污染输入数组，且忽略空别名', () => {
    const synthetic: SearchItem[] = [
      {
        id: 'b1',
        name: '普通楼',
        aliases: ['', '   '],
        center: { x: 0, z: 0 },
        isLandmark: false,
      },
      {
        id: 'lm1',
        name: '主地标',
        aliases: [],
        center: { x: 1, z: 1 },
        isLandmark: true,
      },
    ]
    const snapshot = synthetic.map((i) => i.id)
    const emptyResult = searchCampus(synthetic, '')
    expect(emptyResult.map((i) => i.id)).toEqual(['lm1', 'b1'])
    expect(synthetic.map((i) => i.id)).toEqual(snapshot)
    expect(searchCampus(synthetic, ' ')).toHaveLength(2)
  })
})

function createStubElement(tag: string) {
  const listeners = new Map<string, Set<(ev: any) => void>>()
  const classSet = new Set<string>()
  const children: any[] = []
  let _text = ''
  const el: any = {
    tagName: tag.toUpperCase(),
    className: '',
    hidden: false,
    type: '',
    value: '',
    placeholder: '',
    title: '',
    autocomplete: '',
    spellcheck: false,
    children,
    classList: {
      add: (...names: string[]) => names.forEach((n) => classSet.add(n)),
      remove: (...names: string[]) => names.forEach((n) => classSet.delete(n)),
      contains: (name: string) => classSet.has(name),
    },
    set textContent(v: string) {
      _text = v
      if (v === '') children.length = 0
    },
    get textContent() {
      return _text
    },
    append(...nodes: any[]) {
      children.push(...nodes)
    },
    appendChild(node: any) {
      children.push(node)
      return node
    },
    setAttribute() {},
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
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn(ev)
      }
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 }
    },
    getContext() {
      return null
    },
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    focus: vi.fn(),
    select: vi.fn(),
  }
  return el
}

function findByClass(root: any, cls: string): any[] {
  const found: any[] = []
  const walk = (node: any) => {
    if (!node) return
    if (typeof node.className === 'string' && node.className.split(/\s+/).includes(cls)) {
      found.push(node)
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child)
    }
  }
  walk(root)
  return found
}

describe('mountMinimap landmark Shift+click walk support', () => {
  it('列表点击、回车与画布点击地标时正确传递 walk 标志', () => {
    const raw = readFileSync(resolve(process.cwd(), 'data/campus.geojson'), 'utf8')
    const data = parseCampusGeoJSON(JSON.parse(raw))

    const origDocument = (globalThis as any).document
    const origWindow = (globalThis as any).window
    const origRaf = (globalThis as any).requestAnimationFrame
    ;(globalThis as any).document = {
      createElement: (tag: string) => createStubElement(tag),
      createElementNS: (_ns: string, tag: string) => createStubElement(tag),
    }
    ;(globalThis as any).window = { devicePixelRatio: 1 }
    ;(globalThis as any).requestAnimationFrame = () => 0

    try {
      const container = createStubElement('div')
      const onSelectPoint = vi.fn()
      const onSelectLandmark = vi.fn()
      const onOpenChange = vi.fn()
      const minimap = mountMinimap({
        container: container as unknown as HTMLElement,
        data,
        onSelectPoint,
        onSelectLandmark,
        onOpenChange,
      })

      const searchInput = findByClass(container, 'minimap-search-input')[0]
      const canvas = findByClass(container, 'minimap-canvas')[0]

      expect(minimap.isOpen()).toBe(false)

      // 1. 列表普通点击地标 -> walk=false
      minimap.open()
      expect(minimap.isOpen()).toBe(true)
      expect(onOpenChange).toHaveBeenLastCalledWith(true)
      searchInput.value = 'sovo'
      searchInput.dispatch('input')
      let resultBtns = findByClass(container, 'minimap-result-btn')
      resultBtns[0].dispatch('click', { shiftKey: false })
      expect(onSelectLandmark).toHaveBeenLastCalledWith('sovo', false)
      expect(minimap.isOpen()).toBe(false)
      expect(onOpenChange).toHaveBeenLastCalledWith(false)

      // 2. 列表 Shift+单击地标 -> walk=true
      minimap.open()
      searchInput.value = 'sovo'
      searchInput.dispatch('input')
      resultBtns = findByClass(container, 'minimap-result-btn')
      resultBtns[0].dispatch('click', { shiftKey: true })
      expect(onSelectLandmark).toHaveBeenLastCalledWith('sovo', true)

      // 3. 搜索框 Shift+Enter 命中地标 -> walk=true
      minimap.open()
      searchInput.value = '华天'
      searchInput.dispatch('input')
      searchInput.dispatch('keydown', { key: 'Enter', shiftKey: true, preventDefault: vi.fn() })
      expect(onSelectLandmark).toHaveBeenLastCalledWith('library', true)

      // 4. 画布单击地标中心（复现 minimap 的 fitScale + center 投影）
      const includePoints: Array<{ x: number; z: number }> = []
      for (const b of data.buildings) includePoints.push(...b.ring)
      for (const g of data.greens) includePoints.push(...g.ring)
      for (const p of data.plazas) includePoints.push(...p.ring)
      for (const w of data.waters) includePoints.push(...w.ring)
      for (const r of data.roads) includePoints.push(...r.points)
      for (const lm of data.landmarks) includePoints.push(lm.center, lm.landingPoint)
      const minX = Math.min(...includePoints.map((p) => p.x)) - 28
      const maxX = Math.max(...includePoints.map((p) => p.x)) + 28
      const minZ = Math.min(...includePoints.map((p) => p.z)) - 28
      const maxZ = Math.max(...includePoints.map((p) => p.z)) + 28
      const cx = (minX + maxX) * 0.5
      const cz = (minZ + maxZ) * 0.5
      const fitScale = Math.min(600 / Math.max(40, maxX - minX), 400 / Math.max(40, maxZ - minZ)) * 0.92
      const gate = data.landmarks.find((lm) => lm.id === 'gate')!
      const gx = 300 + (gate.center.x - cx) * fitScale
      const gy = 200 + (gate.center.z - cz) * fitScale

      minimap.open()
      canvas.dispatch('pointerdown', { pointerId: 1, button: 0, clientX: gx, clientY: gy })
      canvas.dispatch('pointerup', { pointerId: 1, button: 0, clientX: gx, clientY: gy, shiftKey: true })
      expect(onSelectLandmark).toHaveBeenLastCalledWith('gate', true)

      minimap.open()
      canvas.dispatch('pointerdown', { pointerId: 2, button: 0, clientX: gx, clientY: gy })
      canvas.dispatch('pointerup', { pointerId: 2, button: 0, clientX: gx, clientY: gy, shiftKey: false })
      expect(onSelectLandmark).toHaveBeenLastCalledWith('gate', false)

      // 5. lostpointercapture 应取消当前拖拽且不触发跳转
      minimap.open()
      const callsBefore = onSelectLandmark.mock.calls.length
      canvas.dispatch('pointerdown', { pointerId: 3, button: 0, clientX: gx, clientY: gy })
      canvas.dispatch('lostpointercapture', { pointerId: 3, button: 0, clientX: gx, clientY: gy })
      canvas.dispatch('pointerup', { pointerId: 3, button: 0, clientX: gx, clientY: gy })
      expect(onSelectLandmark.mock.calls.length).toBe(callsBefore)
      expect(minimap.isOpen()).toBe(true)
      expect(onSelectPoint).not.toHaveBeenCalled()

      // 重复关闭不应重复触发 onOpenChange
      minimap.close()
      const closeCallCount = onOpenChange.mock.calls.length
      minimap.close()
      expect(onOpenChange.mock.calls.length).toBe(closeCallCount)
    } finally {
      ;(globalThis as any).document = origDocument
      ;(globalThis as any).window = origWindow
      ;(globalThis as any).requestAnimationFrame = origRaf
    }
  })
})

describe('layoutMinimapLabels', () => {
  it('按优先级避让，支持下方回退并在上下均冲突时跳过重叠标签', () => {
    const placed = layoutMinimapLabels([
      { id: 'medium', text: '普通楼', sx: 100, sy: 100, priority: 2, order: 0, width: 40 },
      { id: 'hero', text: '主地标', sx: 102, sy: 100, priority: 1, order: 1, width: 40 },
      { id: 'active', text: '高亮楼', sx: 100, sy: 100, priority: 0, order: 2, width: 40 },
    ])

    // 高亮占上方，hero 回退到下方，medium 上下均撞 -> 跳过
    expect(placed.map((p) => ({ id: p.id, baseline: p.baseline }))).toEqual([
      { id: 'active', baseline: 'bottom' },
      { id: 'hero', baseline: 'top' },
    ])
  })

  it('默认缩放下校园真实地标标签两两无 AABB 重叠', () => {
    const raw = readFileSync(resolve(process.cwd(), 'data/campus.geojson'), 'utf8')
    const data = parseCampusGeoJSON(JSON.parse(raw))
    const includePoints: Array<{ x: number; z: number }> = []
    for (const b of data.buildings) includePoints.push(...b.ring)
    for (const g of data.greens) includePoints.push(...g.ring)
    for (const p of data.plazas) includePoints.push(...p.ring)
    for (const w of data.waters) includePoints.push(...w.ring)
    for (const r of data.roads) includePoints.push(...r.points)
    for (const lm of data.landmarks) includePoints.push(lm.center, lm.landingPoint)
    const minX = Math.min(...includePoints.map((p) => p.x)) - 28
    const maxX = Math.max(...includePoints.map((p) => p.x)) + 28
    const minZ = Math.min(...includePoints.map((p) => p.z)) - 28
    const maxZ = Math.max(...includePoints.map((p) => p.z)) + 28
    const cx = (minX + maxX) * 0.5
    const cz = (minZ + maxZ) * 0.5
    const fitScale = Math.min(600 / Math.max(40, maxX - minX), 400 / Math.max(40, maxZ - minZ)) * 0.92

    const candidates = data.landmarks.map((lm, i) => {
      const shortName = lm.name.length > 9 ? lm.name.replace(/（.*?）/g, '') : lm.name
      const approxWidth = [...shortName].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 127 ? 11 : 6.5), 0)
      return {
        id: lm.id,
        text: shortName,
        sx: 300 + (lm.center.x - cx) * fitScale,
        sy: 200 + (lm.center.z - cz) * fitScale,
        priority: lm.tier === 'hero' ? 1 : 2,
        order: i,
        width: approxWidth,
      }
    })

    const placed = layoutMinimapLabels(candidates)
    expect(placed.length).toBeGreaterThan(0)
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i].rect
        const b = placed[j].rect
        const overlaps = a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
        expect(overlaps, `${placed[i].text} 与 ${placed[j].text} 不应重叠`).toBe(false)
      }
    }
  })
})
