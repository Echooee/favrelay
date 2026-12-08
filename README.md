# FavRelay

透明开源、服务端与扩展彻底解耦的多端书签手动同步项目（Bitwarden / Vaultwarden 模式）—— 基于 **Cloudflare Workers + D1** 自托管服务端与独立通用 **MV3 浏览器扩展**（支持 Thorium / Chrome / Edge / Firefox）。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Echooee/favrelay)

> 点击上方按钮一键部署到你的 Cloudflare 账号（或先 Fork 到自己名下再部署），也可按下方「两步解耦部署与使用」手动上线。

---

## 架构设计（彻底解耦）

- **服务端（`worker/`）**：纯 Cloudflare Workers + D1 同步 API 与在线只读书签页（`/web/`）。访问根域名 `/` 直接跳转 `/web/`，服务端不打包、不托管任何浏览器扩展压缩包（可选配置 `EXTENSION_RELEASES_URL` 在网页显示外部链接）。
- **客户端（`extension/`）**：100% 独立分发的通用 MV3 扩展包（通过 GitHub Releases 或本地构建），不硬编码任何服务器域名或密钥。安装后像 Bitwarden 选择 Self-hosted 一样，在登录页第一栏填入你自己的服务器地址并授权访问即可。

---

## 核心亮点

- **零服务器运维**：纯 Cloudflare Workers（Hono + TypeScript）+ Cloudflare D1，免费额度即可支撑个人与小团队日常使用。
- **多用户严格隔离**：每个账号独立命名空间与档案列表，支持自定义多档案（如「默认」「工作」「科研」），所有数据库查询强制按 `user_id` 隔离。
- **安全基线完备**：
  - Web Crypto `PBKDF2-SHA256`（100,000 次迭代 + 16 字节随机盐）密码哈希 + 常量时间比对 + 空用户名恒定耗时兜底。
  - 256-bit 随机 Session Token，数据库仅存 `SHA-256` 摘要；修改密码立即吊销全部旧会话。
  - 严格 Cookie（`HttpOnly; SameSite=Strict; Path=/`，HTTPS 强制 `Secure`）+ 写请求同源 CSRF 校验。
  - 严格 CSP（无 `unsafe-inline`）、全 DOM API 零 `innerHTML`、`/web/` 书签协议白名单（`javascript:` / `data:` 等仅文本展示不可点击）。
  - gzip 压缩入库 + 解压字节上限防 gzip 炸弹 + 乐观锁 `base_version` 防并发覆盖 + 20 份历史版本自助回滚 + IP 哈希限流。
- **跨浏览器兼容**：
  - 兼容 Thorium / Chrome / Edge / Firefox（含 Firefox `menu________` 书签菜单与分隔线、`chrome://` ↔ `edge://` 内部链接回退、覆盖前本机自动备份最近 5 份）。

---

## 目录结构

```text
favrelay/
├── worker/                     # Cloudflare Workers 服务端 (Hono + TypeScript + D1 + /web/)
│   ├── src/                    # 入口、配置、密码学、压缩、D1 查询、安全中间件、路由
│   ├── public/web/             # 在线只读书签页（零内联脚本/样式）
│   ├── migrations/0001_init.sql
│   ├── tests/                  # Vitest + @cloudflare/vitest-pool-workers 集成与安全测试
│   └── wrangler.jsonc
├── extension/                  # 独立通用 MV3 浏览器扩展
│   ├── src/                    # popup / background / tree / diff / browser_detect / server_url
│   └── tests/                  # Node 原生单测 (node --test)
├── scripts/
│   ├── build-extension.mjs     # 打包 dist/favrelay-chromium.zip 与 dist/favrelay-firefox.xpi
│   └── audit-clean.mjs         # 脱敏与安全基线自检脚本
└── .github/workflows/          # CI 测试与 Tag 自动发布 GitHub Releases
```

---

## 两步解耦部署与使用

### 第一步：部署 Cloudflare Workers + D1 服务端

1. **安装依赖并登录 Cloudflare**：
   ```bash
   npm --prefix worker install
   npx wrangler login
   ```
2. **创建 D1 数据库并配置 `worker/wrangler.jsonc`**：
   ```bash
   cd worker
   npx wrangler d1 create favrelay-db
   ```
   将输出的 `database_id` 填入私有副本或本地 `worker/wrangler.jsonc` 的 `REPLACE_WITH_YOUR_D1_DATABASE_ID`（切勿将真实 ID 提交至公开仓库）。
3. **执行数据库迁移并部署**：
   ```bash
   npx wrangler d1 migrations apply favrelay-db --remote
   npx wrangler deploy
   ```

部署完成后：
- 根路径 `/` 自动跳转在线只读书签页 `/web/`（如 `https://your-worker.workers.dev/web/`）
- 健康检查端点：`/healthz` 与 `/api/health`

### 第二步：安装独立通用扩展并填入自建服务器地址

从 [GitHub Releases](https://github.com/Echooee/favrelay/releases) 下载通用扩展包，或在本地仓库构建：

```bash
npm run build:ext
```

产物位于 `dist/`：
- `dist/favrelay-chromium.zip`：适用于 Thorium / Chrome / Microsoft Edge
- `dist/favrelay-firefox.xpi`：适用于 Firefox（未签名包，需调试页临时加载）

> 如需为私有团队分发预填服务器地址的定制包，可加参数：`node scripts/build-extension.mjs --default-server-url https://sync.example.com`

浏览器加载步骤：
- **Thorium / Chrome / Edge**：解压 `favrelay-chromium.zip`，在 `chrome://extensions`（Edge 为 `edge://extensions`）开启开发者模式后「加载已解压的扩展程序」。
- **Firefox**：打开 `about:debugging#/runtime/this-firefox`，点击「临时载入附加组件...」选择 `favrelay-firefox.xpi`；若弹窗未自动请求域名权限，请在 `about:addons` → **FavRelay** →「权限与数据」开启对应网站访问权限。

打开扩展弹窗后，在第一栏「自托管服务器地址」填入 `https://your-worker.workers.dev`，点击「测试」或直接登录/注册并授予域名权限，即可多端手动同步书签；通过弹窗内「打开在线书签页」可直接打开 `<serverBaseUrl>/web/`。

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
| `EXTENSION_RELEASES_URL` | `""` | 可选，外部扩展发布页链接（如 `https://github.com/Echooee/favrelay/releases/latest`），非空时在 `/web/` 显示「获取浏览器扩展 ↗」外链 |

---

## 本地开发与验证

```bash
# 类型检查
npm run typecheck

# 全量测试（Worker Vitest + CF Pool + 扩展 Node 单测）
npm test

# 构建独立通用扩展安装包
npm run build:ext

# 脱敏与安全基线审计
npm run audit:clean
```

---

## License

[MIT](LICENSE)
