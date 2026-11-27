-- 全新数据库初始化脚本（会删除已有表，仅用于新库）
-- 已有数据请改用 migration.sql 升级

drop table if exists t_website;
create table t_website (
  id integer primary key autoincrement,
  name text not null,
  domain text not null,
  create_at datetime default current_timestamp,
  update_at datetime default current_timestamp
);
-- 域名唯一，站点查询只扫描 1 行；同时支持 ON CONFLICT(domain) 原子写入
create unique index if not exists ux_website_domain on t_website(domain);

drop table if exists t_web_visitor;
create table t_web_visitor (
  id integer primary key autoincrement,
  website_id integer not null,
  url_path text not null,
  referrer_domain text not null,
  referrer_path text not null,
  visitor_ip text not null,
  create_at datetime default current_timestamp,
  update_at datetime default current_timestamp
);

drop table if exists t_page_stat;
create table t_page_stat (
  website_id integer not null,
  url_path text not null,
  pv integer not null default 0,
  uv integer not null default 0,
  create_at datetime default current_timestamp,
  update_at datetime default current_timestamp,
  primary key (website_id, url_path)
);

drop table if exists t_page_visitor;
create table t_page_visitor (
  website_id integer not null,
  url_path text not null,
  visitor_ip text not null,
  create_at datetime default current_timestamp,
  primary key (website_id, url_path, visitor_ip)
);
