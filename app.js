/* Super Lotto · app.js
 * UI framework + Supabase Auth (email/password) + profile + purchase history.
 * 预测算法目前仍是占位实现；接入算法时替换 generateNumbers() 即可。
 */
(function () {
  'use strict';

  const CFG = window.SUPER_LOTTO_CONFIG || {};
  const supabaseLib = window.supabase;
  const sb = supabaseLib && typeof supabaseLib.createClient === 'function'
    ? supabaseLib.createClient(CFG.supabaseUrl, CFG.supabasePublishableKey)
    : null;

  const METHODS = [
    { id: 'stat', name: '统计频次', desc: '冷热 · 遗漏 · 分布', icon: 'i-chart' },
    { id: 'markov', name: '马尔可夫', desc: '状态转移 · 概率', icon: 'i-markov' },
    { id: 'ml', name: '机器学习', desc: '特征 · 多标签分类', icon: 'i-cpu' },
    { id: 'dl', name: '深度学习', desc: '序列模式 · 权重', icon: 'i-layers' },
    { id: 'random', name: '纯随机', desc: '完全随机 · 对照组', icon: 'i-dice' }
  ];

  const RANGES = [
    { id: 'all', label: '全部历史' },
    { id: '1y', label: '近一年' },
    { id: '1m', label: '近一月' },
    { id: '1w', label: '近一周' }
  ];

  const METHOD_MAP = Object.fromEntries(METHODS.map((m) => [m.id, m]));
  const RANGE_MAP = Object.fromEntries(RANGES.map((r) => [r.id, r]));

  const AUTH_VIEWS = ['login', 'register', 'verify', 'forgot', 'reset'];

  let authSettingsPromise = null;

  const state = {
    user: null,
    profile: null,
    purchases: [],
    latestDraw: null,
    draws: [],
    drawsTotal: 0,
    drawsLoaded: false,
    drawsLoading: false,
    drawHistoryCache: {},
    drawSearch: '',
    drawDateSearch: '',
    generated: [],
    generationInfo: null,
    selectedMethod: 'stat',
    selectedRange: 'all',
    groupCount: 5,
    ticketFilter: 'all',
    purchasesLoaded: false,
    authSettings: null,
    authSettingsLoading: false,
    authSettingsError: '',
    authView: 'login',
    pendingVerificationEmail: '',
    verifyPurpose: 'signup',
    registerCodeEmail: '',
    registerCodePassword: '',
    pendingAvatar: null,
    preview: false,
    guest: false
  };

  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function makeUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function toNumberArray(value) {
    if (Array.isArray(value)) return value.map(Number).filter(Number.isFinite);
    if (typeof value === 'string') {
      return value
        .replace(/[{}]/g, '')
        .split(',')
        .map((v) => Number(v.trim()))
        .filter(Number.isFinite);
    }
    return [];
  }

  function formatCount(value) {
    if (value == null || value === '') return '—';
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString('zh-CN') : String(value);
  }

  function formatPool(value) {
    if (value == null || value === '') return '—';
    const n = Number(value);
    if (!Number.isFinite(n) || n === 0) return '—';
    if (n >= 100000000) return `${(n / 100000000).toFixed(2)} 亿`;
    if (n >= 10000) return `${(n / 10000).toFixed(1)} 万`;
    return `¥${n.toLocaleString('zh-CN')}`;
  }

  function formatAmount(value) {
    if (value == null || value === '') return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return String(value);
    if (n >= 100000000) return `${(n / 100000000).toFixed(2)} 亿`;
    if (n >= 10000) return `${(n / 10000).toFixed(1)} 万`;
    return `¥${n.toLocaleString('zh-CN')}`;
  }

  function formatDateCN(value) {
    if (!value) return '—';
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return String(value);
    const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${weekdays[date.getDay()]}`;
  }

  function formatDateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  function nextDrawDate() {
    const days = [1, 3, 6];
    const now = new Date();
    for (let offset = 0; offset < 8; offset += 1) {
      const date = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + offset,
        21,
        25,
        0,
        0
      );
      if (days.includes(date.getDay()) && date > now) return date;
    }
    return null;
  }

  function nextDrawLabel() {
    const date = nextDrawDate();
    if (!date) return '—';
    const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return `${pad2(date.getMonth() + 1)}月${pad2(date.getDate())}日 ${weekdays[date.getDay()]} 21:25`;
  }

  function setNextDrawLabel() {
    const el = $('heroNextDraw');
    if (el) el.textContent = nextDrawLabel();
  }

  function toast(message, tone = '') {
    const el = $('toast');
    if (!el) return;
    el.textContent = message;
    el.className = `toast show${tone ? ` ${tone}` : ''}`;
    window.clearTimeout(toast._timer);
    toast._timer = window.setTimeout(() => {
      el.className = 'toast';
    }, 2800);
  }

  function setLoading(button, loading) {
    if (!button) return;
    button.classList.toggle('loading', loading);
    button.disabled = loading;
  }

  function isMissingTable(error) {
    const raw = String((error && (error.message || error.details || error.code)) || '');
    return Boolean(
      error &&
      (error.code === '42P01' ||
        error.code === '42703' ||
        error.code === 'PGRST204' ||
        error.code === 'PGRST205' ||
        raw.includes('Could not find the table') ||
        (raw.includes('relation') && raw.includes('does not exist')) ||
        (raw.includes('column') && raw.includes('does not exist')))
    );
  }

  function friendlyError(error, fallback) {
    const raw = String(
      (error && (error.message || error.error_description || error.msg)) || error || ''
    );
    const lowered = raw.toLowerCase();

    if (lowered.includes('invalid login credentials')) return '邮箱或密码不正确';
    if (lowered.includes('email not confirmed')) return '邮箱还没有完成验证';
    if (lowered.includes('user already registered') || lowered.includes('already been registered')) {
      return '该邮箱已经注册过，请直接登录';
    }
    if (lowered.includes('password should be at least') || lowered.includes('password is too short')) {
      return '密码至少需要 6 位';
    }
    if (lowered.includes('unable to validate email') || lowered.includes('invalid email')) {
      return '邮箱格式不正确';
    }
    if (
      lowered.includes('rate limit') ||
      lowered.includes('too many requests') ||
      lowered.includes('over_email_send_rate_limit')
    ) {
      return '发送太频繁，请稍后再试';
    }
    if (lowered.includes('token has expired') || lowered.includes('invalid token') || lowered.includes('otp')) {
      return '验证码无效或已过期，请重新发送';
    }
    if (lowered.includes('error sending') && (lowered.includes('email') || lowered.includes('smtp'))) {
      return '邮件发送失败，请检查 Supabase 的 SMTP 配置';
    }
    if (lowered.includes('signups are disabled') || lowered.includes('signups not allowed')) {
      return '当前关闭了新用户注册，请到 Supabase Authentication 开启允许注册';
    }
    if (lowered.includes('failed to fetch') || lowered.includes('networkerror') || lowered.includes('load failed')) {
      return '无法连接到服务器，请稍后重试';
    }
    if (isMissingTable(error)) return '数据库表尚未创建，请先执行 supabase/schema.sql';
    return raw ? `${fallback}：${raw}` : fallback;
  }

  function isNetworkError(error) {
    const raw = String(
      (error && (error.message || error.error_description || error.msg)) || error || ''
    ).toLowerCase();
    return (
      raw.includes('failed to fetch') ||
      raw.includes('networkerror') ||
      raw.includes('load failed') ||
      raw.includes('fetch failed')
    );
  }

  async function authCallWithRetry(call, attempts = 4) {
    let result = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        result = await call();
      } catch (error) {
        result = { data: null, error };
      }
      if (!result || !result.error || !isNetworkError(result.error) || attempt === attempts - 1) {
        return result;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 1000 * (attempt + 1)));
    }
    return result;
  }

  function showSetupBanner() {
    const banner = $('setupBanner');
    if (banner) banner.classList.remove('hidden');
  }

  function showBatchColumnsBanner() {
    const banner = $('setupBanner');
    if (!banner) return;
    const span = banner.querySelector('span');
    if (span) {
      span.innerHTML = '购买记录缺少批次字段：请在 Supabase SQL Editor 重新执行 <b>supabase/schema.sql</b>（不会删除现有数据），然后刷新页面；“我的彩票”即可按批次合并显示。';
    }
    banner.classList.remove('hidden');
  }

  function getAppUrl() {
    return `${window.location.origin}${window.location.pathname}`;
  }

  async function fetchWithTimeout(url, options, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      window.clearTimeout(timer);
    }
  }

  function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
  }

  function displayName(profile, user) {
    const email = (profile && profile.email) || (user && user.email) || '';
    return (profile && profile.nickname) || email.split('@')[0] || 'User';
  }

  async function emailAlreadyRegistered(email) {
    try {
      const { data, error } = await sb.rpc('email_registered', { p_email: email });
      if (error) return null;
      return data === true;
    } catch {
      return null;
    }
  }

  /* -------------------------------------------------------------------------
     Auth views
     ------------------------------------------------------------------------- */

  function clearAuthError() {
    const el = $('authError');
    if (!el) return;
    el.textContent = '';
    el.classList.add('hidden');
  }

  function setAuthError(message) {
    const el = $('authError');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
  }

  function updateSetupWarn() {
    const warn = $('authSetupWarn');
    if (!warn) return;
    const settings = state.authSettings;
    let message = '';
    if (['register', 'verify', 'forgot'].includes(state.authView)) {
      if (!settings) {
        message = '';
      } else if (settings.external && settings.external.email === false) {
        message = 'Email 登录未启用，请到 Authentication → Providers 开启 Email。';
      } else if (state.authView !== 'forgot' && settings.disable_signup === true) {
        message = '当前关闭了新用户注册，请到 Authentication 开启允许注册。';
      }
    }
    warn.classList.toggle('hidden', !message);
    if (message) {
      const span = warn.querySelector('span');
      if (span) span.textContent = message;
    }
  }

  function setAuthView(view) {
    const target = AUTH_VIEWS.includes(view) ? view : 'login';
    state.authView = target;

    const showTabs = target === 'login' || target === 'register';
    $('authTabs').classList.toggle('hidden', !showTabs);
    $$('.auth-tab').forEach((tab) => {
      const active = tab.dataset.authTab === target;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const forms = {
      login: 'loginForm',
      register: 'registerForm',
      verify: 'verifyForm',
      forgot: 'forgotForm',
      reset: 'resetForm'
    };
    Object.entries(forms).forEach(([name, id]) => {
      $(id).classList.toggle('hidden', name !== target);
    });

    if (target === 'verify') {
      $('verifyEmailDisplay').textContent = state.pendingVerificationEmail || '—';
      const recovery = state.verifyPurpose === 'recovery';
      const title = $('verifyTitle');
      if (title) title.textContent = recovery ? '重置密码' : '验证邮箱';
      const submit = $('verifySubmit');
      if (submit) submit.textContent = recovery ? '验证并设置新密码' : '验证并登录';
      const input = $('verifyCode');
      if (input) input.value = '';
    }
    if (target === 'forgot' && state.pendingVerificationEmail && !$('forgotEmail').value) {
      $('forgotEmail').value = state.pendingVerificationEmail;
    }
    clearAuthError();
    updateSetupWarn();
  }

  function showAuthScreen(view = 'login') {
    $('bootLoader').classList.add('hidden');
    $('app').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
    setAuthView(view);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function showApp() {
    $('bootLoader').classList.add('hidden');
    $('authScreen').classList.add('hidden');
    $('app').classList.remove('hidden');
  }

  function applyGuestUi(isGuest) {
    $$('.tab-btn').forEach((button) => {
      if (button.dataset.tab === 'tickets' || button.dataset.tab === 'settings') {
        button.classList.toggle('hidden', isGuest);
      }
    });
    const chip = $('userChip');
    if (chip) {
      chip.title = isGuest ? '退出游客模式' : '账号设置';
      const small = chip.querySelector('.user-chip-copy small');
      if (small) small.textContent = isGuest ? '点击退出游客' : '我的账号';
    }
  }

  function leaveGuestMode() {
    state.guest = false;
    state.user = null;
    state.preview = false;
    applyGuestUi(false);
    resetUserState();
    showAuthScreen('login');
  }

  function handleGuestLogin() {
    state.guest = true;
    state.preview = false;
    state.user = null;
    resetUserState();
    state.user = {
      id: 'guest',
      email: '',
      created_at: new Date().toISOString()
    };
    state.profile = {
      id: 'guest',
      email: '',
      nickname: '游客',
      avatar_url: null,
      created_at: state.user.created_at
    };
    applyGuestUi(true);
    showApp();
    switchTab('home');
    renderProfile();
    renderHero();
    setNextDrawLabel();
    loadLatestDraw();
    toast('已进入游客模式', 'success');
  }

  async function checkAuthSettings() {
    if (!sb) return null;
    if (authSettingsPromise) return authSettingsPromise;

    state.authSettingsLoading = true;
    state.authSettingsError = '';
    updateSetupWarn();

    authSettingsPromise = (async () => {
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await fetchWithTimeout(
            `${CFG.supabaseUrl}/auth/v1/settings`,
            { headers: { apikey: CFG.supabasePublishableKey } },
            10000
          );
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const settings = await response.json();
          state.authSettings = settings;
          state.authSettingsError = '';
          return settings;
        } catch (error) {
          lastError = error;
          if (attempt === 0) {
            await new Promise((resolve) => window.setTimeout(resolve, 500));
          }
        }
      }
      state.authSettingsError = lastError ? (lastError.message || String(lastError)) : 'unknown';
      console.error('Supabase Auth settings 读取失败:', lastError);
      return null;
    })();

    try {
      return await authSettingsPromise;
    } finally {
      authSettingsPromise = null;
      state.authSettingsLoading = false;
      updateSetupWarn();
    }
  }

  function authSettingsReady(settings) {
    if (!settings) return '无法读取 Supabase Auth 配置。请确认通过 http://127.0.0.1:8080/ 打开并检查网络。';
    if (settings.external && settings.external.email === false) {
      return 'Email 登录未启用，请到 Authentication → Providers 开启 Email。';
    }
    if (settings.disable_signup === true) {
      return '当前关闭了新用户注册，请到 Authentication 开启允许注册。';
    }
    return '';
  }

  async function onSignedIn() {
    const { data, error } = await sb.auth.getSession();
    if (error || !data.session || !data.session.user) {
      showAuthScreen('login');
      return;
    }
    state.user = data.session.user;
    state.preview = false;
    state.guest = false;
    state.pendingVerificationEmail = '';
    applyGuestUi(false);
    resetUserState();
    showApp();
    switchTab('home');
    await loadUserData();
  }

  function resetUserState() {
    state.profile = null;
    state.purchases = [];
    state.purchasesLoaded = false;
    state.latestDraw = null;
    state.draws = [];
    state.drawsTotal = 0;
    state.drawsLoaded = false;
    state.drawsLoading = false;
    state.drawHistoryCache = {};
    state.drawSearch = '';
    state.drawDateSearch = '';
    state.generated = [];
    state.generationInfo = null;
    state.selectedMethod = 'stat';
    state.selectedRange = 'all';
    state.groupCount = 5;
    state.ticketFilter = 'all';
    state.pendingAvatar = null;
    state.verifyPurpose = 'signup';

    $('drawSearch').value = '';
    clearDrawDateInputs();
    $('drawDateHint').classList.add('hidden');
    state.registerCodeEmail = '';
    state.registerCodePassword = '';
    $('registerCode').value = '';
    $('registerSubmit').textContent = '注册';
    $('registerSendCode').textContent = '发送验证码';
    $('resultsSection').classList.add('hidden');
    $('generatedList').innerHTML = '';
    $('nicknameInput').value = '';
    $('currentPassword').value = '';
    $('newPassword').value = '';
    $('confirmNewPassword').value = '';

    renderMethods();
    renderRange();
    renderGroupCount();
    renderPurchases();
    renderHero();
    renderProfile();
    renderGenerated();
  }

  /* -------------------------------------------------------------------------
     Auth handlers
     ------------------------------------------------------------------------- */

  async function handleLoginSubmit(event) {
    event.preventDefault();
    clearAuthError();
    const email = $('loginEmail').value.trim().toLowerCase();
    const password = $('loginPassword').value;
    if (!validEmail(email)) return setAuthError('请输入正确的邮箱');
    if (!password) return setAuthError('请输入密码');

    const button = $('loginSubmit');
    setLoading(button, true);
    try {
      const { error } = await authCallWithRetry(() =>
        sb.auth.signInWithPassword({ email, password })
      );
      if (error) {
        if (String(error.message || '').toLowerCase().includes('email not confirmed')) {
          state.pendingVerificationEmail = email;
          state.verifyPurpose = 'signup';
          try {
            await sb.auth.resend({
              type: 'signup',
              email,
              options: { emailRedirectTo: getAppUrl() }
            });
          } catch (resendError) {
            console.warn(resendError);
          }
          setAuthView('verify');
          setAuthError('邮箱还没有完成验证，验证码已重新发送。');
          return;
        }
        throw error;
      }
      $('loginPassword').value = '';
      await onSignedIn();
      toast('登录成功', 'success');
    } catch (error) {
      setAuthError(friendlyError(error, '登录失败'));
    } finally {
      setLoading(button, false);
    }
  }

  async function handleRegisterSubmit(event) {
    event.preventDefault();
    clearAuthError();
    const email = $('registerEmail').value.trim().toLowerCase();
    const password = $('registerPassword').value;
    const password2 = $('registerPassword2').value;
    const code = $('registerCode').value.replace(/\D/g, '').slice(0, 10);

    if (!validEmail(email)) return setAuthError('请输入正确的邮箱');
    if (password.length < 6) return setAuthError('密码至少需要 6 位');
    if (password !== password2) return setAuthError('两次输入的密码不一致');

    const button = $('registerSubmit');
    setLoading(button, true);
    try {
      if (state.registerCodeEmail === email) {
        if (!/^\d{6,10}$/.test(code)) {
          setAuthError('请输入邮箱中的验证码');
          return;
        }
        const { error } = await authCallWithRetry(() =>
          sb.auth.verifyOtp({ email, token: code, type: 'signup' })
        );
        if (error) throw error;
        if (password !== state.registerCodePassword) {
          const { error: updateError } = await sb.auth.updateUser({ password });
          if (updateError) throw updateError;
        }
        state.registerCodeEmail = '';
        state.registerCodePassword = '';
        state.pendingVerificationEmail = '';
        $('registerPassword').value = '';
        $('registerPassword2').value = '';
        $('registerCode').value = '';
        $('registerSubmit').textContent = '注册';
        await onSignedIn();
        toast('注册成功', 'success');
        return;
      }

      const registered = await emailAlreadyRegistered(email);
      if (registered) {
        setAuthError('该邮箱已经注册过，请直接登录；如果还没完成邮箱验证，登录时会重新发送验证码。');
        return;
      }

      const { data, error } = await authCallWithRetry(() =>
        sb.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: getAppUrl() }
        })
      );
      if (error) throw error;

      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setAuthError('该邮箱已注册，请直接登录，或使用“忘记密码”。');
        return;
      }

      if (data.session) {
        $('registerPassword').value = '';
        $('registerPassword2').value = '';
        $('registerCode').value = '';
        await onSignedIn();
        toast('注册成功', 'success');
        return;
      }

      state.registerCodeEmail = email;
      state.registerCodePassword = password;
      state.pendingVerificationEmail = email;
      state.verifyPurpose = 'signup';
      $('registerCode').value = '';
      $('registerSubmit').textContent = '验证并注册';
      setAuthError(`验证码已发送到 ${email}，请输入验证码后再次点击“验证并注册”。`);
      $('registerCode').focus();
    } catch (error) {
      setAuthError(friendlyError(error, '注册失败'));
    } finally {
      setLoading(button, false);
    }
  }

  async function handleSendRegisterCode() {
    clearAuthError();
    const email = $('registerEmail').value.trim().toLowerCase();
    const password = $('registerPassword').value;
    const password2 = $('registerPassword2').value;

    if (!validEmail(email)) return setAuthError('请输入正确的邮箱');
    if (password.length < 6) return setAuthError('密码至少需要 6 位');
    if (password !== password2) return setAuthError('两次输入的密码不一致');

    const button = $('registerSendCode');
    button.disabled = true;
    button.textContent = '发送中…';
    try {
      if (state.registerCodeEmail === email) {
        const { error } = await authCallWithRetry(() =>
          sb.auth.resend({
            type: 'signup',
            email,
            options: { emailRedirectTo: getAppUrl() }
          })
        );
        if (error) throw error;
      } else {
        const registered = await emailAlreadyRegistered(email);
        if (registered) {
          setAuthError('该邮箱已经注册过，请直接登录；如果还没完成邮箱验证，登录时会重新发送验证码。');
          return;
        }
        const { data, error } = await authCallWithRetry(() =>
          sb.auth.signUp({
            email,
            password,
            options: { emailRedirectTo: getAppUrl() }
          })
        );
        if (error) throw error;
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setAuthError('该邮箱已注册，请直接登录，或使用“忘记密码”。');
          return;
        }
        if (data.session) {
          $('registerPassword').value = '';
          $('registerPassword2').value = '';
          $('registerCode').value = '';
          await onSignedIn();
          toast('注册成功', 'success');
          return;
        }
      }
      state.registerCodeEmail = email;
      state.registerCodePassword = password;
      state.pendingVerificationEmail = email;
      state.verifyPurpose = 'signup';
      $('registerCode').value = '';
      $('registerSubmit').textContent = '验证并注册';
      setAuthError(`验证码已发送到 ${email}，请输入验证码后点击“验证并注册”。`);
      $('registerCode').focus();
    } catch (error) {
      setAuthError(friendlyError(error, '发送验证码失败'));
    } finally {
      button.disabled = false;
      button.textContent = '发送验证码';
    }
  }

  async function handleVerifySubmit(event) {
    event.preventDefault();
    clearAuthError();
    const email = state.pendingVerificationEmail;
    const code = $('verifyCode').value.replace(/\D/g, '').slice(0, 10);
    if (!email) {
      setAuthView('login');
      return setAuthError('请先填写邮箱并重新注册');
    }
    if (!/^\d{6,10}$/.test(code)) return setAuthError('请输入邮箱中的验证码');

    const button = $('verifySubmit');
    setLoading(button, true);
    const purpose = state.verifyPurpose === 'recovery' ? 'recovery' : 'signup';
    try {
      const { error } = await authCallWithRetry(() =>
        sb.auth.verifyOtp({ email, token: code, type: purpose })
      );
      if (error) throw error;
      if (purpose === 'recovery') {
        state.verifyPurpose = 'signup';
        showAuthScreen('reset');
        setAuthError('验证成功，请设置新密码。');
        return;
      }
      await onSignedIn();
      toast('邮箱验证成功', 'success');
    } catch (error) {
      setAuthError(friendlyError(error, '验证失败'));
    } finally {
      setLoading(button, false);
    }
  }

  async function handleResendCode() {
    clearAuthError();
    const email = state.pendingVerificationEmail;
    if (!email) return setAuthError('请先填写邮箱并注册');
    const button = $('resendCodeBtn');
    button.disabled = true;
    try {
      const { error } = await sb.auth.resend({
        type: state.verifyPurpose === 'recovery' ? 'recovery' : 'signup',
        email,
        options: { emailRedirectTo: getAppUrl() }
      });
      if (error) throw error;
      toast('验证码已重新发送', 'success');
    } catch (error) {
      setAuthError(friendlyError(error, '发送验证码失败'));
    } finally {
      button.disabled = false;
    }
  }

  async function handleForgotSubmit(event) {
    event.preventDefault();
    clearAuthError();
    const email = $('forgotEmail').value.trim().toLowerCase();
    if (!validEmail(email)) return setAuthError('请输入正确的邮箱');

    const button = $('forgotSubmit');
    setLoading(button, true);
    try {
      const { error } = await sb.auth.resetPasswordForEmail(email, {
        redirectTo: `${getAppUrl()}?reset=1`
      });
      if (error) throw error;
      state.pendingVerificationEmail = email;
      state.verifyPurpose = 'recovery';
      setAuthView('verify');
      setAuthError(`如果该邮箱已注册，验证码已发送到 ${email}，请查收邮件。`);
    } catch (error) {
      setAuthError(friendlyError(error, '发送验证码失败'));
    } finally {
      setLoading(button, false);
    }
  }

  async function handleResetSubmit(event) {
    event.preventDefault();
    clearAuthError();
    const password = $('resetPassword').value;
    const password2 = $('resetPassword2').value;
    if (password.length < 6) return setAuthError('密码至少需要 6 位');
    if (password !== password2) return setAuthError('两次输入的密码不一致');

    const button = $('resetSubmit');
    setLoading(button, true);
    try {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      await sb.auth.signOut();
      window.history.replaceState({}, '', getAppUrl());
      $('resetPassword').value = '';
      $('resetPassword2').value = '';
      setAuthView('login');
      toast('密码已重置，请使用新密码登录', 'success');
    } catch (error) {
      setAuthError(friendlyError(error, '重置密码失败'));
    } finally {
      setLoading(button, false);
    }
  }

  async function handleLogout() {
    const button = $('logoutBtn');
    setLoading(button, true);
    try {
      await sb.auth.signOut();
    } catch (error) {
      console.warn(error);
    }
    state.user = null;
    state.preview = false;
    state.guest = false;
    applyGuestUi(false);
    resetUserState();
    setLoading(button, false);
    showAuthScreen('login');
    toast('已退出登录');
  }

  async function handleDeleteAccount() {
    if (!state.user) return;
    const okay = window.confirm('注销后个人资料和购买记录都会被删除，且无法恢复。确认继续吗？');
    if (!okay) return;
    const button = $('deleteAccountBtn');
    setLoading(button, true);
    try {
      const { error } = await sb.rpc('delete_my_account');
      if (error) throw error;
      try {
        await sb.auth.signOut();
      } catch (error) {
        console.warn(error);
      }
      state.user = null;
      state.preview = false;
      state.guest = false;
      applyGuestUi(false);
      resetUserState();
      showAuthScreen('login');
      toast('账号已注销', 'success');
    } catch (error) {
      toast(friendlyError(error, '注销失败'), 'error');
    } finally {
      setLoading(button, false);
    }
  }

  /* -------------------------------------------------------------------------
     Profile
     ------------------------------------------------------------------------- */

  function setAvatar(el, profile, fallbackName) {
    if (!el) return;
    if (profile && profile.avatar_url) {
      el.innerHTML = `<img src="${escapeHtml(profile.avatar_url)}" alt="头像">`;
    } else {
      const ch = String(fallbackName || 'U').trim().charAt(0).toUpperCase();
      el.textContent = ch || 'U';
    }
  }

  function renderProfile() {
    const user = state.user;
    if (!user) return;
    const profile = state.profile || {};
    const email = profile.email || user.email || '';
    const nickname = profile.nickname || email.split('@')[0] || 'User';
    const createdAt = profile.created_at || user.created_at;

    const topIdentity = $('topIdentity');
    if (topIdentity) {
      topIdentity.textContent = nickname;
      topIdentity.title = email;
    }
    $('settingsNickname').textContent = nickname;
    $('settingsEmail').textContent = email || '—';
    $('settingsSince').textContent = createdAt ? `注册于 ${formatDateTime(createdAt)}` : '—';
    $('nicknameInput').value = profile.nickname || '';

    setAvatar($('topAvatar'), profile, nickname);
    setAvatar($('settingsAvatar'), profile, nickname);
    setAvatar($('avatarPreview'), profile, nickname);
  }

  async function loadProfile() {
    if (!state.user) return;
    const user = state.user;
    const fallbackEmail = user.email || '';
    const fallbackNickname = fallbackEmail.split('@')[0] || 'User';
    let profile = null;

    const { data, error } = await sb
      .from('profiles')
      .select('id, email, nickname, avatar_url, created_at')
      .eq('id', user.id)
      .maybeSingle();

    if (error) {
      if (isMissingTable(error)) showSetupBanner();
      console.warn('profile load:', error.message);
    } else if (data) {
      profile = data;
    }

    if (!profile && !error) {
      const { data: created, error: createError } = await sb
        .from('profiles')
        .upsert({
          id: user.id,
          email: fallbackEmail,
          nickname: fallbackNickname
        })
        .select()
        .maybeSingle();
      if (createError) {
        if (isMissingTable(createError)) showSetupBanner();
        console.warn('profile create:', createError.message);
      } else if (created) {
        profile = created;
      }
    }

    state.profile = profile || {
      id: user.id,
      email: fallbackEmail,
      nickname: fallbackNickname,
      avatar_url: null,
      created_at: user.created_at
    };
    renderProfile();
  }

  async function handleProfileSave(event) {
    event.preventDefault();
    if (!state.user) return;
    const nickname = $('nicknameInput').value.trim().slice(0, 24);
    if (!nickname) return toast('请输入昵称', 'error');

    const button = $('profileSaveBtn');
    setLoading(button, true);
    try {
      const patch = { nickname };
      if (state.pendingAvatar) patch.avatar_url = state.pendingAvatar;
      const { data, error } = await sb
        .from('profiles')
        .update(patch)
        .eq('id', state.user.id)
        .select()
        .maybeSingle();
      if (error) throw error;
      state.profile = data || { ...(state.profile || {}), ...patch };
      state.pendingAvatar = null;
      renderProfile();
      toast('资料已保存', 'success');
    } catch (error) {
      toast(friendlyError(error, '保存资料失败'), 'error');
    } finally {
      setLoading(button, false);
    }
  }

  function resizeAvatar(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error('图片格式不支持'));
        image.onload = () => {
          const size = 256;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const context = canvas.getContext('2d');
          context.fillStyle = '#111827';
          context.fillRect(0, 0, size, size);
          const scale = Math.max(size / image.width, size / image.height);
          const width = image.width * scale;
          const height = image.height * scale;
          context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.86));
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleAvatarFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      event.target.value = '';
      return toast('请选择图片文件', 'error');
    }
    if (file.size > 5 * 1024 * 1024) {
      event.target.value = '';
      return toast('图片不能超过 5MB', 'error');
    }
    try {
      const dataUrl = await resizeAvatar(file);
      state.pendingAvatar = dataUrl;
      const preview = $('avatarPreview');
      if (preview) preview.innerHTML = `<img src="${escapeHtml(dataUrl)}" alt="头像">`;
      toast('头像已选择，点击“保存资料”生效');
    } catch (error) {
      toast(error.message || '头像处理失败', 'error');
    }
  }

  async function handlePasswordChange(event) {
    event.preventDefault();
    if (!state.user) return;
    const current = $('currentPassword').value;
    const next = $('newPassword').value;
    const confirm = $('confirmNewPassword').value;
    if (!current) return toast('请输入当前密码', 'error');
    if (next.length < 6) return toast('新密码至少需要 6 位', 'error');
    if (next !== confirm) return toast('两次输入的新密码不一致', 'error');

    const button = $('passwordSaveBtn');
    setLoading(button, true);
    try {
      const { error: authError } = await sb.auth.signInWithPassword({
        email: state.user.email,
        password: current
      });
      if (authError) throw authError;
      const { error: updateError } = await sb.auth.updateUser({ password: next });
      if (updateError) throw updateError;
      $('currentPassword').value = '';
      $('newPassword').value = '';
      $('confirmNewPassword').value = '';
      toast('密码已修改', 'success');
    } catch (error) {
      toast(friendlyError(error, '修改密码失败'), 'error');
    } finally {
      setLoading(button, false);
    }
  }

  async function handleSettingsForgotPassword() {
    if (!state.user || !state.user.email) return toast('当前账号没有邮箱', 'error');
    const email = String(state.user.email).trim().toLowerCase();
    const button = $('settingsForgotPassword');
    if (button) button.disabled = true;
    try {
      const { error } = await sb.auth.resetPasswordForEmail(email, {
        redirectTo: `${getAppUrl()}?reset=1`
      });
      if (error) throw error;
      state.pendingVerificationEmail = email;
      state.verifyPurpose = 'recovery';
      showAuthScreen('verify');
      setAuthError(`验证码已发送到 ${email}，请输入验证码后设置新密码。`);
    } catch (error) {
      toast(friendlyError(error, '发送验证码失败'), 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  /* -------------------------------------------------------------------------
     User data
     ------------------------------------------------------------------------- */

  async function loadPurchases() {
    if (!state.user) return;
    const { data, error } = await sb
      .from('purchases')
      .select('*')
      .eq('user_id', state.user.id)
      .order('created_at', { ascending: false });

    if (error) {
      if (isMissingTable(error)) showSetupBanner();
      console.warn('purchases load:', error.message);
      state.purchases = [];
    } else {
      state.purchases = data || [];
    }
    state.purchasesLoaded = true;
    renderPurchases();
  }

  async function loadLatestDraw() {
    const { data, error } = await sb
      .from('draws')
      .select('*')
      .order('issue', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      if (isMissingTable(error)) showSetupBanner();
      console.warn('latest draw load:', error.message);
      state.latestDraw = null;
    } else {
      state.latestDraw = data || null;
    }
    renderHero();
  }

  async function loadUserData() {
    renderProfile();
    const results = await Promise.allSettled([
      loadProfile(),
      loadPurchases(),
      loadLatestDraw(),
      checkPurchaseBatchSchema()
    ]);
    results.forEach((result) => {
      if (result.status === 'rejected') console.warn(result.reason);
    });
  }

  async function checkPurchaseBatchSchema() {
    if (state.preview) return;
    const { error } = await sb.from('purchases').select('batch_id').limit(1);
    if (error && isMissingBatchColumns(error)) showBatchColumnsBanner();
  }

  /* -------------------------------------------------------------------------
     Home / methods / generated sheet
     ------------------------------------------------------------------------- */

  function ballHtml(number, isBack = false) {
    return `<span class="ball${isBack ? ' back' : ''}">${pad2(number)}</span>`;
  }

  function ballsHtml(numbers, isBack = false) {
    return toNumberArray(numbers).map((n) => ballHtml(n, isBack)).join('');
  }

  function placeholderBalls(count, isBack = false) {
    return Array.from({ length: count }, () =>
      `<span class="ball${isBack ? ' back' : ''} placeholder">--</span>`
    ).join('');
  }

  function renderHero() {
    const draw = state.latestDraw;
    const front = $('heroFront');
    const back = $('heroBack');
    if (!front || !back) return;

    if (!draw) {
      $('heroIssue').textContent = '—';
      $('heroDate').textContent = '等待开奖数据同步';
      $('heroPool').textContent = '—';
      front.innerHTML = placeholderBalls(5);
      back.innerHTML = placeholderBalls(2, true);
      return;
    }

    $('heroIssue').textContent = draw.issue || '—';
    $('heroDate').textContent = formatDateCN(draw.draw_date);
    $('heroPool').textContent = formatPool(draw.pool);
    front.innerHTML = ballsHtml(draw.front);
    back.innerHTML = ballsHtml(draw.back, true);
  }

  function renderMethods() {
    const grid = $('methodGrid');
    if (!grid) return;
    grid.innerHTML = METHODS.map((method) => {
      const selected = method.id === state.selectedMethod;
      return `
        <button
          type="button"
          class="method-card${selected ? ' selected' : ''}"
          data-method="${method.id}"
          role="radio"
          aria-checked="${selected ? 'true' : 'false'}"
        >
          <span class="method-icon"><svg class="icon"><use href="#${method.icon}"></use></svg></span>
          <div class="method-copy">
            <h3>${method.name}</h3>
            <p>${method.desc}</p>
          </div>
          <span class="method-check"><svg class="icon"><use href="#i-check"></use></svg></span>
        </button>
      `;
    }).join('');
    renderConfigSummary();
  }

  function renderRange() {
    const container = $('rangeSegmented');
    if (!container) return;
    container.innerHTML = RANGES.map((range) => {
      const active = range.id === state.selectedRange;
      return `
        <button
          type="button"
          class="seg-btn${active ? ' active' : ''}"
          data-range="${range.id}"
          role="radio"
          aria-checked="${active ? 'true' : 'false'}"
        >${range.label}</button>
      `;
    }).join('');
    renderConfigSummary();
  }

  function renderGroupCount() {
    const el = $('groupCount');
    if (el) el.textContent = String(state.groupCount);
    renderConfigSummary();
  }

  function renderConfigSummary() {
    const el = $('configSummary');
    if (!el) return;
    const method = METHOD_MAP[state.selectedMethod] || METHODS[0];
    const range = RANGE_MAP[state.selectedRange] || RANGES[0];
    el.textContent = `${method.name} · ${range.label} · ${state.groupCount} 组`;
  }

  function randomUnique(count, max) {
    const pool = Array.from({ length: max }, (_, i) => i + 1);
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, count).sort((a, b) => a - b);
  }

  function rangeCutoff(range) {
    if (range === 'all') return null;
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    if (range === '1y') date.setFullYear(date.getFullYear() - 1);
    else if (range === '1m') date.setMonth(date.getMonth() - 1);
    else if (range === '1w') date.setDate(date.getDate() - 7);
    else return null;
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  async function fetchTrainingDraws(range) {
    if (state.preview) {
      const cutoff = rangeCutoff(range);
      return (state.draws || []).filter((draw) => (
        !cutoff || String(draw.draw_date || '') >= cutoff
      ));
    }
    const cache = state.drawHistoryCache || (state.drawHistoryCache = {});
    const cached = cache[range];
    if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) return cached.rows;

    const cutoff = rangeCutoff(range);
    const pageSize = 1000;
    let rows = [];
    for (let from = 0; ; from += pageSize) {
      let query = sb
        .from('draws')
        .select('issue, draw_date, front, back')
        .order('issue', { ascending: false })
        .range(from, from + pageSize - 1);
      if (cutoff) query = query.gte('draw_date', cutoff);
      const { data, error } = await query;
      if (error) throw error;
      const page = data || [];
      rows = rows.concat(page);
      if (page.length < pageSize) break;
    }
    cache[range] = { rows, fetchedAt: Date.now() };
    return rows;
  }

  function buildFrequencyWeights(maxNumber, drawsCount, counts, lastSeen) {
    const weights = new Array(maxNumber + 1).fill(0);
    let maxCount = 1;
    let maxOmission = 1;
    for (let number = 1; number <= maxNumber; number += 1) {
      const omission = lastSeen[number] === -1 ? drawsCount : lastSeen[number];
      if (counts[number] > maxCount) maxCount = counts[number];
      if (omission > maxOmission) maxOmission = omission;
    }
    for (let number = 1; number <= maxNumber; number += 1) {
      const hot = counts[number] / maxCount;
      const omission = lastSeen[number] === -1 ? drawsCount : lastSeen[number];
      const cold = (omission + 1) / (maxOmission + 1);
      // 出现频率占 70%，遗漏值占 30%，再保留 0.15 底数保证冷号也有机会。
      weights[number] = 0.15 + 0.7 * hot + 0.3 * cold;
    }
    return weights;
  }

  function computeStatFrequencyModel(draws) {
    const frontCounts = new Array(36).fill(0);
    const backCounts = new Array(13).fill(0);
    const frontLastSeen = new Array(36).fill(-1);
    const backLastSeen = new Array(13).fill(-1);

    draws.forEach((draw, index) => {
      toNumberArray(draw.front).forEach((number) => {
        if (number < 1 || number > 35) return;
        frontCounts[number] += 1;
        if (frontLastSeen[number] === -1) frontLastSeen[number] = index;
      });
      toNumberArray(draw.back).forEach((number) => {
        if (number < 1 || number > 12) return;
        backCounts[number] += 1;
        if (backLastSeen[number] === -1) backLastSeen[number] = index;
      });
    });

    return {
      draws: draws.length,
      frontWeights: buildFrequencyWeights(35, draws.length, frontCounts, frontLastSeen),
      backWeights: buildFrequencyWeights(12, draws.length, backCounts, backLastSeen)
    };
  }

  // 马尔可夫：把每个号码每期“出现 / 未出现”看成两种状态，
  // 统计状态转移概率 P(出现 | 上期未出现) 与 P(出现 | 上期出现)，
  // 再用最新一期的状态推下一期的出现概率作为权重。
  function computeMarkovModel(draws) {
    const chronological = draws.slice().reverse();

    function buildWeights(maxNumber, field) {
      const counts = Array.from({ length: maxNumber + 1 }, () => ({
        n00: 0,
        n01: 0,
        n10: 0,
        n11: 0
      }));
      const previousState = new Array(maxNumber + 1).fill(0);

      chronological.forEach((draw, index) => {
        const present = new Set(toNumberArray(draw[field]));
        for (let number = 1; number <= maxNumber; number += 1) {
          const state = present.has(number) ? 1 : 0;
          if (index > 0) {
            const bucket = counts[number];
            if (previousState[number] === 0 && state === 0) bucket.n00 += 1;
            else if (previousState[number] === 0 && state === 1) bucket.n01 += 1;
            else if (previousState[number] === 1 && state === 0) bucket.n10 += 1;
            else bucket.n11 += 1;
          }
          previousState[number] = state;
        }
      });

      // 拉普拉斯平滑，避免小样本下出现 0 或 1 的概率。
      const alpha = 1;
      const weights = new Array(maxNumber + 1).fill(0);
      for (let number = 1; number <= maxNumber; number += 1) {
        const bucket = counts[number];
        const fromAbsent =
          (bucket.n01 + alpha) / (bucket.n00 + bucket.n01 + 2 * alpha);
        const fromPresent =
          (bucket.n11 + alpha) / (bucket.n10 + bucket.n11 + 2 * alpha);
        weights[number] = previousState[number] ? fromPresent : fromAbsent;
      }
      return weights;
    }

    return {
      draws: draws.length,
      frontWeights: buildWeights(35, 'front'),
      backWeights: buildWeights(12, 'back')
    };
  }

  function trainLogisticRegression(samples, featureCount) {
    const weights = new Array(featureCount).fill(0);
    const positives = samples.reduce((sum, sample) => sum + sample.y, 0);
    const baseRate = (positives + 1) / (samples.length + 2);
    weights[0] = Math.log(baseRate / (1 - baseRate));

    const alpha = 0.3;
    const l2 = 0.001;
    const epochs = 30;
    for (let epoch = 0; epoch < epochs; epoch += 1) {
      const gradient = new Array(featureCount).fill(0);
      samples.forEach((sample) => {
        let score = 0;
        for (let j = 0; j < featureCount; j += 1) score += weights[j] * sample.x[j];
        const probability = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, score))));
        const error = probability - sample.y;
        for (let j = 0; j < featureCount; j += 1) gradient[j] += error * sample.x[j];
      });
      const count = samples.length;
      for (let j = 0; j < featureCount; j += 1) {
        weights[j] -= alpha * (gradient[j] / count + (j === 0 ? 0 : l2 * weights[j]));
      }
    }
    return weights;
  }

  // 机器学习：多标签逻辑回归。每个号码单独一个二分类模型，
  // 特征 = 近 10 期频率、近 50 期频率、遗漏值、整体频率，预测下一期出现概率。
  function computeMachineLearningModel(draws) {
    const chronological = draws.slice().reverse();
    const frontSets = chronological.map((draw) => new Set(toNumberArray(draw.front)));
    const backSets = chronological.map((draw) => new Set(toNumberArray(draw.back)));
    const warmup = Math.min(20, Math.max(1, Math.floor(chronological.length / 2)));
    const featureCount = 5;

    function buildWeights(maxNumber, sets, pickCount) {
      const result = new Array(maxNumber + 1).fill(0);
      const prior = pickCount / maxNumber;
      for (let number = 1; number <= maxNumber; number += 1) {
        const samples = [];
        const history = [];
        let total = 0;
        let omission = 0;

        for (let index = 0; index < chronological.length; index += 1) {
          const present = sets[index].has(number) ? 1 : 0;
          const window10 = Math.min(10, index);
          const window50 = Math.min(50, index);
          let recent10 = 0;
          let recent50 = 0;
          for (let offset = 1; offset <= window10; offset += 1) recent10 += history[history.length - offset] || 0;
          for (let offset = 1; offset <= window50; offset += 1) recent50 += history[history.length - offset] || 0;

          if (index >= warmup) {
            samples.push({
              x: [
                1,
                window10 ? recent10 / window10 : 0,
                window50 ? recent50 / window50 : 0,
                Math.min(1, omission / 50),
                index ? total / index : 0
              ],
              y: present
            });
          }
          history.push(present);
          total += present;
          omission = present ? 0 : omission + 1;
        }

        const length = chronological.length;
        const window10 = Math.min(10, length);
        const window50 = Math.min(50, length);
        let recent10 = 0;
        let recent50 = 0;
        for (let offset = 1; offset <= window10; offset += 1) recent10 += history[history.length - offset] || 0;
        for (let offset = 1; offset <= window50; offset += 1) recent50 += history[history.length - offset] || 0;
        const prediction = [
          1,
          window10 ? recent10 / window10 : 0,
          window50 ? recent50 / window50 : 0,
          Math.min(1, omission / 50),
          length ? total / length : 0
        ];

        // 对特征做标准化，避免量纲不同导致逻辑回归收敛慢。
        const means = new Array(featureCount).fill(0);
        const stds = new Array(featureCount).fill(1);
        for (let j = 1; j < featureCount; j += 1) {
          let sum = 0;
          samples.forEach((sample) => { sum += sample.x[j]; });
          means[j] = samples.length ? sum / samples.length : 0;
          let variance = 0;
          samples.forEach((sample) => {
            const diff = sample.x[j] - means[j];
            variance += diff * diff;
          });
          variance = samples.length ? variance / samples.length : 0;
          stds[j] = Math.sqrt(variance) || 1;
        }
        samples.forEach((sample) => {
          for (let j = 1; j < featureCount; j += 1) {
            sample.x[j] = (sample.x[j] - means[j]) / stds[j];
          }
        });
        for (let j = 1; j < featureCount; j += 1) {
          prediction[j] = (prediction[j] - means[j]) / stds[j];
        }

        const model = trainLogisticRegression(samples, featureCount);
        let score = 0;
        for (let j = 0; j < featureCount; j += 1) score += model[j] * prediction[j];
        const probability = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, score))));
        // 小样本时向先验概率收缩，避免只训练几期就给出极端概率。
        const confidence = Math.min(1, samples.length / 60);
        result[number] = prior + (probability - prior) * confidence;
      }
      return result;
    }

    return {
      draws: draws.length,
      frontWeights: buildWeights(35, frontSets, 5),
      backWeights: buildWeights(12, backSets, 2)
    };
  }

  function createTrainingRandom(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let value = state;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function trainNeuralNetwork(samples, inputDim, hidden1, hidden2, prior) {
    const random = createTrainingRandom(0x9e3779b1);
    const init = () => (random() - 0.5) * 0.6;
    const w1 = Array.from({ length: hidden1 }, () => {
      const row = new Float64Array(inputDim);
      for (let j = 0; j < inputDim; j += 1) row[j] = init();
      return row;
    });
    const b1 = new Float64Array(hidden1);
    const w2 = Array.from({ length: hidden2 }, () => {
      const row = new Float64Array(hidden1);
      for (let j = 0; j < hidden1; j += 1) row[j] = init();
      return row;
    });
    const b2 = new Float64Array(hidden2);
    const w3 = new Float64Array(hidden2);
    for (let i = 0; i < hidden2; i += 1) w3[i] = init();
    let b3 = Math.log(prior / (1 - prior));

    const a1 = new Float64Array(hidden1);
    const a2 = new Float64Array(hidden2);
    const d1 = new Float64Array(hidden1);
    const d2 = new Float64Array(hidden2);
    const order = new Uint32Array(samples.length);
    for (let i = 0; i < samples.length; i += 1) order[i] = i;

    const learningRate = 0.05;
    const epochs = 8;
    for (let epoch = 0; epoch < epochs; epoch += 1) {
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
      }
      for (let position = 0; position < order.length; position += 1) {
        const sample = samples[order[position]];
        const x = sample.x;
        for (let i = 0; i < hidden1; i += 1) {
          const row = w1[i];
          let z = b1[i];
          for (let j = 0; j < inputDim; j += 1) z += row[j] * x[j];
          a1[i] = Math.tanh(z);
        }
        for (let i = 0; i < hidden2; i += 1) {
          const row = w2[i];
          let z = b2[i];
          for (let j = 0; j < hidden1; j += 1) z += row[j] * a1[j];
          a2[i] = Math.tanh(z);
        }
        let output = b3;
        for (let i = 0; i < hidden2; i += 1) output += w3[i] * a2[i];
        const probability = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, output))));
        const outputError = probability - sample.y;
        for (let i = 0; i < hidden2; i += 1) {
          const value = a2[i];
          d2[i] = outputError * w3[i] * (1 - value * value);
          w3[i] -= learningRate * outputError * value;
        }
        b3 -= learningRate * outputError;
        for (let i = 0; i < hidden1; i += 1) {
          let sum = 0;
          for (let k = 0; k < hidden2; k += 1) sum += w2[k][i] * d2[k];
          const value = a1[i];
          d1[i] = sum * (1 - value * value);
        }
        for (let i = 0; i < hidden2; i += 1) {
          const row = w2[i];
          const error = d2[i];
          for (let j = 0; j < hidden1; j += 1) row[j] -= learningRate * error * a1[j];
          b2[i] -= learningRate * error;
        }
        for (let i = 0; i < hidden1; i += 1) {
          const row = w1[i];
          const error = d1[i];
          for (let j = 0; j < inputDim; j += 1) row[j] -= learningRate * error * x[j];
          b1[i] -= learningRate * error;
        }
      }
    }
    return { w1, b1, w2, b2, w3, b3 };
  }

  function predictNeuralNetwork(model, x, hidden1, hidden2) {
    const a1 = new Float64Array(hidden1);
    for (let i = 0; i < hidden1; i += 1) {
      let z = model.b1[i];
      const row = model.w1[i];
      for (let j = 0; j < x.length; j += 1) z += row[j] * x[j];
      a1[i] = Math.tanh(z);
    }
    let output = model.b3;
    for (let i = 0; i < hidden2; i += 1) {
      let z = model.b2[i];
      const row = model.w2[i];
      for (let j = 0; j < hidden1; j += 1) z += row[j] * a1[j];
      output += model.w3[i] * Math.tanh(z);
    }
    return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, output))));
  }

  // 深度学习：每个号码一个小型全连接神经网络（输入 → 6 → 4 → 1），
  // 输入是最近 8 期的出现序列、遗漏值、历史整体出现率和近 50 期出现率。
  function computeDeepLearningModel(draws) {
    const chronological = draws.slice().reverse();
    const frontSets = chronological.map((draw) => new Set(toNumberArray(draw.front)));
    const backSets = chronological.map((draw) => new Set(toNumberArray(draw.back)));
    const warmup = Math.min(20, Math.max(1, Math.floor(chronological.length / 2)));
    const windowSize = 8;
    const inputDim = 1 + windowSize + 3;

    function buildWeights(maxNumber, sets, pickCount) {
      const prior = pickCount / maxNumber;
      const result = new Array(maxNumber + 1).fill(0);
      for (let number = 1; number <= maxNumber; number += 1) {
        const samples = [];
        const history = [];
        let total = 0;
        let omission = 0;

        for (let index = 0; index < chronological.length; index += 1) {
          const present = sets[index].has(number) ? 1 : 0;
          const window50 = Math.min(50, index);
          let recent50 = 0;
          for (let offset = 1; offset <= window50; offset += 1) {
            recent50 += history[history.length - offset] || 0;
          }
          if (index >= warmup) {
            const features = new Float64Array(inputDim);
            features[0] = 1;
            for (let offset = windowSize; offset >= 1; offset -= 1) {
              features[windowSize - offset + 1] = history[history.length - offset] || 0;
            }
            features[windowSize + 1] = Math.min(1, omission / 50);
            features[windowSize + 2] = index ? total / index : 0;
            features[windowSize + 3] = window50 ? recent50 / window50 : 0;
            samples.push({ x: features, y: present });
          }
          history.push(present);
          total += present;
          omission = present ? 0 : omission + 1;
        }

        const length = chronological.length;
        const window50 = Math.min(50, length);
        let recent50 = 0;
        for (let offset = 1; offset <= window50; offset += 1) {
          recent50 += history[history.length - offset] || 0;
        }
        const prediction = new Float64Array(inputDim);
        prediction[0] = 1;
        for (let offset = windowSize; offset >= 1; offset -= 1) {
          prediction[windowSize - offset + 1] = history[history.length - offset] || 0;
        }
        prediction[windowSize + 1] = Math.min(1, omission / 50);
        prediction[windowSize + 2] = length ? total / length : 0;
        prediction[windowSize + 3] = window50 ? recent50 / window50 : 0;

        // 标准化数值型特征，序列位保持 0/1。
        const numericStart = 1 + windowSize;
        const means = new Array(inputDim).fill(0);
        const stds = new Array(inputDim).fill(1);
        for (let j = numericStart; j < inputDim; j += 1) {
          let sum = 0;
          samples.forEach((sample) => { sum += sample.x[j]; });
          means[j] = samples.length ? sum / samples.length : 0;
          let variance = 0;
          samples.forEach((sample) => {
            const diff = sample.x[j] - means[j];
            variance += diff * diff;
          });
          variance = samples.length ? variance / samples.length : 0;
          stds[j] = Math.sqrt(variance) || 1;
        }
        samples.forEach((sample) => {
          for (let j = numericStart; j < inputDim; j += 1) {
            sample.x[j] = (sample.x[j] - means[j]) / stds[j];
          }
        });
        for (let j = numericStart; j < inputDim; j += 1) {
          prediction[j] = (prediction[j] - means[j]) / stds[j];
        }

        const model = trainNeuralNetwork(samples, inputDim, 6, 4, prior);
        const probability = predictNeuralNetwork(model, prediction, 6, 4);
        const confidence = Math.min(1, samples.length / 60);
        result[number] = prior + (probability - prior) * confidence;
      }
      return result;
    }

    return {
      draws: draws.length,
      frontWeights: buildWeights(35, frontSets, 5),
      backWeights: buildWeights(12, backSets, 2)
    };
  }

  function weightedUniqueSample(weights, count) {
    const pool = [];
    for (let number = 1; number < weights.length; number += 1) {
      pool.push({ number, weight: weights[number] });
    }
    const picked = [];
    while (picked.length < count && pool.length) {
      const total = pool.reduce((sum, item) => sum + item.weight, 0);
      let roll = Math.random() * total;
      let index = 0;
      for (; index < pool.length - 1; index += 1) {
        roll -= pool[index].weight;
        if (roll <= 0) break;
      }
      picked.push(pool[index].number);
      pool.splice(index, 1);
    }
    return picked.sort((a, b) => a - b);
  }

  // 统计频次 / 马尔可夫 / 机器学习 / 深度学习使用历史数据计算权重后加权随机抽样；
  // 纯随机作为对照组。
  async function generateNumbers() {
    const method = state.selectedMethod;
    const range = state.selectedRange;
    const groups = state.groupCount;
    const batchId = makeUuid();
    let stats = null;

    if (method === 'stat' || method === 'markov' || method === 'ml' || method === 'dl') {
      const draws = await fetchTrainingDraws(range);
      if (!draws.length) {
        throw new Error('所选训练范围内没有开奖数据，请换一个范围或稍后重试');
      }
      if (method === 'stat') {
        stats = computeStatFrequencyModel(draws);
      } else if (method === 'markov') {
        if (draws.length < 2) {
          throw new Error('马尔可夫方法至少需要 2 期历史数据');
        }
        stats = computeMarkovModel(draws);
      } else if (method === 'ml') {
        if (draws.length < 2) {
          throw new Error('机器学习方法至少需要 2 期历史数据');
        }
        stats = computeMachineLearningModel(draws);
      } else {
        if (draws.length < 2) {
          throw new Error('深度学习方法至少需要 2 期历史数据');
        }
        stats = computeDeepLearningModel(draws);
      }
    }

    state.generationInfo = {
      method,
      range,
      groups,
      draws: stats ? stats.draws : 0
    };

    return Array.from({ length: groups }, (_, index) => ({
      id: makeUuid(),
      batchId,
      batchIndex: index + 1,
      model: method,
      range,
      front: stats
        ? weightedUniqueSample(stats.frontWeights, 5)
        : randomUnique(5, 35),
      back: stats
        ? weightedUniqueSample(stats.backWeights, 2)
        : randomUnique(2, 12),
      purchased: false,
      purchasing: false
    }));
  }

  async function handleGenerate() {
    const button = $('generateBtn');
    if (button.classList.contains('loading')) return;
    setLoading(button, true);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 320));
      state.generated = await generateNumbers();
      renderGenerated();
      $('resultsSection').classList.remove('hidden');
      const count = state.generated.length;
      const info = state.generationInfo;
      const methodName = METHOD_MAP[state.selectedMethod]?.name || state.selectedMethod;
      const basis = info && info.draws
        ? `（${methodName}，基于 ${info.draws} 期历史）`
        : '';
      toast(`已生成 ${count} 组号码${basis}`, 'success');
      $('resultsSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      toast(friendlyError(error, '生成号码失败'), 'error');
    } finally {
      setLoading(button, false);
    }
  }

  function renderGenerated() {
    const section = $('resultsSection');
    const container = $('generatedList');
    if (!container || !section) return;

    if (!state.generated.length) {
      section.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    section.classList.remove('hidden');
    const first = state.generated[0];
    const methodName = METHOD_MAP[first.model]?.name || first.model;
    const rangeName = RANGE_MAP[first.range]?.label || first.range;
    const info = state.generationInfo;
    const basis = info && info.draws
      ? ` · 基于 ${info.draws} 期历史`
      : '';
    const remaining = state.generated.filter((ticket) => !ticket.purchased);
    const allPurchased = remaining.length === 0;
    const anyPurchasing = state.generated.some((ticket) => ticket.purchasing);
    const buyAllLabel = allPurchased ? '已全部购买' : anyPurchasing ? '保存中…' : '全部购买';
    const guest = state.guest;

    const rows = state.generated.map((ticket, index) => {
      const purchased = ticket.purchased;
      return `
        <div class="ticket-row${purchased ? ' is-purchased' : ''}" data-ticket="${escapeHtml(ticket.id)}">
          <span class="row-index">${pad2(index + 1)}</span>
          <div class="row-numbers">
            <div class="balls">${ballsHtml(ticket.front)}</div>
            <span class="plus">+</span>
            <div class="balls">${ballsHtml(ticket.back, true)}</div>
          </div>
          <div class="row-actions">
            ${purchased
              ? '<span class="row-status">已购买</span>'
              : guest
                ? '<span class="row-status">游客不可购买</span>'
                : `<button type="button" class="btn btn-primary btn-sm" data-action="buy" data-id="${escapeHtml(ticket.id)}" ${ticket.purchasing ? 'disabled' : ''}>${ticket.purchasing ? '保存中…' : '购买'}</button>
                   <button type="button" class="btn btn-ghost btn-sm" data-action="cancel" data-id="${escapeHtml(ticket.id)}" ${ticket.purchasing ? 'disabled' : ''}>取消</button>`}
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = `
      <div class="ticket-sheet">
        <div class="sheet-head">
          <div class="sheet-title">
            <strong>${escapeHtml(methodName)}</strong>
            <span>${escapeHtml(rangeName)}${escapeHtml(basis)} · ${state.generated.length} 组</span>
          </div>
          <div class="sheet-actions">
            <span class="sheet-count">共 ${state.generated.length} 组</span>
            ${guest
              ? '<span class="sheet-count">登录后可购买</span>'
              : `<button type="button" class="btn btn-primary btn-sm" data-action="buy-all" ${allPurchased || anyPurchasing ? 'disabled' : ''}>${buyAllLabel}</button>`}
          </div>
        </div>
        <div class="sheet-rows">${rows}</div>
      </div>
    `;
  }

  function isMissingBatchColumns(error) {
    const raw = String(
      (error && (error.message || error.details || error.msg)) || ''
    ).toLowerCase();
    return Boolean(
      error &&
      (raw.includes('batch_id') || raw.includes('batch_index')) &&
      (error.code === 'PGRST204' ||
        error.code === '42703' ||
        raw.includes('column') ||
        raw.includes('schema cache'))
    );
  }

  // 写入购买记录；旧数据库缺 batch_id / batch_index 时自动退化，避免购买失败。
  async function savePurchaseRows(rows) {
    const insert = async (payload) => sb.from('purchases').insert(payload).select();
    let { data, error } = await insert(rows);
    let degraded = false;
    if (error && isMissingBatchColumns(error)) {
      const legacy = rows.map(({ batch_id, batch_index, ...rest }) => rest);
      ({ data, error } = await insert(legacy));
      degraded = true;
    }
    const list = Array.isArray(data) ? data : data ? [data] : [];
    return { data: list, error, degraded };
  }

  function localPurchaseRecord(ticket) {
    return {
      id: `local-${ticket.id}`,
      user_id: state.user && state.user.id,
      model: ticket.model,
      train_range: ticket.range,
      front: ticket.front,
      back: ticket.back,
      batch_id: ticket.batchId || null,
      batch_index: ticket.batchIndex || null,
      status: 'pending',
      created_at: new Date().toISOString()
    };
  }

  async function purchaseTicket(ticketId) {
    const ticket = state.generated.find((item) => item.id === ticketId);
    if (!ticket || ticket.purchased || ticket.purchasing) return;
    if (state.guest) return toast('游客登录不能保存购买记录，请先登录', 'error');
    if (!state.user) return toast('请先登录', 'error');

    if (state.preview) {
      ticket.purchased = true;
      state.purchases.unshift({ ...localPurchaseRecord(ticket), id: `preview-${ticket.id}` });
      renderGenerated();
      renderPurchases();
      toast('模拟购买成功', 'success');
      return;
    }

    ticket.purchasing = true;
    renderGenerated();
    try {
      const { data, error, degraded } = await savePurchaseRows([{
        user_id: state.user.id,
        model: ticket.model,
        train_range: ticket.range,
        front: ticket.front,
        back: ticket.back,
        batch_id: ticket.batchId || null,
        batch_index: ticket.batchIndex || null
      }]);
      if (error) throw error;

      ticket.purchasing = false;
      ticket.purchased = true;
      const record = data[0] || localPurchaseRecord(ticket);
      if (!record.batch_id && ticket.batchId) record.batch_id = ticket.batchId;
      if (record.batch_index == null) record.batch_index = ticket.batchIndex;
      state.purchases.unshift(record);
      renderGenerated();
      renderPurchases();
      if (degraded) showBatchColumnsBanner();
      toast(degraded ? '已存入“我的彩票”（数据库缺少批次字段，暂不合并分组）' : '已存入“我的彩票”', 'success');
    } catch (error) {
      ticket.purchasing = false;
      renderGenerated();
      if (isMissingTable(error)) showSetupBanner();
      toast(friendlyError(error, '购买记录保存失败'), 'error');
    }
  }

  async function purchaseAllTickets() {
    if (state.guest) return toast('游客登录不能保存购买记录，请先登录', 'error');
    if (!state.user) return toast('请先登录', 'error');
    const tickets = state.generated.filter((item) => !item.purchased && !item.purchasing);
    if (!tickets.length) return toast('没有待购买的号码');

    if (state.preview) {
      tickets.forEach((ticket) => {
        ticket.purchased = true;
        state.purchases.unshift({ ...localPurchaseRecord(ticket), id: `preview-${ticket.id}` });
      });
      renderGenerated();
      renderPurchases();
      toast(`已模拟购买 ${tickets.length} 组`, 'success');
      return;
    }

    tickets.forEach((ticket) => { ticket.purchasing = true; });
    renderGenerated();
    try {
      const rows = tickets.map((ticket) => ({
        user_id: state.user.id,
        model: ticket.model,
        train_range: ticket.range,
        front: ticket.front,
        back: ticket.back,
        batch_id: ticket.batchId || null,
        batch_index: ticket.batchIndex || null
      }));
      const { data, error, degraded } = await savePurchaseRows(rows);
      if (error) throw error;

      tickets.forEach((ticket, index) => {
        ticket.purchasing = false;
        ticket.purchased = true;
        const record = data.find((item) =>
          item && item.batch_id === ticket.batchId &&
          Number(item.batch_index) === Number(ticket.batchIndex)
        ) || data[index] || localPurchaseRecord(ticket);
        if (!record.batch_id && ticket.batchId) record.batch_id = ticket.batchId;
        if (record.batch_index == null) record.batch_index = ticket.batchIndex;
        state.purchases.unshift(record);
      });
      renderGenerated();
      renderPurchases();
      if (degraded) showBatchColumnsBanner();
      toast(degraded
        ? `已购买 ${tickets.length} 组（数据库缺少批次字段，暂不合并分组）`
        : `已购买 ${tickets.length} 组，保存在同一批`,
        'success');
    } catch (error) {
      tickets.forEach((ticket) => { ticket.purchasing = false; });
      renderGenerated();
      if (isMissingTable(error)) showSetupBanner();
      toast(friendlyError(error, '购买记录保存失败'), 'error');
    }
  }

  function cancelTicket(ticketId) {
    state.generated = state.generated.filter((item) => item.id !== ticketId);
    renderGenerated();
    toast('已取消这一组');
  }

  /* -------------------------------------------------------------------------
     Draw archive + date search
     ------------------------------------------------------------------------- */

  function parseDateSearch(raw) {
    const text = String(raw || '').trim().replace(/[./]/g, '-');
    if (!text) return null;
    const match = text.match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/);
    if (!match) return { error: '日期格式：2026、2026-12 或 2026-12-23' };
    const year = Number(match[1]);
    const month = match[2] ? Number(match[2]) : null;
    const day = match[3] ? Number(match[3]) : null;
    if (year < 2000 || year > 2099) return { error: '年份范围应为 2000–2099' };
    if (month !== null && (month < 1 || month > 12)) return { error: '月份应在 01–12 之间' };
    if (day !== null && month === null) return { error: '输入日期时请同时填写月份' };
    if (day !== null) {
      const date = new Date(year, month - 1, day);
      if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
        return { error: '日期不存在' };
      }
      return { type: 'day', value: `${year}-${pad2(month)}-${pad2(day)}` };
    }
    if (month !== null) {
      const lastDay = new Date(year, month, 0).getDate();
      return {
        type: 'month',
        start: `${year}-${pad2(month)}-01`,
        end: `${year}-${pad2(month)}-${pad2(lastDay)}`
      };
    }
    return { type: 'year', start: `${year}-01-01`, end: `${year}-12-31` };
  }

  function setDateHint(message = '') {
    const el = $('drawDateHint');
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('hidden', !message);
  }

  function clearDrawDateInputs() {
    ['drawYearSearch', 'drawMonthSearch', 'drawDaySearch'].forEach((id) => {
      const el = $(id);
      if (el) el.value = '';
    });
    refreshDrawDayOptions();
  }

  function refreshDrawDayOptions() {
    const daySelect = $('drawDaySearch');
    if (!daySelect) return;
    const year = Number(($('drawYearSearch') || {}).value) || 0;
    const month = Number(($('drawMonthSearch') || {}).value) || 0;
    const maxDay = year && month ? new Date(year, month, 0).getDate() : 31;
    const selected = Number(daySelect.value) || 0;
    let options = '<option value="">日</option>';
    for (let day = 1; day <= maxDay; day += 1) {
      options += `<option value="${day}">${pad2(day)} 日</option>`;
    }
    daySelect.innerHTML = options;
    if (selected && selected <= maxDay) daySelect.value = String(selected);
  }

  function setupDrawDateControls() {
    const yearSelect = $('drawYearSearch');
    const monthSelect = $('drawMonthSearch');
    if (!yearSelect || !monthSelect) return;
    if (yearSelect && !yearSelect.options.length) {
      const currentYear = new Date().getFullYear();
      let options = '<option value="">年</option>';
      for (let year = currentYear; year >= 2007; year -= 1) {
        options += `<option value="${year}">${year} 年</option>`;
      }
      yearSelect.innerHTML = options;
    }
    if (!monthSelect.options.length) {
      let options = '<option value="">月</option>';
      for (let month = 1; month <= 12; month += 1) {
        options += `<option value="${month}">${pad2(month)} 月</option>`;
      }
      monthSelect.innerHTML = options;
    }
    refreshDrawDayOptions();
  }

  function updateDrawDateFilter() {
    const year = ($('drawYearSearch') || {}).value || '';
    const month = ($('drawMonthSearch') || {}).value || '';
    const day = ($('drawDaySearch') || {}).value || '';

    if (!year && (month || day)) {
      setDateHint('请先选择年份');
      return;
    }
    if (year && !month && day) {
      setDateHint('请先选择月份');
      return;
    }

    if (!year) {
      state.drawDateSearch = '';
    } else if (!month) {
      state.drawDateSearch = year;
    } else if (!day) {
      state.drawDateSearch = `${year}-${pad2(Number(month))}`;
    } else {
      state.drawDateSearch = `${year}-${pad2(Number(month))}-${pad2(Number(day))}`;
    }
    setDateHint('');
    loadDraws(true);
  }

  function renderDrawCard(draw) {
    const front = toNumberArray(draw.front);
    const back = toNumberArray(draw.back);
    const foot = [];
    if (draw.first_count != null) foot.push(`一等奖 <b>${formatCount(draw.first_count)}</b> 注`);
    if (draw.first_amount != null) foot.push(`单注 <b>${formatAmount(draw.first_amount)}</b>`);
    if (draw.second_count != null) foot.push(`二等奖 <b>${formatCount(draw.second_count)}</b> 注`);

    return `
      <article class="draw-card">
        <div class="draw-card-head">
          <div>
            <span class="draw-issue">第 ${escapeHtml(draw.issue)} 期</span>
            <span class="draw-date">${escapeHtml(draw.draw_date)}</span>
          </div>
          <span class="draw-pool">奖池 ${formatPool(draw.pool)}</span>
        </div>
        <div class="draw-card-numbers">
          <div class="balls">${ballsHtml(front)}</div>
          <span class="plus">+</span>
          <div class="balls">${ballsHtml(back, true)}</div>
        </div>
        ${foot.length ? `<div class="draw-card-foot">${foot.join('')}</div>` : ''}
      </article>
    `;
  }

  function renderDraws() {
    const list = $('drawList');
    const empty = $('drawEmpty');
    const more = $('drawMore');
    const count = $('drawCount');
    if (!list || !empty || !more || !count) return;

    list.innerHTML = state.draws.map(renderDrawCard).join('');
    const hasData = state.draws.length > 0;
    empty.classList.toggle('hidden', hasData || !state.drawsLoaded);
    more.classList.toggle('hidden', !hasData || state.draws.length >= state.drawsTotal);

    if (state.drawsLoading && !hasData) {
      count.textContent = '正在加载…';
    } else if (state.drawSearch.trim() || state.drawDateSearch.trim()) {
      count.textContent = `匹配 ${state.drawsTotal} 期`;
    } else {
      count.textContent = `共 ${state.drawsTotal} 期`;
    }

    if (!hasData && state.drawsLoaded) {
      const h3 = empty.querySelector('h3');
      const p = empty.querySelector('p');
      const filtering = Boolean(state.drawSearch.trim() || state.drawDateSearch.trim());
      if (h3) h3.textContent = filtering ? '没有匹配的开奖记录' : '还没有开奖数据';
      if (p) p.textContent = filtering
        ? '换一个期号或日期试试。'
        : '开奖数据会在同步后显示在这里。';
    }
  }

  async function loadDraws(reset = false) {
    if (!state.user || state.drawsLoading) return;

    const dateFilter = parseDateSearch(state.drawDateSearch);
    if (dateFilter && dateFilter.error) {
      setDateHint(dateFilter.error);
      return;
    }
    setDateHint('');

    state.drawsLoading = true;
    if (reset) {
      state.draws = [];
      state.drawsTotal = 0;
      state.drawsLoaded = false;
    }
    renderDraws();

    const issueQuery = state.drawSearch.trim();
    let query = sb.from('draws').select('*', { count: 'exact' });
    if (issueQuery) query = query.ilike('issue', `%${issueQuery}%`);
    if (dateFilter) {
      if (dateFilter.type === 'day') {
        query = query.eq('draw_date', dateFilter.value);
      } else {
        query = query.gte('draw_date', dateFilter.start).lte('draw_date', dateFilter.end);
      }
    }
    query = query
      .order('issue', { ascending: false })
      .range(state.draws.length, state.draws.length + (CFG.pageSize || 30) - 1);

    try {
      const { data, error, count } = await query;
      if (error) throw error;
      state.draws = state.draws.concat(data || []);
      state.drawsTotal = typeof count === 'number' ? count : state.draws.length;
      state.drawsLoaded = true;
    } catch (error) {
      state.drawsLoaded = true;
      if (isMissingTable(error)) showSetupBanner();
      console.warn('draws load:', error.message);
      toast(friendlyError(error, '开奖记录加载失败'), 'error');
    } finally {
      state.drawsLoading = false;
      renderDraws();
    }
  }

  /* -------------------------------------------------------------------------
     My tickets
     ------------------------------------------------------------------------- */

  const STATUS_META = {
    pending: { label: '待开奖', className: 'status-pending' },
    won: { label: '已中奖', className: 'status-won' },
    lost: { label: '未中奖', className: 'status-lost' }
  };

  function statusMetaOf(purchase) {
    return STATUS_META[purchase.status] || STATUS_META.pending;
  }

  function renderPurchaseCard(purchase) {
    const front = toNumberArray(purchase.front);
    const back = toNumberArray(purchase.back);
    const status = statusMetaOf(purchase);
    const model = METHOD_MAP[purchase.model]?.name || purchase.model || '未知方法';
    const range = RANGE_MAP[purchase.train_range]?.label || purchase.train_range || '未知范围';
    const issueLabel = purchase.draw_issue ? `第 ${purchase.draw_issue} 期` : '待开奖';
    const prize = purchase.status === 'won' && (purchase.prize_amount != null || purchase.prize_level)
      ? `<span>${escapeHtml(purchase.prize_level || '中奖')} · <b>${formatAmount(purchase.prize_amount)}</b></span>`
      : '';

    return `
      <article class="purchase-card">
        <div class="purchase-head">
          <div>
            <div class="purchase-title">${escapeHtml(model)} · ${escapeHtml(range)}</div>
            <div class="purchase-sub">${escapeHtml(issueLabel)} · 购买于 ${formatDateTime(purchase.created_at)}</div>
          </div>
          <div class="purchase-head-actions">
            <span class="status-badge ${status.className}">${status.label}</span>
            <button type="button" class="btn btn-ghost purchase-delete-btn" data-purchase-action="delete" data-id="${escapeHtml(purchase.id)}">删除</button>
          </div>
        </div>
        <div class="purchase-numbers">
          <div class="balls">${ballsHtml(front)}</div>
          <span class="plus">+</span>
          <div class="balls">${ballsHtml(back, true)}</div>
        </div>
        <div class="purchase-foot">
          <span>号码已记录</span>
          ${prize || `<span>开奖期：<b>${escapeHtml(issueLabel)}</b></span>`}
        </div>
      </article>
    `;
  }

  function renderBatchPurchaseRow(purchase, index) {
    const front = toNumberArray(purchase.front);
    const back = toNumberArray(purchase.back);
    const status = statusMetaOf(purchase);
    const issueLabel = purchase.draw_issue ? `第 ${purchase.draw_issue} 期` : '待开奖';
    const prize = purchase.status === 'won' && (purchase.prize_amount != null || purchase.prize_level)
      ? `<span class="batch-prize">${escapeHtml(purchase.prize_level || '中奖')} · <b>${formatAmount(purchase.prize_amount)}</b></span>`
      : '';

    return `
      <div class="batch-row">
        <span class="row-index">${pad2(index + 1)}</span>
        <div class="row-numbers">
          <div class="balls">${ballsHtml(front)}</div>
          <span class="plus">+</span>
          <div class="balls">${ballsHtml(back, true)}</div>
        </div>
        <div class="batch-result">
          ${prize || (purchase.draw_issue ? `<span class="batch-issue">${escapeHtml(issueLabel)}</span>` : '')}
          <span class="status-badge ${status.className}">${status.label}</span>
          <button type="button" class="batch-delete" data-purchase-action="delete" data-id="${escapeHtml(purchase.id)}" title="删除这一条" aria-label="删除这一条"><svg class="icon"><use href="#i-trash"></use></svg></button>
        </div>
      </div>
    `;
  }

  function renderBatchPurchaseCard(group) {
    const items = group.items;
    const first = items[0];
    const model = METHOD_MAP[first.model]?.name || first.model || '未知方法';
    const range = RANGE_MAP[first.train_range]?.label || first.train_range || '未知范围';
    const issues = new Set(items.map((item) => item.draw_issue || 'pending'));
    const issueLabel = issues.size > 1
      ? '多期'
      : first.draw_issue ? `第 ${first.draw_issue} 期` : '待开奖';
    const latest = items.reduce((acc, item) => {
      const time = new Date(item.created_at || 0).getTime();
      return time > acc.time ? { time, value: item.created_at } : acc;
    }, { time: -Infinity, value: first.created_at });

    return `
      <article class="purchase-card purchase-batch">
        <div class="purchase-head">
          <div>
            <div class="purchase-title">${escapeHtml(model)} · ${escapeHtml(range)}</div>
            <div class="purchase-sub">${escapeHtml(issueLabel)} · 购买于 ${formatDateTime(latest.value)}</div>
          </div>
          <div class="purchase-head-actions">
            <span class="sheet-count">共 ${items.length} 组</span>
            <button type="button" class="btn btn-ghost purchase-delete-btn" data-purchase-action="delete-batch" data-batch-id="${escapeHtml(first.batch_id)}">删除整批</button>
          </div>
        </div>
        <div class="batch-rows">
          ${items.map(renderBatchPurchaseRow).join('')}
        </div>
      </article>
    `;
  }

  function groupPurchases(purchases) {
    const groups = [];
    const byKey = new Map();
    purchases.forEach((purchase) => {
      const key = purchase.batch_id ? `batch:${purchase.batch_id}` : `single:${purchase.id}`;
      let group = byKey.get(key);
      if (!group) {
        group = { key, isBatch: Boolean(purchase.batch_id), items: [] };
        byKey.set(key, group);
        groups.push(group);
      }
      group.items.push(purchase);
    });
    groups.forEach((group) => {
      group.items.sort((a, b) => {
        const ai = a.batch_index == null ? Number.MAX_SAFE_INTEGER : Number(a.batch_index);
        const bi = b.batch_index == null ? Number.MAX_SAFE_INTEGER : Number(b.batch_index);
        return ai - bi;
      });
    });
    return groups;
  }

  function renderPurchases() {
    const list = $('purchaseList');
    const empty = $('purchaseEmpty');
    if (!list || !empty) return;

    const purchases = state.purchases || [];
    const pending = purchases.filter((p) => (p.status || 'pending') === 'pending').length;
    const won = purchases.filter((p) => p.status === 'won').length;

    $('statTotal').textContent = String(purchases.length);
    $('statPending').textContent = String(pending);
    $('statWon').textContent = String(won);

    const filtered = state.ticketFilter === 'all'
      ? purchases
      : purchases.filter((p) => (p.status || 'pending') === state.ticketFilter);

    const groups = groupPurchases(filtered);
    list.innerHTML = groups.map((group) => (
      group.isBatch ? renderBatchPurchaseCard(group) : renderPurchaseCard(group.items[0])
    )).join('');
    const isEmpty = groups.length === 0;
    empty.classList.toggle('hidden', !isEmpty);

    if (isEmpty) {
      const title = empty.querySelector('h3');
      const copy = empty.querySelector('p');
      const action = empty.querySelector('[data-goto]');
      if (purchases.length === 0) {
        if (title) title.textContent = '还没有购买记录';
        if (copy) copy.textContent = '去首页选择一种模式，生成号码后点击“购买”，记录会自动存进你的账户；也可以点右上角“导入”恢复之前导出的记录。';
        if (action) action.classList.remove('hidden');
      } else {
        if (title) title.textContent = '这个分类还没有记录';
        if (copy) copy.textContent = '切换上面的筛选条件，看看其他记录。';
        if (action) action.classList.add('hidden');
      }
    }
  }

  function isMissingDeletePermission(error) {
    const raw = String((error && (error.message || error.details)) || '').toLowerCase();
    return Boolean(
      error &&
      (error.code === '42501' ||
        raw.includes('permission denied') ||
        raw.includes('row-level security'))
    );
  }

  async function deletePurchase(purchaseId) {
    const purchase = (state.purchases || []).find((item) => item.id === purchaseId);
    if (!purchase) return;
    if (!window.confirm('确定删除这条购买记录吗？')) return;
    if (state.preview) {
      state.purchases = state.purchases.filter((item) => item.id !== purchaseId);
      renderPurchases();
      toast('已删除记录');
      return;
    }
    try {
      const { error } = await sb.from('purchases').delete().eq('id', purchaseId);
      if (error) throw error;
      state.purchases = state.purchases.filter((item) => item.id !== purchaseId);
      renderPurchases();
      toast('已删除记录', 'success');
    } catch (error) {
      if (isMissingDeletePermission(error)) {
        toast('删除失败：请先在 Supabase 执行最新 schema.sql 添加删除权限', 'error');
      } else {
        toast(friendlyError(error, '删除失败'), 'error');
      }
    }
  }

  async function deletePurchaseBatch(batchId) {
    const items = (state.purchases || []).filter((item) => item.batch_id === batchId);
    if (!items.length) return;
    if (!window.confirm(`确定删除这一整批 ${items.length} 条记录吗？`)) return;
    const ids = items.map((item) => item.id);
    if (state.preview) {
      state.purchases = state.purchases.filter((item) => item.batch_id !== batchId);
      renderPurchases();
      toast('已删除整批记录');
      return;
    }
    try {
      const { error } = await sb.from('purchases').delete().in('id', ids);
      if (error) throw error;
      state.purchases = state.purchases.filter((item) => !ids.includes(item.id));
      renderPurchases();
      toast('已删除整批记录', 'success');
    } catch (error) {
      if (isMissingDeletePermission(error)) {
        toast('删除失败：请先在 Supabase 执行最新 schema.sql 添加删除权限', 'error');
      } else {
        toast(friendlyError(error, '删除失败'), 'error');
      }
    }
  }

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function normalizeImportedPurchase(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const model = String(raw.model || '');
    const trainRange = String(raw.train_range || '');
    if (!METHOD_MAP[model] || !RANGE_MAP[trainRange]) return null;

    const front = toNumberArray(raw.front);
    const back = toNumberArray(raw.back);
    if (front.length !== 5 || back.length !== 2) return null;
    if (new Set(front).size !== 5 || new Set(back).size !== 2) return null;
    if (front.some((n) => !Number.isInteger(n) || n < 1 || n > 35)) return null;
    if (back.some((n) => !Number.isInteger(n) || n < 1 || n > 12)) return null;
    front.sort((a, b) => a - b);
    back.sort((a, b) => a - b);

    const status = raw.status == null ? 'pending' : String(raw.status);
    if (!STATUS_META[status]) return null;

    const drawIssue = raw.draw_issue == null || raw.draw_issue === ''
      ? null
      : String(raw.draw_issue).trim().slice(0, 20) || null;
    const prizeLevel = raw.prize_level == null || raw.prize_level === ''
      ? null
      : String(raw.prize_level).trim().slice(0, 40) || null;
    let prizeAmount = raw.prize_amount == null || raw.prize_amount === ''
      ? null
      : Number(raw.prize_amount);
    if (prizeAmount != null && !Number.isFinite(prizeAmount)) prizeAmount = null;

    let createdAt = null;
    if (raw.created_at) {
      const time = new Date(raw.created_at).getTime();
      if (Number.isFinite(time)) createdAt = new Date(time).toISOString();
    }
    let notifiedAt = null;
    if (raw.notified_at) {
      const time = new Date(raw.notified_at).getTime();
      if (Number.isFinite(time)) notifiedAt = new Date(time).toISOString();
    }
    // 导入已经开过奖的记录时补上通知时间，避免自动同步脚本重复发邮件。
    if (!notifiedAt && (status !== 'pending' || drawIssue)) {
      notifiedAt = new Date().toISOString();
    }

    const batchId = raw.batch_id && UUID_RE.test(String(raw.batch_id))
      ? String(raw.batch_id)
      : null;
    const batchIndexRaw = Number(raw.batch_index);
    const batchIndex = batchId && Number.isInteger(batchIndexRaw) && batchIndexRaw >= 1
      ? batchIndexRaw
      : null;

    return {
      model,
      train_range: trainRange,
      front,
      back,
      status,
      draw_issue: drawIssue,
      prize_level: prizeLevel,
      prize_amount: prizeAmount,
      notified_at: notifiedAt,
      created_at: createdAt,
      batch_id: batchId,
      batch_index: batchIndex
    };
  }

  function purchaseSignature(purchase) {
    const createdTime = purchase.created_at ? new Date(purchase.created_at).getTime() : NaN;
    return [
      purchase.model,
      purchase.train_range,
      toNumberArray(purchase.front).join(','),
      toNumberArray(purchase.back).join(','),
      Number.isFinite(createdTime) ? String(createdTime) : (purchase.created_at || ''),
      purchase.batch_id || '',
      purchase.batch_index == null ? '' : purchase.batch_index
    ].join('|');
  }

  function exportPurchases() {
    const purchases = state.purchases || [];
    if (!purchases.length) {
      toast('还没有可导出的记录', 'error');
      return;
    }
    const payload = {
      app: 'Super Lotto',
      type: 'purchases',
      version: 1,
      exported_at: new Date().toISOString(),
      purchases: purchases.map((purchase) => ({
        model: purchase.model,
        train_range: purchase.train_range,
        front: toNumberArray(purchase.front),
        back: toNumberArray(purchase.back),
        status: purchase.status || 'pending',
        draw_issue: purchase.draw_issue || null,
        prize_level: purchase.prize_level || null,
        prize_amount: purchase.prize_amount == null ? null : Number(purchase.prize_amount),
        notified_at: purchase.notified_at || null,
        created_at: purchase.created_at || null,
        batch_id: purchase.batch_id || null,
        batch_index: purchase.batch_index == null ? null : Number(purchase.batch_index)
      }))
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    link.href = url;
    link.download = `super-lotto-tickets-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`已导出 ${purchases.length} 条记录`, 'success');
  }

  async function importPurchasesFromFile(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast('文件过大，最多支持 5MB', 'error');
      return;
    }
    let parsed = null;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      toast('文件不是合法的 JSON', 'error');
      return;
    }
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && Array.isArray(parsed.purchases) ? parsed.purchases : null;
    if (!list) {
      toast('文件格式不正确：缺少 purchases 数组', 'error');
      return;
    }
    if (list.length > 5000) {
      toast('单次最多导入 5000 条记录', 'error');
      return;
    }
    if (!state.user) return toast('请先登录', 'error');

    const existing = new Set((state.purchases || []).map(purchaseSignature));
    const fresh = [];
    let duplicated = 0;
    let invalid = 0;
    list.forEach((raw) => {
      const normalized = normalizeImportedPurchase(raw);
      if (!normalized) {
        invalid += 1;
        return;
      }
      const signature = purchaseSignature(normalized);
      if (existing.has(signature)) {
        duplicated += 1;
        return;
      }
      existing.add(signature);
      fresh.push(normalized);
    });

    if (!fresh.length) {
      toast(`没有可导入的新记录（重复 ${duplicated} 条，无效 ${invalid} 条）`, '');
      return;
    }

    if (state.preview) {
      fresh.forEach((purchase) => {
        state.purchases.push({
          ...purchase,
          id: `preview-import-${makeUuid()}`,
          user_id: state.user.id
        });
      });
      renderPurchases();
      toast(`预览模式：已模拟导入 ${fresh.length} 条记录`, 'success');
      return;
    }

    let inserted = 0;
    let degraded = false;
    let lastError = null;
    const chunkSize = 200;
    for (let offset = 0; offset < fresh.length; offset += chunkSize) {
      const chunk = fresh.slice(offset, offset + chunkSize).map((purchase) => ({
        ...purchase,
        user_id: state.user.id
      }));
      const result = await savePurchaseRows(chunk);
      if (result.error) {
        lastError = result.error;
        break;
      }
      inserted += chunk.length;
      degraded = degraded || result.degraded;
    }

    await loadPurchases();
    if (degraded) showBatchColumnsBanner();
    if (lastError) {
      if (isMissingTable(lastError)) showSetupBanner();
      toast(`已导入 ${inserted} 条，剩余失败：${friendlyError(lastError, '导入失败')}`, 'error');
      return;
    }
    const parts = [`已导入 ${inserted} 条`];
    if (duplicated) parts.push(`跳过重复 ${duplicated} 条`);
    if (invalid) parts.push(`忽略无效 ${invalid} 条`);
    toast(
      degraded
        ? `${parts.join('，')}（数据库缺少批次字段，暂不合并分组）`
        : parts.join('，'),
      'success'
    );
  }

  /* -------------------------------------------------------------------------
     Navigation
     ------------------------------------------------------------------------- */

  function switchTab(name) {
    const tabs = ['home', 'draws', 'tickets', 'settings'];
    if (!tabs.includes(name)) return;
    if (state.guest && (name === 'tickets' || name === 'settings')) {
      toast('游客登录不能使用该功能，请先登录', 'error');
      return;
    }

    $$('.page').forEach((page) => {
      page.classList.toggle('active', page.id === `page-${name}`);
    });
    $$('.tab-btn').forEach((button) => {
      const active = button.dataset.tab === name;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });

    if (name === 'draws' && !state.drawsLoaded) loadDraws(true);
    if (name === 'tickets') renderPurchases();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* -------------------------------------------------------------------------
     Events
     ------------------------------------------------------------------------- */

  function bindStaticEvents() {
    setupDrawDateControls();

    $$('.auth-tab').forEach((tab) => {
      tab.addEventListener('click', () => setAuthView(tab.dataset.authTab));
    });

    $$('[data-switch-auth]').forEach((button) => {
      button.addEventListener('click', () => setAuthView(button.dataset.switchAuth));
    });

    $('loginForm').addEventListener('submit', handleLoginSubmit);
    $('registerForm').addEventListener('submit', handleRegisterSubmit);
    $('verifyForm').addEventListener('submit', handleVerifySubmit);
    $('forgotForm').addEventListener('submit', handleForgotSubmit);
    $('resetForm').addEventListener('submit', handleResetSubmit);
    $('resendCodeBtn').addEventListener('click', handleResendCode);
    $('guestLoginBtn').addEventListener('click', handleGuestLogin);
    $('registerSendCode').addEventListener('click', handleSendRegisterCode);
    $('registerCode').addEventListener('input', (event) => {
      event.target.value = String(event.target.value || '').replace(/\D/g, '').slice(0, 10);
      clearAuthError();
    });
    $('registerEmail').addEventListener('input', () => {
      const email = $('registerEmail').value.trim().toLowerCase();
      if (state.registerCodeEmail && email !== state.registerCodeEmail) {
        state.registerCodeEmail = '';
        state.registerCodePassword = '';
        $('registerCode').value = '';
        $('registerSubmit').textContent = '注册';
      }
    });

    ['loginEmail', 'loginPassword', 'registerEmail', 'registerPassword', 'registerPassword2',
      'verifyCode', 'forgotEmail', 'resetPassword', 'resetPassword2'
    ].forEach((id) => {
      const input = $(id);
      if (input) input.addEventListener('input', clearAuthError);
    });

    $('methodGrid').addEventListener('click', (event) => {
      const button = event.target.closest('[data-method]');
      if (!button) return;
      state.selectedMethod = button.dataset.method;
      renderMethods();
    });

    $('rangeSegmented').addEventListener('click', (event) => {
      const button = event.target.closest('[data-range]');
      if (!button) return;
      state.selectedRange = button.dataset.range;
      renderRange();
    });

    $('groupMinus').addEventListener('click', () => {
      state.groupCount = Math.max(1, state.groupCount - 1);
      renderGroupCount();
    });
    $('groupPlus').addEventListener('click', () => {
      state.groupCount = Math.min(CFG.maxGroups || 20, state.groupCount + 1);
      renderGroupCount();
    });

    $('generateBtn').addEventListener('click', handleGenerate);

    $('generatedList').addEventListener('click', (event) => {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      const { action, id } = button.dataset;
      if (action === 'buy') purchaseTicket(id);
      if (action === 'buy-all') purchaseAllTickets();
      if (action === 'cancel') cancelTicket(id);
    });

    $$('.tab-btn').forEach((button) => {
      button.addEventListener('click', () => switchTab(button.dataset.tab));
    });

    $('userChip').addEventListener('click', () => {
      if (state.guest) {
        leaveGuestMode();
        return;
      }
      switchTab('settings');
    });

    let searchTimer = null;
    $('drawSearch').addEventListener('input', (event) => {
      const value = String(event.target.value || '').replace(/\D/g, '').slice(0, 5);
      event.target.value = value;
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => {
        state.drawSearch = value;
        loadDraws(true);
      }, 350);
    });

    $('drawYearSearch').addEventListener('change', () => {
      const yearSelect = $('drawYearSearch');
      if (!yearSelect.value) {
        $('drawMonthSearch').value = '';
        $('drawDaySearch').value = '';
      }
      refreshDrawDayOptions();
      updateDrawDateFilter();
    });
    $('drawMonthSearch').addEventListener('change', () => {
      if (!$('drawMonthSearch').value) $('drawDaySearch').value = '';
      refreshDrawDayOptions();
      updateDrawDateFilter();
    });
    $('drawDaySearch').addEventListener('change', () => {
      updateDrawDateFilter();
    });
    $('drawDateClear').addEventListener('click', () => {
      clearDrawDateInputs();
      state.drawDateSearch = '';
      setDateHint('');
      loadDraws(true);
    });

    $('drawRefresh').addEventListener('click', () => loadDraws(true));
    $('drawMore').addEventListener('click', () => loadDraws(false));
    $('ticketsExport').addEventListener('click', exportPurchases);
    $('ticketsImportBtn').addEventListener('click', () => $('ticketsImportFile').click());
    $('ticketsImportFile').addEventListener('change', async (event) => {
      const file = event.target.files && event.target.files[0];
      event.target.value = '';
      await importPurchasesFromFile(file);
    });
    $('ticketsRefresh').addEventListener('click', async () => {
      await loadPurchases();
      toast('我的彩票已刷新');
    });
    $('purchaseList').addEventListener('click', (event) => {
      const button = event.target.closest('[data-purchase-action]');
      if (!button) return;
      if (button.dataset.purchaseAction === 'delete') deletePurchase(button.dataset.id);
      if (button.dataset.purchaseAction === 'delete-batch') deletePurchaseBatch(button.dataset.batchId);
    });

    $('ticketFilters').addEventListener('click', (event) => {
      const button = event.target.closest('[data-filter]');
      if (!button) return;
      state.ticketFilter = button.dataset.filter;
      $$('.filter-chip').forEach((chip) => {
        chip.classList.toggle('active', chip.dataset.filter === state.ticketFilter);
      });
      renderPurchases();
    });

    $('profileForm').addEventListener('submit', handleProfileSave);
    $('passwordForm').addEventListener('submit', handlePasswordChange);
    $('settingsForgotPassword').addEventListener('click', handleSettingsForgotPassword);
    $('avatarPickBtn').addEventListener('click', () => $('avatarInput').click());
    $('avatarInput').addEventListener('change', handleAvatarFile);
    $('deleteAccountBtn').addEventListener('click', handleDeleteAccount);
    $('settingsRefresh').addEventListener('click', async () => {
      await loadUserData();
      toast('账号与数据已刷新');
    });
    $('logoutBtn').addEventListener('click', handleLogout);

    document.addEventListener('click', (event) => {
      const target = event.target.closest('[data-goto]');
      if (target) switchTab(target.dataset.goto);
    });
  }

  /* -------------------------------------------------------------------------
     Local preview (localhost only)
     ------------------------------------------------------------------------- */

  async function startPreview(tab) {
    state.preview = true;
    state.guest = false;
    applyGuestUi(false);
    state.user = {
      id: 'preview-user',
      email: 'preview@superlotto.app',
      created_at: '2026-11-01T10:00:00+08:00'
    };
    state.profile = {
      id: 'preview-user',
      email: 'preview@superlotto.app',
      nickname: 'Preview',
      avatar_url: null,
      created_at: '2026-11-01T10:00:00+08:00'
    };
    state.latestDraw = {
      issue: '26147',
      draw_date: '2026-12-23',
      front: [2, 17, 18, 23, 32],
      back: [5, 12],
      pool: 771672434.58,
      first_count: 6,
      first_amount: 7709196,
      second_count: 129,
      second_amount: 113312
    };
    state.draws = [
      state.latestDraw,
      { issue: '26146', draw_date: '2026-12-21', front: [2, 11, 15, 21, 25], back: [2, 12], pool: 754532411.32, first_count: 17, first_amount: 5154639, second_count: 126, second_amount: 52649 },
      { issue: '26145', draw_date: '2026-12-19', front: [13, 16, 17, 25, 29], back: [1, 10], pool: 842749376.28, first_count: 2, first_amount: 10000000, second_count: 88, second_amount: 195694 },
      { issue: '26144', draw_date: '2026-12-16', front: [11, 23, 24, 26, 31], back: [6, 12], pool: 791701462.16, first_count: 6, first_amount: 9192918, second_count: 93, second_amount: 265473 },
      { issue: '26143', draw_date: '2026-12-14', front: [1, 4, 21, 25, 28], back: [6, 10], pool: 811445539.81, first_count: 3, first_amount: 9016151, second_count: 54, second_amount: 254356 },
      { issue: '26142', draw_date: '2026-12-12', front: [13, 23, 28, 31, 35], back: [3, 9], pool: 786187551.86, first_count: 7, first_amount: 6887954, second_count: 115, second_amount: 122161 }
    ];
    state.drawsTotal = state.draws.length;
    state.drawsLoaded = true;
    state.purchases = [
      {
        id: 'preview-p1',
        model: 'stat',
        train_range: 'all',
        front: [3, 9, 17, 24, 31],
        back: [2, 8],
        status: 'pending',
        created_at: '2026-12-23T20:12:00+08:00'
      },
      {
        id: 'preview-p2',
        model: 'markov',
        train_range: '1m',
        front: [2, 7, 15, 22, 33],
        back: [4, 11],
        status: 'won',
        draw_issue: '26140',
        prize_level: '七等奖',
        prize_amount: 5,
        created_at: '2026-12-06T18:30:00+08:00'
      },
      {
        id: 'preview-p3',
        model: 'ml',
        train_range: '1y',
        front: [1, 12, 19, 26, 34],
        back: [6, 12],
        status: 'lost',
        draw_issue: '26139',
        created_at: '2026-12-04T11:45:00+08:00'
      }
    ];
    state.purchasesLoaded = true;
    state.generationInfo = null;
    state.generated = await generateNumbers();

    showApp();
    renderMethods();
    renderRange();
    renderGroupCount();
    renderProfile();
    renderHero();
    renderPurchases();
    renderGenerated();
    renderDraws();
    switchTab(['home', 'draws', 'tickets', 'settings'].includes(tab) ? tab : 'home');
    toast('本机 UI 预览模式');
  }

  /* -------------------------------------------------------------------------
     Init
     ------------------------------------------------------------------------- */

  async function init() {
    bindStaticEvents();
    const versionLabel = $('appVersion');
    if (versionLabel && CFG.version) versionLabel.textContent = `v${CFG.version}`;
    renderMethods();
    renderRange();
    renderGroupCount();
    setNextDrawLabel();
    setAuthView('login');

    const params = new URLSearchParams(window.location.search);
    const host = window.location.hostname;
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '';
    if (isLocal && params.get('preview') === '1') {
      await startPreview(params.get('tab') || 'home');
      return;
    }

    if (!sb) {
      const loader = $('bootLoader');
      if (loader) {
        const text = loader.querySelector('p');
        if (text) text.textContent = 'Supabase SDK 加载失败：请检查 vendor/supabase.js';
      }
      return;
    }

    sb.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        $('bootLoader').classList.add('hidden');
        showAuthScreen('reset');
      } else if (event === 'SIGNED_OUT') {
        if (!$('app').classList.contains('hidden')) {
          state.user = null;
          state.preview = false;
          state.guest = false;
          applyGuestUi(false);
          resetUserState();
          showAuthScreen('login');
        }
      }
    });

    const loginToken = params.get('login_token');
    if (loginToken) {
      try {
        const { error } = await sb.auth.verifyOtp({
          token_hash: loginToken,
          type: 'magiclink'
        });
        if (error) throw error;
        const targetTab = params.get('tab');
        window.history.replaceState({}, '', getAppUrl());
        await onSignedIn();
        if (['home', 'draws', 'tickets', 'settings'].includes(targetTab)) {
          switchTab(targetTab);
        } else {
          switchTab('tickets');
        }
        return;
      } catch (error) {
        window.history.replaceState({}, '', getAppUrl());
        $('bootLoader').classList.add('hidden');
        showAuthScreen('login');
        setAuthError(friendlyError(error, '自动登录失败，请重新登录'));
        return;
      }
    }

    const resetMode = params.get('reset') === '1';

    try {
      const { data } = await sb.auth.getSession();
      $('bootLoader').classList.add('hidden');
      if (resetMode) {
        showAuthScreen('reset');
        if (!data.session) {
          setAuthError('重置链接已失效，请重新申请找回密码。');
        }
        return;
      }
      if (data.session && data.session.user) {
        await onSignedIn();
        const targetTab = params.get('tab');
        if (['home', 'draws', 'tickets', 'settings'].includes(targetTab)) {
          switchTab(targetTab);
        }
      } else {
        showAuthScreen('login');
      }
    } catch (error) {
      $('bootLoader').classList.add('hidden');
      showAuthScreen('login');
      setAuthError(friendlyError(error, '初始化 Supabase 失败'));
    }

  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
