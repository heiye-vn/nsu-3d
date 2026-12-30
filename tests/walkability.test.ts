import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildCampus, type BuiltCampus } from '../src/builders/campus'
import {
  LANDMARK_IDS,
  parseCampusGeoJSON,
  type CampusData,
  type LandmarkAnchor,
} from '../src/core/campus-schema'
import { CollisionWorld } from '../src/core/collision'
import type { Point2D } from '../src/core/geo'
import { EYE_HEIGHT, Navigator, PLAYER_RADIUS } from '../src/core/navigation'
import {
  createTerrainSampler,
  decodeTerrainPng,
  type TerrainEdit,
  type TerrainMeta,
  type TerrainSampler,
} from '../src/core/terrain'
import { ALL_LANDMARKS } from '../src/landmarks/index'

const DATA_DIR = resolve(process.cwd(), 'data')
const DT = 1 / 60
const NODE_SNAP_TOLERANCE_M = 0.5
const WAYPOINT_REACH_M = 2.0
const ARRIVAL_RADIUS_M = 5.0
const MAX_SINGLE_FRAME_DY_M = 1.0
const MAX_FRAMES_PER_ROUTE = 20_000
const STALL_FRAME_LIMIT = 180
const BLOCKED_CHECK_EPS = 1e-3

interface GraphEdge {
  to: number
  weight: number
}

interface RoadGraph {
  nodes: Point2D[]
  adj: GraphEdge[][]
}

interface RouteStats {
  targetId: string
  targetName: string
  waypoints: number
  distanceWalked: number
  frames: number
  maxAbsDy: number
  finalDist: number
}

function wrapAngle(rad: number): number {
  let a = rad % (Math.PI * 2)
  if (a > Math.PI) a -= Math.PI * 2
  else if (a < -Math.PI) a += Math.PI * 2
  return a
}

function dist2D(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

async function loadRealCampusWorld(): Promise<{
  data: CampusData
  terrain: TerrainSampler
  collision: CollisionWorld
  built: BuiltCampus
}> {
  const rawGeo = JSON.parse(readFileSync(resolve(DATA_DIR, 'campus.geojson'), 'utf8'))
  const data = parseCampusGeoJSON(rawGeo)
  const meta = JSON.parse(readFileSync(resolve(DATA_DIR, 'terrain-meta.json'), 'utf8')) as TerrainMeta
  const edits = JSON.parse(readFileSync(resolve(DATA_DIR, 'terrain-edits.json'), 'utf8')) as TerrainEdit[]
  const pngBuf = readFileSync(resolve(DATA_DIR, 'terrain.png'))
  const grid = await decodeTerrainPng(
    pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength),
  )
  const terrain = createTerrainSampler(
    grid,
    meta,
    edits,
    data.buildings.map((b) => b.ring),
  )
  const collision = new CollisionWorld()
  const built = buildCampus({
    data,
    terrain,
    collision,
    quality: 'high',
    landmarks: ALL_LANDMARKS,
  })
  return { data, terrain, collision, built }
}

/**
 * 从 GeoJSON 道路折线构建无向路网图：
 * 1. 对距离 <= snapTolerance 的道路顶点做合并吸附；
 * 2. 沿每条道路折线的相邻顶点添加带欧氏距离权重的双向边。
 */
function buildRoadGraph(data: CampusData, snapTolerance = NODE_SNAP_TOLERANCE_M): RoadGraph {
  const nodes: Point2D[] = []
  const adj: GraphEdge[][] = []

  const getOrAddNode = (pt: Point2D): number => {
    let bestIdx = -1
    let bestDist = snapTolerance
    for (let i = 0; i < nodes.length; i++) {
      const d = dist2D(nodes[i], pt)
      if (d <= bestDist) {
        bestDist = d
        bestIdx = i
      }
    }
    if (bestIdx !== -1) return bestIdx
    nodes.push({ x: pt.x, z: pt.z })
    adj.push([])
    return nodes.length - 1
  }

  const addEdge = (a: number, b: number): void => {
    if (a === b) return
    const w = dist2D(nodes[a], nodes[b])
    if (w <= 1e-6) return
    if (!adj[a].some((e) => e.to === b)) {
      adj[a].push({ to: b, weight: w })
    }
    if (!adj[b].some((e) => e.to === a)) {
      adj[b].push({ to: a, weight: w })
    }
  }

  for (const road of data.roads) {
    for (let i = 0; i < road.points.length - 1; i++) {
      const u = getOrAddNode(road.points[i])
      const v = getOrAddNode(road.points[i + 1])
      addEdge(u, v)
    }
  }

  return { nodes, adj }
}

