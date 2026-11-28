import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { checkUrl, getUrlData } from './lib/util';
import { getOrCreateWebsiteId, recordVisit } from './lib/dbutil';
import { SCRIPT_BASE64 } from './lib/embedScript';

type Bindings = {
  DB: D1Database
  // 设为 "false" 可停止写原始访问日志，进一步节省写入额度（计数不受影响）
  KEEP_VISIT_LOG?: string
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
    if (!hostname || !urlPath) {
      return c.json({ ret: 'ERROR', data: null, message: 'hostname and url are required' }, 400)
    }

    const referrer = typeof body.referrer === 'string' ? body.referrer : ''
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
    })

    // 无论请求是否带 pv/uv 标志都返回当前计数，兼容自定义脚本的纯刷新请求。
    // 60 秒内的重复请求已在 recordVisit 中短路，不会重复计数或写库。
    return c.json({ ret: 'OK', data: counts })
  } catch (e) {
    console.error(e)
    return c.json({ ret: 'ERROR', data: null, message: 'Error, Internal Server Error' })
  }
})


app.onError((err, c) => {
  console.error(`${err}`);
  return c.text(err.toString());
});

app.notFound(c => c.text('Not found', 404));
export default app
