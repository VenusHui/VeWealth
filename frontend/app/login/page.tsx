'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { apiClient } from '../lib/apiClient'
import { Alert } from 'antd'
import { saveAuth } from '../lib/auth'
import { getApiBaseUrl } from '../lib/api'
import { AppPage } from '../components/ui-shell'
import BrandMark from '../components/BrandMark'

const API_BASE_URL = getApiBaseUrl()

const FEATURES = [
  { index: '01', title: '深度数据工作区', desc: 'K 线、Volume Profile、GMM 拟合与 CYQ 筹码同屏联动。' },
  { index: '02', title: '策略选股与回测', desc: '统一策略参数体系，从全市场扫描到成交归因完整闭环。' },
  { index: '03', title: '条件预警', desc: '价格突破或 GMM 买卖区触发，微信即时通知。' },
]

export default function LoginPage() {
  const router = useRouter()
  const [isRegisterMode, setIsRegisterMode] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [masterKey, setMasterKey] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleRegister = async () => {
    if (!username.trim() || !password.trim() || !masterKey.trim()) {
      setError('请填写所有字段')
      return
    }
    if (password.length < 6) {
      setError('密码至少需要 6 个字符')
      return
    }
    if (password.length > 100) {
      setError('密码最多 72 个字符')
      return
    }

    try {
      setLoading(true)
      setError('')
      const response = await apiClient.post(`${API_BASE_URL}/api/auth/register`, {
        username: username.trim(),
        password,
        master_key: masterKey.trim(),
      })
      if (response.data.success) {
        saveAuth(response.data.access_token, {
          id: response.data.user_id,
          username: response.data.username,
          is_active: true,
          alert_threshold: 0.7,
        })
        router.push('/')
      }
    } catch (err: any) {
      setError(err.response?.data?.detail || '注册失败，请检查信息是否正确')
    } finally {
      setLoading(false)
    }
  }

  const handleLogin = async () => {
    if (!username.trim() || !password.trim()) {
      setError('请填写用户名和密码')
      return
    }
    try {
      setLoading(true)
      setError('')
      const response = await apiClient.post(`${API_BASE_URL}/api/auth/login`, {
        username: username.trim(),
        password,
      })
      saveAuth(response.data.access_token, {
        id: response.data.user_id,
        username: response.data.username,
        is_active: true,
        alert_threshold: 0.7,
      })
      router.push('/')
    } catch (err: any) {
      setError(err.response?.data?.detail || '登录失败，请检查用户名和密码')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AppPage>
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-6 py-3 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)] lg:items-stretch lg:gap-8">
        {/* Brand panel */}
        <aside className="ve-panel ve-grid-bg relative hidden min-h-[500px] flex-col justify-between overflow-hidden p-8 lg:flex">
          <div
            className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full blur-3xl"
            style={{ background: 'var(--brand-glow)' }}
            aria-hidden="true"
          />
          <div className="relative space-y-6">
            <div className="flex items-center gap-3">
              <BrandMark size={40} />
              <div>
                <div className="text-base font-semibold tracking-[-0.01em] text-[var(--text-strong)]">VeWealth</div>
                <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--text-dim)]">A-Share Terminal</div>
              </div>
            </div>
            <div className="space-y-2.5">
              <h1 className="text-2xl font-semibold leading-tight tracking-[-0.03em] text-[var(--text-strong)]">
                专业 A 股研究工作台
              </h1>
              <p className="max-w-md text-sm leading-6 text-[var(--text-muted)]">
                把行情、筹码结构、策略信号与风险预警收拢到同一个界面，减少在多个工具之间来回切换。
              </p>
            </div>
          </div>

          <div className="relative space-y-3">
            {FEATURES.map((item) => (
              <div key={item.index} className="flex gap-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--panel)] p-3">
                <span className="font-mono text-[11px] font-semibold text-[var(--brand-strong)]">{item.index}</span>
                <div>
                  <div className="text-sm font-medium text-[var(--text-strong)]">{item.title}</div>
                  <div className="mt-0.5 text-xs leading-5 text-[var(--text-muted)]">{item.desc}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="relative flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-dim)]">
            <span className="ve-live-dot" aria-hidden="true" />
            Real-time · GMM · Backtest
          </div>
        </aside>

        {/* Auth form */}
        <section className="mx-auto flex w-full max-w-md flex-col justify-center">
          <div className="mb-5 flex flex-col items-center gap-2.5 lg:hidden">
            <BrandMark size={44} />
            <div className="text-center">
              <div className="text-base font-semibold tracking-[-0.01em] text-[var(--text-strong)]">VeWealth</div>
              <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--text-dim)]">A-Share Terminal</div>
            </div>
          </div>

          <div className="ve-panel p-5 sm:p-6">
            <div className="mb-5 flex rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-1">
              <button
                type="button"
                onClick={() => {
                  setIsRegisterMode(false)
                  setMasterKey('')
                  setError('')
                }}
                className="ve-tab-button flex-1 justify-center py-1.5"
                data-active={!isRegisterMode}
              >
                登录
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsRegisterMode(true)
                  setError('')
                }}
                className="ve-tab-button flex-1 justify-center py-1.5"
                data-active={isRegisterMode}
              >
                注册
              </button>
            </div>

            <div className="mb-4 space-y-1">
              <h2 className="text-xl font-semibold tracking-tight text-[var(--text-strong)]">
                {isRegisterMode ? '创建账号' : '欢迎回来'}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {isRegisterMode ? '使用管理员提供的主密钥完成私有部署注册。' : '登录后同步自选股、预警规则与回测记录。'}
              </p>
            </div>

            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                void (isRegisterMode ? handleRegister() : handleLogin())
              }}
            >
              <div>
                <label htmlFor="username" className="ve-field-label">用户名</label>
                <input
                  id="username"
                  className="ve-input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="输入用户名（3-50 个字符）"
                  minLength={3}
                  maxLength={50}
                  disabled={loading}
                  autoComplete="username"
                />
              </div>

              <div>
                <label htmlFor="password" className="ve-field-label">密码</label>
                <input
                  id="password"
                  type="password"
                  className="ve-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isRegisterMode ? '设置密码（至少 6 个字符）' : '输入密码'}
                  minLength={6}
                  maxLength={72}
                  disabled={loading}
                  autoComplete={isRegisterMode ? 'new-password' : 'current-password'}
                />
              </div>

              {isRegisterMode ? (
                <div>
                  <label htmlFor="masterKey" className="ve-field-label">主密钥</label>
                  <input
                    id="masterKey"
                    type="password"
                    className="ve-input"
                    value={masterKey}
                    onChange={(e) => setMasterKey(e.target.value)}
                    placeholder="输入管理员提供的主密钥"
                    disabled={loading}
                    aria-describedby="master-key-help"
                    autoComplete="off"
                  />
                  <p id="master-key-help" className="mt-1.5 text-[11px] leading-5 text-[var(--text-dim)]">
                    需要主密钥才能注册账号；如果是私有部署，请仅在可信环境中分发。
                  </p>
                </div>
              ) : null}

              {error ? <Alert type="error" showIcon message={error} /> : null}

              <button
                type="submit"
                className="ve-button-primary w-full"
                disabled={
                  loading ||
                  !username.trim() ||
                  !password.trim() ||
                  (isRegisterMode && !masterKey.trim())
                }
              >
                {loading ? '处理中…' : isRegisterMode ? '注册并进入' : '登录'}
              </button>
            </form>

            <div className="mt-4 border-t border-[var(--border-subtle)] pt-3 text-center text-[11px] text-[var(--text-dim)]">
              私有部署环境 · 主密钥仅用于账号注册
            </div>
          </div>
        </section>
      </div>
    </AppPage>
  )
}
