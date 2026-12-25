# Super Lotto 交接文档

最后更新：2026-12-25 13:55（Asia/Shanghai）
当前阶段：前端与数据库功能已基本接好，处于测试阶段；注册验证码、忘记密码验证码、开奖通知邮件的代码已全部完成，目前只差域名 / Resend / Supabase SMTP / GitHub Secrets 配置。四种预测方法已全部实现（统计频次 / 马尔可夫 / 机器学习 / 深度学习），纯随机作为对照组。

---

## 1. 一句话现状

- 页面、登录、注册、设置、购买记录、开奖记录搜索已经可用；
- 注册目前走**直接注册模式**：Supabase `Confirm email` 已关闭，邮箱 + 密码注册后直接登录，不需要 SMTP；
- 四种预测方法“统计频次”（频率 + 遗漏加权）、“马尔可夫”（出现/未出现状态转移概率加权）、“机器学习”（多标签逻辑回归）、“深度学习”（小型全连接神经网络）均已实现；
- 域名、Resend、SMTP、GitHub Secrets、GitHub Pages 部署还没配置（配置步骤见 [RESEND_SETUP.md](RESEND_SETUP.md)）；
- 旧手机号账号如果还在，需要手动删除。

---

## 2. 项目位置和运行方式

项目目录：

```text
C:\Users\明宇\Desktop\DSH\主会话\Super Lotto
```

### 本地运行

用 PyCharm 打开项目，右键 `serve.py` → **Run 'serve'**，浏览器访问：

```text
http://127.0.0.1:8080/
```

不要直接双击 `index.html`，也尽量通过 `serve.py` 启动，避免 `file://` 来源问题。

只查看 UI、不登录：

```text
http://127.0.0.1:8080/?preview=1
http://127.0.0.1:8080/?preview=1&tab=draws
http://127.0.0.1:8080/?preview=1&tab=tickets
http://127.0.0.1:8080/?preview=1&tab=settings
```

预览模式只在本机 localhost / 127.0.0.1 下生效。

### 文件说明

```text
Super Lotto/
├── index.html                         页面
├── styles.css                         全部样式
├── app.js                             前端交互 + Supabase Auth
├── config.js                          前端配置（只放 Publishable key）
├── serve.py                           Python 本地静态服务器
├── vendor/supabase.js                 本地 UMD 版 supabase-js
├── assets/favicon.svg
├── supabase/
│   ├── schema.sql                     表结构、RLS、触发器、注销函数
│   ├── seed_draws.sql                 2965 期历史开奖（07001 ~ 26147）
│   ├── email_confirm_template.html    注册验证码邮件模板
│   └── email_recovery_template.html   重置密码验证码邮件模板
├── scripts/
│   ├── sync_draws.py                  同步开奖 + 结算 + 开奖邮件
│   └── apply_sql.py                   可选的 SQL 执行脚本
├── .github/workflows/sync-draws.yml   自动同步 / 结算 / 邮件
├── HANDOFF.md                         本文档
├── RESEND_SETUP.md                    Resend 邮件配置详细教程
└── README.md                          用户操作说明和邮箱配置说明
```

---

## 3. 已实现功能

### 账号

- 邮箱 + 密码注册、登录；
- 登录页底部支持“游客登录”：可生成号码和查看开奖记录，不能使用“设置”和“我的彩票”，不能保存购买记录；点击右上角“游客”卡片退出游客模式回到登录页；
- 注册时根据 Supabase 配置自动选择流程：
  - `Confirm email` 关闭：注册成功后直接登录；
  - `Confirm email` 开启：注册表单内直接有“验证码”栏和“发送验证码”按钮，点击后在当前页面输入验证码，再点“验证并注册”，不再跳转到独立的验证页；
- 验证码输入框支持 6–10 位；Supabase 的 `Email OTP Length` 可在控制台设置为 6（项目实测收到过 8 位，前端现在也能输入）；
- 一个邮箱只能注册一个账号：注册前先调用 `email_registered(email)` RPC 检查，已存在会提示直接登录；`email_registered` 定义在 `schema.sql`，需要对 anon 授权；
- 忘记密码：发送 6 位重置验证码，验证后设置新密码（`verifyOtp` type = `recovery`）；
- 旧的 `?reset=1` 邮件链接重置模式仍然兼容；
- 登录时如果邮箱未验证，会重新发送验证码并跳到验证页；
- 登录、注册、验证码请求都加了网络错误重试（最多 4 次，约 1s/2s/3s 退避）。