function findNearestNode(graph: RoadGraph, pt: Point2D): { idx: number; dist: number } {
  let bestIdx = -1
  let bestDist = Number.POSITIVE_INFINITY
  for (let i = 0; i < graph.nodes.length; i++) {
    const d = dist2D(graph.nodes[i], pt)
    if (d < bestDist) {
      bestDist = d
      bestIdx = i
    }
  }
  return { idx: bestIdx, dist: bestDist }
}

function dijkstraPath(graph: RoadGraph, startIdx: number, goalIdx: number): number[] | null {
  const n = graph.nodes.length
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY)
  const prev = new Int32Array(n).fill(-1)
  const visited = new Uint8Array(n)
  dist[startIdx] = 0

  for (let iter = 0; iter < n; iter++) {
    let u = -1
    let best = Number.POSITIVE_INFINITY
    for (let i = 0; i < n; i++) {
      if (!visited[i] && dist[i] < best) {
        best = dist[i]
        u = i
      }
    }
    if (u === -1 || u === goalIdx) break
    visited[u] = 1
    for (const edge of graph.adj[u]) {
      const alt = dist[u] + edge.weight
      if (alt < dist[edge.to]) {
        dist[edge.to] = alt
        prev[edge.to] = u
      }
    }
  }

  if (!Number.isFinite(dist[goalIdx])) return null
  const path: number[] = []
  let cur = goalIdx
  while (cur !== -1) {
    path.push(cur)
    if (cur === startIdx) break
    cur = prev[cur]
  }
  path.reverse()
  return path[0] === startIdx ? path : null
}

function assertGroundedPose(
  terrain: TerrainSampler,
  targetId: string,
  label: string,
  pose: { x: number; y: number; z: number },
): number {
  expect(
    Number.isFinite(pose.x) && Number.isFinite(pose.y) && Number.isFinite(pose.z),
    `[${targetId}] ${label}坐标出现非有限值: (${pose.x}, ${pose.y}, ${pose.z})`,
  ).toBe(true)

  expect(
    terrain.inBounds(pose.x, pose.z),
    `[${targetId}] ${label}越出地形边界: (${pose.x.toFixed(2)}, ${pose.z.toFixed(2)})`,
  ).toBe(true)

  const groundY = terrain.heightAt(pose.x, pose.z)
  expect(
    Number.isFinite(groundY),
    `[${targetId}] ${label}地形高程返回非有限值: (${pose.x.toFixed(2)}, ${pose.z.toFixed(2)}) -> ${groundY}`,
  ).toBe(true)

  expect(
    Math.abs(pose.y - (groundY + EYE_HEIGHT)),
    `[${targetId}] ${label}相机高度与地形不符（可能触发 safeHeight 兜底）: pose.y=${pose.y.toFixed(5)}, groundY=${groundY.toFixed(5)}`,
  ).toBeLessThan(1e-4)

  return groundY
}

