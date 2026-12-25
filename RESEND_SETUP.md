# Resend 邮件配置教程（Super Lotto）

这份教程按顺序做完，就能启用三条邮件链路：

1. 注册时发送 6 位邮箱验证码；
2. 忘记密码时发送 6 位重置验证码；
3. 开奖后由 GitHub Actions 发送开奖通知邮件。

三条链路都使用 Resend，但配置位置不同，先看清这张表：

| 邮件 | 谁来发送 | 配置在哪里 |
|---|---|---|
| 注册验证码 | Supabase Auth | Supabase 控制台 → 自定义 SMTP |
| 忘记密码验证码 | Supabase Auth | Supabase 控制台 → 自定义 SMTP |
| 开奖通知邮件 | `scripts/sync_draws.py` | GitHub 仓库 Secrets |

注意：开奖邮件是**通知邮件**，不是验证码；如果只是要“开奖提醒”，按第 7 节配置即可。

---

## 0. 准备东西

- 一个 Resend 账号；
- 一个自己的域名（例如 `yourdomain.com`）；
- 域名 DNS 管理后台的登录权限（Cloudflare、阿里云、腾讯云、Namecheap 等都可以）；
- Supabase 项目控制台权限；
- 如果用自动开奖邮件，还需要项目已经推到 GitHub。

> 没有域名也能临时测试，但只能用 `onboarding@resend.dev` 发送，并且只能发到注册 Resend 的那个邮箱。正式上线必须使用自己的域名。

---

## 1. 注册 Resend