注意：当前版本**不再请求 `/auth/v1/settings` 做注册前检查**。这是为了解决测试机器上首次访问 Supabase 时 DNS 偶发失败导致注册被预检查拦住的问题。`checkAuthSettings()` 和 `authSettingsReady()` 仍留在代码里但已无调用，可以后续清理。

### 设置页

- 修改头像：客户端用 canvas 裁剪成 256×256，保存为 JPEG data URL，写入 `profiles.avatar_url`；
- 修改昵称：写入 `profiles.nickname`；
- 修改密码：先验证当前密码，再更新密码；
- 修改密码旁边提供“忘记密码？用邮箱验证码重置”：向当前账号邮箱发送 recovery 验证码，验证后设置新密码；
- 注销账户：调用 `delete_my_account()`，删除 `auth.users` 中本人记录，级联删除 profiles / purchases；
- 刷新账号数据、退出登录。

### 首页

- 5 个模式卡片：统计频次、马尔可夫、机器学习、深度学习、纯随机；
- 训练范围：全部历史 / 近一年 / 近一月 / 近一周；
- 生成 1–20 组；
- 生成的 5 组（或任意数量）现在放在**同一张号码单**里，每行一组，不再一组一张大卡片；
- 每组可单独购买 / 取消；购买后写入 `purchases`，状态为 `pending`。
- 号码单顶部有“全部购买”按钮，一次把未购买的组一起写入 `purchases`；
- 每次生成会带一个 `batch_id`，同一次生成的号码在“我的彩票”里按批次合并成一组卡片显示（旧记录没有 `batch_id`，仍逐张显示）。

> “购买”只是把号码记录到个人账户，不连接官方彩票系统，不是实际出票。

### 开奖记录

- 按期号模糊搜索；
- 按日期搜索（年 / 月 / 日三个下拉栏，不再手输）：
  - 只选年 → 该年全年；
  - 年 + 月、不选日 → 默认显示该月全部；
  - 年 + 月 + 日 → 精确到某一天；
  - 提供“清除日期”按钮；
- 期号和日期可叠加，结果为 AND 关系；
- 结果分页，支持加载更多和刷新。

### 我的彩票

- 列表、状态筛选：全部 / 待开奖 / 已中奖 / 未中奖；
- 显示号码、方法、训练范围、开奖期号、奖金信息；
- 同一 `batch_id` 的号码合并在同一张卡片里，每行显示自己的开奖状态和奖金；
- 支持导出 JSON 备份、导入 JSON 恢复；导入时自动跳过重复记录、忽略无效记录，最多 5000 条 / 5MB；
- 支持删除单条购买记录或删除某一批次的全部记录；
- 中奖状态由 `sync_draws.py` 回填，不是前端实时开奖。

### UI

- 浏览器标题和顶部品牌只保留 `Super Lotto`，不再带中文副标题；
- 去掉 demo/开发说明；
- 首页标题改为“选择模式”；
- Chrome/Edge 自动填充的白色背景已经用 CSS 覆盖；
- 移动端底部导航保留。

---

## 4. Supabase 当前状态

项目地址：

```text
https://gndiikuzggsslcrfxvmk.supabase.co
```

Project ref：

```text
gndiikuzggsslcrfxvmk
```

前端配置在 `config.js`，里面只有 Project URL 和 Publishable key。Publishable key 是前端公开 key，不能把 Service Role key 放进去。

### 表

| 表 | 用途 | RLS |
|---|---|---|
| `profiles` | 用户资料：email、nickname、avatar_url、created_at | 本人 select/insert/update |
| `draws` | 全部历史开奖，公开只读 | 公开 select |
| `purchases` | 用户购买记录、开奖状态、中奖信息、邮件通知时间 | 本人 select/insert；服务端回填 |

`schema.sql` 已经是新版，包含：

- `profiles.email / nickname / avatar_url`；
- `draws.prize_levels`（jsonb，保存官方奖级表）；
- `purchases.notified_at`；
- `purchases.batch_id / batch_index`（同一次生成的批次和组内序号）；
- 注册触发器 `handle_new_user()`；
- 注销函数 `delete_my_account()`。

已确认当前数据库里 `draws.prize_levels` 字段存在。**2026-12-24 新增的 `purchases.batch_id / batch_index` 尚未在线上库执行**，需要到 Supabase SQL Editor 重新执行一次 `schema.sql`（不会删除现有数据）；执行前购买会自动降级为不分批保存，页面会提示。如果后续重建项目，需要按顺序执行：

