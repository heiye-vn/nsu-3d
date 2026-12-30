import { addLampPost, addSignBoard } from '../builders/architectural.ts'
import { addChuanxiRoof, CHUANXI_COLORS } from '../builders/chuanxi.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const GATE_COLORS = {
  pierStone: 0x52575e,
  pierDark: 0x3d4248,
  pierCap: 0xa49f96,
  wallPlaster: 0xe2ddd2,
  windowGlass: 0x39586e,
  soil: 0x4e4237,
  hedgeDark: 0x3a613d,
  hedgeLight: 0x4c7847,
  bollardStone: 0x8d8980,
} as const

/** 中央通道半宽（净宽 9.6 m，与正门迎宾轴线宽 10 m 衔接，左右门柱碰撞体均位于通道外侧）。 */
const PASSAGE_HALF_WIDTH = 4.8
const PIER_WIDTH = 1.8
const PIER_DEPTH = 3.4
const GUARD_WIDTH = 2.6
const GUARD_DEPTH = 3.6
const WING_LENGTH = 3.4

interface GroundedBoxOptions {
  lx: number
  lz: number
  bottomY: number
  topY: number
  w: number
  d: number
  material: number
}

interface GateSideOptions {
  ctx: Parameters<Landmark['build']>[0]['ctx']
  terrain: Parameters<Landmark['build']>[0]['terrain']
  placement: LandmarkPlacement
  disposables: Parameters<Landmark['build']>[0]['disposables']
  side: -1 | 1
}

