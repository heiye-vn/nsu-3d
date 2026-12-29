import type { LandmarkId } from '../core/campus-schema.ts'
import { activityCenterLandmark } from './activity-center.ts'
import { canteenLandmark } from './canteen.ts'
import { dormLandmark } from './dorm.ts'
import { gateLandmark } from './gate.ts'
import { gymLandmark } from './gym.ts'
import { lakeCorridorLandmark } from './lake-corridor.ts'
import { libraryLandmark } from './library.ts'
import { plazaLandmark } from './plaza.ts'
import { sovoLandmark } from './sovo.ts'
import { teachingLandmark } from './teaching.ts'
import { trackLandmark } from './track.ts'
import type { Landmark } from './types.ts'

/** 全部 11 处精建与中等精度校园地标总注册表（严格覆盖 LANDMARK_IDS，9 hero + 2 medium）。 */
export const ALL_LANDMARKS: readonly Landmark[] = [
  gateLandmark,
  libraryLandmark,
  sovoLandmark,
  lakeCorridorLandmark,
  dormLandmark,
  teachingLandmark,
  canteenLandmark,
  trackLandmark,
  plazaLandmark,
  gymLandmark,
  activityCenterLandmark,
]

const LANDMARK_BY_ID = new Map<LandmarkId, Landmark>(
  ALL_LANDMARKS.map((landmark) => [landmark.id, landmark]),
)

/** 按地标 ID 检索已注册地标实例。 */
export function getLandmarkById(id: LandmarkId): Landmark | undefined {
  return LANDMARK_BY_ID.get(id)
}