```text
supabase/schema.sql
supabase/seed_draws.sql
```

`schema.sql` 可重复执行，不会删除已有开奖数据；执行时出现 `drop policy / drop trigger` 提示是正常的。

### 数据

- 历史开奖 2965 期，期号从 `07001` 到 `26147`；
- 当前最新导入的一期：`26147`，开奖日期 `2026-12-23`；
- 历史 seed 数据里 `prize_levels` 为空是正常的，自动同步运行后才会有奖级金额详情；
- `purchases.status`：`pending` / `won` / `lost`。

### Auth 当前配置

截至 2026-12-24 检查：

```text
Email provider：开启
注册：允许
Confirm email：关闭（mailer_autoconfirm = true）
```

因此目前注册直接登录，不需要验证码。

旧手机号账号如果仍然存在，需要到：

```text
Authentication → Users
```

手动删除。它不会自动消失；它的资料表行会随 `auth.users` 删除级联删除。

---

## 5. 邮箱 / SMTP 待办

代码侧的注册验证码、忘记密码验证码、开奖通知邮件都已经完成；目前只差外部配置：域名还没买、Resend 还没注册，Supabase 自定义 SMTP 和 GitHub Secrets 还没配。详细操作步骤见 [RESEND_SETUP.md](RESEND_SETUP.md)。

### 正式上线前必须做

1. 注册 Resend 或选 Brevo / 其他 SMTP；
2. 购买并验证域名（Resend 必须有自己验证过的域名）；
3. 在 Supabase 配置自定义 SMTP；
4. 在 Supabase 开启 **Confirm email**；
5. 把 **Confirm signup** 邮件模板换成 [email_confirm_template.html](supabase/email_confirm_template.html)，核心是保留：

```html
{{ .Token }}
```

6. 把 **Reset Password** 邮件模板换成 [email_recovery_template.html](supabase/email_recovery_template.html)，核心同样是保留 `{{ .Token }}`；
7. 在 Supabase 的 **URL Configuration** 加入：

```text
http://127.0.0.1:8080/
http://127.0.0.1:8080/?reset=1
http://localhost:8080/
http://localhost:8080/?reset=1
https://你的用户名.github.io/仓库名/
https://你的用户名.github.io/仓库名/?reset=1
```

### 两种注册模式

| Confirm email | 注册行为 | 需要 SMTP |
|---|---|---|
| 关闭 | 邮箱 + 密码，直接注册并登录 | 不需要 |
| 开启 | 发送 6 位验证码，验证后登录 | 需要 |

### Supabase Auth SMTP 参考

Resend：

```text
Host: smtp.resend.com
Port: 465
Username: resend
Password: re_xxxx（Resend API Key）
Sender: noreply@你的域名
Sender name: Super Lotto
```

Brevo：

```text
Host: smtp-relay.brevo.com
Port: 587（STARTTLS）
Username: Brevo 登录邮箱
Password: Brevo SMTP Key
Sender: 已验证发件邮箱
```

QQ 邮箱只能临时测试，不建议正式使用：

```text
Host: smtp.qq.com
Port: 465
Username: 完整 QQ 邮箱
Password: QQ 授权码（不是 QQ 密码）
Sender: 同一个 QQ 邮箱
```

默认 Supabase 邮件服务有频率限制，适合临时测试；正式使用需要自定义 SMTP。

---

## 6. 开奖同步、中奖结算、邮件通知

脚本：`scripts/sync_draws.py`

运行流程：

1. 调官方接口取最近 100 期；
2. upsert 到 `draws`；
3. 查询所有未结算的 `purchases`；
4. 按购买时间匹配“购买时间之后、且销售截止前”的下一期（销售截止按北京时间 21:00）；
5. 按当前七级奖规则计算中奖状态、奖级、奖金；
6. 对已结算且 `notified_at is null` 的购买记录发送汇总邮件；
7. 发送成功后写入 `notified_at`。

开奖邮件里的“查看详情”不是普通首页链接：脚本会用 `SUPABASE_SERVICE_ROLE_KEY` 调 `/auth/v1/admin/generate_link`（type=`magiclink`）给每个收件人生成一次性 token，拼成 `https://cmytools.cn/?login_token=...&tab=tickets`；前端 `init()` 会用 `verifyOtp({ token_hash, type: 'magiclink' })` 自动登录，然后切到“我的彩票”。生成失败时退回普通 `SITE_URL` 链接。

