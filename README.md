# FavRelay

> 先说明一下：**这只是一个出于个人兴趣爱好折腾出来的小工具**，用来在多台电脑的三种浏览器（Chrome / Thorium、Edge、Firefox）之间**手动**同步收藏夹，顺便提供一个手机浏览器随时打开看书签的只读网页。
>
> 它刻意不做复杂的「后台静默双向自动合并」，而是走「按档案手动上传、需要时拉取覆盖」的简单路子——哪边为准自己心里有数，不容易把书签越合并越乱。

---

## 能做什么

- **按档案手动上传 / 拉取**：可以把书签存到「默认」「工作」等不同档案里。往云端同名档案上传时，如果只是新增了书签或文件夹会直接传上去；一旦检测到有删除或修改，会先弹窗问你确认再覆盖。
- **PC 三大浏览器互通**：Chrome / Thorium、Microsoft Edge、Firefox 共用同一套通用扩展，自动处理各自书签栏/菜单栏结构差异，以及 `chrome://` / `edge://` 等内部链接兼容。
- **手机网页只读查看与搜索**：服务端自带 `/web/` 页面，手机浏览器（Chrome / Via / Safari 等）直接打开就能按文件夹翻书签、搜标题或网址，不用装额外 App。
- **多账号独立空间**：支持多个账号各自注册登录、数据互不干扰；如果只想自己独享，设个注册邀请码或者注册完自己账号后关掉注册就行。
- **服务端与扩展完全解耦**：参考 Bitwarden 自托管的用法，扩展包里不写死任何服务器地址或密钥，装好之后填自己的 Cloudflare Workers 地址登录就能用。

---

## 技术栈

| 模块 | 技术选型 | 说明 |
| --- | --- | --- |
| 服务端 | Cloudflare Workers + Hono + TypeScript | 负责账号会话、同步 API、限流与 `/web/` 静态资源 |
| 数据存储 | Cloudflare D1（SQLite）+ gzip 压缩 | 存用户、会话摘要、压缩后的书签快照与历史版本 |
| 浏览器扩展 | 原生 JS（Manifest V3） | 无前端框架，一份代码打成 Chromium / Firefox 通用包 |
| 手机 / 网页端 | 原生 HTML / CSS / JS | 零内联脚本和样式，只读浏览与搜索 |
| 自动化测试 | Vitest + `@cloudflare/vitest-pool-workers` + Node Test | 覆盖 Worker 安全/接口集成测试与扩展纯逻辑单测 |

---

## 简易架构图

```mermaid
flowchart LR
  subgraph PC["PC 端三种浏览器"]
    C["Chrome / Thorium"]
    E["Microsoft Edge"]
    F["Firefox"]
  end

  EXT["通用 MV3 扩展（手动上传 / 拉取覆盖）"]
  WORKER["Cloudflare Worker（同步 API + /web/ 网页）"]
  D1[("Cloudflare D1（用户 · 会话 · gzip 快照与历史）")]
  MOBILE["手机浏览器（Chrome / Via / Safari）"]

  C --> EXT
  E --> EXT
  F --> EXT
  EXT <-->|"手动上传 / 拉取 JSON 快照"| WORKER
  WORKER <--> D1
  MOBILE -->|"直接访问 /web/ 只读看书签与搜索"| WORKER
```

---

## 部署教程

### 方式一：Deploy to Cloudflare 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Echooee/favrelay)

点上方按钮按 Cloudflare 页面引导授权 GitHub、创建 D1 数据库并部署即可。如果只想自己用，部署完建议去 Worker 后台的环境变量里把 `ALLOW_REGISTRATION` 改成 `false`（先注册好自己的账号再关），或者加上 `INVITE_CODE` 和随机 `RATE_LIMIT_SALT`。

### 方式二：本地 Wrangler 命令行部署

1. **拉代码、装服务端依赖并登录 Cloudflare**

   ```bash
   git clone https://github.com/Echooee/favrelay.git
   cd favrelay
   npm --prefix worker install
   npx wrangler login
   ```

2. **创建 D1 数据库并填写 `database_id`**

   ```bash
   cd worker
   npx wrangler d1 create favrelay-db
   ```

   把终端输出的 `database_id` 填进本地 `worker/wrangler.jsonc` 里的 `REPLACE_WITH_YOUR_D1_DATABASE_ID`（如果还要往公开仓库推代码，别把真实 ID 提交上去）。

