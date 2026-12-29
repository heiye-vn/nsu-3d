import { addBench, addLampPost, addSignBoard } from '../builders/architectural.ts'
import {
  addChuanxiPavilion,
  addChuanxiRoof,
  addCorridorBay,
  addStoneSteps,
  CHUANXI_COLORS,
} from '../builders/chuanxi.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const CORRIDOR_COLORS = {
  deckStone: 0xbcb7ad,
  archStone: 0x8f8a80,
  pebbleLight: 0xa29d93,
  pebbleDark: 0x6f7378,
  boulder: 0x767a7d,
  moss: 0x4d6b47,
} as const

interface GroundedBoxOptions {
  lx: number
  lz: number
  bottomY: number
  topY: number
  w: number
  d: number
  material: number
}

interface ArchedBridgeOptions {
  ctx: Parameters<Landmark['build']>[0]['ctx']
  terrain: Parameters<Landmark['build']>[0]['terrain']
  placement: LandmarkPlacement
  cx: number
  startZ: number
  endZ: number
  width: number
  baseY: number
  archRise: number
  foundationFloorY: number
}

/**
 * 绘制沿局部 Z 方向跨越的川西低矮石木景观拱桥（桥墩实心下探地形以下，消除悬空）。
 */
function buildArchedFootbridge(opts: ArchedBridgeOptions): void {
  const { ctx, terrain, placement, cx, startZ, endZ, width, baseY, archRise, foundationFloorY } = opts
  const span = endZ - startZ
  const segs = 12
  const segLen = span / segs
  const deckBase = baseY + 0.14

  const archYAt = (t: number): number => deckBase + archRise * Math.sin(t * Math.PI)

  for (let i = 0; i < segs; i++) {
    const t = (i + 0.5) / segs
    const lz = startZ + t * span
    const deckY = archYAt(t)
    const world = localToWorldXZ(placement, cx, lz)
    const groundY = Math.min(terrain.heightAt(world.x, world.z), baseY)
    const pierBot = Math.min(foundationFloorY, groundY - 1.5)

    // 桥面青石板与边缘木压条
    ctx.box({ x: cx, y: deckY - 0.12, z: lz, w: width, h: 0.24, d: segLen + 0.08, material: CHUANXI_COLORS.stoneLight })
    ctx.box({ x: cx, y: deckY - 0.34, z: lz, w: width - 0.2, h: 0.26, d: segLen + 0.06, material: CORRIDOR_COLORS.archStone })

    // 桥台与中部石墩（实心落地，留出拱券视觉弧度）
    if (i <= 1 || i >= segs - 2 || i === 5 || i === 6) {
      const h = Math.max(0.2, deckY - 0.36 - pierBot)
      const pierW = i <= 1 || i >= segs - 2 ? width + 0.12 : width - 0.32
      ctx.box({ x: cx, y: pierBot + h * 0.5, z: lz, w: pierW, h, d: segLen + 0.06, material: CHUANXI_COLORS.stone })
    } else {
      // 拱腹两侧弧形承重石肋
      for (const sx of [-1, 1] as const) {
        const rx = cx + sx * (width * 0.5 - 0.28)
        const h = Math.max(0.2, deckY - 0.36 - pierBot)
        ctx.box({ x: rx, y: pierBot + h * 0.5, z: lz, w: 0.36, h, d: segLen + 0.06, material: CORRIDOR_COLORS.archStone })
      }
    }

    // 两侧木质栏杆（立柱、扶手、横棂）
    for (const sx of [-1, 1] as const) {
      const rx = cx + sx * (width * 0.5 - 0.12)
      ctx.box({ x: rx, y: deckY + 0.92, z: lz, w: 0.12, h: 0.1, d: segLen + 0.1, material: CHUANXI_COLORS.woodLight })
      ctx.box({ x: rx, y: deckY + 0.18, z: lz, w: 0.1, h: 0.12, d: segLen + 0.1, material: CHUANXI_COLORS.timber })
      ctx.box({ x: rx, y: deckY + 0.52, z: lz, w: 0.08, h: 0.08, d: segLen + 0.1, material: CHUANXI_COLORS.woodLight })
      if (i % 2 === 0) {
        ctx.box({ x: rx, y: deckY + 0.5, z: lz - segLen * 0.5, w: 0.18, h: 1.04, d: 0.18, material: CHUANXI_COLORS.timber })
        ctx.box({ x: rx, y: deckY + 1.08, z: lz - segLen * 0.5, w: 0.24, h: 0.12, d: 0.24, material: CHUANXI_COLORS.stoneLight })
      }
    }
  }

  // 南北端头栏柱收头
  for (const zEnd of [startZ, endZ]) {
    for (const sx of [-1, 1] as const) {
      const rx = cx + sx * (width * 0.5 - 0.12)
      ctx.box({ x: rx, y: deckBase + 0.58, z: zEnd, w: 0.24, h: 1.16, d: 0.24, material: CHUANXI_COLORS.timber })
      ctx.box({ x: rx, y: deckBase + 1.22, z: zEnd, w: 0.32, h: 0.16, d: 0.32, material: CHUANXI_COLORS.stoneLight })
    }
  }
}

