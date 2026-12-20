/**
 * 统一 API 客户端：运行时解析后端地址 + 自动注入 JWT + 统一错误信息提取。
 */
import axios, { AxiosError, AxiosRequestConfig } from 'axios'
import { getApiBaseUrl } from './api'
import { getToken } from './auth'

export const apiClient = axios.create({ timeout: 15000 })

apiClient.interceptors.request.use((config) => {
  config.baseURL = `${getApiBaseUrl()}/api`
  const token = getToken()
  if (token) {
    config.headers = config.headers || {}
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

function formatValidationDetail(detail: unknown): string | null {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const parts = detail
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object') {
          const msg = (item as { msg?: unknown }).msg
          const loc = (item as { loc?: unknown }).loc
          const field = Array.isArray(loc)
            ? loc.filter((part) => typeof part === 'string' || typeof part === 'number').join('.')
            : ''
          if (typeof msg === 'string') return field ? `${field}: ${msg}` : msg
        }
        return null
      })
      .filter((part): part is string => Boolean(part))
    if (parts.length > 0) return parts.join('; ')
  }
  if (detail && typeof detail === 'object') {
    const msg = (detail as { msg?: unknown }).msg
    if (typeof msg === 'string') return msg
  }
  return null
}

export function getApiErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const axiosErr = err as AxiosError<{ detail?: unknown }>
    if (axiosErr.code === 'ECONNABORTED') return `${fallback}（请求超时）`
    return formatValidationDetail(axiosErr.response?.data?.detail) || fallback
  }
  return fallback
}

export function apiGet<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  return apiClient.get<T>(url, config).then((res) => res.data)
}

export function apiPost<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
  return apiClient.post<T>(url, data, config).then((res) => res.data)
}

export function apiPut<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
  return apiClient.put<T>(url, data, config).then((res) => res.data)
}

export function apiDelete<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  return apiClient.delete<T>(url, config).then((res) => res.data)
}
