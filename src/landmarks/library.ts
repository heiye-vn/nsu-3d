import {
  addBench,
  addCurtainWallBlock,
  addEntranceCanopy,
  addLampPost,
  addSignBoard,
} from '../builders/architectural.ts'
import { addStoneSteps } from '../builders/chuanxi.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const LIBRARY_COLORS = {
  plinthDark: 0x5d646b,
  plinthStone: 0xcbc5ba,
  wallStone: 0xe3dfd6,
  wingStone: 0xd9d3c8,
  glass: 0x3b607c,
  glassDeep: 0x2d4e66,
  skylightGlass: 0x71a0bd,
  skylightTop: 0x83b4d0,
  mullion: 0x8d9aa6,
  trimDark: 0x364049,
  canopyRoof: 0x495a68,
  soffitWood: 0x8e6b48,
  lobbyGlow: 0xd5b07c,
  soil: 0x4e4237,
  hedgeDark: 0x3b6441,
  hedgeLight: 0x4f7b4c,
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

export const libraryLandmark: Landmark = {
  id: 'library',
  card: {
    title: '华天图书馆',
    subtitle: 'A11 · 现代通透学术馆舍',
    tier: 'hero',
    intro:
      '坐落于校园中轴西侧的五层现代学术地标，大面积通透蓝灰玻璃幕墙搭配浅灰白石材竖向肋柱，南侧设宽阔花岗岩踏步与双层挑檐柱廊，屋顶玻璃采光中庭将青城山天光引入阅览空间。',
    highlights: [
      '通透蓝灰玻璃幕墙与竖向石材肋柱韵律',
      '宽阔花岗岩台阶与双层挑檐柱廊',
      '屋顶中央玻璃采光天窗与女儿墙轮廓',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 1.8
    const plinthTopY = baseY + 1.15
    const mainZ = -0.5
    const mainW = 55.6
    const mainD = 47.6
    const mainH = 17.6
    const roofY = plinthTopY + mainH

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

    // 阶梯式石材基座（深探 foundationY，消除坡地悬空）
    addBoxBetween({ lx: 0, lz: mainZ, bottomY: foundationY, topY: baseY + 0.36, w: 61.2, d: 54.4, material: LIBRARY_COLORS.plinthDark })
    addBoxBetween({ lx: 0, lz: mainZ, bottomY: baseY + 0.36, topY: plinthTopY, w: 60.6, d: 53.6, material: LIBRARY_COLORS.plinthStone })

    // 主楼 5 层通透蓝灰玻璃幕墙体块
    addCurtainWallBlock(ctx, {
      x: 0,
      z: mainZ,
      baseY: plinthTopY,
      width: mainW,
      depth: mainD,
      height: mainH,
      floors: 5,
      bayWidth: 4.0,
      glassColor: LIBRARY_COLORS.glass,
      spandrelColor: LIBRARY_COLORS.wallStone,
      mullionColor: LIBRARY_COLORS.mullion,
      parapetHeight: 0.78,
    })

    // 东西两侧实墙阅览翼（石材立面框 + 竖向窄窗槽）
    for (const sx of [-1, 1] as const) {
      const wx = sx * 25.4
      addBoxBetween({ lx: wx, lz: mainZ, bottomY: plinthTopY, topY: roofY + 0.65, w: 7.6, d: 49.4, material: LIBRARY_COLORS.wingStone })
      for (const lz of [-18, -9, 0, 9, 18]) {
        addBoxBetween({
          lx: wx + sx * 3.84,
          lz: mainZ + lz,
          bottomY: plinthTopY + 1.8,
          topY: roofY - 1.2,
          w: 0.18,
          d: 1.8,
          material: LIBRARY_COLORS.glassDeep,
        })
      }
      for (const sz of [-1, 1] as const) {
        addBoxBetween({
          lx: wx,
          lz: mainZ + sz * 24.74,
          bottomY: plinthTopY + 1.8,
          topY: roofY - 1.2,
          w: 2.2,
          d: 0.18,
          material: LIBRARY_COLORS.glassDeep,
        })
      }
      addBoxBetween({ lx: wx, lz: mainZ, bottomY: roofY + 0.55, topY: roofY + 1.05, w: 8.2, d: 50.2, material: LIBRARY_COLORS.trimDark })
    }

    // 南北立面浅灰白石材竖向肋柱（避开南面正中入口柱廊）
    for (let lx = -20; lx <= 20; lx += 4) {
      addBoxBetween({ lx, lz: mainZ - mainD * 0.5 - 0.36, bottomY: plinthTopY, topY: roofY + 0.1, w: 0.56, d: 1.05, material: LIBRARY_COLORS.wallStone })
      if (Math.abs(lx) >= 12) {
        addBoxBetween({ lx, lz: mainZ + mainD * 0.5 + 0.36, bottomY: plinthTopY, topY: roofY + 0.1, w: 0.56, d: 1.05, material: LIBRARY_COLORS.wallStone })
      }
    }

    // 主屋顶水平挑檐与女儿墙深色压顶
    addBoxBetween({ lx: 0, lz: mainZ, bottomY: roofY - 0.08, topY: roofY + 0.52, w: 60.2, d: 52.0, material: LIBRARY_COLORS.wallStone })
    addBoxBetween({ lx: 0, lz: mainZ, bottomY: roofY + 0.52, topY: roofY + 0.92, w: 60.6, d: 52.4, material: LIBRARY_COLORS.trimDark })

    // 南侧双层柱廊门厅（内凹玻璃大门 + 暖色大厅透光背景）
    const frontWallZ = mainZ + mainD * 0.5
    addBoxBetween({ lx: 0, lz: frontWallZ + 0.08, bottomY: plinthTopY, topY: plinthTopY + 7.8, w: 18.6, d: 0.48, material: LIBRARY_COLORS.trimDark })
    addBoxBetween({ lx: 0, lz: frontWallZ + 0.24, bottomY: plinthTopY + 0.1, topY: plinthTopY + 7.2, w: 17.2, d: 0.22, material: LIBRARY_COLORS.glassDeep })
    addBoxBetween({ lx: 0, lz: frontWallZ + 0.38, bottomY: plinthTopY + 0.45, topY: plinthTopY + 3.2, w: 13.8, d: 0.12, material: LIBRARY_COLORS.lobbyGlow })
    // 门厅竖梃
    for (const mx of [-6.4, -3.2, 0, 3.2, 6.4]) {
      addBoxBetween({ lx: mx, lz: frontWallZ + 0.46, bottomY: plinthTopY, topY: plinthTopY + 7.5, w: 0.24, d: 0.22, material: LIBRARY_COLORS.trimDark })
    }

    // 柱廊平台与 6 根双层通高方柱（前缘略出挑于深色基座，消除正面共面闪烁）
    addBoxBetween({ lx: 0, lz: frontWallZ + 1.72, bottomY: foundationY, topY: plinthTopY, w: 23.6, d: 3.64, material: LIBRARY_COLORS.plinthStone })
    const colZ = frontWallZ + 2.75
    for (const cx of [-9.8, -5.9, -2.0, 2.0, 5.9, 9.8]) {
      addBoxBetween({ lx: cx, lz: colZ, bottomY: plinthTopY, topY: plinthTopY + 0.45, w: 1.06, d: 1.06, material: LIBRARY_COLORS.plinthDark })
      addBoxBetween({ lx: cx, lz: colZ, bottomY: plinthTopY + 0.45, topY: plinthTopY + 8.55, w: 0.82, d: 0.82, material: LIBRARY_COLORS.wallStone })
    }

    // 双层入口大挑檐雨棚与木色吊顶
    addEntranceCanopy(ctx, {
      x: 0,
      z: frontWallZ + 2.6,
      y: plinthTopY + 8.82,
      width: 23.6,
      depth: 5.8,
      thickness: 0.62,
      roofColor: LIBRARY_COLORS.canopyRoof,
      trimColor: LIBRARY_COLORS.trimDark,
      withColumns: false,
    })
    addBoxBetween({ lx: 0, lz: frontWallZ + 2.55, bottomY: plinthTopY + 8.46, topY: plinthTopY + 8.62, w: 22.8, d: 5.1, material: LIBRARY_COLORS.soffitWood })

    // “华天图书馆”牌匾（无校徽，置于雨棚顶面之上并略微出挑，避免被挑檐包边遮挡）
    addSignBoard(ctx, {
      x: 0,
      y: plinthTopY + 10.12,
      z: frontWallZ + 5.56,
      width: 10.4,
      height: 1.82,
      depth: 0.34,
      text: '华天图书馆',
      subtext: 'HUATIAN LIBRARY · A11',
      bgColor: '#1c354f',
      fgColor: '#f5efe2',
      accentColor: '#d4b270',
      frameColor: LIBRARY_COLORS.trimDark,
      disposables,
    })

    // 宽阔花岗岩入口石台阶（底标高依据实际南坡地形下探接地）
    const stepOuterZ = frontWallZ + 8.0
    const stepWorld = localToWorldXZ(placement, 0, stepOuterZ)
    const stepGroundY = Math.min(baseY - 0.1, terrain.heightAt(stepWorld.x, stepWorld.z))
    const stepBaseY = stepGroundY - 0.08
    addStoneSteps(ctx, {
      x: 0,
      z: frontWallZ + 5.7,
      baseY: stepBaseY,
      width: 18.0,
      rise: plinthTopY - stepBaseY,
      run: 4.6,
      steps: 11,
      foundationDepth: Math.max(1.2, stepBaseY - foundationY),
      color: LIBRARY_COLORS.plinthStone,
      cheekWallColor: LIBRARY_COLORS.plinthDark,
    })

    // 屋顶中央玻璃采光中庭天窗
    const skyBaseY = roofY + 0.52
    addBoxBetween({ lx: 0, lz: mainZ, bottomY: skyBaseY, topY: skyBaseY + 0.85, w: 24.4, d: 16.4, material: LIBRARY_COLORS.wallStone })
    addBoxBetween({ lx: 0, lz: mainZ, bottomY: skyBaseY + 0.85, topY: skyBaseY + 2.85, w: 23.4, d: 15.4, material: LIBRARY_COLORS.skylightGlass })
    for (let sx = -10; sx <= 10; sx += 4) {
      addBoxBetween({ lx: sx, lz: mainZ, bottomY: skyBaseY + 0.85, topY: skyBaseY + 2.95, w: 0.28, d: 15.7, material: LIBRARY_COLORS.trimDark })
    }
    for (let sz = -6; sz <= 6; sz += 4) {
      addBoxBetween({ lx: 0, lz: mainZ + sz, bottomY: skyBaseY + 0.85, topY: skyBaseY + 2.95, w: 23.7, d: 0.28, material: LIBRARY_COLORS.trimDark })
    }
    addBoxBetween({ lx: 0, lz: mainZ, bottomY: skyBaseY + 2.85, topY: skyBaseY + 3.22, w: 25.4, d: 17.4, material: LIBRARY_COLORS.trimDark })
    addBoxBetween({ lx: 0, lz: mainZ, bottomY: skyBaseY + 3.22, topY: skyBaseY + 3.72, w: 20.6, d: 12.2, material: LIBRARY_COLORS.skylightTop })

    // 屋顶后侧低矮设备隔屏
    for (const sx of [-1, 1] as const) {
      addBoxBetween({ lx: sx * 14.5, lz: mainZ - 16.5, bottomY: skyBaseY, topY: skyBaseY + 1.85, w: 8.6, d: 4.6, material: LIBRARY_COLORS.wingStone })
      addBoxBetween({ lx: sx * 14.5, lz: mainZ - 16.5, bottomY: skyBaseY + 1.85, topY: skyBaseY + 2.08, w: 8.9, d: 4.9, material: LIBRARY_COLORS.trimDark })
    }

    // 入口两侧花坛、长椅与庭院灯
    for (const sx of [-1, 1] as const) {
      const px = sx * 13.8
      const pz = frontWallZ + 4.9
      const pw = localToWorldXZ(placement, px, pz)
      const pGround = Math.min(baseY, terrain.heightAt(pw.x, pw.z))
      addBoxBetween({ lx: px, lz: pz, bottomY: Math.min(foundationY, pGround - 1.2), topY: pGround + 0.56, w: 6.8, d: 2.5, material: LIBRARY_COLORS.plinthStone })
      addBoxBetween({ lx: px, lz: pz, bottomY: pGround + 0.44, topY: pGround + 0.6, w: 6.3, d: 2.0, material: LIBRARY_COLORS.soil })
      addBoxBetween({ lx: px, lz: pz, bottomY: pGround + 0.6, topY: pGround + 1.02, w: 6.0, d: 1.75, material: LIBRARY_COLORS.hedgeDark })
      addBoxBetween({ lx: px, lz: pz, bottomY: pGround + 1.02, topY: pGround + 1.24, w: 4.8, d: 1.15, material: LIBRARY_COLORS.hedgeLight })

      addBench(ctx, { x: sx * 13.4, z: frontWallZ + 1.65, baseY: plinthTopY, length: 2.6 })

      const lx = sx * 10.2
      const lz = frontWallZ + 7.4
      const lw = localToWorldXZ(placement, lx, lz)
      addLampPost(ctx, {
        x: lx,
        z: lz,
        baseY: terrain.heightAt(lw.x, lw.z),
        height: 3.9,
        style: 'modern',
      })
    }
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    const center = localToWorldXZ(placement, 0, -0.5)
    return [
      {
        kind: 'obb',
        id: 'library-main',
        x: center.x,
        z: center.z,
        halfW: 30.8,
        halfD: 27.2,
        yaw: placement.yaw,
        minY: placement.minGroundY - 1.5,
        maxY: placement.baseY + 24.0,
      },
    ]
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, 30, 72)
    const porticoCam = localToWorldXZ(placement, -28, 56)
    return [
      {
        id: 'library-hero-front',
        label: '华天馆全景',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(heroCam, placement.center),
        pitch: -0.36,
        radius: 78,
      },
      {
        id: 'library-portico-angle',
        label: '柱廊与幕墙立面',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(porticoCam, placement.center),
        pitch: -0.3,
        radius: 62,
      },
      {
        id: 'library-walk-arrival',
        label: '广场仰望图书馆',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.14,
        radius: 0,
      },
    ]
  },
}