export const lakeCorridorLandmark: Landmark = {
  id: 'lake-corridor',
  card: {
    title: '湖畔川西连廊',
    subtitle: '生态湖滨 · 歇山翘角廊亭桥',
    tier: 'hero',
    intro:
      '横卧于湖心观景平台北侧的川西风格滨水长廊，由十二跨歇山翘角青瓦连廊、中央挑高穿廊门亭、东端重檐八角观景亭与南侧低矮景观拱桥组成，深栗木柱与美人靠栏杆营造出浓厚的巴蜀园林韵味。',
    highlights: [
      '十二跨川西歇山翘角青瓦长廊与美人靠',
      '东端重檐八角观景亭与亲水石阶衔接',
      '南侧景观拱桥串联观湖平台与生态湖岸',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 1.5

    const addBoxBetween = (boxOpts: GroundedBoxOptions): void => {
      const h = Math.max(0.05, boxOpts.topY - boxOpts.bottomY)
      ctx.box({
        x: boxOpts.lx,
        y: boxOpts.bottomY + h * 0.5,
        z: boxOpts.lz,
        w: boxOpts.w,
        h,
        d: boxOpts.d,
        material: boxOpts.material,
      })
    }

    // 1. 十二跨川西主连廊（lx ∈ [-33, +21]，中央第 5/6 跨开敞穿行）
    const corridorX = -6.0
    const corridorLen = 54.0
    const corridorW = 4.8
    addCorridorBay(ctx, {
      x: corridorX,
      z: 0,
      baseY,
      length: corridorLen,
      width: corridorW,
      eaveHeight: 3.55,
      roofHeight: 1.95,
      bays: 12,
      foundationDepth: 1.5,
      railingSides: 'both',
      gapBays: [5, 6],
      withBenches: true,
      disposables,
    })

    // 中央开敞轴线歇山挑高屋顶加冠与双面匾额
    addChuanxiRoof(ctx, {
      x: corridorX,
      z: 0,
      baseY: baseY + 3.92,
      width: 10.6,
      depth: corridorW + 1.2,
      height: 2.35,
      eave: 1.15,
      upturn: 0.56,
      doubleEave: false,
      disposables,
    })
    addSignBoard(ctx, {
      x: corridorX,
      y: baseY + 3.18,
      z: 0,
      width: 5.8,
      height: 0.92,
      depth: corridorW - 0.16,
      text: '湖畔川西连廊',
      subtext: 'CHUANXI LAKESIDE GALLERY',
      bgColor: '#2a333b',
      fgColor: '#f4eee0',
      accentColor: '#c49e62',
      frameColor: CHUANXI_COLORS.timber,
      doubleSided: true,
      disposables,
    })

    // 中央轴线南北亲水石阶 + 东段与西端石阶（紧贴台基，远避 lz=13 步行栈道）
    for (const sz of [-1, 1] as const) {
      addStoneSteps(ctx, {
        x: corridorX,
        z: sz * 3.15,
        baseY,
        width: 7.4,
        rise: 0.28,
        run: 1.15,
        steps: 2,
        yaw: sz > 0 ? 0 : Math.PI,
        foundationDepth: 1.5,
        color: CHUANXI_COLORS.stoneLight,
        cheekWallColor: CHUANXI_COLORS.stone,
      })
    }
    addStoneSteps(ctx, {
      x: -33.75,
      z: 0,
      baseY,
      width: 4.2,
      rise: 0.28,
      run: 1.1,
      steps: 2,
      yaw: -Math.PI * 0.5,
      foundationDepth: 1.5,
      color: CHUANXI_COLORS.stoneLight,
      cheekWallColor: CHUANXI_COLORS.stone,
    })
    addStoneSteps(ctx, {
      x: 15.0,
      z: 3.15,
      baseY,
      width: 3.8,
      rise: 0.28,
      run: 1.1,
      steps: 2,
      foundationDepth: 1.5,
      color: CHUANXI_COLORS.stoneLight,
      cheekWallColor: CHUANXI_COLORS.stone,
    })
    addStoneSteps(ctx, {
      x: -22.0,
      z: -3.15,
      baseY,
      width: 3.8,
      rise: 0.28,
      run: 1.1,
      steps: 2,
      yaw: Math.PI,
      foundationDepth: 1.5,
      color: CHUANXI_COLORS.stoneLight,
      cheekWallColor: CHUANXI_COLORS.stone,
    })

    // 2. 连廊与八角观景亭之间的衔接石台
    addBoxBetween({
      lx: 22.1,
      lz: 0,
      bottomY: foundationY,
      topY: baseY + 0.28,
      w: 2.6,
      d: 5.0,
      material: CHUANXI_COLORS.stone,
    })
    addBoxBetween({
      lx: 22.1,
      lz: 0,
      bottomY: baseY + 0.28,
      topY: baseY + 0.34,
      w: 2.6,
      d: 4.6,
      material: CHUANXI_COLORS.stoneLight,
    })

    // 3. 东端重檐八角川西观景亭（entranceSide=1 朝 +Z 面向主步道）
    const pavX = 28.5
    addChuanxiPavilion(ctx, {
      x: pavX,
      z: 0,
      baseY,
      radius: 5.4,
      sides: 8,
      columnHeight: 3.55,
      roofHeight: 3.4,
      doubleEave: true,
      foundationDepth: 1.5,
      entranceSide: 1,
      disposables,
    })
    addStoneSteps(ctx, {
      x: pavX,
      z: 6.1,
      baseY,
      width: 3.6,
      rise: 0.63,
      run: 1.4,
      steps: 4,
      foundationDepth: 1.5,
      color: CHUANXI_COLORS.stoneLight,
      cheekWallColor: CHUANXI_COLORS.stone,
    })

    // 4. 沿廊前缘川西宫灯（严格位于 lz = 4.6，距步行栈道边沿 10.5 留足 5.9 m）
    for (const lx of [-28, -12, 0, 12, 24]) {
      addLampPost(ctx, {
        x: lx,
        z: 4.6,
        baseY,
        height: 3.5,
        style: 'chuanxi',
      })
    }

    // 5. 南侧干溪叠石景滩与低矮景观拱桥（桥首 lz = 22.6，距 lz = 15.5 主栈道留足 7.1 m）
    const rockBounds = [
      { lx: -11.5, lz: 28.5, w: 3.4, d: 2.2, h: 0.62 },
      { lx: -10.8, lz: 32.8, w: 2.8, d: 2.4, h: 0.78 },
      { lx: -0.6, lz: 29.2, w: 3.1, d: 2.0, h: 0.58 },
      { lx: -1.2, lz: 34.0, w: 2.5, d: 2.2, h: 0.72 },
      { lx: -13.0, lz: 34.5, w: 2.4, d: 1.9, h: 0.52 },
      { lx: 1.0, lz: 31.6, w: 2.2, d: 1.8, h: 0.48 },
    ]
    for (const r of rockBounds) {
      const rw = localToWorldXZ(placement, r.lx, r.lz)
      const gy = terrain.heightAt(rw.x, rw.z)
      addBoxBetween({
        lx: r.lx,
        lz: r.lz,
        bottomY: gy - 0.6,
        topY: gy + r.h,
        w: r.w,
        d: r.d,
        material: CORRIDOR_COLORS.boulder,
      })
    }
    // 卵石溪床条带（沿南坡贴合地形，低矮石块过渡）
    for (let i = 0; i < 6; i++) {
      const lz = 26.8 + i * 1.9
      const cw = localToWorldXZ(placement, corridorX, lz)
      const gy = terrain.heightAt(cw.x, cw.z)
      addBoxBetween({
        lx: corridorX,
        lz,
        bottomY: gy - 0.45,
        topY: gy + 0.14,
        w: 11.4 - (i % 2) * 1.4,
        d: 2.1,
        material: i % 2 === 0 ? CORRIDOR_COLORS.pebbleLight : CORRIDOR_COLORS.pebbleDark,
      })
    }

    buildArchedFootbridge({
      ctx,
      terrain,
      placement,
      cx: corridorX,
      startZ: 22.6,
      endZ: 38.6,
      width: 3.6,
      baseY,
      archRise: 1.12,
      foundationFloorY: foundationY,
    })

    // 桥北入口两侧川西宫灯
    for (const sx of [-1, 1] as const) {
      addLampPost(ctx, {
        x: corridorX + sx * 2.5,
        z: 22.0,
        baseY,
        height: 3.3,
        style: 'chuanxi',
      })
    }

    // 6. 观湖平台（lz ∈ [38.6, 44.6]，悬挑于南湖岸坡，实心挡墙深探入土）
    const jettyMinZ = 38.6
    const jettyMaxZ = 44.6
    const jettyMidZ = (jettyMinZ + jettyMaxZ) * 0.5
    const jettyW = 12.0
    const jettyD = jettyMaxZ - jettyMinZ
    const jettyCornerWorld = localToWorldXZ(placement, corridorX, jettyMaxZ)
    const jettyGroundY = Math.min(terrain.heightAt(jettyCornerWorld.x, jettyCornerWorld.z), baseY)
    const jettyBotY = Math.min(foundationY, jettyGroundY - 1.5)
    const jettyTopY = baseY + 0.22

    addBoxBetween({
      lx: corridorX,
      lz: jettyMidZ,
      bottomY: jettyBotY,
      topY: jettyTopY,
      w: jettyW,
      d: jettyD,
      material: CHUANXI_COLORS.stone,
    })
    addBoxBetween({
      lx: corridorX,
      lz: jettyMidZ,
      bottomY: jettyTopY,
      topY: jettyTopY + 0.08,
      w: jettyW + 0.24,
      d: jettyD + 0.24,
      material: CORRIDOR_COLORS.deckStone,
    })

    // 观湖平台三面木栏杆（北侧对接拱桥留空）
    const deckY = jettyTopY + 0.08
    addBoxBetween({
      lx: corridorX,
      lz: jettyMaxZ - 0.14,
      bottomY: deckY + 0.88,
      topY: deckY + 0.98,
      w: jettyW - 0.2,
      d: 0.14,
      material: CHUANXI_COLORS.woodLight,
    })
    addBoxBetween({
      lx: corridorX,
      lz: jettyMaxZ - 0.14,
      bottomY: deckY + 0.14,
      topY: deckY + 0.24,
      w: jettyW - 0.2,
      d: 0.12,
      material: CHUANXI_COLORS.timber,
    })
    for (let px = -5.6; px <= 5.6; px += 2.8) {
      addBoxBetween({
        lx: corridorX + px,
        lz: jettyMaxZ - 0.14,
        bottomY: deckY,
        topY: deckY + 1.06,
        w: 0.22,
        d: 0.22,
        material: CHUANXI_COLORS.timber,
      })
    }
    for (const sx of [-1, 1] as const) {
      const rx = corridorX + sx * (jettyW * 0.5 - 0.14)
      addBoxBetween({
        lx: rx,
        lz: jettyMidZ,
        bottomY: deckY + 0.88,
        topY: deckY + 0.98,
        w: 0.14,
        d: jettyD - 0.2,
        material: CHUANXI_COLORS.woodLight,
      })
      addBoxBetween({
        lx: rx,
        lz: jettyMidZ,
        bottomY: deckY + 0.14,
        topY: deckY + 0.24,
        w: 0.12,
        d: jettyD - 0.2,
        material: CHUANXI_COLORS.timber,
      })
      addBench(ctx, {
        x: corridorX + sx * 3.4,
        z: jettyMidZ + 1.2,
        baseY: deckY,
        length: 2.2,
        yaw: Math.PI,
      })
      addLampPost(ctx, {
        x: corridorX + sx * (jettyW * 0.5 - 0.5),
        z: jettyMaxZ - 0.5,
        baseY: deckY,
        height: 2.8,
        style: 'chuanxi',
      })
    }
    // 平台东侧绿化点缀石苔
    for (const lx of [-10.2, -1.8]) {
      addBoxBetween({
        lx,
        lz: jettyMidZ - 1.6,
        bottomY: deckY,
        topY: deckY + 0.34,
        w: 1.5,
        d: 1.2,
        material: CORRIDOR_COLORS.moss,
      })
    }
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    const minY = placement.minGroundY - 1.5
    const maxY = placement.baseY + 8.0
    const westWing = localToWorldXZ(placement, -21.85, 0)
    const eastWing = localToWorldXZ(placement, 9.85, 0)
    const pavCenter = localToWorldXZ(placement, 28.5, 0)
    const bridgeLeft = localToWorldXZ(placement, -7.95, 30.6)
    const bridgeRight = localToWorldXZ(placement, -4.05, 30.6)
    const jettySouth = localToWorldXZ(placement, -6.0, 44.5)

    // 主步行栈道 road-lake-corridor-walk（lz ∈ [10.5, 15.5]）与 landingPoint (0, 13) 全程无碰撞体
    return [
      {
        kind: 'obb',
        id: 'lake-corridor-west-wing',
        x: westWing.x,
        z: westWing.z,
        halfW: 11.35,
        halfD: 2.55,
        yaw: placement.yaw,
        minY,
        maxY,
      },
      {
        kind: 'obb',
        id: 'lake-corridor-east-wing',
        x: eastWing.x,
        z: eastWing.z,
        halfW: 11.35,
        halfD: 2.55,
        yaw: placement.yaw,
        minY,
        maxY,
      },
      {
        kind: 'obb',
        id: 'lake-corridor-pavilion',
        x: pavCenter.x,
        z: pavCenter.z,
        halfW: 4.6,
        halfD: 4.6,
        yaw: placement.yaw,
        minY,
        maxY: placement.baseY + 10.0,
      },
      {
        kind: 'obb',
        id: 'lake-corridor-bridge-rail-west',
        x: bridgeLeft.x,
        z: bridgeLeft.z,
        halfW: 0.22,
        halfD: 7.4,
        yaw: placement.yaw,
        minY,
        maxY: placement.baseY + 2.8,
      },
      {
        kind: 'obb',
        id: 'lake-corridor-bridge-rail-east',
        x: bridgeRight.x,
        z: bridgeRight.z,
        halfW: 0.22,
        halfD: 7.4,
        yaw: placement.yaw,
        minY,
        maxY: placement.baseY + 2.8,
      },
      {
        kind: 'obb',
        id: 'lake-corridor-jetty-south-rail',
        x: jettySouth.x,
        z: jettySouth.z,
        halfW: 6.0,
        halfD: 0.26,
        yaw: placement.yaw,
        minY,
        maxY: placement.baseY + 1.8,
      },
    ]
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, 34, 52)
    const pavCam = localToWorldXZ(placement, -28, -44)
    return [
      {
        id: 'lake-corridor-hero',
        label: '廊亭拱桥全景',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z + 6 },
        yaw: compassYawBetween(heroCam, { x: placement.center.x, z: placement.center.z + 6 }),
        pitch: -0.32,
        radius: 62,
      },
      {
        id: 'lake-corridor-pavilion',
        label: '八角观景亭回望',
        mode: 'aerial',
        target: localToWorldXZ(placement, 16, 0),
        yaw: compassYawBetween(pavCam, localToWorldXZ(placement, 16, 0)),
        pitch: -0.34,
        radius: 64,
      },
      {
        id: 'lake-corridor-walk',
        label: '湖畔栈道漫步',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.08,
        radius: 0,
      },
    ]
  },
}
