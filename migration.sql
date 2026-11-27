-- 已有数据库的一次性升级脚本：建索引/计数表，并从历史访问日志回填
-- 新库请直接使用 schema.sql，本脚本可重复执行（回填会覆盖计数表）

-- 如果这一步报 UNIQUE constraint failed，说明历史数据存在重复域名。
-- 请先排查：SELECT domain, COUNT(*) FROM t_website GROUP BY domain HAVING COUNT(*) > 1;
-- 手工合并后（并把 t_web_visitor.website_id 指向保留的 id）再重新执行本脚本。
create unique index if not exists ux_website_domain on t_website(domain);

create table if not exists t_page_stat (
  website_id integer not null,
  url_path text not null,
  pv integer not null default 0,
  uv integer not null default 0,
  create_at datetime default current_timestamp,
  update_at datetime default current_timestamp,
  primary key (website_id, url_path)
);

create table if not exists t_page_visitor (
  website_id integer not null,
  url_path text not null,
  visitor_ip text not null,
  create_at datetime default current_timestamp,
  primary key (website_id, url_path, visitor_ip)
);

insert into t_page_stat (website_id, url_path, pv, uv)
select website_id, url_path, count(*), count(distinct visitor_ip)
from t_web_visitor
group by website_id, url_path
on conflict(website_id, url_path) do update set
  pv = excluded.pv,
  uv = excluded.uv,
  update_at = current_timestamp;

insert or ignore into t_page_visitor (website_id, url_path, visitor_ip)
select website_id, url_path, visitor_ip
from t_web_visitor
where visitor_ip is not null and visitor_ip <> ''
group by website_id, url_path, visitor_ip;
