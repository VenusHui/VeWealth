/**
 * 前端指标 / Study 注册表。
 * 默认定义与后端 app/services/study_specs.py 同构；运行时优先拉取后端注册表，
 * 接口不可用时回退本地默认值，保证图表与后端预警/回测参数语义一致。
 */
import { apiGet } from '../../lib/apiClient'

export type StudyId = 'ma' | 'vwap' | 'volume_profile' | 'gmm' | 'cyq'

export interface StudyParamSpec {
  key: string
  label: string
  type: string
  default: unknown
  min?: number
  max?: number
  step?: number
}

export interface StudySpec {
  id: StudyId
  label: string
  description: string
  pane: 'main' | 'sub'
  params: StudyParamSpec[]
}

export const GMM_DEFAULT_THRESHOLD = 0.7
export const GMM_DEFAULT_MAX_COMPONENTS = 5
export const MA_DEFAULT_PERIODS = [5, 10, 20]
export const VOLUME_PROFILE_DEFAULT_BINS = 80

export const DEFAULT_STUDY_SPECS: StudySpec[] = [
  {
    id: 'ma',
    label: 'MA 移动平均线',
    description: '在主图叠加短期/中期/长期简单移动平均线。',
    pane: 'main',
    params: [
      {
        key: 'periods',
        label: '均线周期',
        type: 'number-list',
        default: MA_DEFAULT_PERIODS,
        min: 1,
        max: 250,
        step: 1,
      },
    ],
  },
  {
    id: 'vwap',
    label: 'VWAP',
    description: '成交量加权平均价，按典型价格累计计算。',
    pane: 'main',
    params: [],
  },
  {
    id: 'volume_profile',
    label: 'Volume Profile',
    description: '按可见区间 K 线聚合的量价分布，含 POC / Value Area / HVN / LVN。',
    pane: 'main',
    params: [
      {
        key: 'bins',
        label: '价格分箱数',
        type: 'number',
        default: VOLUME_PROFILE_DEFAULT_BINS,
        min: 20,
        max: 300,
        step: 10,
      },
    ],
  },
  {
    id: 'gmm',
    label: 'GMM 多峰拟合',
    description: '对 Volume Profile 做高斯混合拟合，识别筹码密集区并生成买卖区间。',
    pane: 'main',
    params: [
      {
        key: 'threshold',
        label: '密度阈值',
        type: 'number',
        default: GMM_DEFAULT_THRESHOLD,
        min: 0.5,
        max: 0.95,
        step: 0.05,
      },
      {
        key: 'max_components',
        label: '最大分量数',
        type: 'number',
        default: GMM_DEFAULT_MAX_COMPONENTS,
        min: 1,
        max: 8,
        step: 1,
      },
    ],
  },
  {
    id: 'cyq',
    label: 'CYQ 筹码分布',
    description: '在独立副窗格展示获利比例、平均成本与 70%/90% 成本区间。',
    pane: 'sub',
    params: [],
  },
]

interface StudySpecsApiResponse {
  success: boolean
  gmm_threshold_default?: number
  studies?: StudySpec[]
}

let cachedSpecs: StudySpec[] | null = null

export function getStudySpec(id: StudyId): StudySpec | undefined {
  return (cachedSpecs || DEFAULT_STUDY_SPECS).find((spec) => spec.id === id)
}

export function getStudyParamNumber(spec: StudySpec | undefined, key: string, fallback: number): number {
  const param = spec?.params.find((p) => p.key === key)
  const value = Number(param?.default)
  return Number.isFinite(value) ? value : fallback
}

export function resetStudySpecsCache(): void {
  cachedSpecs = null
}

export async function loadStudySpecs(): Promise<StudySpec[]> {
  if (cachedSpecs) return cachedSpecs
  try {
    const data = await apiGet<StudySpecsApiResponse>('/stock/studies')
    if (data.success && Array.isArray(data.studies) && data.studies.length > 0) {
      cachedSpecs = data.studies
      return cachedSpecs
    }
  } catch {
    /* fallback to local defaults */
  }
  cachedSpecs = DEFAULT_STUDY_SPECS
  return cachedSpecs
}
