'use client'

import { InputNumber, Segmented, Tooltip } from 'antd'
import { PERIOD_KEYS, PERIOD_LABELS, type PeriodKey } from '../chart/periods'

export interface DepthToolbarProps {
  period: PeriodKey
  onPeriodChange: (period: PeriodKey) => void
  adjust: string
  onAdjustChange: (adjust: string) => void
  showMA: boolean
  onShowMAToggle: () => void
  showVWAP: boolean
  onShowVWAPToggle: () => void
  showVolumeProfile?: boolean
  onShowVolumeProfileToggle?: () => void
  showGMM: boolean
  onShowGMMToggle: () => void
  gmmThreshold?: number
  onGmmThresholdChange?: (value: number) => void
  showCYQ: boolean
  onShowCYQToggle: () => void
}

function ToggleButton({
  active,
  label,
  hint,
  onClick,
}: {
  active: boolean
  label: string
  hint: string
  onClick: () => void
}) {
  return (
    <Tooltip title={hint}>
      <button
        type="button"
        onClick={onClick}
        className="ve-tab-button px-2 py-1 font-mono text-[11px]"
        data-active={active}
        aria-pressed={active}
      >
        {label}
      </button>
    </Tooltip>
  )
}

export default function DepthToolbar({
  period,
  onPeriodChange,
  adjust,
  onAdjustChange,
  showMA,
  onShowMAToggle,
  showVWAP,
  onShowVWAPToggle,
  showVolumeProfile,
  onShowVolumeProfileToggle,
  showGMM,
  onShowGMMToggle,
  gmmThreshold = 0.7,
  onGmmThresholdChange,
  showCYQ,
  onShowCYQToggle,
}: DepthToolbarProps) {
  const showVP = showVolumeProfile !== false
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
      <div className="flex min-w-0 max-w-full items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <Segmented
          size="small"
          value={period}
          onChange={(val) => onPeriodChange(val as PeriodKey)}
          options={PERIOD_KEYS.map((key) => ({ label: PERIOD_LABELS[key], value: key }))}
        />
        <Segmented
          size="small"
          value={adjust}
          onChange={(val) => onAdjustChange(String(val))}
          options={[
            { label: '前复权', value: 'qfq' },
            { label: '后复权', value: 'hfq' },
            { label: '不复权', value: '' },
          ]}
        />
      </div>
      <span className="hidden h-4 w-px bg-[var(--border-subtle)] sm:inline-block" aria-hidden="true" />
      <div className="flex flex-wrap items-center gap-0.5">
        <ToggleButton active={showMA} label="MA" hint="移动平均线（M）" onClick={onShowMAToggle} />
        <ToggleButton active={showVWAP} label="VWAP" hint="成交量加权均价（V）" onClick={onShowVWAPToggle} />
        {onShowVolumeProfileToggle ? (
          <ToggleButton
            active={showVP}
            label="VP"
            hint="Volume Profile 成交量分布（P）"
            onClick={onShowVolumeProfileToggle}
          />
        ) : null}
        <ToggleButton active={showGMM} label="GMM" hint="GMM 筹码密集区与买卖区（G）" onClick={onShowGMMToggle} />
        <ToggleButton active={showCYQ} label="CYQ" hint="筹码分布副窗格（C）" onClick={onShowCYQToggle} />
      </div>
      {showGMM && onGmmThresholdChange ? (
        <label className="ml-auto flex items-center gap-1.5 text-[11px] text-[var(--text-dim)]">
          密度阈值
          <InputNumber
            size="small"
            min={0.5}
            max={0.95}
            step={0.05}
            precision={2}
            value={gmmThreshold}
            onChange={(value) => {
              if (value != null) onGmmThresholdChange(Number(value))
            }}
            style={{ width: 72 }}
          />
        </label>
      ) : null}
    </div>
  )
}