规则摘要：

```text
5+2 一等奖
5+1 二等奖
5+0 / 4+2 三等奖
4+1 四等奖
4+0 / 3+2 五等奖
3+1 / 2+2 六等奖
3+0 / 2+1 / 1+2 / 0+2 七等奖
```

奖金优先取开奖数据里的官方奖级金额（`prize_levels`），没有时使用固定规则兜底。

工作流：

```text
.github/workflows/sync-draws.yml
```

计划执行时间：

```text
每周一、三、六 22:40 Asia/Shanghai
```

GitHub Actions Secrets 需要配置：

```text
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY

SMTP_HOST
SMTP_PORT
SMTP_USER
SMTP_PASSWORD
EMAIL_FROM
SITE_URL
```

### 当前状态

- 工作流文件已写好；
- Rules / Secrets 还没有配置并实际跑通；
- SMTP 没配置时，脚本仍会更新中奖状态，但会跳过邮件发送；
- 需要在 GitHub 的 Actions 页面手动 Run workflow 验证一次。

测试命令：

```bash
python scripts/sync_draws.py --dry-run
```

本地 `--dry-run` 已验证可以获取官方接口并解析最新 `26147` 期。

---

## 7. 本地代码注意事项

### 版本号与更新日志

- 版本号格式：`主.次.补丁`，当前显示在设置页“当前版本”；
- 小改动：补丁 +1（`1.1.1`、`1.1.2`）；
- 较大的功能更新：次版本 +1，补丁归零（`1.2.0`）；
- 主版本只有用户明确要求时才增加；
- 每次提交 Git 前：改 `config.js` 的 `version`、在 [CHANGELOG.md](CHANGELOG.md) 写记录、更新 `index.html` 的静态资源 `?v=` 版本号，提交信息带版本号。

### 算法

`app.js` 中的 `generateNumbers()` 已接入四种方法（`stat` 统计频次、`markov` 马尔可夫、`ml` 机器学习、`dl` 深度学习），纯随机 `random` 作为对照组：

- `stat`：按训练范围（全部 / 近一年 / 近一月 / 近一周）从 `draws` 拉取历史开奖（分页 1000 条，带 5 分钟内存缓存），统计 1–35 前区和 1–12 后区每个号码的出现频率与遗漏值；
- 权重 = `0.15 + 0.7 × 频率归一化 + 0.3 × 遗漏归一化`，再用加权无放回抽样生成每组号码；
- 抽样使用 `Math.random()` 加权无放回抽取，因此同一批历史数据、同一范围下每次点击生成的号码会不同（权重分布不变）；这是有意的随机抽样，不是 bug；
- `markov`：把每个号码每期“出现 / 未出现”看成两种状态，按时间正序统计 `0→0 / 0→1 / 1→0 / 1→1` 的次数，用拉普拉斯平滑（+1）计算 `P(出现|上期未出现)` 和 `P(出现|上期出现)`；再按最新一期的状态取对应概率作为号码权重，最后加权无放回抽样；
- 马尔可夫至少需要 2 期历史数据；前区 35 个、后区 12 个号码各自独立建链；
- `ml`：多标签逻辑回归。前区 35 个 + 后区 12 个号码各自训练一个二分类模型；特征 = 近 10 期出现率、近 50 期出现率、遗漏值（除以 50 并截断）、历史整体出现率；训练样本是“用第 i 期之前的数据预测第 i 期是否出现”，前 20 期作预热；特征标准化后用批量梯度下降训练 30 轮；预测下一期出现概率作为权重，样本少于 60 时向理论先验（前区 5/35、后区 2/12）收缩；
- `dl`：每个号码一个 12 → 6 → 4 → 1 的全连接神经网络（tanh 隐层 + sigmoid 输出）；特征 = 最近 8 期的出现序列（8 个 0/1）、遗漏值、历史整体出现率、近 50 期出现率；训练样本构造同 `ml`，特征标准化，固定种子初始化权重、打乱样本，SGD 学习率 0.05 训练 8 轮；预测概率同样在样本少于 60 时向先验收缩；全部历史 2965 期在 Node 中约 0.7 秒完成训练；
- 结果栏会显示“基于 N 期历史”；
- `random` 使用 `randomUnique()` 纯随机，作为对照组。