1. 打开 [resend.com](https://resend.com)，注册并登录；
2. 按提示验证你的登录邮箱；
3. 进入 Dashboard。

---

## 2. 添加并验证域名

1. 左侧 **Domains** → **Add Domain**；
2. 输入域名，例如 `yourdomain.com`（不要带 `https://`）；
3. 选择 Region（就近选择，例如 `us-east-1`、`ap-northeast-1` 等）；
4. 点击 **Add**，Resend 会给出几条 DNS 记录。

这些记录通常包含：

- 一条 MX 记录（Host 常见是 `send`）；
- 一条 SPF 的 TXT 记录；
- 一条 DKIM 的 TXT 记录（Host 包含 `resend._domainkey` 之类）；
- 可能还有一条 DMARC TXT 记录（可选）。

**操作原则：以 Resend 页面实际显示的记录为准，逐条复制到你的 DNS 后台。**

如果 DNS 用的 Cloudflare：

- 这些记录不要开启代理（橙色云朵要关掉，使用 DNS only）；
- Host 不要多写或少写域名后缀，按 Resend 给的 Host 填；
- TXT 值不要加多余引号。

添加完成后回 Resend 页面等待状态变成 **Verified**，通常几分钟，DNS 生效可能更久。

### 发件地址

域名验证通过后，发件地址可以在该域名下选一个，例如：

```text
Super Lotto <noreply@yourdomain.com>
```

这个地址后面会分别填到 Supabase 和 GitHub Secrets 里。

---

## 3. 创建 Resend API Key

1. Resend 左侧 **API Keys** → **Create API Key**；
2. 名称可写 `super-lotto-supabase`；
3. 权限选 **Sending access**（发信权限）即可；
4. Domain 选择刚才验证的域名；
5. 创建后立刻复制 `re_...` 开头的密钥，页面只显示一次。

这个 `re_` 密钥有两处用途：

- 填到 Supabase 的 SMTP 密码栏；
- 填到 GitHub Actions 的 `SMTP_PASSWORD` secret。

注意：Resend API Key 不是 Supabase 的 publishable key，也不是 service_role key；不要写进 `config.js` 或前端代码。

---

## 4. 先用 Python 测试 Resend SMTP

在本地测试 Resend 的 SMTP 是否可用：

```python
import smtplib
import ssl
from email.message import EmailMessage

msg = EmailMessage()
msg["From"] = "Super Lotto <noreply@yourdomain.com>"
msg["To"] = "你的收件邮箱@example.com"
msg["Subject"] = "Super Lotto SMTP 测试"
msg.set_content("Resend SMTP 可以正常发信。")

ctx = ssl.create_default_context()
with smtplib.SMTP_SSL("smtp.resend.com", 465, context=ctx, timeout=30) as server:
    server.login("resend", "re_你的API_KEY")
    server.send_message(msg)
```

连接参数：

```text
SMTP Host: smtp.resend.com
SMTP Port: 465（SSL）
SMTP Username: resend
SMTP Password: re_...（Resend API Key）
From: noreply@yourdomain.com 或 Super Lotto <noreply@yourdomain.com>
```

如果 465 端口被网络拦截，改成：

```python
with smtplib.SMTP("smtp.resend.com", 587, timeout=30) as server:
    server.starttls(context=ctx)
    server.login("resend", "re_你的API_KEY")
    server.send_message(msg)
```

收到测试邮件后再继续。

---

## 5. Supabase 配置自定义 SMTP

进入 Supabase 控制台 → 你的项目 → **Authentication**：

1. 找到 **Emails → SMTP Settings**（有些控制台版本在 **Providers → Email** 页面底部）；
2. 打开 **Enable Custom SMTP**；
3. 填写：

```text
SMTP Host: smtp.resend.com
SMTP Port: 465
SMTP Username: resend
SMTP Password: re_你的API_KEY
Sender email: noreply@yourdomain.com
Sender name: Super Lotto
```

4. 保存。

如果保存时报错，先检查：

- 发件域名是否已在 Resend 显示 Verified；
- 密码是不是 `re_` API Key；
- 端口 465 不行就试 587；
- 发件地址是否属于已验证域名。

> 默认的 Supabase 邮件服务每小时发送次数很少，只适合测试；配好自定义 SMTP 后，注册验证码和找回密码验证码都会走 Resend。

另外，如果希望验证码有效期和邮件文案里的“10 分钟”一致，可在 Supabase 的 Authentication → Settings 里查找 **Email OTP Expiration**，设置为 600 秒（不同版本界面名称可能不同）。

---

## 6. 注册验证码

### 6.1 Supabase 开启 Confirm email

**Authentication → Providers → Email**：

- 确认 Email 已启用；
- 打开 **Confirm email**（确认邮箱）；
- 保存。

开启后：

- 注册时 Supabase 会发送验证码；
- 用户输入 6 位验证码后才完成验证并登录；
- 关闭时注册后直接登录（当前测试模式就是这个状态）。

### 6.2 替换注册邮件模板

**Authentication → Emails → Templates → Confirm signup**：

- Subject 填：

```text
Super Lotto 注册验证码
```

- Body 填 [supabase/email_confirm_template.html](supabase/email_confirm_template.html) 的全部 HTML。

模板核心是一定要保留：

```html
{{ .Token }}
```

它会被替换成 6 位验证码。只保留默认的 `{{ .ConfirmationURL }}` 是不行的，因为网页需要用户输入验证码，而不是点击链接。

### 6.3 应用侧流程

代码已经改成注册页内验证，不跳转：

1. 注册表单直接有“验证码”一栏和“发送验证码”按钮；
2. 填好邮箱、密码、确认密码后点“发送验证码” → 调用 `signUp` 发送验证码（再次点击会调用 `resend`）；
3. 页面留在注册页，输入验证码后点“验证并注册” → 调用 `verifyOtp({ type: 'signup' })`；
4. 验证成功 → 自动登录；
5. 如果直接点“注册”而没点“发送验证码”，会先发送验证码并留在当前页提示输入验证码。

验证码输入框支持 6–10 位；如果希望验证码固定为 6 位，到 Supabase 控制台
`Authentication → Settings`（不同版本位置可能不同）找到 **Email OTP Length** 改成 `6`。

重置成功后，登录页如果提示邮箱未验证，会自动重发验证码并跳到验证页。

---

## 7. 忘记密码验证码

代码已经改成 6 位验证码流程（不是链接）：

1. 登录页点“忘记密码？”；
2. 输入注册邮箱，点“发送验证码”；
3. 页面进入“重置密码”验证页；
4. 输入邮件里的 6 位验证码；
5. 验证成功后设置新密码；
6. 用新密码登录。

### 7.1 替换 Reset Password 模板

**Authentication → Emails → Templates → Reset Password**：

- Subject 填：

```text
Super Lotto 重置密码验证码
```

- Body 填 [supabase/email_recovery_template.html](supabase/email_recovery_template.html) 的全部 HTML。

同样必须保留：

```html
{{ .Token }}
```

如果模板里只有默认的 `ConfirmationURL`，用户收到的会是链接而不是验证码，页面就会一直卡在验证码界面。

### 7.2 检查 URL Configuration

虽然现在忘记密码走验证码，不再依赖邮件链接，但项目的 **Authentication → URL Configuration** 仍建议保留：

```text
Site URL: http://127.0.0.1:8080/
Redirect URLs:
http://127.0.0.1:8080/
http://127.0.0.1:8080/?reset=1
http://localhost:8080/
http://localhost:8080/?reset=1
```

上线后换成 GitHub Pages 的地址。

由于代码里仍然保留了 `?reset=1` 链接模式的兼容逻辑，如果以后想同时支持“链接重置”，也可以在模板里同时放 `{{ .Token }}` 和 `{{ .ConfirmationURL }}`；不过当前默认使用验证码流程。

---

## 8. 开奖通知邮件（GitHub Actions）

开奖邮件由 `scripts/sync_draws.py` 发送，复用 Resend SMTP；不是 Supabase Auth 发的。

### 8.1 GitHub Secrets

仓库 → **Settings → Secrets and variables → Actions**，添加：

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

Resend 对应值：

```text
SUPABASE_URL=https://你的项目ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=Supabase 的 service_role key

SMTP_HOST=smtp.resend.com
SMTP_PORT=465
SMTP_USER=resend
SMTP_PASSWORD=re_你的API_KEY
EMAIL_FROM=Super Lotto <noreply@yourdomain.com>
SITE_URL=https://你的用户名.github.io/仓库名/
```

安全提醒：

- `SUPABASE_SERVICE_ROLE_KEY` 是服务端密钥，只能放 GitHub Secrets，不能放前端；
- `SMTP_PASSWORD` 是 Resend API Key，也不能提交到仓库；
- `EMAIL_FROM` 必须使用已验证域名下的发件地址。

### 8.2 工作流

`.github/workflows/sync-draws.yml` 在每周一、三、六 22:40（北京时间）自动运行，也可以到 GitHub 仓库的 **Actions → Sync Super Lotto draws → Run workflow** 手动执行一次。

脚本流程：

1. 同步最新开奖数据；
2. 结算待开奖的购买记录；
3. 给已开奖且 `notified_at` 为空的购买记录发送汇总邮件；
4. 发送成功后写入 `notified_at`，避免重复发送。

邮件里的“查看详情”会由脚本通过 Supabase Admin API 生成一次性登录 token，点击后自动登录并跳到“我的彩票”页面；需要 `SUPABASE_SERVICE_ROLE_KEY`、`SITE_URL` 和 Supabase URL Configuration 已配置好。生成失败时会退回普通网站链接。

如果暂时没有已开奖且未通知的购买记录，运行日志会显示“没有需要发送开奖邮件的新购买记录”，这是正常的。

---

## 9. 完整测试顺序

1. Python 测试脚本能通过 Resend SMTP 收到一封测试邮件；
2. Supabase 配置好自定义 SMTP；
3. Supabase 开启 Confirm email，替换 Confirm signup 模板；
4. 用真实邮箱在网页注册 → 收到注册验证码 → 验证成功 → 登录；
5. 退出登录 → 忘记密码 → 收到重置验证码 → 验证 → 设置新密码 → 重新登录；
6. 配好 GitHub Secrets，手动运行一次 Actions，确认没有报错；
7. 到 Resend 控制台 **Logs / Emails** 查看发送记录和失败原因；
8. 检查垃圾邮件目录，确认发件域名 SPF/DKIM 验证通过。

---

## 10. 常见问题排查

| 现象 | 可能原因 | 处理 |
|---|---|---|
| Supabase 报 "Error sending confirmation email" / "Error sending recovery email" | SMTP 配置不对、密码不对、发件域名未验证 | 检查 Host/Port/Username/Password/Sender；先跑第 4 步 Python 测试 |
| Resend 报 403 "domain is not verified" | 域名 DNS 记录未生效 | 回 Resend → Domains 查看是否 Verified，检查 DNS |
| 535 Authentication failed | 用户名或密码错误 | Username 必须是 `resend`，Password 必须是 `re_...` API Key，不是 Resend 登录密码 |
| 收到邮件但是链接不是验证码 | 模板没放 `{{ .Token }}` | 用 `supabase/email_confirm_template.html` / `email_recovery_template.html` 替换对应模板 |
| 验证码输入后无效/过期 | 验证码过期、输错、或用了旧验证码 | 重新发送验证码；检查 Email OTP Expiration 设置 |
| 只能发给自己，不能发别人 | 还在用 `onboarding@resend.dev` 测试地址 | 验证自己的域名，发件地址改成已认证域名 |
| 收件箱收不到 | 进了垃圾箱或域名信誉低 | 查垃圾箱；检查 Resend Logs；补上 DMARC 等 DNS 记录 |
| GitHub Actions 没有发邮件 | Secrets 未填、发件地址不是已验证域名、没有待通知记录 | 检查 Actions 日志和 Secrets；确认购买记录已结算且 `notified_at` 为空 |
| 免费额度不足 | Resend 免费计划有每日/每月限制 | 以 Resend 官网定价为准，必要时升级 |

---

## 11. 安全和注意事项

- Resend API Key 只放在 Supabase 控制台、GitHub Secrets 和本机环境变量里，禁止写进 `config.js`、HTML、前端 JS 或聊天记录；
- 建议给 Supabase 和 GitHub Actions 分别创建不同的 Resend API Key，方便单独撤销；
- 发送域名建议同时配置 SPF、DKIM，最好再加 DMARC，提高送达率；
- 不要用个人 QQ 邮箱做正式发件地址，容易进垃圾箱且可能被限制；
- 修改 Confirm email 后，旧的未验证账号可能会在登录时被要求重新验证，这是正常现象。