function simulateWalkRoute(
  nav: Navigator,
  terrain: TerrainSampler,
  collision: CollisionWorld,
  startId: string,
  target: LandmarkAnchor,
  waypoints: Point2D[],
): RouteStats {
  const started = nav.flyToLandmark(startId, true, true)
  expect(started, `无法落地至起点地标 ${startId}`).toBe(true)

  let prevPose = nav.pose
  assertGroundedPose(terrain, target.id, '起点落地', prevPose)
  let maxAbsDy = 0
  let distanceWalked = 0
  let wpIdx = 0
  let stallFrames = 0
  let frames = 0
  let bestTargetDist = dist2D(prevPose, target.landingPoint)

  while (frames < MAX_FRAMES_PER_ROUTE) {
    const curTargetDist = dist2D(prevPose, target.landingPoint)
    if (curTargetDist <= ARRIVAL_RADIUS_M) {
      break
    }

    while (wpIdx < waypoints.length - 1 && dist2D(prevPose, waypoints[wpIdx]) <= WAYPOINT_REACH_M) {
      wpIdx++
    }

    const goal = waypoints[wpIdx]
    const dx = goal.x - prevPose.x
    const dz = goal.z - prevPose.z
    const desiredYaw = Math.atan2(dx, -dz)
    const dYaw = wrapAngle(desiredYaw - prevPose.yaw)
    if (Math.abs(dYaw) > 1e-6) {
      nav.rotate(dYaw, 0)
    }

    nav.setInput({ forward: 1, right: 0, sprint: true })
    nav.tick(DT)
    frames++

    const nextPose = nav.pose
    const stepDist = dist2D(prevPose, nextPose)
    const absDy = Math.abs(nextPose.y - prevPose.y)
    distanceWalked += stepDist
    if (absDy > maxAbsDy) maxAbsDy = absDy

    const groundY = assertGroundedPose(terrain, target.id, `第 ${frames} 帧`, nextPose)

    expect(
      collision.isBlocked(
        nextPose.x,
        nextPose.z,
        PLAYER_RADIUS - BLOCKED_CHECK_EPS,
        groundY,
      ),
      `[${target.id}] 第 ${frames} 帧穿入建筑或水体碰撞体: (${nextPose.x.toFixed(2)}, ${nextPose.z.toFixed(2)})`,
    ).toBe(false)

    expect(
      absDy,
      `[${target.id}] 第 ${frames} 帧发生高度突跳 |Δy|=${absDy.toFixed(4)}m`,
    ).toBeLessThan(MAX_SINGLE_FRAME_DY_M)

    const nextTargetDist = dist2D(nextPose, target.landingPoint)
    if (stepDist < 1e-3) {
      stallFrames++
      expect(
        stallFrames,
        `[${target.id}] 行人在 (${nextPose.x.toFixed(2)}, ${nextPose.z.toFixed(2)}) 处卡死超过 ${STALL_FRAME_LIMIT} 帧（距目标 ${nextTargetDist.toFixed(2)}m，当前路点 ${wpIdx}/${waypoints.length - 1}）`,
      ).toBeLessThan(STALL_FRAME_LIMIT)
    } else {
      stallFrames = 0
    }
    if (nextTargetDist < bestTargetDist) bestTargetDist = nextTargetDist
    prevPose = nextPose
  }

  const finalDist = dist2D(prevPose, target.landingPoint)
  expect(
    finalDist,
    `[${target.id}] (${target.name}) 未能到达落地锚点 5m 内：最终距离=${finalDist.toFixed(2)}m，最近距离=${bestTargetDist.toFixed(2)}m，耗时帧=${frames}`,
  ).toBeLessThanOrEqual(ARRIVAL_RADIUS_M)

  return {
    targetId: target.id,
    targetName: target.name,
    waypoints: waypoints.length,
    distanceWalked,
    frames,
    maxAbsDy,
    finalDist,
  }
}