后续接入算法时注意：

- `purchases.model` 有数据库 check 约束，只能取 `stat / markov / ml / dl / random`；
- `purchases.train_range` 只能取 `all / 1y / 1m / 1w`；
- 如果要增加新方法，需要同时改 `app.js` 的 `METHODS`、`config` 相关逻辑和数据库约束。

### 注册时报“网络连接失败”的排查结论（2026-12-24）

之前记录的“FlClash / 首次 DNS 失败”是误诊，实际原因有两个：

1. `config.js` 的 `supabaseUrl` 少写一个 `s`：`gndiikuzggslcrfxvmk` → 正确为 `gndiikuzggsslcrfxvmk`，域名 NXDOMAIN，浏览器只能报 `Failed to fetch`；
2. 地址改对后，已经打开的 Edge 标签页仍在使用内存缓存里的旧 `config.js`（F5 只重新加载了 `app.js`），页面继续请求错误域名。

已做的处理：

- 修正 `config.js` 地址；
- `index.html` 给静态资源加 `?v=20261224-2` 版本号，强制取新文件；
- `serve.py` 统一返回 `Cache-Control: no-store`，本地开发不再缓存旧脚本；
- 前端网络错误文案改为中性的“无法连接到服务器，请稍后重试”，不再提示代理/FlClash。

以后改完前端文件如果页面没生效，先 `Ctrl + F5`。遇到网络类报错时，先用 `Resolve-DnsName <ref>.supabase.co` 确认域名是否存在。

### 自动填充白底

Chrome/Edge 自动填充输入框时会出现白色/浅蓝色底，这是浏览器 autofill 样式。已经在 `styles.css` 中加入 `:-webkit-autofill` 覆盖；如果仍出现，强制刷新并让浏览器重新填充即可。

### 其他

- `app.js` 里的 `checkAuthSettings()`、`authSettingsReady()` 目前没有调用，可后续清理；
- `profile` 的 avatar 是 data URL 存在数据库里，目前没有用 Supabase Storage；
- 开奖状态不是实时，需 Actions 或手动执行脚本才会更新。

---

## 8. 待办清单

### P0：正式上线前

- [ ] 买域名，注册 Resend / 选择 SMTP；
- [ ] Supabase Auth 配置 SMTP；
- [ ] 开启 Confirm email；
- [ ] 配置 `email_confirm_template.html`（保留 `{{ .Token }}`）；
- [ ] 配置 Auth URL / Redirect URLs；
- [ ] 删除旧手机号账号；
- [ ] GitHub Actions 配置 Secrets，手动跑一次 workflow；
- [ ] 验证中奖结算和开奖邮件；
- [ ] 确认 `.env.local`、Service Role key、SMTP 密码、PAT 不在仓库里。

### P1：部署

- [ ] 把项目推到 GitHub；
- [ ] 开启 GitHub Pages；
- [ ] 把 Site URL / Redirect URLs 改成 GitHub Pages 地址；
- [ ] 更新 `SITE_URL` secret；
- [ ] 验证线上注册 / 登录 / 找回密码；
- [ ] 验证线上开奖记录搜索。

### P2：算法

- [x] 实现统计频次；
- [x] 实现马尔可夫；
- [x] 实现机器学习；
- [x] 实现深度学习；
- [ ] 纯随机作为对照组保留；
- [ ] 将算法生成的号码接入现有购买记录和结算流程。

### P3：体验与工程质量

- [ ] 清理 `app.js` 未使用的 Auth settings 代码；
- [ ] 增加自动化测试；
- [x] 增加“我的彩票”删除；
- [ ] 增加备注、统计；
- [ ] 保存头像可迁移到 Supabase Storage；
- [ ] 给 GitHub Actions 增加失败告警。

---

## 9. 密钥与安全

前端 `config.js` 只有：

```text
supabaseUrl
supabasePublishableKey
```

以下内容不能进前端、不能提交 Git：

- `SUPABASE_SERVICE_ROLE_KEY`
- SMTP 密码 / Resend API Key
- Supabase Personal Access Token（`sbp_...`）
- 任何 `.env` / `.env.local`

`apply_sql.py` 使用的 `.env.local` 应是：

```text
SUPABASE_ACCESS_TOKEN=sbp_xxxx
SUPABASE_PROJECT_REF=gndiikuzggsslcrfxvmk
```

它已经在 `.gitignore` 里，不要提交。