function buildGateSide(opts: GateSideOptions): void {
  const { ctx, terrain, placement, disposables, side } = opts
  const baseY = placement.baseY
  const foundationY = placement.minGroundY - 1.5

  const addGroundedBox = (boxOpts: GroundedBoxOptions): void => {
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

  // 主门柱（深灰石材基座、竖槽柱身与压顶石）
  const pierX = side * (PASSAGE_HALF_WIDTH + PIER_WIDTH * 0.5)
  addGroundedBox({
    lx: pierX,
    lz: 0,
    bottomY: foundationY,
    topY: baseY + 0.85,
    w: PIER_WIDTH + 0.42,
    d: PIER_DEPTH + 0.42,
    material: GATE_COLORS.pierDark,
  })
  addGroundedBox({
    lx: pierX,
    lz: 0,
    bottomY: baseY + 0.85,
    topY: baseY + 6.25,
    w: PIER_WIDTH,
    d: PIER_DEPTH,
    material: GATE_COLORS.pierStone,
  })
  // 柱身铜色竖线装饰与石质柱帽
  for (const sz of [-1, 1] as const) {
    addGroundedBox({
      lx: pierX,
      lz: sz * (PIER_DEPTH * 0.5 + 0.04),
      bottomY: baseY + 1.15,
      topY: baseY + 5.95,
      w: 0.16,
      d: 0.12,
      material: CHUANXI_COLORS.bronze,
    })
    addGroundedBox({
      lx: pierX - side * 0.48,
      lz: sz * (PIER_DEPTH * 0.5 + 0.03),
      bottomY: baseY + 1.15,
      topY: baseY + 5.95,
      w: 0.12,
      d: 0.1,
      material: GATE_COLORS.pierCap,
    })
    addGroundedBox({
      lx: pierX + side * 0.48,
      lz: sz * (PIER_DEPTH * 0.5 + 0.03),
      bottomY: baseY + 1.15,
      topY: baseY + 5.95,
      w: 0.12,
      d: 0.1,
      material: GATE_COLORS.pierCap,
    })
  }
  addGroundedBox({
    lx: pierX,
    lz: 0,
    bottomY: baseY + 6.25,
    topY: baseY + 6.52,
    w: PIER_WIDTH + 0.5,
    d: PIER_DEPTH + 0.5,
    material: GATE_COLORS.pierCap,
  })

  // 门卫岗亭（浅米白墙体、环带观察窗与川西青瓦小顶）
  const guardX = side * (PASSAGE_HALF_WIDTH + PIER_WIDTH + GUARD_WIDTH * 0.5)
  addGroundedBox({
    lx: guardX,
    lz: 0,
    bottomY: foundationY,
    topY: baseY + 0.52,
    w: GUARD_WIDTH + 0.28,
    d: GUARD_DEPTH + 0.28,
    material: GATE_COLORS.pierDark,
  })
  addGroundedBox({
    lx: guardX,
    lz: 0,
    bottomY: baseY + 0.52,
    topY: baseY + 1.4,
    w: GUARD_WIDTH,
    d: GUARD_DEPTH,
    material: GATE_COLORS.pierStone,
  })
  addGroundedBox({
    lx: guardX,
    lz: 0,
    bottomY: baseY + 1.4,
    topY: baseY + 3.4,
    w: GUARD_WIDTH - 0.08,
    d: GUARD_DEPTH - 0.08,
    material: GATE_COLORS.wallPlaster,
  })
  // 观察窗环带与木色窗梃
  addGroundedBox({
    lx: guardX,
    lz: 0,
    bottomY: baseY + 1.65,
    topY: baseY + 2.85,
    w: GUARD_WIDTH + 0.04,
    d: GUARD_DEPTH - 0.55,
    material: GATE_COLORS.windowGlass,
  })
  addGroundedBox({
    lx: guardX,
    lz: 0,
    bottomY: baseY + 1.65,
    topY: baseY + 2.85,
    w: GUARD_WIDTH - 0.55,
    d: GUARD_DEPTH + 0.04,
    material: GATE_COLORS.windowGlass,
  })
  addGroundedBox({
    lx: guardX,
    lz: 0,
    bottomY: baseY + 3.22,
    topY: baseY + 3.48,
    w: GUARD_WIDTH + 0.24,
    d: GUARD_DEPTH + 0.24,
    material: CHUANXI_COLORS.timber,
  })
  addChuanxiRoof(ctx, {
    x: guardX,
    z: 0,
    baseY: baseY + 3.46,
    width: GUARD_WIDTH + 0.35,
    depth: GUARD_DEPTH + 0.35,
    height: 1.25,
    eave: 0.62,
    upturn: 0.28,
    disposables,
  })

  // 外侧低翼墙（压顶青瓦条石 + 镂空竖格）
  const wingStart = PASSAGE_HALF_WIDTH + PIER_WIDTH + GUARD_WIDTH
  const wingCenterX = side * (wingStart + WING_LENGTH * 0.5)
  addGroundedBox({
    lx: wingCenterX,
    lz: 0,
    bottomY: foundationY,
    topY: baseY + 0.65,
    w: WING_LENGTH,
    d: 0.86,
    material: GATE_COLORS.pierDark,
  })
  addGroundedBox({
    lx: wingCenterX,
    lz: 0,
    bottomY: baseY + 0.65,
    topY: baseY + 1.88,
    w: WING_LENGTH,
    d: 0.64,
    material: GATE_COLORS.pierStone,
  })
  addGroundedBox({
    lx: wingCenterX,
    lz: 0,
    bottomY: baseY + 1.88,
    topY: baseY + 2.1,
    w: WING_LENGTH + 0.32,
    d: 0.96,
    material: CHUANXI_COLORS.tile,
  })
  // 翼墙端柱
  const endPierX = side * (wingStart + WING_LENGTH)
  addGroundedBox({
    lx: endPierX,
    lz: 0,
    bottomY: foundationY,
    topY: baseY + 2.38,
    w: 0.88,
    d: 0.96,
    material: GATE_COLORS.pierStone,
  })
  addGroundedBox({
    lx: endPierX,
    lz: 0,
    bottomY: baseY + 2.38,
    topY: baseY + 2.58,
    w: 1.08,
    d: 1.16,
    material: GATE_COLORS.pierCap,
  })

  // 翼墙前后迎宾花坛（绿篱与深灰石边框，按地形实测下探基础）
  for (const sz of [-1, 1] as const) {
    const planterX = side * (wingStart + WING_LENGTH * 0.45)
    const planterZ = sz * 1.45
    const pw = localToWorldXZ(placement, planterX, planterZ)
    const py = Math.min(baseY, terrain.heightAt(pw.x, pw.z))
    const pBottom = Math.min(foundationY, py - 1.5)
    addGroundedBox({
      lx: planterX,
      lz: planterZ,
      bottomY: pBottom,
      topY: py + 0.48,
      w: WING_LENGTH + 0.3,
      d: 1.55,
      material: GATE_COLORS.pierCap,
    })
    addGroundedBox({
      lx: planterX,
      lz: planterZ,
      bottomY: py + 0.38,
      topY: py + 0.52,
      w: WING_LENGTH - 0.1,
      d: 1.15,
      material: GATE_COLORS.soil,
    })
    addGroundedBox({
      lx: planterX,
      lz: planterZ,
      bottomY: py + 0.52,
      topY: py + 0.92,
      w: WING_LENGTH - 0.25,
      d: 0.98,
      material: GATE_COLORS.hedgeDark,
    })
    addGroundedBox({
      lx: planterX,
      lz: planterZ,
      bottomY: py + 0.92,
      topY: py + 1.12,
      w: WING_LENGTH - 0.9,
      d: 0.62,
      material: GATE_COLORS.hedgeLight,
    })
  }

  // 侧翼人行石墩（严格位于通道外侧 ±5.4 m 以外，不侵入中央车行道）
  for (const sz of [-1, 1] as const) {
    for (const bx of [5.4, 7.6, 9.8]) {
      const lx = side * bx
      const lz = sz * 2.85
      const bw = localToWorldXZ(placement, lx, lz)
      const gy = terrain.heightAt(bw.x, bw.z)
      addGroundedBox({
        lx,
        lz,
        bottomY: gy - 0.4,
        topY: gy + 0.72,
        w: 0.38,
        d: 0.38,
        material: GATE_COLORS.bollardStone,
      })
      addGroundedBox({
        lx,
        lz,
        bottomY: gy + 0.72,
        topY: gy + 0.84,
        w: 0.44,
        d: 0.44,
        material: GATE_COLORS.pierDark,
      })
    }

    // 主门柱旁川西宫灯
    const lampX = side * 5.7
    const lampZ = sz * 2.25
    const lw = localToWorldXZ(placement, lampX, lampZ)
    const lgy = terrain.heightAt(lw.x, lw.z)
    addLampPost(ctx, {
      x: lampX,
      z: lampZ,
      baseY: lgy,
      height: 3.7,
      style: 'chuanxi',
    })
  }
}

export const gateLandmark: Landmark = {
  id: 'gate',
  card: {
    title: '东软大门',
    subtitle: '校园北正门 · 川西现代融合门楼',
    tier: 'hero',
    intro:
      '学校面向东软大道的迎宾主入口，以深灰石材主门柱、双侧门卫岗亭与川西飞檐翘角重檐门楼构成庄重的中轴礼仪门面，门匾镌刻“成都东软学院”，中央通道完全开敞衔接正门迎宾大道。',
    highlights: [
      '对称深灰石材主门柱与双侧门卫岗亭',
      '川西现代融合大挑檐重檐青瓦门楼',
      '9.6 米宽开敞中轴车行与步行通道',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY

    buildGateSide({ ctx, terrain, placement, disposables, side: -1 })
    buildGateSide({ ctx, terrain, placement, disposables, side: 1 })

    // 门楼横梁额枋（底标高 baseY + 5.15 m，顶面略收于柱帽之下防共面闪烁）
    const lintelW = (PASSAGE_HALF_WIDTH + PIER_WIDTH + 0.25) * 2
    ctx.box({ x: 0, y: baseY + 5.68, z: 0, w: lintelW, h: 1.06, d: 2.55, material: GATE_COLORS.pierDark })
    ctx.box({ x: 0, y: baseY + 5.04, z: 0, w: lintelW + 0.5, h: 0.22, d: 2.72, material: CHUANXI_COLORS.timber })
    ctx.box({ x: 0, y: baseY + 6.32, z: 0, w: lintelW + 0.85, h: 0.24, d: 2.78, material: GATE_COLORS.pierCap })

    // 枋下木色雀替与托梁细部（增强中轴门头层次）
    for (const sx of [-1, 1] as const) {
      ctx.box({
        x: sx * (PASSAGE_HALF_WIDTH - 0.55),
        y: baseY + 4.74,
        z: 0,
        w: 1.25,
        h: 0.42,
        d: 0.46,
        material: CHUANXI_COLORS.timber,
      })
    }

    // 双面门匾（仅文字，无校徽，厚度略凸出额枋上下线条避免遮挡）
    addSignBoard(ctx, {
      x: 0,
      y: baseY + 5.68,
      z: 0,
      width: 8.2,
      height: 1.18,
      depth: 2.92,
      text: '成都东软学院',
      subtext: 'CHENGDU NEUSOFT UNIVERSITY',
      bgColor: '#1f364d',
      fgColor: '#f5efe2',
      accentColor: '#c9a66b',
      frameColor: 0x3b3832,
      doubleSided: true,
      disposables,
    })

    // 川西重檐大挑檐青瓦屋顶
    addChuanxiRoof(ctx, {
      x: 0,
      z: 0,
      baseY: baseY + 6.38,
      width: lintelW + 1.8,
      depth: 4.9,
      height: 3.1,
      eave: 1.55,
      upturn: 0.62,
      doubleEave: true,
      disposables,
    })
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    const minY = placement.minGroundY - 1.5
    const maxY = placement.baseY + 6.8
    const halfW = (PIER_WIDTH + GUARD_WIDTH) * 0.5
    const halfD = GUARD_DEPTH * 0.5 + 0.1
    const offsetX = PASSAGE_HALF_WIDTH + halfW

    return [-1, 1].map((side) => {
      const world = localToWorldXZ(placement, side * offsetX, 0)
      return {
        kind: 'obb',
        id: `gate-wing-${side < 0 ? 'left' : 'right'}`,
        x: world.x,
        z: world.z,
        halfW,
        halfD,
        yaw: placement.yaw,
        minY,
        maxY,
      }
    })
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const outsideCam = localToWorldXZ(placement, 0, -34)
    const insideCam = localToWorldXZ(placement, -14, 30)
    return [
      {
        id: 'gate-hero-outside',
        label: '北正门全景',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(outsideCam, placement.center),
        pitch: -0.34,
        radius: 36,
      },
      {
        id: 'gate-inside-angle',
        label: '迎宾中轴回望',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(insideCam, placement.center),
        pitch: -0.3,
        radius: 34,
      },
      {
        id: 'gate-walk-arrival',
        label: '正门步行入校',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.08,
        radius: 0,
      },
    ]
  },
}
