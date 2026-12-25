import type { Metadata, Viewport } from 'next'
import 'antd/dist/reset.css'
import './globals.css'
import Navbar from './components/Navbar'
import AntdThemeProvider from './components/AntdThemeProvider'
import { THEME_STORAGE_KEY } from './lib/theme'

export const metadata: Metadata = {
  title: 'VeWealth - A股股票分析平台',
  description: '实时A股股票数据查询、分析与监控平台，支持价格预警和微信通知',
  icons: {
    icon: '/favicon.svg',
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f3f5f8' },
    { media: '(prefers-color-scheme: dark)', color: '#070b12' },
  ],
}

const THEME_BOOTSTRAP_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(t!=='dark'&&t!=='light'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t}catch(e){}})();`

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
      </head>
      <body>
        <a href="#main-content" className="skip-link">跳到主要内容</a>
        <AntdThemeProvider>
          <Navbar />
          <main id="main-content">{children}</main>
        </AntdThemeProvider>
      </body>
    </html>
  )
}
