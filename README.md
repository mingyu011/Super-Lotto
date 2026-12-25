# Super Lotto

一个手机友好的大乐透数据网页：

- 邮箱 + 密码注册 / 登录
- 支持游客登录：可生成号码、查看开奖记录，不能进入“设置”和“我的彩票”（个人购买记录）
- 可选邮箱验证码、忘记密码、邮箱重置
- 首页 5 种模式：统计频次、马尔可夫、机器学习、深度学习、纯随机
- 训练范围：全部历史 / 近一年 / 近一月 / 近一周
- 生成 1–20 组号码，整组放在一张号码单里，逐组购买/取消
- 号码单支持“全部购买”，同一次生成购买的号码在“我的彩票”里合并成一组显示
- 购买记录自动保存，开奖后服务端结算中奖状态并发送邮件提醒
- 开奖邮件里的“查看详情”会带上一次性登录 token，点击后自动登录并直接进入“我的彩票”
- “我的彩票”支持导出 / 导入 JSON 备份文件（重复记录自动跳过）
- “我的彩票”支持删除单条记录或删除整批生成记录
- 开奖记录支持按期号、按日期搜索（日期用选择器选，支持按日 / 按月 / 按年）
- 设置支持修改头像、昵称、密码，以及注销账户
- 设置页修改密码旁提供“忘记密码？用邮箱验证码重置”
- 每周一、三、六自动同步开奖数据（GitHub Actions）

> 四种预测方法已全部实现：统计频次（频率 + 遗漏加权）、马尔可夫（状态转移概率）、机器学习（逻辑回归多标签分类）、深度学习（小型全连接神经网络）。纯随机作为对照组保留。

## 文件结构

```text
Super Lotto/
├── index.html                         页面
├── styles.css                         样式
├── app.js                             交互 + Supabase 连接
├── config.js                          Supabase URL / Publishable key
├── serve.py                           PyCharm 一键本地预览
├── vendor/supabase.js                 本地打包的 supabase-js UMD
├── assets/favicon.svg
├── supabase/
│   ├── schema.sql                     表结构、RLS、注册触发器、注销函数
│   ├── seed_draws.sql                 2965 期历史开奖（07001 ~ 26147）
│   ├── email_confirm_template.html    注册验证码邮件模板
│   └── email_recovery_template.html   重置密码验证码邮件模板
├── scripts/
│   ├── sync_draws.py                  同步开奖 + 结算中奖 + 发邮件
│   └── apply_sql.py                   通过 Management API 代跑 SQL（可选）
├── .github/workflows/
│   └── sync-draws.yml                 每周一、三、六自动任务
├── .gitignore
├── CHANGELOG.md                       版本更新日志
├── HANDOFF.md                         项目交接文档
├── RESEND_SETUP.md                    Resend 邮件服务详细配置教程
└── README.md
```

交接说明请看 [HANDOFF.md](HANDOFF.md)。

## 版本发布规则

- 版本号格式：`主版本.次版本.补丁版本`，当前版本显示在设置页；
- 日常小更新：补丁位 +1（如 `1.1.0` → `1.1.1`）；
- 较大的功能更新：次版本位 +1，补丁位归零（如 `1.1.2` → `1.2.0`）；
- 主版本位只有明确要求时才增加；
- 每次提交前更新 `config.js` 的 `version` 和 [CHANGELOG.md](CHANGELOG.md)。

## 第一次使用 / 升级后必做

### 1. 重新执行 `schema.sql`

这次升级给数据库加了：

- `profiles.email / nickname / avatar_url`
- `draws.prize_levels`
- `purchases.notified_at`
- `purchases.batch_id / batch_index`（同一次生成的号码归为一批，用于“我的彩票”合并显示）
- `purchases` 的本人删除策略（`purchases_delete_own` + `delete` 权限，用于删除单条/整批记录）
- `delete_my_account()` 注销函数

打开 Supabase 控制台的 **SQL Editor**，执行 [schema.sql](supabase/schema.sql)。脚本可以重复执行，不会删除已有开奖数据。

如果打开页面看到“数据库尚未初始化”的提示，说明表结构还没更新。

### 2. 邮箱验证设置（两种模式）

**测试阶段：关闭 Confirm email，直接注册**

1. **Authentication → Providers → Email**：确认 Email 已启用；
2. **Authentication → Providers → Email → Confirm email**：**关闭**；
3. 网页注册时填写邮箱 + 密码，注册成功会直接登录，不需要 SMTP、不发送验证码。

