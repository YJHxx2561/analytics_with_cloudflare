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
  withCounts: boolean;
  keepRawLog: boolean;
};

/**
 * 站点 id 走唯一索引查询，只在首次访问时写入。
 * 新站点用 INSERT ... ON CONFLICT DO NOTHING + last_row_id，不需要额外的 SELECT last_insert_rowid()。
 */
export async function getOrCreateWebsiteId(db: D1Database, domain: string): Promise<number> {
  const findSite = () =>
    db.prepare('select id from t_website where domain = ? limit 1').bind(domain).first('id');

  const existing = await findSite();
  if (existing != null) {
    return Number(existing);
  }

  const inserted = await db
    .prepare('insert into t_website (name, domain) values (?, ?) on conflict(domain) do nothing')
    .bind(domain.replace(/\./g, '_'), domain)
    .run();
  if (inserted.meta?.changes) {
    return Number(inserted.meta.last_row_id);
  }

  // 并发首次访问时，另一个请求可能已经插入了同一域名
  const raced = await findSite();
  if (raced != null) {
    return Number(raced);
  }
  throw new Error('Unable to resolve website id');
}

/**
 * 用「写入时递增计数器」替代每次请求全表 COUNT：
 * - t_page_visitor 去重表判断是否为新访客（INSERT OR IGNORE 的 changes）
 * - t_page_stat 按主键 upsert pv / uv
 * - 需要返回数字时，按主键读取 1 行，而不是扫描全部历史访问记录
 */
export async function recordVisit(db: D1Database, input: VisitInput): Promise<VisitCounts | null> {
  let uvDelta = 0;
  if (input.visitorIp) {
    const dedupe = await db
      .prepare(
        'insert or ignore into t_page_visitor (website_id, url_path, visitor_ip) values (?, ?, ?)'
      )
      .bind(input.websiteId, input.urlPath, input.visitorIp)
      .run();
    uvDelta = dedupe.meta?.changes ? 1 : 0;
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
      .bind(input.websiteId, input.urlPath, uvDelta)
  );

  if (input.withCounts) {
    statements.push(
      db
        .prepare('select pv, uv from t_page_stat where website_id = ? and url_path = ? limit 1')
        .bind(input.websiteId, input.urlPath)
    );
  }

  const results = await db.batch(statements);
  if (!input.withCounts) {
    return null;
  }

  const row = results[results.length - 1]?.results?.[0] as
    | { pv: number; uv: number }
    | undefined;
  return { pv: Number(row?.pv ?? 0), uv: Number(row?.uv ?? 0) };
}
