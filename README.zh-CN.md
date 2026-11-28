[English](./README.md) · **简体中文**

# 基于 Cloudflare + Huno + D1 的网页访客统计服务

[参考演示站点](https://webviso.yestool.org/)

## 部署步骤

### 安装依赖

```
npm install -g wrangler
npm install hono
```

### 登录

跳转cloudflare网页授权
```bash
npx wrangler login
```

### 创建D1数据库：[web_analytics]

> 数据库名称为`web_analytics`，与`package.json`内保持一致

```
npx wrangler d1 create web_analytics
```

成功后显示：
```
✅ Successfully created DB web_analytics

[[d1_databases]]
binding = "DB" # available in your Worker on env.DB
database_name = "web_analytics"
database_id = "<unique-ID-for-your-database>"
```

### 配置worker和D1数据库绑定

将上个步骤返回的`unique-ID-for-your-database`写进`wrangler.toml`中

```
name = "analytics_with_cloudflare"
main = "src/index.ts"
compatibility_date = "2024-06-14"

[[d1_databases]]
binding = "DB" # available in your Worker on env.DB
database_name = "web_analytics"
database_id = "<unique-ID-for-your-database>"
```


### 初始化D1数据库的表结构

```
npm run initSql
```

### 降低 D1 读取量（重要）

本次改进：

1. 用 `t_page_stat` 计数器替代每次请求的全表 `COUNT(*)` / `COUNT(DISTINCT)`，单次读取从 O(历史访问数) 降为固定 2 行；
2. `t_website.domain` 加唯一索引，新站点用 `INSERT ... ON CONFLICT DO NOTHING` + `last_row_id` 写入，省掉额外一次 `SELECT last_insert_rowid()`；
3. 新增 `t_page_visitor` 去重表，UV 判断不再扫描历史访问日志；
4. 写入操作用 `db.batch()` 合并，减少与 D1 的往返次数；
5. 请求参数增加校验，`hostname` / `url` 缺失时返回 400；
6. 提供 `migration.sql` 一键迁移并回填历史数据，可选 `KEEP_VISIT_LOG=false` 关闭明细写入；
7. Worker 直接托管前端脚本，站点只需 `<script defer src="https://<你的 Worker 域名>/js/index.min.js"></script>`，脚本会自动把接口地址设为当前域名，无需 `data-base-url`；
8. 接口对所有请求都返回 pv / uv，兼容自定义脚本的纯刷新请求；60 秒内同一访客同一页面的重复请求只读计数、不写库，避免刷新导致 PV 虚高，同时进一步减少读写。

旧版每次 `/api/visit` 请求都会执行 `COUNT(*)` 和 `COUNT(DISTINCT visitor_ip)`。D1 按**扫描行数**计费：历史记录有 10 万条，单次请求就要读取 10 万行，数据量越大越容易撞上免费版每天 500 万行的读取上限。

新版本改为**写入时维护计数器**：

- `t_page_stat` 按页面保存 pv / uv，返回时按主键读取 1 行；
- `t_page_visitor` 用 `(站点, 页面, IP)` 主键去重，通过 `INSERT OR IGNORE` 的 `changes` 判断是否为新访客；
- 站点查询走 `domain` 唯一索引，只扫描 1 行。

单次请求的读取行数从 O(历史访问数) 降为固定 2 行（站点 + 计数），不再随数据量增长。

**已有数据库需要执行一次迁移**（建表 / 建索引，并从历史访问日志回填计数）：

```bash
npm run migrate        # 线上数据库
npm run migrateLocal   # 本地数据库（可选）
```

新数据库仍然执行 `npm run initSql` 即可，`schema.sql` 已包含新表。迁移脚本可重复执行；如果建唯一索引时报重复域名错误，请先合并 `t_website` 中的重复记录。

可选：如果写入额度（免费版每天 10 万行）也吃紧，可以在 `wrangler.toml` 中加文本绑定 `KEEP_VISIT_LOG = "false"`，停止写原始明细日志，计数不受影响；代价是无法再做基于明细的分析。

> UV 以 `CF-Connecting-IP` 作为访客标识。如果你的站点位于其它代理之后，请确认该请求头可用。


### 部署配置（可选）

`wrangler.toml` 中的以下变量都可以按需修改或删除；不配置时走代码默认值：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ALLOWED_DOMAINS` | 不限制 | 逗号分隔的域名白名单；支持 `example.com`、`*.example.com`、关键词 `yjhup`。留空或删除即不校验 |
| `DEDUP_WINDOW_SECONDS` | `60` | 同一 IP 同一页面的去重窗口（秒）；`0` 表示关闭去重 |
| `KEEP_VISIT_LOG` | `true` | 设为 `false` 停止写原始访问明细，计数不受影响 |

本地开发可把 `.dev.vars.example` 复制为 `.dev.vars`（已被 git 忽略）。

常用命令：

```bash
npm run typecheck      # 类型检查
npm run build:embed    # 从 front/dist/index.min.js 重新生成 Worker 内嵌脚本
npm run dev            # 本地开发
npm run migrate        # 线上库升级 / 回填计数（可重复执行）
npm run deploy         # 自动先 typecheck + build:embed，再部署
```

首次部署顺序：填好 `wrangler.toml` 里的数据库 ID → `npm run initSql` → `npm run deploy`。


### 发布

```
npm run deploy
```

成功后显示：
```
> analytics_with_cloudflare@0.0.0 deploy
> wrangler deploy

Proxy environment variables detected. We'll use your proxy for fetch requests.
 ⛅️ wrangler 3.18.0
-------------------
Your worker has access to the following bindings:
- D1 Databases:
  - DB: web_analytics (<unique-ID-for-your-database>)
Total Upload: 50.28 KiB / gzip: 12.23 KiB
Uploaded analytics_with_cloudflare (1.29 sec)
Published analytics_with_cloudflare (4.03 sec)
  https://analytics_with_cloudflare.xxxxx.workers.dev
Current Deployment ID: xxxxxxxxxxxxxxxxxxxxxxxxxxxx
```


## 如何使用
> - `data-base-url` 默认值： `https://webviso.yestool.org`
> - `data-page-pv-id` 默认值： `page_pv`
> - `data-page-uv-id` 默认值： `page_uv`
### 1.引入脚本
在html的body标签前加入下面的 `<script>...</script>` 段落即可

- 使用网络js文件：
> 使用 defer 属性时，浏览器会在加载完所有内容后再执行这些脚本
```
<script defer src="//webviso.yestool.org/js/index.min.js"></script>
```
- 使用本地js文件：
```
<script src="/front/dist/index.min.js"></script>
```
- 如果已经部署了后端，使用你的服务地址将请求发送到自己的服务
> 将`your-url`更改为你的worker地址，如`https://analytics_with_cloudflare.workers.dev`，注意结尾不要有`/`

```
<script defer src="//webviso.yestool.org/js/index.min.js" data-base-url="your-url"></script>
```

### 2.展示数据

- 加入id为`page_pv` 或 `page_uv`的标签，即可显示 `访问人次(pv)` 或 `访问人数(uv)`
```
本页访问人次:<span id="page_pv"></span>

本页访问人数:<span id="page_uv"></span>
```
- 可以编辑脚本参数，调整标签id
```
<script defer src="//webviso.yestool.org/js/index.min.js" data-base-url="your-url" data-page-pv-id="page_pv" data-page-uv-id="page_uv"></script>
```


