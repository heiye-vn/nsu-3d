/**
 * 二维 XZ 平面均匀空间哈希网格，用于加速局部包围盒查询。
 */
export class SpatialGrid<T> {
  private readonly cellSize: number
  private readonly cells: Map<string, T[]>

  constructor(cellSize: number) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError(`SpatialGrid cellSize 必须为正有限数，收到: ${cellSize}`)
    }
    this.cellSize = cellSize
    this.cells = new Map<string, T[]>()
  }

  insert(item: T, minX: number, minZ: number, maxX: number, maxZ: number): void {
    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(minZ) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(maxZ)
    ) {
      return
    }
    const loX = Math.min(minX, maxX)
    const hiX = Math.max(minX, maxX)
    const loZ = Math.min(minZ, maxZ)
    const hiZ = Math.max(minZ, maxZ)

    const cMinX = Math.floor(loX / this.cellSize)
    const cMaxX = Math.floor(hiX / this.cellSize)
    const cMinZ = Math.floor(loZ / this.cellSize)
    const cMaxZ = Math.floor(hiZ / this.cellSize)

    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const key = `${cx},${cz}`
        let bucket = this.cells.get(key)
        if (!bucket) {
          bucket = []
          this.cells.set(key, bucket)
        }
        bucket.push(item)
      }
    }
  }

  query(x: number, z: number, radius = 0): T[] {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius)) {
      return []
    }
    const r = Math.max(0, radius)
    const cMinX = Math.floor((x - r) / this.cellSize)
    const cMaxX = Math.floor((x + r) / this.cellSize)
    const cMinZ = Math.floor((z - r) / this.cellSize)
    const cMaxZ = Math.floor((z + r) / this.cellSize)

    const seen = new Set<T>()
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const bucket = this.cells.get(`${cx},${cz}`)
        if (!bucket) continue
        for (let i = 0; i < bucket.length; i++) {
          seen.add(bucket[i])
        }
      }
    }
    return Array.from(seen)
  }
}
