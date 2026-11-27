import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { checkUrl, getUrlData } from './lib/util';
import { getOrCreateWebsiteId, recordVisit } from './lib/dbutil';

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

    const wantPv = body.pv === true
    const wantUv = body.uv === true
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
      withCounts: wantPv || wantUv,
      keepRawLog: c.env.KEEP_VISIT_LOG !== 'false',
    })

    const data: { pv?: number, uv?: number } = {}
    if (wantPv) data.pv = counts?.pv ?? 0
    if (wantUv) data.uv = counts?.uv ?? 0
    return c.json({ ret: 'OK', data })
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
