# FavRelay

透明开源、零基础设施依赖的多端书签手动同步项目 —— 基于 **Cloudflare Workers + D1 + Static Assets** 与通用 **MV3 浏览器扩展**（支持 Thorium / Chrome / Edge / Firefox）。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/your-org/favrelay)

> **部署前请先 Fork 本仓库**，并将上方按钮中的 `url=` 替换为你的仓库地址，或使用下方 Wrangler CLI 3 步部署。

---

## 核心亮点

- **零服务器运维**：纯 Cloudflare Workers（Hono + TypeScript）+ Cloudflare D1，免费额度即可支撑个人与小团队日常使用。
- **多用户严格隔离**：每个账号独立命名空间与档案列表，支持自定义多档案（如「默认」「工作」「科研」），所有数据库查询强制按 `user_id` 隔离。
- **安全基线完备**：
  - Web Crypto `PBKDF2-SHA256`（100,000 次迭代 + 16 字节随机盐）密码哈希 + 常量时间比对。
  - 256-bit 随机 Session Token，数据库仅存 `SHA-256` 摘要；修改密码立即吊销全部旧会话。
  - 严格 Cookie（`HttpOnly; SameSite=Strict; Path=/`，HTTPS 强制 `Secure`）+ 写请求同源 CSRF 校验。
  - 严格 CSP（无 `unsafe-inline`）、全 DOM API 零 `innerHTML`、`/web/` 书签协议白名单（`javascript:` / `data:` 等仅文本展示不可点击）。
  - gzip 压缩入库 + 解压字节上限防 gzip 炸弹 + 乐观锁 `base_version` 防并发覆盖 + 20 份历史版本自助回滚 + IP 哈希限流。
- **透明通用扩展**：
  - 扩展安装包**不硬编码任何服务器地址或密钥**，`manifest` 仅声明 `optional_host_permissions`。
  - 首次打开在界面第一栏填入你的 Worker 地址（如 `https://your-worker.workers.dev`），授权该域名后即可登录/注册并随时切换服务器。
  - 兼容 Thorium / Chrome / Edge / Firefox（含 Firefox `menu________` 书签菜单与分隔线、`chrome://` ↔ `edge://` 内部链接回退、覆盖前本机自动备份最近 5 份）。

---

## 目录结构

```text
favrelay/
├── worker/                     # Cloudflare Workers (Hono + TypeScript + D1 + Static Assets)
│   ├── src/                    # 入口、配置、密码学、压缩、D1 查询、安全中间件、路由
│   ├── public/                 # /web/ 在线只读书签页 & /download/ 扩展下载引导页（零内联脚本/样式）
│   ├── migrations/0001_init.sql
│   ├── tests/                  # Vitest + @cloudflare/vitest-pool-workers 集成与安全测试
│   └── wrangler.jsonc
├── extension/                  # 透明通用 MV3 浏览器扩展
│   ├── src/                    # popup / background / tree / diff / browser_detect / server_url
│   └── tests/                  # Node 原生单测 (node --test)
├── scripts/
│   ├── build-extension.mjs     # 打包 dist/favrelay-chromium.zip 与 dist/favrelay-firefox.xpi
│   └── audit-clean.mjs         # 脱敏与安全基线自检脚本
└── .github/workflows/          # CI 测试与 Tag 自动发布 Release
```

---

## 快速部署（3 步上线）

### 方式 A：Wrangler CLI 部署

1. **安装依赖并登录 Cloudflare**：
   ```bash
   npm --prefix worker install
   npx wrangler login
   ```
2. **创建 D1 数据库并更新 `worker/wrangler.jsonc`**：
   ```bash
   cd worker
   npx wrangler d1 create favrelay-db
   ```
   将输出的 `database_id` 填入 `worker/wrangler.jsonc` 的 `REPLACE_WITH_YOUR_D1_DATABASE_ID`（如设为公开仓库，建议本地维护或仅在私有分支保留真实 ID）。
3. **执行数据库迁移并部署**：
   ```bash
   npx wrangler d1 migrations apply favrelay-db --remote
   npx wrangler deploy
   ```

部署完成后：
- 在线只读书签页：`https://your-worker.workers.dev/web/`
- 扩展下载与配置引导页：`https://your-worker.workers.dev/download/`

---