describe('M2 全校 11 精建地标可达性与门禁回归测试', () => {
  let world: {
    data: CampusData
    terrain: TerrainSampler
    collision: CollisionWorld
    built: BuiltCampus
  }

  beforeAll(async () => {
    world = await loadRealCampusWorld()
  })

  afterAll(() => {
    world?.built.dispose()
  })

  it('所有楼宇多边形顶点均在地形边界内，11 个精建地标落点畅通，drawCalls <= 80 且全部 viewpoint 不穿地', () => {
    const { data, terrain, collision, built } = world

    expect(built.stats.landmarkCount).toBe(11)
    expect(built.stats.drawCalls).toBeLessThanOrEqual(80)

    for (const building of data.buildings) {
      for (let i = 0; i < building.ring.length; i++) {
        const pt = building.ring[i]
        expect(
          terrain.inBounds(pt.x, pt.z),
          `楼宇 ${building.id} (${building.name}) 顶点 #${i} 越出地形边界: (${pt.x.toFixed(2)}, ${pt.z.toFixed(2)})`,
        ).toBe(true)
      }
    }

    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.2, 5000)
    const nav = new Navigator({
      camera,
      terrain,
      collision,
      landmarks: data.landmarks,
    })

    const landmarkMap = new Map(data.landmarks.map((lm) => [lm.id, lm]))
    for (const id of LANDMARK_IDS) {
      const lm = landmarkMap.get(id)
      expect(lm, `缺少必需地标锚点: ${id}`).toBeDefined()
      if (!lm) continue
      const lp = lm.landingPoint
      expect(terrain.inBounds(lp.x, lp.z), `地标 ${id} 落点越出地形边界`).toBe(true)
      const feetY = terrain.heightAt(lp.x, lp.z)
      expect(Number.isFinite(feetY), `地标 ${id} 落点地形高程非有限值`).toBe(true)
      expect(
        collision.isBlocked(lp.x, lp.z, PLAYER_RADIUS - BLOCKED_CHECK_EPS, feetY),
        `地标 ${id} (${lm.name}) 落点 (${lp.x.toFixed(2)}, ${lp.z.toFixed(2)}) 位于精建地标/建筑或水体碰撞体内`,
      ).toBe(false)

      const vps = built.viewpointMap.get(id) ?? []
      expect(vps.length, `地标 ${id} 至少需要 2 个 viewpoint`).toBeGreaterThanOrEqual(2)
      for (const vp of vps) {
        expect(terrain.inBounds(vp.target.x, vp.target.z), `viewpoint ${vp.id} 目标越界`).toBe(true)
        nav.flyToViewpoint(vp, true)
        expect(Number.isFinite(camera.position.x), `viewpoint ${vp.id} camera.x 非有限`).toBe(true)
        expect(Number.isFinite(camera.position.y), `viewpoint ${vp.id} camera.y 非有限`).toBe(true)
        expect(Number.isFinite(camera.position.z), `viewpoint ${vp.id} camera.z 非有限`).toBe(true)
        const camGround = terrain.heightAt(camera.position.x, camera.position.z)
        expect(
          camera.position.y,
          `viewpoint ${vp.id} 相机陷入地形以下 (camY=${camera.position.y.toFixed(2)}, ground=${camGround.toFixed(2)})`,
        ).toBeGreaterThan(camGround + 0.5)
      }
    }
  })

  it('接入全部 11 个精建地标与林荫树阵后，从校门 gate 出发可经路网真实步行到达其余全部 10 个地标', () => {
    const { data, terrain, collision } = world
    const landmarkMap = new Map(data.landmarks.map((lm) => [lm.id, lm]))
    const gate = landmarkMap.get('gate')
    expect(gate).toBeDefined()
    if (!gate) return

    const graph = buildRoadGraph(data)
    expect(graph.nodes.length).toBeGreaterThan(0)

    const startNode = findNearestNode(graph, gate.landingPoint)
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.2, 5000)
    const nav = new Navigator({
      camera,
      terrain,
      collision,
      landmarks: data.landmarks,
    })

    const targets = LANDMARK_IDS.filter((id) => id !== 'gate')
    const statsList: RouteStats[] = []

    for (const targetId of targets) {
      const target = landmarkMap.get(targetId)
      expect(target, `缺少地标 ${targetId}`).toBeDefined()
      if (!target) continue

      const goalNode = findNearestNode(graph, target.landingPoint)
      const nodePath = dijkstraPath(graph, startNode.idx, goalNode.idx)
      expect(
        nodePath,
        `路网图中无法从 gate (node=${startNode.idx}, dist=${startNode.dist.toFixed(2)}m) 连通至 ${targetId} (node=${goalNode.idx}, dist=${goalNode.dist.toFixed(2)}m)`,
      ).not.toBeNull()
      if (!nodePath) continue

      const waypoints: Point2D[] = [
        ...nodePath.map((idx) => graph.nodes[idx]),
        target.landingPoint,
      ]
      const stats = simulateWalkRoute(nav, terrain, collision, 'gate', target, waypoints)
      statsList.push(stats)
    }

    expect(statsList).toHaveLength(10)
    console.info(
      '[walkability] 10/10 路线通过:\n' +
        statsList
          .map(
            (s) =>
              `  - gate -> ${s.targetId} (${s.targetName}): dist=${s.distanceWalked.toFixed(2)}m, frames=${s.frames}, max|Δy|=${s.maxAbsDy.toFixed(4)}m, finalDist=${s.finalDist.toFixed(2)}m`,
          )
          .join('\n'),
    )
  })
})