3. **初始化数据库表、设置限流盐值并部署**

   ```bash
   npx wrangler d1 migrations apply favrelay-db --remote
   npx wrangler secret put RATE_LIMIT_SALT
   npx wrangler deploy
   ```

   `RATE_LIMIT_SALT` 随便输入一串自己记住的随机字符就行；如果需要注册邀请码，顺手执行一次 `npx wrangler secret put INVITE_CODE`。

4. **（可选）绑定自定义域名 & 常用环境变量**

   如果不想用默认的 `*.workers.dev` 域名，可以去 Cloudflare Dashboard → Workers & Pages → `favrelay` → **Settings → Domains & Routes** 绑定自己的域名。

   常用环境变量如下（其余上传体积限制、限流阈值默认值可在 `worker/wrangler.jsonc` 里直接查看和调整）：

   | 变量名 | 默认值 | 用途 |
   | --- | --- | --- |
   | `ALLOW_REGISTRATION` | `"true"` | 是否开放注册；自己独享可在注册完账号后改为 `"false"` |
   | `INVITE_CODE` | `""` | 注册邀请码，非空时注册必须填对（建议用 `wrangler secret put` 设置） |
   | `RATE_LIMIT_SALT` | 默认内置值 | 对客户端 IP 做 SHA-256 哈希限流的盐（建议用 `wrangler secret put` 替换） |
   | `EXTENSION_RELEASES_URL` | `""` | 填上扩展发布页链接（如 `https://github.com/Echooee/favrelay/releases/latest`）后，`/web/` 页面会显示下载入口 |
   | `SESSION_TTL_DAYS` | `"30"` | 登录态有效期（天，范围 1–365） |
   | `MAX_PROFILES_PER_USER` | `"20"` | 每个账号最多可建多少个书签档案 |
   | `MAX_HISTORY_PER_PROFILE` | `"20"` | 每个档案在服务端保留多少份历史版本 |

---

## 安装扩展怎么用

1. **下载通用扩展包**：直接去 [GitHub Releases](https://github.com/Echooee/favrelay/releases) 下载最新版本，或者在仓库根目录运行 `npm run build:ext` 自己打包（产物在 `dist/` 下）。
2. **安装到浏览器**：
   - **Chrome / Thorium / Edge**：解压 `favrelay-chromium.zip`，打开 `chrome://extensions`（Edge 打开 `edge://extensions`），开启右上角「开发者模式」，点击「加载已解压的扩展程序」选中解压后的文件夹。
   - **Firefox**：打开 `about:debugging#/runtime/this-firefox`，点击「临时载入附加组件...」选择 `favrelay-firefox.xpi`（未签名包重启后会失效，长期使用可自行用 Mozilla 账号签名）。如果登录时没有自动弹出域名授权，去 `about:addons` → **FavRelay** →「权限与数据」开启对应网站访问权限。
3. **连接你的服务端**：点开扩展弹窗，在第一栏「自托管服务器地址」填入你的域名（例如 `https://your-worker.workers.dev` 或自定义域名），点「测试」或直接注册 / 登录并授予域名访问权限，就可以开始上传或拉取书签了。
4. **手机上看书签**：手机浏览器直接打开 `https://你的域名/web/`，用同一个账号登录后就能按文件夹浏览、搜索书签。

---

## 顺带一提

- **基础安全防护**：密码用 Web Crypto `PBKDF2-SHA256`（10 万次迭代 + 随机盐）加盐哈希；Session Token 在数据库里只存 `SHA-256` 摘要，改密码会立刻吊销全部旧登录；Cookie 启用 `HttpOnly; SameSite=Strict` 并配合写接口同源校验与登录/注册限流；前端和 `/web/` 均采用严格 CSP 与零 `innerHTML` 渲染，书签拉取覆盖前扩展本地也会自动留最近 5 份备份。
- **本地开发常用命令**：

  ```bash
  npm run typecheck    # TypeScript 类型检查
  npm test             # 全量测试（需先在 worker 目录安装依赖）
  npm run test:ext     # 仅运行扩展单测
  npm run build:ext    # 构建通用扩展包到 dist/
  npm run audit:clean  # 脱敏与安全基线检查
  ```

## License

[MIT](LICENSE)