**需要邮箱验证码时：开启 Confirm email + SMTP**

详细的 Resend 配置步骤（注册账号、验证域名、创建 API Key、测试 SMTP、配置 Supabase 和 GitHub Secrets）请看 [RESEND_SETUP.md](RESEND_SETUP.md)。

1. 在 **Authentication → Providers → Email** 开启 **Confirm email**；
2. 在 **Authentication → Emails → SMTP Settings** 配置自定义 SMTP；
3. 在 **Authentication → Emails → Templates → Confirm signup** 中，把邮件内容改成 [email_confirm_template.html](supabase/email_confirm_template.html) 里的 HTML（核心是 `{{ .Token }}`），主题填 `Super Lotto 注册验证码`；
4. 在 **Authentication → Emails → Templates → Reset Password** 中，把邮件内容改成 [email_recovery_template.html](supabase/email_recovery_template.html)（核心同样是 `{{ .Token }}`），主题填 `Super Lotto 重置密码验证码`。

如果使用 Supabase 默认邮件服务，发送频率有限，只适合测试；正式使用建议配置 Resend、Brevo、SendGrid 等 SMTP。

> 当前测试阶段可以先关闭 Confirm email，直接注册测试其他功能；等域名和 SMTP 配好后再开启。

为什么正式模式需要自定义模板：Supabase 默认的确认注册邮件可能发送“确认链接”，而网页要求用户输入 6 位验证码；模板里必须有 `{{ .Token }}`。

### 3. 配置回调地址

回到 **Authentication → URL Configuration**：

- Site URL：本地开发填 `http://127.0.0.1:8080/`，上线后填 GitHub Pages 地址；
- Redirect URLs：加入：

```text
http://127.0.0.1:8080/
http://127.0.0.1:8080/?reset=1
http://localhost:8080/
http://localhost:8080/?reset=1
https://你的用户名.github.io/仓库名/
https://你的用户名.github.io/仓库名/?reset=1
```

如果找回密码邮件模板同时保留了 `{{ .ConfirmationURL }}`，点击链接会跳转到 `?reset=1`（旧模式兼容）；当前默认走 6 位验证码流程，不需要依赖这个跳转。

### 4. 本地运行

**PyCharm 一键运行（推荐）**

1. 用 PyCharm 打开 `Super Lotto` 文件夹；
2. 在左侧项目树里找到 `serve.py`；
3. 右键 → **Run 'serve'**；
4. 浏览器自动打开 `http://127.0.0.1:8080/`；
5. 测试结束点 Run 窗口的红色 Stop。

`serve.py` 只用 Python 标准库，不需要虚拟环境。

**命令行方式**

```bash
python -m http.server 8080
```

**只看看 UI（不登录）**

```text
http://127.0.0.1:8080/?preview=1
http://127.0.0.1:8080/?preview=1&tab=draws
http://127.0.0.1:8080/?preview=1&tab=tickets
http://127.0.0.1:8080/?preview=1&tab=settings
```

预览只在 localhost / 127.0.0.1 下生效，线上不会开启。

## 注册、验证码、找回密码

- 注册表单：邮箱 + 密码 + 确认密码；
- 如果 Confirm email 开启：注册表单里直接有“验证码”一栏，填写邮箱和密码后点“发送验证码”，Supabase 会向该邮箱发送验证码（需要上面第 2 步的模板）；留在当前注册页输入验证码后点“验证并注册”即可登录，不再跳转；
- 同一个邮箱只能注册一个账号：注册前通过 `email_registered()` 检查，已注册邮箱会提示直接登录；Supabase Auth 本身也以邮箱为唯一账号；
- 验证码输入框支持 6–10 位，以兼容 Supabase 的 Email OTP Length 设置；如果只想要 6 位，到 Supabase `Authentication → Settings` 找到 `Email OTP Length`（位置可能因版本不同）设为 `6`；
- 如果 Confirm email 关闭：提交后直接注册并登录，不发送验证码；
- “重新发送验证码”会再次调用 Supabase；
- 登录页的“忘记密码？”会向邮箱发送 6 位重置验证码，验证后设置新密码（需要 Reset Password 模板包含 `{{ .Token }}`）；
- 旧的 `?reset=1` 邮件链接模式仍然兼容，但当前默认走验证码流程；
- 旧手机号账号仍然留在 `auth.users` 里，需要你到 **Authentication → Users** 手动删除（之前那个手机号账号）。
- 登录页底部有“游客登录”，游客模式不写入账号数据，刷新/退出后恢复登录页；游客不能进入设置和“我的彩票”，也不能购买保存记录。