RLS 和函数权限以 `supabase/schema.sql` 为准；不要为了调试把表改成公开可写。

---

## 10. 验证记录（2026-12-24 ~ 2026-12-25）

已做过的检查：

- `node --check app.js`：通过；
- HTML 静态检查：无重复 id，`app.js` 引用的 id 全部存在；
- CSS 花括号检查：通过；
- Python 编译检查：`sync_draws.py`、`apply_sql.py`、`serve.py` 通过；
- `sync_draws.py --dry-run`：可获取官方接口，最新 `26147` 期；
- 七级奖映射单测：通过；
- 购买结算 / 开奖邮件生成逻辑 mock 测试：通过；
- 日期搜索查询验证（年 / 月 / 日三个下拉栏）：
  - 只选 2026：147 期；
  - 2026 + 12 月不选日：10 期；
  - 2026-12-23：1 期（26147）；
  - 2026 + 2 月不选日：7 期；
  - 清除日期：2965 期。
- 统计频次方法（无头浏览器实测）：
  - 全部历史：基于 2965 期生成 5 组，号码全部落在 1–35 / 1–12 且不重复；
  - 近一周：基于 3 期历史生成。
- 马尔可夫方法（无头浏览器实测）：
  - 近一周：基于 3 期生成 5 组，号码合法；连续两次生成结果不同；
  - 全部历史：基于 2965 期生成 5 组，号码合法；
  - 权重分布检查：近一周前区权重 0.25–0.667；全部历史前区权重约 0.125–0.169，平均约 0.143（接近 5/35）。
- 机器学习方法（无头浏览器实测）：
  - 近一周：基于 3 期生成 5 组合法号码，连续两次结果不同；
  - 全部历史：基于 2965 期生成 5 组合法号码；
  - 全部历史前区预测概率约 0.117–0.174，平均约 0.142；小样本时向先验收缩。
- 本轮 UI / 交互（无头浏览器实测，预览模式）：
  - 顶部导航改为固定顶栏（桌面）；手机底部导航固定到底边；
  - 设置页“忘记密码？用邮箱验证码重置”可进入重置密码验证页；
  - “我的彩票”删除整批、删除单条工作正常（预览模式）；
  - 手机 390px 宽度下生成号码操作按钮在号码右侧上下排列；320px 时换到下一行。
- 深度学习方法（无头浏览器实测）：
  - 近一周：基于 3 期生成 5 组合法号码，连续两次结果不同；
  - 全部历史：基于 2965 期生成 5 组合法号码，页面生成耗时约 2.2 秒（含 320ms 延迟和网络请求）；
  - 全部历史前区预测概率约 0.100–0.200，平均约 0.140；原型网络训练（2965 期）在 Node 中约 0.7 秒完成。
- 忘记密码验证码 UI 流程（无头浏览器实测）：
  - 提交“忘记密码”后进入“重置密码”验证页，标题、按钮文字（验证并设置新密码）、邮箱显示正确；
  - 输入错误验证码提示“验证码无效或已过期，请重新发送”；
  - 未执行真实收信验证，需要 Resend/SMTP 配置完成后测试。
- “全部购买” / 批次分组：一次写入 5 组，`我的彩票` 合并为 1 张卡片 5 行，`purchases.batch_id` 已写入。
- 导出 / 导入：导出 5 条 JSON；导入“5 条重复 + 1 条新记录 + 1 条无效”结果为导入 1 条、跳过 5 条、忽略 1 条；再次导入同一文件全部跳过。

未完成真实验证：

- 真实 SMTP 验证码邮件；
- 找回密码真实收信；
- GitHub Actions 自动同步；
- 真实购买后的中奖状态与邮件通知；
- 线上 GitHub Pages 访问。

---

## 11. 交接检查清单

接手后建议先确认：

- [ ] Supabase 项目是否是 `gndiikuzggsslcrfxvmk`；
- [ ] `draws` 有 2965 期，最新 `26147`；
- [ ] `profiles` / `purchases` 是否包含最新版字段；
- [ ] Auth 当前 Confirm email 状态；
- [ ] 是否还有旧手机号账号；
- [ ] 本地 `serve.py` 能否打开；
- [ ] 注册当前是否走直接注册；
- [ ] 域名 / SMTP / GitHub Actions 是否已配置；
- [ ] 统计频次 / 马尔可夫 / 机器学习 / 深度学习是否都正常。
