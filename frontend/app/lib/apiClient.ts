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

export function getApiErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const axiosErr = err as AxiosError<{ detail?: string }>
    if (axiosErr.code === 'ECONNABORTED') return `${fallback}（请求超时）`
    return axiosErr.response?.data?.detail || fallback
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
