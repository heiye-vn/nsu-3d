import {
  addBench,
  addEntranceCanopy,
  addLampPost,
  addSignBoard,
} from '../builders/architectural.ts'
import { addChuanxiRoof, addStoneSteps, CHUANXI_COLORS } from '../builders/chuanxi.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const DORM_COLORS = {
  plinthDark: 0x4d545c,
  plinthStone: 0xbcb7ad,
  wallWarm: 0xede6d9,
  wallTrim: 0xd9d1c3,
  bandSlate: 0x47525e,
  glass: 0x35536b,
  glassDeep: 0x263f52,
  balconyRail: 0x374049,
  acBody: 0xd2d6d8,
  acLouver: 0x46505a,
  canopyRoof: 0x465664,
  shedRoof: 0x567185,
  steel: 0x3c444c,
} as const

interface BoxBetweenOptions {
  lx: number
  lz: number
  bottomY: number
  topY: number
  w: number
  d: number
  material: number
}

const BIKE_SHED_POS = { lx: -18.6, lz: 13.0, w: 4.6, d: 16.0 } as const

function samplePadRange(opts: {
  placement: LandmarkPlacement
  terrain: Parameters<Landmark['build']>[0]['terrain']
  cx: number
  cz: number
  w: number
  d: number
}): { minY: number; maxY: number } {
  const { placement, terrain, cx, cz, w, d } = opts
  const hw = w * 0.5
  const hd = d * 0.5
  const samples = [
    [0, 0],
    [-hw, -hd],
    [hw, -hd],
    [-hw, hd],
    [hw, hd],
    [0, -hd],
    [0, hd],
    [-hw, 0],
    [hw, 0],
  ]
  let minY = Infinity
  let maxY = -Infinity
  for (const [dx, dz] of samples) {
    const world = localToWorldXZ(placement, cx + dx, cz + dz)
    const y = terrain.heightAt(world.x, world.z)
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { minY, maxY }
}

export const dormLandmark: Landmark = {
  id: 'dorm',
  card: {
    title: '学生公寓（国际学生宿舍）',
    subtitle: 'D1 · 六层川西坡顶生活组团',
    tier: 'hero',
    intro:
      '位于南侧生活区的六层川西风格学生公寓，米白粉墙配以黛瓦歇山坡顶，东西长立面排布整齐错落的突出阳台、深色金属护栏与空调百叶格栅；首层设石材入口平台、宽檐雨棚及坡地顺接的学生单车棚，营造静谧温馨的居住氛围。',
    highlights: [
      '米白粉墙与黛瓦川西坡顶六层生活立面',
      '整齐突出阳台护栏与空调百叶格栅韵律',
      '入口雨棚石阶与坡地接地单车停放棚',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 1.5
    // 前院坡面在 lz=34 处抬升至 +0.16 m，将首层地坪抬至 baseY + 2.35 (+0.23 m) 保证入口干爽不埋坡
    const plinthTopY = baseY + 2.35
    const mainW = 26.0
    const mainD = 60.0
    const floorCount = 6
    const floorH = 3.0
    const wallH = floorCount * floorH
    const eaveY = plinthTopY + wallH

    const addBoxBetween = (boxOpts: BoxBetweenOptions): void => {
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

    // 主体基座与 1F–6F 暖白粉墙主体（实心下探 minGroundY - 1.5）
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: foundationY,
      topY: baseY + 0.9,
      w: mainW + 0.8,
      d: mainD + 0.8,
      material: DORM_COLORS.plinthDark,
    })
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: baseY + 0.9,
      topY: plinthTopY,
      w: mainW + 0.5,
      d: mainD + 0.5,
      material: DORM_COLORS.plinthStone,
    })
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: plinthTopY,
      topY: eaveY,
      w: mainW,
      d: mainD,
      material: DORM_COLORS.wallWarm,
    })

    // 层间腰线与檐口深色饰带
    for (let f = 1; f <= floorCount; f++) {
      const sy = plinthTopY + f * floorH
      const bandH = f === floorCount ? 0.42 : 0.22
      const bandMat = f === floorCount ? DORM_COLORS.bandSlate : DORM_COLORS.wallTrim
      addBoxBetween({
        lx: 0,
        lz: 0,
        bottomY: sy - bandH * 0.5,
        topY: sy + bandH * 0.5,
        w: mainW + (f === floorCount ? 0.72 : 0.28),
        d: mainD + (f === floorCount ? 0.72 : 0.28),
        material: bandMat,
      })
    }

    // 四角浅石材柱壁边框强化川西公寓秩序感
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        addBoxBetween({
          lx: sx * (mainW * 0.5 - 0.55),
          lz: sz * (mainD * 0.5 - 0.55),
          bottomY: plinthTopY,
          topY: eaveY - 0.06,
          w: 1.45,
          d: 1.45,
          material: DORM_COLORS.wallTrim,
        })
      }
    }

    // 东西 60 m 长立面：2F–6F 整齐突出学生阳台、深色金属护栏与空调百叶格栅
    const balconyZs = [-24.5, -17.5, -10.5, -3.5, 3.5, 10.5, 17.5, 24.5]
    for (const sx of [-1, 1] as const) {
      const wallX = sx * (mainW * 0.5)
      for (const bz of balconyZs) {
        // 首层通风宿舍窗
        addBoxBetween({
          lx: wallX + sx * 0.08,
          lz: bz,
          bottomY: plinthTopY + 0.9,
          topY: plinthTopY + 2.3,
          w: 0.2,
          d: 2.8,
          material: DORM_COLORS.glassDeep,
        })

        for (let f = 1; f < floorCount; f++) {
          const fy = plinthTopY + f * floorH
          // 推拉门窗洞
          addBoxBetween({
            lx: wallX + sx * 0.08,
            lz: bz - 0.45,
            bottomY: fy + 0.15,
            topY: fy + 2.38,
            w: 0.2,
            d: 2.5,
            material: DORM_COLORS.glass,
          })
          // 突出阳台底板
          addBoxBetween({
            lx: wallX + sx * 0.68,
            lz: bz,
            bottomY: fy - 0.06,
            topY: fy + 0.14,
            w: 1.42,
            d: 4.5,
            material: DORM_COLORS.wallTrim,
          })
          // 阳台半实墙矮栏 + 金属顶扶手
          const frontX = wallX + sx * 1.32
          addBoxBetween({
            lx: frontX,
            lz: bz,
            bottomY: fy + 0.14,
            topY: fy + 0.86,
            w: 0.14,
            d: 4.5,
            material: DORM_COLORS.wallWarm,
          })
          addBoxBetween({
            lx: frontX,
            lz: bz,
            bottomY: fy + 0.86,
            topY: fy + 1.08,
            w: 0.18,
            d: 4.54,
            material: DORM_COLORS.balconyRail,
          })
          // 两侧分户隔板
          for (const sz of [-1, 1] as const) {
            addBoxBetween({
              lx: wallX + sx * 0.68,
              lz: bz + sz * 2.2,
              bottomY: fy + 0.14,
              topY: fy + 1.08,
              w: 1.38,
              d: 0.12,
              material: DORM_COLORS.wallTrim,
            })
          }
          // 空调机位百叶格栅箱体
          const acZ = bz + 1.55
          addBoxBetween({
            lx: wallX + sx * 0.34,
            lz: acZ,
            bottomY: fy + 0.22,
            topY: fy + 1.65,
            w: 0.66,
            d: 1.06,
            material: DORM_COLORS.acBody,
          })
          for (const ly of [0.46, 0.82, 1.18, 1.48]) {
            addBoxBetween({
              lx: wallX + sx * 0.68,
              lz: acZ,
              bottomY: fy + ly,
              topY: fy + ly + 0.08,
              w: 0.08,
              d: 0.86,
              material: DORM_COLORS.acLouver,
            })
          }
        }
      }
    }

    // 南北 26 m 山墙立面窗洞韵律（避开正门入口）
    const endXs = [-8.5, -3.0, 3.0, 8.5]
    for (const sz of [-1, 1] as const) {
      const wz = sz * (mainD * 0.5)
      for (let f = 0; f < floorCount; f++) {
        if (sz === 1 && f <= 1) continue
        const fy = plinthTopY + f * floorH
        for (const ex of endXs) {
          addBoxBetween({
            lx: ex,
            lz: wz + sz * 0.08,
            bottomY: fy + 0.72,
            topY: fy + 2.32,
            w: 2.35,
            d: 0.22,
            material: DORM_COLORS.glass,
          })
          addBoxBetween({
            lx: ex,
            lz: wz + sz * 0.16,
            bottomY: fy + 0.62,
            topY: fy + 0.72,
            w: 2.6,
            d: 0.24,
            material: DORM_COLORS.bandSlate,
          })
        }
      }
    }

    // 川西黛瓦大坡顶（正脊沿 60 m 长轴自动延伸）
    addChuanxiRoof(ctx, {
      x: 0,
      z: 0,
      baseY: eaveY,
      width: mainW + 0.8,
      depth: mainD + 0.8,
      height: 3.7,
      eave: 1.4,
      upturn: 0.56,
      disposables,
    })

    // 主入口门厅、石材延伸平台与宽檐雨棚（lz ∈ [30.0, 34.6]）
    addBoxBetween({
      lx: 0,
      lz: 32.3,
      bottomY: foundationY,
      topY: plinthTopY,
      w: 13.6,
      d: 4.6,
      material: DORM_COLORS.plinthStone,
    })
    addBoxBetween({
      lx: 0,
      lz: 32.3,
      bottomY: foundationY,
      topY: baseY + 0.9,
      w: 14.0,
      d: 5.0,
      material: DORM_COLORS.plinthDark,
    })
    // 门厅玻璃大门框
    addBoxBetween({
      lx: 0,
      lz: 30.12,
      bottomY: plinthTopY,
      topY: plinthTopY + 3.55,
      w: 8.4,
      d: 0.34,
      material: DORM_COLORS.balconyRail,
    })
    addBoxBetween({
      lx: 0,
      lz: 30.22,
      bottomY: plinthTopY + 0.1,
      topY: plinthTopY + 3.25,
      w: 7.4,
      d: 0.2,
      material: DORM_COLORS.glassDeep,
    })
    // 入口雨棚（柱垫底严格对齐 plinthTopY）
    addEntranceCanopy(ctx, {
      x: 0,
      z: 32.3,
      y: plinthTopY + 3.69,
      width: 11.4,
      depth: 4.2,
      thickness: 0.32,
      roofColor: DORM_COLORS.canopyRoof,
      trimColor: DORM_COLORS.balconyRail,
      columnColor: DORM_COLORS.steel,
      withColumns: true,
      columnHeight: 3.45,
    })

    // “学生公寓”牌匾（背板紧贴主墙面 z = 30.0，位于入口雨棚顶面之上）
    addSignBoard(ctx, {
      x: 0,
      y: plinthTopY + 4.92,
      z: 30.11,
      width: 7.2,
      height: 1.28,
      depth: 0.24,
      text: '学生公寓',
      subtext: 'STUDENT RESIDENCE · D1',
      bgColor: '#243647',
      fgColor: '#f5f0e6',
      accentColor: '#c9a66b',
      frameColor: DORM_COLORS.balconyRail,
      disposables,
    })

    // 入口花岗岩踏步（沿外缘三点采样最低地形并下探 foundationY）
    const stepOuterZ = 38.0
    const stepGround = samplePadRange({
      placement,
      terrain,
      cx: 0,
      cz: stepOuterZ - 0.1,
      w: 10.6,
      d: 0.6,
    })
    const stepBaseY = Math.min(plinthTopY - 0.4, stepGround.minY - 0.08)
    addStoneSteps(ctx, {
      x: 0,
      z: 36.3,
      baseY: stepBaseY,
      width: 10.6,
      rise: plinthTopY - stepBaseY,
      run: 3.4,
      steps: 6,
      foundationDepth: Math.max(1.2, stepBaseY - foundationY),
      color: DORM_COLORS.plinthStone,
      cheekWallColor: DORM_COLORS.plinthDark,
    })

    // 入口两侧坡地长椅与庭院灯（各自采样四角与局部高程，实心石座零悬空）
    for (const sx of [-1, 1] as const) {
      const benchX = sx * 9.6
      const benchZ = 35.6
      const benchLen = 2.4
      const padW = benchLen + 0.36
      const padD = 0.96
      const benchGround = samplePadRange({
        placement,
        terrain,
        cx: benchX,
        cz: benchZ,
        w: padW,
        d: padD,
      })
      const benchPadTopY = benchGround.maxY + 0.04
      addBoxBetween({
        lx: benchX,
        lz: benchZ,
        bottomY: benchGround.minY - 0.5,
        topY: benchPadTopY,
        w: padW,
        d: padD,
        material: DORM_COLORS.plinthStone,
      })
      addBench(ctx, { x: benchX, z: benchZ, baseY: benchPadTopY, length: benchLen })

      const lx = sx * 7.2
      const lz = 38.6
      const lw = localToWorldXZ(placement, lx, lz)
      addLampPost(ctx, {
        x: lx,
        z: lz,
        baseY: terrain.heightAt(lw.x, lw.z),
        height: 3.8,
        style: 'chuanxi',
      })
    }

    // 侧翼学生单车停放棚（-X 坡地侧：四角采样实心石台垫块 + 钢架弧斜棚顶 + 停车架）
    const shedRange = samplePadRange({
      placement,
      terrain,
      cx: BIKE_SHED_POS.lx,
      cz: BIKE_SHED_POS.lz,
      w: BIKE_SHED_POS.w,
      d: BIKE_SHED_POS.d,
    })
    const shedPadTopY = shedRange.maxY + 0.08
    addBoxBetween({
      lx: BIKE_SHED_POS.lx,
      lz: BIKE_SHED_POS.lz,
      bottomY: shedRange.minY - 0.5,
      topY: shedPadTopY,
      w: BIKE_SHED_POS.w,
      d: BIKE_SHED_POS.d,
      material: DORM_COLORS.plinthStone,
    })
    const shedH = 2.65
    for (const sz of [-7.2, -3.6, 0, 3.6, 7.2]) {
      for (const sx of [-1, 1] as const) {
        const px = BIKE_SHED_POS.lx + sx * (BIKE_SHED_POS.w * 0.5 - 0.35)
        const pz = BIKE_SHED_POS.lz + sz
        addBoxBetween({
          lx: px,
          lz: pz,
          bottomY: shedPadTopY,
          topY: shedPadTopY + shedH,
          w: 0.14,
          d: 0.14,
          material: DORM_COLORS.steel,
        })
      }
      // 横向棚架梁
      addBoxBetween({
        lx: BIKE_SHED_POS.lx,
        lz: BIKE_SHED_POS.lz + sz,
        bottomY: shedPadTopY + shedH - 0.12,
        topY: shedPadTopY + shedH + 0.06,
        w: BIKE_SHED_POS.w + 0.16,
        d: 0.14,
        material: DORM_COLORS.steel,
      })
    }
    // 坡顶棚盖与脊条
    addBoxBetween({
      lx: BIKE_SHED_POS.lx,
      lz: BIKE_SHED_POS.lz,
      bottomY: shedPadTopY + shedH + 0.06,
      topY: shedPadTopY + shedH + 0.24,
      w: BIKE_SHED_POS.w + 0.52,
      d: BIKE_SHED_POS.d + 0.6,
      material: DORM_COLORS.shedRoof,
    })
    addBoxBetween({
      lx: BIKE_SHED_POS.lx,
      lz: BIKE_SHED_POS.lz,
      bottomY: shedPadTopY + shedH + 0.24,
      topY: shedPadTopY + shedH + 0.42,
      w: 0.32,
      d: BIKE_SHED_POS.d + 0.64,
      material: CHUANXI_COLORS.ridge,
    })
    // 简易单车卡槽横杆与两端接地竖向钢支腿
    for (let z = -6.0; z <= 6.0; z += 1.5) {
      const rackZ = BIKE_SHED_POS.lz + z
      addBoxBetween({
        lx: BIKE_SHED_POS.lx,
        lz: rackZ,
        bottomY: shedPadTopY + 0.48,
        topY: shedPadTopY + 0.56,
        w: 2.2,
        d: 0.08,
        material: DORM_COLORS.steel,
      })
      for (const sx of [-1, 1] as const) {
        addBoxBetween({
          lx: BIKE_SHED_POS.lx + sx * 1.06,
          lz: rackZ,
          bottomY: shedPadTopY,
          topY: shedPadTopY + 0.52,
          w: 0.08,
          d: 0.08,
          material: DORM_COLORS.steel,
        })
      }
    }
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    const shedWorld = localToWorldXZ(placement, BIKE_SHED_POS.lx, BIKE_SHED_POS.lz)
    return [
      {
        kind: 'obb',
        id: 'dorm-main-body',
        x: placement.center.x,
        z: placement.center.z,
        halfW: 13.8,
        halfD: 30.6,
        yaw: placement.yaw,
        minY: placement.minGroundY - 1.5,
        maxY: placement.baseY + 25.0,
      },
      {
        kind: 'obb',
        id: 'dorm-bike-shelter',
        x: shedWorld.x,
        z: shedWorld.z,
        halfW: BIKE_SHED_POS.w * 0.5 + 0.12,
        halfD: BIKE_SHED_POS.d * 0.5 + 0.12,
        yaw: placement.yaw,
        minY: placement.minGroundY - 1.5,
        maxY: placement.baseY + 6.5,
      },
    ]
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, -44, 66)
    const sideCam = localToWorldXZ(placement, -56, -24)
    return [
      {
        id: 'dorm-hero-front',
        label: '公寓正门全景',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(heroCam, placement.center),
        pitch: -0.32,
        radius: 76,
      },
      {
        id: 'dorm-balcony-side',
        label: '阳台立面与单车棚',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(sideCam, placement.center),
        pitch: -0.36,
        radius: 68,
      },
      {
        id: 'dorm-walk-arrival',
        label: '前院入口漫步',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.12,
        radius: 0,
      },
    ]
  },
}