## 设置页

- 修改头像：选择图片后自动裁剪为 256×256，保存到 `profiles.avatar_url`；
- 修改昵称：写入 `profiles.nickname`；
- 修改密码：先验证当前密码，再调用 Supabase Auth 修改；
- 注销账户：调用数据库函数 `delete_my_account()`，删除本人 `auth.users` 行，并级联删除 profiles / purchases。

## 开奖记录搜索

开奖记录页有两个筛选框：

- 期号：输入 `26147`，支持模糊匹配；
- 日期：分成年 / 月 / 日三个下拉栏，不再手动输入
  - 只选年：显示该年全部；
  - 选了年和月、没选日：默认显示该月全部；
  - 年 + 月 + 日：精确到某一天；
  - 点“清除日期”恢复全部。

两个条件可以同时使用。

## 每周自动更新、中奖结算和邮件提醒

`.github/workflows/sync-draws.yml` 每周一、三、六 22:40（北京时间）运行：

1. 拉取官方接口最新 100 期开奖，upsert 到 `draws`；
2. 对尚未结算的购买记录，按“购买时间之后的下一期”匹配开奖；
3. 按当前七级奖规则计算 `status / prize_level / prize_amount / draw_issue`；
4. 对已开奖但未通知的购买记录发送汇总邮件；
5. 写入 `purchases.notified_at`，避免重复发送。

需要在 GitHub 仓库 **Settings → Secrets and variables → Actions** 添加：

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

说明：

- SMTP 相关配置不填也可以运行，但不会发邮件；中奖状态仍会更新；
- `EMAIL_FROM` 必须是 SMTP 服务商已验证的发件地址；
- `SITE_URL` 填你的网页地址，邮件里的“查看详情”链接会使用它；
- `SUPABASE_SERVICE_ROLE_KEY` 是服务端密钥，只能放 GitHub Secrets，不能放进前端；
- 前端 `config.js` 只放 Publishable key；
- 首次全量历史由 `seed_draws.sql` 导入，后续同步只拉最近 100 期；
- GitHub 仓库 60 天没有活动时，定时 workflow 可能被自动停用，偶尔提交一次或到 Actions 手动点击 Run workflow 即可恢复。

本地也可以测试同步脚本（不写数据库）：

```bash
python scripts/sync_draws.py --dry-run
```

## 数据库表

| 表 | 用途 | RLS |
|---|---|---|
| `profiles` | 邮箱、昵称、头像 | 本人可读写 |
| `draws` | 大乐透全部历史开奖 | 所有人只读 |
| `purchases` | 购买记录、中奖状态、邮件通知时间 | 本人可查询/新增；状态由服务端回填 |

`purchases.status`：`pending` 待开奖 / `won` 已中奖 / `lost` 未中奖。

## 可选：用脚本代跑 SQL

如果不想手动复制 SQL，可以用 Management API 脚本执行（需要 **Personal Access Token**，不是前端的 Publishable key）：

1. Supabase 控制台 → **Account → Access Tokens**，创建一个 PAT（需要 Database read/write 权限）；
2. 在 `Super Lotto` 目录新建 `.env.local`（已在 `.gitignore` 中）：

```text
SUPABASE_ACCESS_TOKEN=sbp_xxxxxxxxx
SUPABASE_PROJECT_REF=gndiikuzggsslcrfxvmk
```

3. 执行：

```bash
python scripts/apply_sql.py
```

> PAT 是高权限凭据，不要提交到 Git，也不要发到聊天里。用完后去控制台撤销。

## 安全注意

- 前端只使用 `supabasePublishableKey`（等价于旧版 anon public key）；
- `service_role` / Secret key 绝对不能写进 `config.js`、HTML 或 Git 公开仓库；
- RLS 必须开启，否则拿到 publishable key 的人可以读写所有表；
- 不要提交 `.env`、数据库连接串或任何个人密钥；
- Supabase 免费项目 7 天无活动可能被暂停，控制台点恢复即可，数据不会丢。

## 下一步

1. 继续优化机器学习和深度学习模型，评估是否需要后端训练；
2. 给“我的彩票”增加删除/备注/统计；
3. 如果国内访问 Supabase 较慢，再评估托管和后端方案。