## 环境变量说明（`worker/wrangler.jsonc` `vars` 或 Cloudflare Secrets）

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `ALLOW_REGISTRATION` | `"true"` | 是否开放新用户注册（`"true"` / `"false"`） |
| `INVITE_CODE` | `""` | 可选注册邀请码；设置后注册需校验邀请码（建议用 `wrangler secret put INVITE_CODE`） |
| `SESSION_TTL_DAYS` | `"30"` | 会话有效期（天，1-365） |
| `MAX_PROFILES_PER_USER` | `"20"` | 单用户最大书签档案数 |
| `MAX_HISTORY_PER_PROFILE` | `"20"` | 单档案保留的历史版本数 |
| `MAX_BODY_BYTES` | `"2097152"` | API 请求体大小硬上限（默认 2 MB） |
| `MAX_COMPRESSED_BYTES` | `"819200"` | gzip 压缩后入库体积上限（默认 800 KB，低于 D1 单行 1 MB 限制） |
| `MAX_DECOMPRESSED_BYTES` | `"8388608"` | 解压字节上限（默认 8 MB，防 gzip 炸弹） |
| `RATE_LIMIT_LOGIN_MAX` | `"10"` | 登录限流窗口内最大请求数 |
| `RATE_LIMIT_LOGIN_WINDOW_SECONDS` | `"300"` | 登录限流窗口（秒） |
| `RATE_LIMIT_REGISTER_MAX` | `"5"` | 注册限流窗口内最大请求数 |
| `RATE_LIMIT_REGISTER_WINDOW_SECONDS` | `"3600"` | 注册限流窗口（秒） |
| `RATE_LIMIT_SALT` | 默认内置值 | 用于对客户端 IP 做 SHA-256 哈希的盐（建议用 `wrangler secret put RATE_LIMIT_SALT`） |
| `RELEASE_URL` | `""` | 可选，GitHub Releases 地址（如 `https://github.com/your-org/favrelay/releases`），用于 `/download/` 页面展示下载链接 |

---

## 扩展安装与使用指南

### 1. 构建通用扩展包

```bash
npm run build:ext
```

产物位于 `dist/`：
- `dist/favrelay-chromium.zip`：适用于 Thorium / Chrome / Microsoft Edge
- `dist/favrelay-firefox.xpi`：适用于 Firefox（未签名包，需调试页临时加载）

> 提示：如需为私有团队分发预填服务器地址的定制包，可加参数：`node scripts/build-extension.mjs --default-server-url https://sync.example.com`

### 2. 浏览器加载步骤

- **Thorium / Chrome / Edge**：
  1. 解压 `favrelay-chromium.zip` 到长期保留的本地目录。
  2. 打开 `chrome://extensions`（Edge 为 `edge://extensions`），开启「开发者模式 / 开发人员模式」。
  3. 点击「加载已解压的扩展程序」，选择解压目录。
  4. 点击扩展图标，在「同步服务器地址」填入 `https://your-worker.workers.dev`，点击「测试」或「登录」并在弹窗中授予该域名访问权限。
- **Firefox**：
  1. 打开 `about:debugging#/runtime/this-firefox`，点击「临时载入附加组件...」选择 `favrelay-firefox.xpi`。
  2. 打开扩展弹窗填入服务器地址并保存；若未弹出权限确认，请打开 `about:addons` → **FavRelay** →「权限与数据」开启对应域名访问权限。

---

## 本地开发与验证

```bash
# 类型检查
npm run typecheck

# 全量测试（Worker Vitest + CF Pool + 扩展 Node 单测）
npm test

# 构建扩展安装包
npm run build:ext

# 脱敏与安全基线审计
npm run audit:clean
```

---

## 安全设计摘要

1. **零明文凭证存储**：密码使用 `PBKDF2-SHA256`（100,000 次迭代 + 16 字节随机盐）存储；Session Token 使用 32 字节随机值，数据库仅保存 `SHA-256` 哈希。
2. **统一认证错误与防枚举**：用户名统一规范化为小写 `[a-z0-9_-]{3,32}`；登录失败无论账号是否存在均返回 `401` 与相同提示「用户名或密码错误」。
3. **CSRF 与 CORS 防护**：扩展使用 `Authorization: Bearer`；网页 Cookie 写请求强制校验 `Origin`/`Referer` 与 `Host` 同源，否则 `403`；API 不输出危险的通配符 CORS + Credentials 组合。
4. **严格 CSP 与 XSS 防护**：所有响应包含 `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`；前端零 `innerHTML`；`/web/` 仅对 `http:`/`https:` 书签生成可点击链接。
5. **100% 参数化 SQL & 多租户隔离**：所有 D1 SQL 均采用 `.bind(...)` 参数绑定；所有档案读写、历史查询与回滚接口均强制校验 `WHERE user_id = ?`。

---

## License

[MIT](LICENSE)
