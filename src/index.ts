import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { checkUrl, getUrlData, isHostAllowed, parseBoundedInt } from './lib/util';
import { getOrCreateWebsiteId, recordVisit } from './lib/dbutil';
import { SCRIPT_BASE64 } from './lib/embedScript';

type Bindings = {
  DB: D1Database
  // 设为 "false" 可停止写原始访问日志，进一步节省写入额度（计数不受影响）
  KEEP_VISIT_LOG?: string
  // 可选域名白名单，逗号分隔；留空表示不限制。支持 example.com / *.example.com / 关键词
  ALLOWED_DOMAINS?: string
  // 同一访客同一页面的去重窗口（秒），默认 60，设为 0 可关闭去重
  DEDUP_WINDOW_SECONDS?: string
}

type VisitBody = {
  hostname?: unknown
  url?: unknown
  referrer?: unknown
  pv?: unknown
  uv?: unknown
}

const app = new Hono<{ Bindings: Bindings }>()

app.get("/", (c) => c.text("Hello World-2023"));

// 由 Worker 直接托管前端脚本，并把默认接口地址改成当前域名。
// 已部署站点只需保持 <script defer src="https://<你的域名>/js/index.min.js"></script>，
// 不需要写 data-base-url，也不需要改动站点文件。
app.get('/js/index.min.js', (c) => {
  const bytes = Uint8Array.from(atob(SCRIPT_BASE64), (ch) => ch.charCodeAt(0))
  const script = new TextDecoder().decode(bytes)
  const origin = new URL(c.req.url).origin
  const patched = script.replace(
    'let i="https://webviso.yestool.org"',
    `let i="${origin}"`
  )
  return new Response(patched, {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  })
})

app.use('/api/*', cors());

app.post('/api/visit', async (c) => {
  try {
    const body = await c.req.json<VisitBody>()
    const hostname = typeof body.hostname === 'string' ? body.hostname : ''
    const urlPath = typeof body.url === 'string' ? body.url : ''
    if (!hostname || !urlPath || hostname.length > 255 || urlPath.length > 2048) {
      return c.json({ ret: 'ERROR', data: null, message: 'invalid hostname or url' }, 400)
    }
    if (!isHostAllowed(hostname, c.env.ALLOWED_DOMAINS)) {
      return c.json({ ret: 'ERROR', data: null, message: 'hostname not allowed' }, 403)
    }

    const referrer = typeof body.referrer === 'string' && body.referrer.length <= 2048
      ? body.referrer
      : ''
    let referrerDomain = ''
    let referrerPath = ''
    if (referrer && checkUrl(referrer)) {
      const referrerData = getUrlData(referrer)
      referrerDomain = referrerData.hostname
      referrerPath = referrerData.pathname
    }

    const visitorIp =
      c.req.header('CF-Connecting-IP') ||
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      ''

    const websiteId = await getOrCreateWebsiteId(c.env.DB, hostname)
    const counts = await recordVisit(c.env.DB, {
      websiteId,
      urlPath,
      referrerDomain,
      referrerPath,
      visitorIp,
      keepRawLog: c.env.KEEP_VISIT_LOG !== 'false',
      dedupWindowMs: parseBoundedInt(c.env.DEDUP_WINDOW_SECONDS, 60, 0, 86400) * 1000,
    })

    // 无论请求是否带 pv/uv 标志都返回当前计数，兼容自定义脚本的纯刷新请求。
    // 60 秒内的重复请求已在 recordVisit 中短路，不会重复计数或写库。
    return c.json({ ret: 'OK', data: counts })
  } catch (e) {
    console.error(e)
    const message = e instanceof Error ? e.message : String(e)
    if (message.includes('exceeded D1') || message.includes('free tier')) {
      return c.json({ ret: 'ERROR', data: null, message: 'D1 quota exceeded' }, 503)
    }
    return c.json({ ret: 'ERROR', data: null, message: 'Error, Internal Server Error' })
  }
})


app.onError((err, c) => {
  console.error(`${err}`);
  return c.text(err.toString());
});

app.notFound(c => c.text('Not found', 404));
export default app
