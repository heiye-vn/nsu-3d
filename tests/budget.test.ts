import { describe, expect, it, vi } from 'vitest'
import { RenderBudget, type BudgetTarget } from '../src/core/budget'
import { createSceneRig } from '../src/core/scene'

function createMockTarget() {
  const pixelRatios: number[] = []
  const shadowSizes: number[] = []
  const target: BudgetTarget = {
    setPixelRatio: vi.fn((r: number) => {
      pixelRatios.push(r)
    }),
    setShadowMapSize: vi.fn((size: number) => {
      shadowSizes.push(size)
    }),
  }
  return { target, pixelRatios, shadowSizes }
}

describe('RenderBudget', () => {
  it('configures shadow sizes and pixel ratio ceilings by quality and viewport width', () => {
    const desktop = createMockTarget()
    const budget = new RenderBudget({
      target: desktop.target,
      devicePixelRatio: 2,
      width: 1280,
      height: 720,
      initialQuality: 'high',
    })

    expect(budget.quality).toBe('high')
    expect(desktop.shadowSizes.at(-1)).toBe(2048)
    expect(budget.currentPixelRatio).toBeLessThanOrEqual(1.5)
    expect(budget.currentPixelRatio).toBeCloseTo(1.5, 5)
    expect(desktop.pixelRatios.at(-1)).toBeCloseTo(1.5, 5)

    // 窄屏高画质阴影降为 1536
    budget.resize(390, 844, 3)
    expect(desktop.shadowSizes.at(-1)).toBe(1536)
    expect(budget.currentPixelRatio).toBeLessThanOrEqual(1.5)

    // 切换低画质：阴影 1024 且像素比上限 <= 1.0
    budget.setQuality('low')
    expect(budget.quality).toBe('low')
    expect(desktop.shadowSizes.at(-1)).toBe(1024)
    expect(budget.currentPixelRatio).toBeLessThanOrEqual(1.0)
    expect(desktop.pixelRatios.at(-1)).toBeLessThanOrEqual(1.0)

    // 宽屏低画质仍保持阴影 1024 且像素比 <= 1.0
    budget.resize(1920, 1080, 2)
    expect(desktop.shadowSizes.at(-1)).toBe(1024)
    expect(budget.currentPixelRatio).toBeLessThanOrEqual(1.0)
  })

  it('ignores single long-frame spikes from tab switching without dropping pixel ratio', () => {
    const { target } = createMockTarget()
    const budget = new RenderBudget({
      target,
      devicePixelRatio: 2,
      width: 1280,
      height: 720,
      initialQuality: 'high',
    })

    const initialRatio = budget.currentPixelRatio
    let now = 0
    budget.recordFrame(now, true)

    // 连续正常 16 ms 帧
    for (let i = 0; i < 20; i++) {
      now += 16
      budget.recordFrame(now, true)
    }
    expect(budget.currentPixelRatio).toBe(initialRatio)

    // 插入一次切标签页产生的 5000 ms 长帧
    now += 5000
    budget.recordFrame(now, true)
    expect(budget.currentPixelRatio).toBe(initialRatio)

    // 恢复正常 16 ms 帧
    for (let i = 0; i < 10; i++) {
      now += 16
      budget.recordFrame(now, true)
    }
    expect(budget.currentPixelRatio).toBe(initialRatio)

    // 11 次慢帧后插入 5000 ms 尖峰，再接 1 次慢帧也不得触发降档
    for (let i = 0; i < 11; i++) {
      now += 50
      budget.recordFrame(now, true)
    }
    now += 5000
    budget.recordFrame(now, true)
    now += 50
    budget.recordFrame(now, true)
    expect(budget.currentPixelRatio).toBe(initialRatio)
  })

  it('drops pixel ratio on 12 consecutive slow moving frames and respects 0.65 floor', () => {
    const { target, pixelRatios } = createMockTarget()
    const budget = new RenderBudget({
      target,
      devicePixelRatio: 2,
      width: 1280,
      height: 720,
      initialQuality: 'high',
    })

    const ceiling = budget.currentPixelRatio
    let now = 0
    budget.recordFrame(now, true)

    // 静止时不因掉帧而降档
    for (let i = 0; i < 12; i++) {
      now += 50
      budget.recordFrame(now, false)
    }
    expect(budget.currentPixelRatio).toBe(ceiling)

    // 连续 12 帧 dt = 50 ms 且 moving = true 后自动降档
    for (let i = 0; i < 12; i++) {
      now += 50
      budget.recordFrame(now, true)
    }
    expect(budget.currentPixelRatio).toBeLessThan(ceiling)
    expect(budget.currentPixelRatio).toBeGreaterThanOrEqual(0.65)
    expect(pixelRatios.at(-1)).toBe(budget.currentPixelRatio)

    // 持续极端掉帧仍不得低于 0.65 下限
    for (let i = 0; i < 200; i++) {
      now += 50
      budget.recordFrame(now, true)
    }
    expect(budget.currentPixelRatio).toBeGreaterThanOrEqual(0.65)
    expect(budget.currentPixelRatio).toBeCloseTo(0.65, 5)
  })

  it('gradually recovers pixel ratio back to ceiling after 150 fast frames', () => {
    const { target } = createMockTarget()
    const budget = new RenderBudget({
      target,
      devicePixelRatio: 2,
      width: 1280,
      height: 720,
      initialQuality: 'high',
    })

    const ceiling = budget.currentPixelRatio
    let now = 0
    budget.recordFrame(now, true)

    // 先压到最低下限 0.65
    for (let i = 0; i < 120; i++) {
      now += 50
      budget.recordFrame(now, true)
    }
    expect(budget.currentPixelRatio).toBeCloseTo(0.65, 5)

    // 随后连续 150 帧 dt = 14 ms，逐步回升至上限
    const sampled: number[] = []
    for (let i = 0; i < 150; i++) {
      now += 14
      budget.recordFrame(now, true)
      sampled.push(budget.currentPixelRatio)
    }

    // 中途应为逐步回升，不是一帧跳回上限
    expect(sampled[0]).toBeCloseTo(0.65, 5)
    expect(sampled[60]).toBeGreaterThan(0.65)
    expect(sampled[60]).toBeLessThan(ceiling)
    expect(budget.currentPixelRatio).toBeCloseTo(ceiling, 5)
  })

  it('updates target on resize and setQuality and handles low ceiling edge case', () => {
    const { target, shadowSizes } = createMockTarget()
    const budget = new RenderBudget({
      target,
      devicePixelRatio: 1,
      width: 1000,
      height: 600,
    })

    expect(budget.quality).toBe('high')
    expect(shadowSizes.at(-1)).toBe(2048)

    // 切换到低画质后像素比应遵循 dpr * 0.8 = 0.8
    budget.setQuality('low')
    expect(budget.currentPixelRatio).toBeCloseTo(0.8, 5)
    expect(shadowSizes.at(-1)).toBe(1024)

    // 极大分辨率低画质时，像素比不超过其像素预算上限
    budget.resize(2560, 1440, 2)
    expect(budget.currentPixelRatio).toBeLessThanOrEqual(
      Math.sqrt(1_000_000 / (2560 * 1440)) + 1e-6,
    )
    expect(budget.currentPixelRatio).toBeGreaterThan(0)
  })

  it('resets slowStreak and fastStreak when resize is called', () => {
    const { target } = createMockTarget()
    const budget = new RenderBudget({
      target,
      devicePixelRatio: 2,
      width: 1280,
      height: 720,
      initialQuality: 'high',
    })

    const initialRatio = budget.currentPixelRatio
    let now = 0
    budget.recordFrame(now, true)
    for (let i = 0; i < 11; i++) {
      now += 50
      budget.recordFrame(now, true)
    }

    // 尺寸变更后应清零慢帧计数，因此紧接着 1 次慢帧不应触发降档
    budget.resize(1200, 700, 2)
    now += 50
    budget.recordFrame(now, true)
    expect(budget.currentPixelRatio).toBe(initialRatio)

    // 先触发一次降档
    for (let i = 0; i < 12; i++) {
      now += 50
      budget.recordFrame(now, true)
    }
    const droppedRatio = budget.currentPixelRatio
    expect(droppedRatio).toBeLessThan(initialRatio)

    // 累计 24 次快帧后 resize，紧接着 1 次快帧不应立刻回升
    for (let i = 0; i < 24; i++) {
      now += 14
      budget.recordFrame(now, true)
    }
    budget.resize(1280, 720, 2)
    now += 14
    budget.recordFrame(now, true)
    expect(budget.currentPixelRatio).toBe(droppedRatio)
  })
})

