import { describe, expect, it } from 'vitest'
import { CollisionWorld } from '../src/core/collision'
import { SpatialGrid } from '../src/core/spatial'

describe('SpatialGrid', () => {
  it('indexes items spanning multiple cells and deduplicates query results', () => {
    const grid = new SpatialGrid<string>(10)
    grid.insert('wide', -5, -5, 25, 15)
    grid.insert('far', 100, 100, 110, 110)

    const hits = grid.query(10, 5, 15)
    expect(hits).toEqual(['wide'])
  })

  it('rejects non-positive cell size', () => {
    expect(() => new SpatialGrid<string>(0)).toThrow()
    expect(() => new SpatialGrid<string>(-4)).toThrow()
  })

  it('handles swapped bounds and radius 0 queries', () => {
    const grid = new SpatialGrid<string>(8)
    grid.insert('box', 12, 12, 4, 4)

    expect(grid.query(8, 8)).toEqual(['box'])
    expect(grid.query(50, 50)).toEqual([])
  })
})

describe('CollisionWorld', () => {
  it('blocks inside an OBB and slides smoothly along its wall on diagonal impact', () => {
    const world = new CollisionWorld(16)
    world.add({
      kind: 'obb',
      id: 'wall-east',
      x: 10,
      z: 0,
      halfW: 1,
      halfD: 10,
      yaw: 0,
      minY: 0,
      maxY: 4,
    })

    expect(world.isBlocked(10, 0, 0.35, 0)).toBe(true)
    expect(world.isBlocked(8.8, 0, 0.35, 0)).toBe(true) // 距离墙面 0.2m < 0.35m
    expect(world.isBlocked(8.5, 0, 0.35, 0)).toBe(false) // 距离墙面 0.5m > 0.35m

    const moved = world.resolveMove({ x: 8.2, z: 0 }, { x: 9.8, z: 2.0 }, 0.35, 0)
    expect(moved.blocked).toBe(true)
    expect(moved.x).toBeLessThanOrEqual(9 - 0.35 + 1e-4)
    expect(moved.x).toBeGreaterThan(8.5)
    expect(moved.z).toBeCloseTo(2.0, 2) // 切线分量保留
    expect(world.isBlocked(moved.x, moved.z, 0.35, 0)).toBe(false)
  })

  it('slides cleanly along a rotated OBB wall', () => {
    const world = new CollisionWorld(16)
    const yaw = Math.PI / 4
    world.add({
      kind: 'obb',
      id: 'diag-wall',
      x: 0,
      z: 0,
      halfW: 1,
      halfD: 12,
      yaw,
      minY: 0,
      maxY: 5,
    })

    // 旋转后局部 +X 法线指向 (+cos45, -sin45)
    const start = { x: 2.5, z: -2.5 }
    const target = { x: 0.5, z: -0.5 + 3.0 }
    const moved = world.resolveMove(start, target, 0.35, 0)

    expect(moved.blocked).toBe(true)
    expect(world.isBlocked(moved.x, moved.z, 0.35, 0)).toBe(false)
    // 应沿着墙面切线明显位移而非卡在原地
    const slideDist = Math.hypot(moved.x - start.x, moved.z - start.z)
    expect(slideDist).toBeGreaterThan(1.0)
  })

  it('supports concave U-shaped polygons without blocking the courtyard center', () => {
    const world = new CollisionWorld(16)
    // U 形教学楼：外框 x ∈ [0, 30], z ∈ [0, 20]；中庭缺口 x ∈ [8, 22], z ∈ [0, 12]
    const uRing = [
      { x: 0, z: 0 },
      { x: 8, z: 0 },
      { x: 8, z: 12 },
      { x: 22, z: 12 },
      { x: 22, z: 0 },
      { x: 30, z: 0 },
      { x: 30, z: 20 },
      { x: 0, z: 20 },
    ]
    world.add({
      kind: 'polygon',
      id: 'u-building',
      ring: uRing,
      minY: 0,
      maxY: 16,
    })

    // 中庭中心畅通
    expect(world.isBlocked(15, 6, 0.35, 0)).toBe(false)
    // 左、右、底部三面翼楼墙体内部阻挡
    expect(world.isBlocked(4, 6, 0.35, 0)).toBe(true)
    expect(world.isBlocked(26, 6, 0.35, 0)).toBe(true)
    expect(world.isBlocked(15, 16, 0.35, 0)).toBe(true)
    // 中庭内斜向撞左翼墙面应滑动且不穿入
    const moved = world.resolveMove({ x: 10, z: 6 }, { x: 7, z: 2 }, 0.35, 0)
    expect(moved.blocked).toBe(true)
    expect(moved.x).toBeGreaterThanOrEqual(8 + 0.35 - 1e-3)
    expect(moved.z).toBeCloseTo(2, 2)
    expect(world.isBlocked(moved.x, moved.z, 0.35, 0)).toBe(false)
  })

  it('supports closed concave L-shaped polygon rings (CW and CCW) and prevents entering', () => {
    const world = new CollisionWorld(16)
    // 闭合且反向（CW from +Y / 正面积）L 形
    const lRing = [
      { x: 0, z: 0 },
      { x: 20, z: 0 },
      { x: 20, z: 6 },
      { x: 6, z: 6 },
      { x: 6, z: 20 },
      { x: 0, z: 20 },
      { x: 0, z: 0 },
    ]
    world.add({
      kind: 'polygon',
      id: 'l-building',
      ring: lRing,
      minY: 0,
      maxY: 12,
    })

    expect(world.isBlocked(12, 12, 0.35, 0)).toBe(false)
    expect(world.isBlocked(3, 12, 0.35, 0)).toBe(true)
    expect(world.isBlocked(12, 3, 0.35, 0)).toBe(true)
  })

  it('blocks walkers from entering water polygons marked isWater: true', () => {
    const world = new CollisionWorld(16)
    world.add({
      kind: 'polygon',
      id: 'lake-central',
      ring: [
        { x: -10, z: -10 },
        { x: 10, z: -10 },
        { x: 10, z: 10 },
        { x: -10, z: 10 },
      ],
      minY: -2,
      maxY: 0.5,
      isWater: true,
    })

    expect(world.isBlocked(0, 0, 0.35, 0)).toBe(true)
    expect(world.isBlocked(-10.2, 0, 0.35, 0)).toBe(true)
    expect(world.isBlocked(-11, 0, 0.35, 0)).toBe(false)

    const moved = world.resolveMove({ x: -11, z: 0 }, { x: -8, z: 3 }, 0.35, 0)
    expect(moved.blocked).toBe(true)
    expect(moved.x).toBeLessThanOrEqual(-10 - 0.35 + 1e-3)
    expect(moved.z).toBeCloseTo(3, 2)
    expect(world.isBlocked(moved.x, moved.z, 0.35, 0)).toBe(false)
  })

  it('respects vertical height intervals with PLAYER_HEIGHT = 1.7', () => {
    const world = new CollisionWorld(16)
    world.add({
      kind: 'obb',
      id: 'lintel',
      x: 0,
      z: 0,
      halfW: 3,
      halfD: 1,
      yaw: 0,
      minY: 2.0,
      maxY: 4.0,
    })

    // 行人脚底在 0，头顶 1.7 <= minY(2.0)，不阻挡
    expect(world.isBlocked(0, 0, 0.35, 0)).toBe(false)
    expect(world.isBlocked(0, 0, 0.35, 0.3)).toBe(false)
    // 行人脚底在 0.31，头顶 2.01 > 2.0，阻挡
    expect(world.isBlocked(0, 0, 0.35, 0.31)).toBe(true)
    // 行人脚底在 4.0 >= maxY(4.0)，站在上方不阻挡
    expect(world.isBlocked(0, 0, 0.35, 4.0)).toBe(false)
    expect(world.isBlocked(0, 0, 0.35, 3.99)).toBe(true)
  })

  it('allows a walker (radius 0.35m) to pass through a 2m doorway gap', () => {
    const world = new CollisionWorld(16)
    world.add({
      kind: 'obb',
      id: 'wall-left',
      x: -6,
      z: 0,
      halfW: 5, // 右缘 x = -1
      halfD: 0.5,
      yaw: 0,
      minY: 0,
      maxY: 3,
    })
    world.add({
      kind: 'obb',
      id: 'wall-right',
      x: 6,
      z: 0,
      halfW: 5, // 左缘 x = +1，中间留 2m 门洞
      halfD: 0.5,
      yaw: 0,
      minY: 0,
      maxY: 3,
    })

    expect(world.isBlocked(0, 0, 0.35, 0)).toBe(false)
    const moved = world.resolveMove({ x: 0, z: 3 }, { x: 0, z: -3 }, 0.35, 0)
    expect(moved.blocked).toBe(false)
    expect(moved.x).toBeCloseTo(0, 6)
    expect(moved.z).toBeCloseTo(-3, 6)
  })

  it('handles concave corner without clipping or getting stuck outside bounds', () => {
    const world = new CollisionWorld(16)
    world.add({
      kind: 'obb',
      id: 'wall-north',
      x: 0,
      z: -5,
      halfW: 10,
      halfD: 1,
      yaw: 0,
      minY: 0,
      maxY: 4,
    })
    world.add({
      kind: 'obb',
      id: 'wall-east',
      x: 5,
      z: 0,
      halfW: 1,
      halfD: 10,
      yaw: 0,
      minY: 0,
      maxY: 4,
    })

    const moved = world.resolveMove({ x: 3, z: -3 }, { x: 6, z: -6 }, 0.35, 0)
    expect(moved.blocked).toBe(true)
    expect(moved.x).toBeLessThanOrEqual(4 - 0.35 + 1e-3)
    expect(moved.z).toBeGreaterThanOrEqual(-4 + 0.35 - 1e-3)
    expect(world.isBlocked(moved.x, moved.z, 0.35, 0)).toBe(false)
  })

  it('prevents tunneling through a thin wall during a long step', () => {
    const world = new CollisionWorld(16)
    world.add({
      kind: 'obb',
      id: 'thin-wall',
      x: 5,
      z: 0,
      halfW: 0.2,
      halfD: 10,
      yaw: 0,
      minY: 0,
      maxY: 3,
    })

    const moved = world.resolveMove({ x: 0, z: 0 }, { x: 10, z: 0 }, 0.35, 0)
    expect(moved.blocked).toBe(true)
    expect(moved.x).toBeLessThanOrEqual(4.8 - 0.35 + 1e-3)
    expect(world.isBlocked(moved.x, moved.z, 0.35, 0)).toBe(false)
  })

  it('does not teleport out when starting deeply inside a building', () => {
    const world = new CollisionWorld(16)
    world.add({
      kind: 'polygon',
      id: 'big-hall',
      ring: [
        { x: -20, z: -20 },
        { x: 20, z: -20 },
        { x: 20, z: 20 },
        { x: -20, z: 20 },
      ],
      minY: 0,
      maxY: 12,
    })

    const moved = world.resolveMove({ x: 0, z: 0 }, { x: 1, z: 0 }, 0.35, 0)
    expect(moved.blocked).toBe(true)
    expect(moved.x).toBe(0)
    expect(moved.z).toBe(0)
  })
})
