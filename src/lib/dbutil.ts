export type VisitCounts = {
  pv: number;
  uv: number;
};

export type VisitInput = {
  websiteId: number;
  urlPath: string;
  referrerDomain: string;
  referrerPath: string;
  visitorIp: string;
  keepRawLog: boolean;
  dedupWindowMs: number;
};

type PageState = {
  pv: number | string;
  uv: number | string;
  last_seen: string | null;
};

// Worker isolate 内的站点 id 缓存，命中时省掉一次 D1 查询
const siteIdCache = new Map<string, number>();
const SITE_CACHE_MAX = 2000;

function rememberSite(domain: string, id: number): void {
  if (!siteIdCache.has(domain) && siteIdCache.size >= SITE_CACHE_MAX) {
    const oldest = siteIdCache.keys().next().value;
    if (oldest !== undefined) siteIdCache.delete(oldest);
  }
  siteIdCache.set(domain, id);
}

/**
 * 站点 id 走唯一索引查询，只在首次访问时写入。
 * 新站点用 INSERT ... ON CONFLICT DO NOTHING + last_row_id，不需要额外的 SELECT last_insert_rowid()。
 */
export async function getOrCreateWebsiteId(db: D1Database, domain: string): Promise<number> {
  const cached = siteIdCache.get(domain);
  if (cached != null) {
    return cached;
  }

  const findSite = () =>
    db.prepare('select id from t_website where domain = ? limit 1').bind(domain).first('id');

  const existing = await findSite();
  if (existing != null) {
    const id = Number(existing);
    rememberSite(domain, id);
    return id;
  }

  const inserted = await db
    .prepare('insert into t_website (name, domain) values (?, ?) on conflict(domain) do nothing')
    .bind(domain.replace(/\./g, '_'), domain)
    .run();
  if (inserted.meta?.changes) {
    const id = Number(inserted.meta.last_row_id);
    rememberSite(domain, id);
    return id;
  }

  // 并发首次访问时，另一个请求可能已经插入了同一域名
  const raced = await findSite();
  if (raced != null) {
    const id = Number(raced);
    rememberSite(domain, id);
    return id;
  }
  throw new Error('Unable to resolve website id');
}

function isWithinWindow(lastSeen: string | null, windowMs: number): boolean {
  if (!lastSeen || windowMs <= 0) return false;
  // D1 的 CURRENT_TIMESTAMP 是 UTC，格式 "YYYY-MM-DD HH:MM:SS"
  const ts = Date.parse(lastSeen.replace(' ', 'T') + 'Z');
  return Number.isFinite(ts) && Date.now() - ts < windowMs;
}

/**
 * 一次查询同时拿到当前计数和该访客最近一次访问时间：
 * - 去重窗口内的重复请求（前端定时刷新、visibilitychange、pagehide）只读返回，不写库；
 * - 新访问才写去重表和计数表，计数在内存里加好后直接返回，省掉最后那次 SELECT。
 */
export async function recordVisit(db: D1Database, input: VisitInput): Promise<VisitCounts> {
  const state = await db
    .prepare(
      `select s.pv, s.uv, v.create_at as last_seen
       from t_page_stat s
       left join t_page_visitor v
         on v.website_id = s.website_id
        and v.url_path = s.url_path
        and v.visitor_ip = ?
       where s.website_id = ? and s.url_path = ?
       limit 1`
    )
    .bind(input.visitorIp, input.websiteId, input.urlPath)
    .first<PageState>();

  const pv = Number(state?.pv ?? 0);
  const uv = Number(state?.uv ?? 0);

  if (isWithinWindow(state?.last_seen ?? null, input.dedupWindowMs)) {
    return { pv, uv };
  }

  const isNewVisitor = !!input.visitorIp && !state?.last_seen;
  if (input.visitorIp) {
    await db
      .prepare(
        `insert into t_page_visitor (website_id, url_path, visitor_ip, create_at)
         values (?, ?, ?, current_timestamp)
         on conflict(website_id, url_path, visitor_ip)
         do update set create_at = current_timestamp`
      )
      .bind(input.websiteId, input.urlPath, input.visitorIp)
      .run();
  }

  const statements: D1PreparedStatement[] = [];
  if (input.keepRawLog) {
    statements.push(
      db
        .prepare(
          'insert into t_web_visitor (website_id, url_path, referrer_domain, referrer_path, visitor_ip) values (?, ?, ?, ?, ?)'
        )
        .bind(
          input.websiteId,
          input.urlPath,
          input.referrerDomain,
          input.referrerPath,
          input.visitorIp
        )
    );
  }
  statements.push(
    db
      .prepare(
        `insert into t_page_stat (website_id, url_path, pv, uv) values (?, ?, 1, ?)
         on conflict(website_id, url_path) do update set
           pv = pv + 1,
           uv = uv + excluded.uv,
           update_at = current_timestamp`
      )
      .bind(input.websiteId, input.urlPath, isNewVisitor ? 1 : 0)
  );
  await db.batch(statements);

  return { pv: pv + 1, uv: uv + (isNewVisitor ? 1 : 0) };
}