describe('createSceneRig', () => {
  it('throws a clear Chinese error when WebGL2 is unavailable', () => {
    const fakeCanvas = {
      getContext: vi.fn(() => null),
    } as unknown as HTMLCanvasElement

    expect(() => createSceneRig(fakeCanvas)).toThrow(/当前浏览器不支持 WebGL2/)
  })

  it('throws when getContextAttributes returns null', () => {
    const fakeCanvas = {
      getContext: vi.fn(() => ({
        getContextAttributes: () => null,
      })),
    } as unknown as HTMLCanvasElement

    expect(() => createSceneRig(fakeCanvas)).toThrow(/当前浏览器不支持 WebGL2/)
  })

  it('handles webglcontextlost/restored callbacks and removes listeners on dispose', async () => {
    vi.resetModules()
    const fakeRenderer = {
      toneMapping: 0,
      toneMappingExposure: 1,
      outputColorSpace: '',
      shadowMap: { enabled: false, type: 0, autoUpdate: true, needsUpdate: false },
      setSize: vi.fn(),
      setPixelRatio: vi.fn(),
      dispose: vi.fn(),
    }

    vi.doMock('three', async () => {
      const actual = await vi.importActual<typeof import('three')>('three')
      return {
        ...actual,
        WebGLRenderer: vi.fn(() => fakeRenderer),
      }
    })

    const origWindow = (globalThis as any).window
    const windowListeners = new Map<string, Set<(ev: any) => void>>()
    ;(globalThis as any).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      addEventListener(type: string, fn: (ev: any) => void) {
        let set = windowListeners.get(type)
        if (!set) windowListeners.set(type, (set = new Set()))
        set.add(fn)
      },
      removeEventListener(type: string, fn: (ev: any) => void) {
        windowListeners.get(type)?.delete(fn)
      },
    }

    try {
      const canvasListeners = new Map<string, Set<(ev: any) => void>>()
      const fakeCanvas = {
        clientWidth: 1280,
        clientHeight: 720,
        getContext: vi.fn(() => ({
          getContextAttributes: () => ({}),
        })),
        addEventListener(type: string, fn: (ev: any) => void) {
          let set = canvasListeners.get(type)
          if (!set) canvasListeners.set(type, (set = new Set()))
          set.add(fn)
        },
        removeEventListener(type: string, fn: (ev: any) => void) {
          canvasListeners.get(type)?.delete(fn)
        },
      } as unknown as HTMLCanvasElement

      const onContextLost = vi.fn()
      const onContextRestored = vi.fn()
      const { createSceneRig: createMockedSceneRig } = await import('../src/core/scene')
      const rig = createMockedSceneRig(fakeCanvas, 'high', {
        onContextLost,
        onContextRestored,
      })

      expect(canvasListeners.get('webglcontextlost')?.size).toBe(1)
      expect(canvasListeners.get('webglcontextrestored')?.size).toBe(1)

      const preventDefault = vi.fn()
      for (const fn of canvasListeners.get('webglcontextlost') ?? []) {
        fn({ preventDefault })
      }
      expect(preventDefault).toHaveBeenCalledTimes(1)
      expect(onContextLost).toHaveBeenCalledTimes(1)

      fakeRenderer.shadowMap.needsUpdate = false
      for (const fn of canvasListeners.get('webglcontextrestored') ?? []) {
        fn({})
      }
      expect(fakeRenderer.shadowMap.needsUpdate).toBe(true)
      expect(onContextRestored).toHaveBeenCalledTimes(1)

      rig.dispose()
      expect(canvasListeners.get('webglcontextlost')?.size).toBe(0)
      expect(canvasListeners.get('webglcontextrestored')?.size).toBe(0)
      expect(windowListeners.get('resize')?.size).toBe(0)
    } finally {
      ;(globalThis as any).window = origWindow
      vi.doUnmock('three')
      vi.resetModules()
    }
  })
})
