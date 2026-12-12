// منع فتح لوحة التحكم داخل إطار من موقع تاني (clickjacking)
if (window.top !== window.self) { try { window.top.location = window.self.location.href; } catch (e) {} document.documentElement.innerHTML = ''; throw new Error('framed'); }
/* Al Fouad clinics – admin dashboard */
(function () {
  'use strict';
  var C = window.CMS_CONFIG, ICONS = window.CMS_ICONS || {};
  var sb = window.supabase.createClient(C.url, C.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var view = $('#view');
  var me = null, cache = {}, settings = null, recovering = false;
  var DAYS = ['السبت', 'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
  var STATUS = { new: 'جديد', confirmed: 'مؤكد', done: 'تم الكشف', cancelled: 'ملغي' };
  var SOURCE = { website: 'الموقع', admin: 'لوحة التحكم', phone: 'تليفون', whatsapp: 'واتساب' };

  /* ---------------- helpers ---------------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg, type) {
    var t = document.createElement('div'); t.className = 'toast ' + (type || ''); t.textContent = msg;
    $('#toasts').appendChild(t); setTimeout(function () { t.remove(); }, type === 'err' ? 6000 : 3200);
  }
  function errMsg(e) {
    var m = (e && (e.message || e.error_description || e.msg)) || String(e || '');
    if (/Invalid login/i.test(m)) return 'البريد أو كلمة السر غير صحيحة.';
    if (/Email not confirmed/i.test(m)) return 'لازم تأكد بريدك الأول من الرسالة اللي وصلتك.';
    if (/already registered|already exists/i.test(m)) return 'البريد ده مسجل بالفعل. سجّل دخول أو استخدم "نسيت كلمة السر".';
    if (/row-level security|permission denied|not allowed/i.test(m)) return 'مالكش صلاحية للعملية دي.';
    if (/Password should be/i.test(m)) return 'كلمة السر ضعيفة، استخدم 8 حروف أو أكتر.';
    if (/rate limit|too many/i.test(m)) return 'محاولات كتير، استنى شوية وجرب تاني.';
    if (/Failed to fetch|NetworkError/i.test(m)) return 'مفيش اتصال بالإنترنت أو السيرفر. جرّب تاني.';
    if (/mime|type/i.test(m) && /not supported|invalid/i.test(m)) return 'نوع الصورة غير مدعوم. استخدم JPG أو PNG أو WEBP.';
    if (/exceeded|too large|size/i.test(m)) return 'حجم الصورة كبير. الحد الأقصى 5 ميجا.';
    return m || 'حصل خطأ غير متوقع.';
  }
  function check(res) { if (res.error) throw res.error; return res.data; }
  function fmtDate(d) { if (!d) return ''; try { return new Date(d.length === 10 ? d + 'T00:00:00' : d).toLocaleDateString('ar-EG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return d; } }
  function fmtDT(d) { try { return new Date(d).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch (e) { return d; } }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function waNum(p) { var d = String(p || '').replace(/[^\d]/g, ''); if (d[0] === '0') d = '20' + d.slice(1); return d; }
  function icon(svg, cls) { return (svg || '').replace('__C__', cls || ''); }
  function busy(btn, on, text) { if (!btn) return; if (on) { btn.dataset.t = btn.textContent; btn.textContent = text || 'جاري الحفظ...'; btn.disabled = true; } else { btn.textContent = btn.dataset.t || btn.textContent; btn.disabled = false; } }

  /* ---------------- modal ---------------- */
  function openModal(title, html) { $('#modal-title').textContent = title; $('#modal-body').innerHTML = html; $('#modal').hidden = false; var f = $('#modal-body input, #modal-body textarea, #modal-body select'); if (f && window.innerWidth > 700) f.focus(); return $('#modal-body'); }
  function closeModal() { $('#modal').hidden = true; $('#modal-body').innerHTML = ''; }
  $('#modal-close').onclick = closeModal;
  $('#modal').addEventListener('click', function (e) { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });
  function confirmBox(text, okText, danger) {
    return new Promise(function (res) {
      var b = openModal('تأكيد', '<p>' + esc(text) + '</p><div class="modal-foot"><button class="btn ' + (danger ? 'danger' : 'primary') + '" id="cf-ok">' + esc(okText || 'تأكيد') + '</button><button class="btn ghost" id="cf-no">إلغاء</button></div>');
      $('#cf-ok', b).onclick = function () { closeModal(); res(true); };
      $('#cf-no', b).onclick = function () { closeModal(); res(false); };
    });
  }

  /* ---------------- auth ---------------- */
  function authPane(name, msg, type) {
    $('#boot').hidden = true; $('#app').hidden = true; $('#auth').hidden = false;
    $$('.auth-pane').forEach(function (p) { p.hidden = p.id !== 'auth-' + name; });
    var m = $('#auth-msg'); m.hidden = !msg; m.className = 'msg ' + (type || 'err'); m.textContent = msg || '';
  }
  $$('[data-auth]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); authPane(a.getAttribute('data-auth')); }; });
  $('#login-form').onsubmit = function (e) {
    e.preventDefault(); var f = new FormData(this), b = $('button', this); busy(b, true, 'جاري الدخول...');
    sb.auth.signInWithPassword({ email: f.get('email').trim(), password: f.get('password') }).then(function (r) {
      busy(b, false); if (r.error) return authPane('login', errMsg(r.error)); start();
    });
  };
  $('#signup-form').onsubmit = function (e) {
    e.preventDefault(); var f = new FormData(this), b = $('button', this); busy(b, true, 'جاري الإنشاء...');
    sb.auth.signUp({ email: f.get('email').trim(), password: f.get('password'), options: { emailRedirectTo: location.origin + location.pathname } }).then(function (r) {
      busy(b, false);
      if (r.error) return authPane('signup', errMsg(r.error));
      if (r.data.session) return start();
      authPane('login', 'تم إنشاء الحساب ✔ افتح بريدك واضغط على رابط التأكيد، وبعدها سجّل الدخول هنا.', 'ok');
    });
  };
  $('#forgot-form').onsubmit = function (e) {
    e.preventDefault(); var f = new FormData(this), b = $('button', this); busy(b, true, 'جاري الإرسال...');
    sb.auth.resetPasswordForEmail(f.get('email').trim(), { redirectTo: location.origin + location.pathname }).then(function (r) {
      busy(b, false); if (r.error) return authPane('forgot', errMsg(r.error));
      authPane('login', 'لو البريد مسجل عندنا هيوصلك رابط لتغيير كلمة السر.', 'ok');
    });
  };
  $('#reset-form').onsubmit = function (e) {
    e.preventDefault(); var f = new FormData(this), b = $('button', this); busy(b, true);
    sb.auth.updateUser({ password: f.get('password') }).then(function (r) {
      busy(b, false); if (r.error) return authPane('reset', errMsg(r.error));
      recovering = false; history.replaceState(null, '', location.pathname); toast('تم تغيير كلمة السر', 'ok'); start();
    });
  };
  $('#claim-form').onsubmit = function (e) {
    e.preventDefault(); var f = new FormData(this), b = $('button', this); busy(b, true, 'جاري التفعيل...');
    sb.rpc('claim_admin', { invite_code: f.get('code') }).then(function (r) {
      busy(b, false);
      if (r.error) return authPane('claim', errMsg(r.error));
      if (!r.data) return authPane('claim', 'الكود غير صحيح أو منتهي أو مستخدم قبل كده.');
      toast('تم تفعيل حسابك كمسؤول ✔', 'ok'); start();
    });
  };
  $('#claim-logout').onclick = function (e) { e.preventDefault(); logout(); };
  $('#logout-btn').onclick = logout;
  function logout() { sb.auth.signOut().then(function () { me = null; settings = null; cache = {}; authPane('login'); }); }

  sb.auth.onAuthStateChange(function (ev) {
    if (ev === 'PASSWORD_RECOVERY') { recovering = true; authPane('reset'); }
  });

  function start() {
    if (recovering) return authPane('reset');
    sb.auth.getSession().then(function (r) {
      var s = r.data && r.data.session;
      if (!s) return authPane('login');
      me = s.user;
      return sb.from('admins').select('active').eq('user_id', me.id).maybeSingle().then(function (a) {
        if (a.error) return authPane('login', errMsg(a.error));
        if (!a.data || !a.data.active) { $('#claim-email').textContent = me.email; return authPane('claim'); }
        $('#auth').hidden = true; $('#boot').hidden = true; $('#app').hidden = false;
        route();
      });
    });
  }

  /* ---------------- data ---------------- */
  function loadSettings(force) {
    if (settings && !force) return Promise.resolve(settings);
    return sb.from('site_settings').select('key,value').then(check).then(function (rows) { settings = {}; rows.forEach(function (r) { settings[r.key] = r.value; }); return settings; });
  }
  function saveSettings(obj) {
    var rows = Object.keys(obj).map(function (k) { return { key: k, value: obj[k] == null ? '' : String(obj[k]), updated_at: new Date().toISOString() }; });
    if (!rows.length) return Promise.resolve();
    return sb.from('site_settings').upsert(rows, { onConflict: 'key' }).then(check).then(function () { rows.forEach(function (r) { settings[r.key] = r.value; }); });
  }
  function loadList(table, force) {
    if (cache[table] && !force) return Promise.resolve(cache[table]);
    return sb.from(table).select('*').order('sort_order').order('id').then(check).then(function (d) { cache[table] = d; return d; });
  }

  /* image upload: resize (max 1600px) + convert to webp, upload to bucket folder */
  function uploadImage(file, folder) {
    if (!file) return Promise.reject(new Error('no file'));
    if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) return Promise.reject(new Error('mime type not supported'));
    if (file.size > 15 * 1024 * 1024) return Promise.reject(new Error('file too large'));
    return new Promise(function (res, rej) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var max = 1600, w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, max / Math.max(w, h));
        var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        c.toBlob(function (blob) {
          if (!blob) return rej(new Error('convert failed'));
          if (blob.size > 5 * 1024 * 1024) return rej(new Error('file too large'));
          var path = folder + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.webp';
          sb.storage.from(C.bucket).upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000', upsert: false }).then(function (r) {
            if (r.error) return rej(r.error);
            res(sb.storage.from(C.bucket).getPublicUrl(path).data.publicUrl);
          });
        }, 'image/webp', 0.86);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('mime type not supported')); };
      img.src = url;
    });
  }

  /* ---------------- form builder ---------------- */
  function fieldHTML(f, v) {
    var id = 'f-' + f.k, val = v == null ? (f.def != null ? f.def : '') : v, req = f.req ? ' required' : '';
    var hint = f.hint ? '<span class="hint">' + esc(f.hint) + '</span>' : '';
    var cls = f.full ? ' class="full"' : '';
    switch (f.t) {
      case 'textarea': return '<label' + cls + '>' + esc(f.l) + '<textarea name="' + f.k + '" rows="' + (f.rows || 3) + '"' + req + '>' + esc(val) + '</textarea>' + hint + '</label>';
      case 'select': return '<label' + cls + '>' + esc(f.l) + '<select name="' + f.k + '"' + req + '>' + f.opts().map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(val) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>' + hint + '</label>';
      case 'check': return '<div class="switch' + (f.full ? ' full' : '') + '"><span>' + esc(f.l) + (f.hint ? '<small>' + esc(f.hint) + '</small>' : '') + '</span><label class="toggle"><input type="checkbox" name="' + f.k + '"' + (val === true || val === 'true' ? ' checked' : '') + '><span></span></label></div>';
      case 'days':
        var sel = String(val || '').split(/[،,]\s*/).map(function (x) { return x.trim(); });
        return '<div class="full"><label>' + esc(f.l) + '</label><div class="days">' + DAYS.map(function (d) { return '<label><input type="checkbox" data-day="' + f.k + '" value="' + d + '"' + (sel.indexOf(d) > -1 ? ' checked' : '') + ' hidden>' + d + '</label>'; }).join('') + '</div><input type="hidden" name="' + f.k + '" value="' + esc(val) + '">' + hint + '</div>';
      case 'icon':
        return '<div class="full"><label>' + esc(f.l) + '</label><div class="icons">' + Object.keys(ICONS.spec || {}).map(function (k) { return '<label title="' + k + '"><input type="radio" name="' + f.k + '" value="' + k + '"' + ((val || 'stethoscope') === k ? ' checked' : '') + '>' + icon(ICONS.spec[k]) + '</label>'; }).join('') + '</div></div>';
      case 'image':
        return '<div class="full"><label>' + esc(f.l) + '</label><div class="img-field"><div class="img-prev" data-prev="' + f.k + '">' + (val ? '<img src="' + esc(val) + '" alt="">' : 'مفيش صورة') + '</div><div><input type="file" accept="image/png,image/jpeg,image/webp" data-upload="' + f.k + '" data-folder="' + (f.folder || 'site') + '" hidden id="up-' + f.k + '"><button type="button" class="btn ghost sm" data-pick="' + f.k + '">📤 رفع صورة</button> <button type="button" class="btn danger sm" data-clear="' + f.k + '"' + (val ? '' : ' hidden') + '>إزالة</button><span class="hint">' + esc(f.hint || 'JPG أو PNG أو WEBP، والصورة بتتصغر تلقائيًا.') + '</span></div></div><input type="hidden" name="' + f.k + '" value="' + esc(val) + '"></div>';
      default:
        return '<label' + cls + '>' + esc(f.l) + '<input type="' + (f.t || 'text') + '" name="' + f.k + '" value="' + esc(val) + '"' + req + (f.dir ? ' dir="' + f.dir + '"' : '') + (f.ph ? ' placeholder="' + esc(f.ph) + '"' : '') + (f.max ? ' maxlength="' + f.max + '"' : '') + '>' + hint + '</label>';
    }
  }
  function wireForm(root) {
    $$('[data-day]', root).forEach(function (cb) {
      cb.onchange = function () {
        var k = cb.getAttribute('data-day');
        $('input[name="' + k + '"]', root).value = $$('[data-day="' + k + '"]:checked', root).map(function (x) { return x.value; }).join('، ');
      };
    });
    $$('[data-pick]', root).forEach(function (b) { b.onclick = function () { $('#up-' + b.getAttribute('data-pick'), root).click(); }; });
    $$('[data-upload]', root).forEach(function (inp) {
      inp.onchange = function () {
        var k = inp.getAttribute('data-upload'), prev = $('[data-prev="' + k + '"]', root), file = inp.files[0];
        if (!file) return; prev.textContent = 'جاري الرفع...';
        uploadImage(file, inp.getAttribute('data-folder')).then(function (u) {
          $('input[name="' + k + '"]', root).value = u; prev.innerHTML = '<img src="' + esc(u) + '" alt="">';
          $('[data-clear="' + k + '"]', root).hidden = false; toast('تم رفع الصورة. متنساش تضغط حفظ.', 'ok');
          root.dispatchEvent(new Event('input', { bubbles: true }));
        }).catch(function (e) { prev.textContent = 'فشل الرفع'; toast(errMsg(e), 'err'); }).then(function () { inp.value = ''; });
      };
    });
    $$('[data-clear]', root).forEach(function (b) {
      b.onclick = function () { var k = b.getAttribute('data-clear'); $('input[name="' + k + '"]', root).value = ''; $('[data-prev="' + k + '"]', root).textContent = 'مفيش صورة'; b.hidden = true; root.dispatchEvent(new Event('input', { bubbles: true })); };
    });
  }
  function readForm(form, fields) {
    var o = {};
    fields.forEach(function (f) {
      var el = form.elements[f.k];
      if (f.t === 'check') o[f.k] = !!(el && el.checked);
      else if (f.t === 'icon') { var c = $('input[name="' + f.k + '"]:checked', form); o[f.k] = c ? c.value : ''; }
      else if (el) {
        var v = el.value; if (typeof v === 'string') v = v.trim();
        if (f.t === 'number') v = v === '' ? null : Number(v);
        if ((f.t === 'date' || f.t === 'select') && f.nullable && v === '') v = null;
        o[f.k] = v;
      }
    });
    return o;
  }

  /* ---------------- list manager ---------------- */
  var LISTS = {
    doctors: {
      title: 'الأطباء', single: 'طبيب', folder: 'doctors',
      intro: 'أضف أو عدّل بيانات الأطباء وصورهم ومؤهلاتهم ومواعيدهم وأسعار الكشف. الطبيب المخفي مش بيظهر على الموقع.',
      fields: function () {
        return [
          { k: 'name', l: 'اسم الطبيب', req: true, ph: 'د. ...' },
          { k: 'title', l: 'اللقب / الدرجة', def: 'استشاري', ph: 'استشاري / أخصائي' },
          { k: 'specialty_id', l: 'التخصص', t: 'select', nullable: true, opts: function () { return [['', '— اختر —']].concat((cache.specialties || []).filter(function (s) { return !s.archived; }).map(function (s) { return [s.id, s.name]; })); } },
          { k: 'price', l: 'سعر الكشف', ph: '٤٠٠ ج.م' },
          { k: 'qualifications', l: 'المؤهلات', t: 'textarea', full: true, rows: 2, ph: 'دكتوراه ... – جامعة ...' },
          { k: 'days', l: 'أيام الكشف', t: 'days' },
          { k: 'hours', l: 'مواعيد الكشف', ph: 'من 5 مساءً إلى 9 مساءً' },
          { k: 'bio', l: 'نبذة (اختياري)', t: 'textarea', full: true, rows: 3 },
          { k: 'photo_url', l: 'صورة الطبيب', t: 'image', folder: 'doctors' },
          { k: 'is_visible', l: 'ظاهر على الموقع', t: 'check', def: true, full: true, hint: 'اقفله لو البيانات لسه محتاجة مراجعة.' }
        ];
      },
      pre: function () { return loadList('specialties'); },
      thumb: function (r) { return r.photo_url ? '<img class="thumb" src="' + esc(r.photo_url) + '" alt="">' : '<span class="thumb">' + icon(ICONS.user) + '</span>'; },
      sub: function (r) { var s = (cache.specialties || []).filter(function (x) { return x.id === r.specialty_id; })[0]; return [r.title, s && s.name, r.price && ('الكشف: ' + r.price), r.days].filter(Boolean).join(' · '); }
    },
    specialties: {
      title: 'التخصصات والخدمات', single: 'تخصص',
      intro: 'التخصصات الطبية والخدمات اللي بتظهر في قسم "التخصصات" وفي فورم الحجز.',
      fields: function () { return [{ k: 'name', l: 'اسم التخصص / الخدمة', req: true, full: true }, { k: 'description', l: 'الوصف', t: 'textarea', full: true }, { k: 'icon', l: 'الأيقونة', t: 'icon' }, { k: 'is_visible', l: 'ظاهر على الموقع', t: 'check', def: true, full: true }]; },
      thumb: function (r) { return '<span class="thumb">' + icon((ICONS.spec || {})[r.icon] || (ICONS.spec || {}).stethoscope) + '</span>'; },
      sub: function (r) { return r.description; }
    },
    offers: {
      title: 'العروض والإعلانات', single: 'عرض', folder: 'offers',
      intro: 'العروض بتظهر في قسم خاص تحت أول الصفحة. تقدر تحدد تاريخ بداية ونهاية، والعرض بيختفي لوحده بعد تاريخ النهاية.',
      fields: function () {
        return [{ k: 'title', l: 'عنوان العرض', req: true, full: true }, { k: 'description', l: 'التفاصيل', t: 'textarea', full: true }, { k: 'badge', l: 'شارة صغيرة (اختياري)', ph: 'خصم 20%' },
          { k: 'link_text', l: 'نص الزر', ph: 'احجز العرض' }, { k: 'link_url', l: 'رابط الزر (اختياري)', dir: 'ltr', hint: 'لو سبته فاضي، الزر هيفتح واتساب برسالة عن العرض.', full: true },
          { k: 'starts_on', l: 'يبدأ من', t: 'date', nullable: true }, { k: 'ends_on', l: 'ينتهي في', t: 'date', nullable: true },
          { k: 'image_url', l: 'صورة العرض', t: 'image', folder: 'offers' }, { k: 'is_visible', l: 'ظاهر على الموقع', t: 'check', def: true, full: true }];
      },
      thumb: function (r) { return r.image_url ? '<img class="thumb" src="' + esc(r.image_url) + '" alt="">' : '<span class="thumb">🏷️</span>'; },
      sub: function (r) { var t = today(), st = (r.ends_on && r.ends_on < t) ? ' · ⌛ منتهي' : (r.starts_on && r.starts_on > t) ? ' · ⏳ لم يبدأ بعد' : ''; return (r.badge ? r.badge + ' · ' : '') + (r.starts_on ? 'من ' + fmtDate(r.starts_on) + ' ' : '') + (r.ends_on ? 'إلى ' + fmtDate(r.ends_on) : '') + st; }
    },
    features: {
      title: 'المميزات (لماذا عيادات الفؤاد؟)', single: 'ميزة',
      fields: function () { return [{ k: 'title', l: 'العنوان', req: true, full: true }, { k: 'description', l: 'الوصف', t: 'textarea', full: true }, { k: 'is_visible', l: 'ظاهر على الموقع', t: 'check', def: true, full: true }]; },
      thumb: function (r, i) { return '<span class="thumb">' + icon((ICONS.features || [])[i % 6]) + '</span>'; },
      sub: function (r) { return r.description; }
    },
    testimonials: {
      title: 'آراء المرضى', single: 'رأي',
      intro: 'انشر آراء حقيقية فقط وبموافقة أصحابها. الآراء المخفية مش بتظهر على الموقع.',
      fields: function () { return [{ k: 'name', l: 'اسم المريض', req: true }, { k: 'rating', l: 'التقييم', t: 'select', def: 5, opts: function () { return [[5, '★★★★★ (5)'], [4, '★★★★ (4)'], [3, '★★★ (3)'], [2, '★★ (2)'], [1, '★ (1)']]; } }, { k: 'text', l: 'الرأي', t: 'textarea', req: true, full: true }, { k: 'is_visible', l: 'ظاهر على الموقع', t: 'check', def: true, full: true }]; },
      thumb: function (r) { return '<span class="thumb">' + esc((r.name || '؟').charAt(0)) + '</span>'; },
      sub: function (r) { return '★'.repeat(r.rating || 5) + ' · ' + r.text; }
    }
  };

  function renderList(name) {
    var L = LISTS[name], showArchived = false;
    view.innerHTML = '<div class="spinner" style="margin:2rem auto"></div>';
    Promise.resolve(L.pre && L.pre()).then(function () { return loadList(name, true); }).then(draw).catch(function (e) { view.innerHTML = '<div class="msg err">' + esc(errMsg(e)) + '</div>'; });
    function draw() {
      var rows = cache[name].filter(function (r) { return showArchived ? r.archived : !r.archived; });
      var hiddenCount = cache[name].filter(function (r) { return !r.archived && !r.is_visible; }).length;
      view.innerHTML = (L.intro ? '<p class="muted" style="margin-top:0">' + esc(L.intro) + '</p>' : '') +
        (hiddenCount && !showArchived ? '<div class="msg info" style="margin:0 0 1rem">فيه ' + hiddenCount + ' ' + esc(L.single) + ' مخفي من الموقع. راجع البيانات واضغط "إظهار" عشان يظهر.</div>' : '') +
        '<div class="toolbar"><button class="btn primary" id="add">＋ إضافة ' + esc(L.single) + '</button><span class="grow"></span><div class="tabs" style="margin:0"><button class="' + (showArchived ? '' : 'active') + '" data-a="0">الحالية</button><button class="' + (showArchived ? 'active' : '') + '" data-a="1">المؤرشفة</button></div></div>' +
        (rows.length ? '<div class="items">' + rows.map(function (r, i) {
          return '<div class="item' + (r.is_visible ? '' : ' is-hidden') + (r.archived ? ' is-archived' : '') + '">' + L.thumb(r, i) + '<div class="item-body"><div class="item-title">' + esc(r.name || r.title) + ' <span class="badge ' + (r.is_visible ? 'shown' : 'hidden') + '">' + (r.is_visible ? 'ظاهر' : 'مخفي') + '</span></div><div class="item-sub">' + esc(L.sub(r) || '') + '</div><div class="item-actions">' +
            (r.archived ? '<button class="btn ghost sm" data-restore="' + r.id + '">↩️ استرجاع</button>' :
              '<button class="btn navy sm" data-edit="' + r.id + '">✏️ تعديل</button><button class="btn ghost sm" data-vis="' + r.id + '">' + (r.is_visible ? '🙈 إخفاء' : '👁️ إظهار') + '</button>' +
              (i > 0 ? '<button class="btn ghost sm" data-up="' + r.id + '" title="لفوق">▲</button>' : '') + (i < rows.length - 1 ? '<button class="btn ghost sm" data-down="' + r.id + '" title="لتحت">▼</button>' : '') +
              '<button class="btn danger sm" data-arch="' + r.id + '">🗑️ حذف</button>') +
            '</div></div></div>';
        }).join('') + '</div>' : '<div class="card empty">' + (showArchived ? 'مفيش عناصر مؤرشفة.' : 'لسه مفيش ' + esc(L.single) + '. اضغط "إضافة".') + '</div>');
      $('#add').onclick = function () { edit(null); };
      $$('[data-a]').forEach(function (b) { b.onclick = function () { showArchived = b.getAttribute('data-a') === '1'; draw(); }; });
      $$('[data-edit]').forEach(function (b) { b.onclick = function () { edit(byId(b.getAttribute('data-edit'))); }; });
      $$('[data-vis]').forEach(function (b) { b.onclick = function () { var r = byId(b.getAttribute('data-vis')); upd(r.id, { is_visible: !r.is_visible }, r.is_visible ? 'اتخفى من الموقع' : 'بقى ظاهر على الموقع'); }; });
      $$('[data-arch]').forEach(function (b) { b.onclick = function () { var r = byId(b.getAttribute('data-arch')); confirmBox('حذف "' + (r.name || r.title) + '"؟ هيختفي من الموقع ويتنقل للمؤرشفة، وتقدر ترجّعه في أي وقت.', 'حذف', true).then(function (ok) { if (ok) upd(r.id, { archived: true, is_visible: false }, 'اتنقل للمؤرشفة'); }); }; });
      $$('[data-restore]').forEach(function (b) { b.onclick = function () { upd(Number(b.getAttribute('data-restore')), { archived: false }, 'اترجّع (مخفي، اضغط إظهار لما تكون جاهز)'); }; });
      $$('[data-up],[data-down]').forEach(function (b) {
        b.onclick = function () {
          var id = Number(b.getAttribute('data-up') || b.getAttribute('data-down')), dir = b.hasAttribute('data-up') ? -1 : 1;
          var i = rows.findIndex(function (r) { return r.id === id; }), j = i + dir; if (j < 0 || j >= rows.length) return;
          var list = rows.slice(); var t = list[i]; list[i] = list[j]; list[j] = t;
          Promise.all(list.map(function (r, k) { return r.sort_order === k + 1 ? null : sb.from(name).update({ sort_order: k + 1 }).eq('id', r.id).then(check); }))
            .then(function () { return loadList(name, true); }).then(draw).catch(function (e) { toast(errMsg(e), 'err'); });
        };
      });
    }
    function byId(id) { return cache[name].filter(function (r) { return String(r.id) === String(id); })[0]; }
    function upd(id, patch, okMsg) {
      sb.from(name).update(patch).eq('id', id).then(check).then(function () { toast(okMsg || 'تم الحفظ', 'ok'); return loadList(name, true); }).then(draw).catch(function (e) { toast(errMsg(e), 'err'); });
    }
    function edit(r) {
      var fields = L.fields();
      var b = openModal((r ? 'تعديل ' : 'إضافة ') + L.single, '<form class="grid g2" id="ef">' + fields.map(function (f) { return fieldHTML(f, r ? r[f.k] : undefined); }).join('') + '<div class="modal-foot full"><button class="btn primary" type="submit">حفظ</button><button class="btn ghost" type="button" id="ef-cancel">إلغاء</button></div></form>');
      var form = $('#ef', b); wireForm(form);
      $('#ef-cancel', b).onclick = closeModal;
      form.onsubmit = function (e) {
        e.preventDefault();
        var data = readForm(form, fields);
        var missing = fields.filter(function (f) { return f.req && !data[f.k]; })[0];
        if (missing) return toast('من فضلك اكتب: ' + missing.l, 'err');
        if (data.starts_on && data.ends_on && data.ends_on < data.starts_on) return toast('تاريخ النهاية لازم يكون بعد البداية', 'err');
        if (data.rating) data.rating = Number(data.rating);
        if (data.specialty_id) data.specialty_id = Number(data.specialty_id);
        var btn = $('button[type=submit]', form); busy(btn, true);
        var q = r ? sb.from(name).update(data).eq('id', r.id) : sb.from(name).insert(Object.assign({ sort_order: (cache[name].reduce(function (m, x) { return Math.max(m, x.sort_order || 0); }, 0) + 1) }, data));
        q.then(check).then(function () { closeModal(); toast('تم الحفظ ✔ التعديل ظاهر على الموقع دلوقتي.', 'ok'); return loadList(name, true); }).then(draw)
          .catch(function (e) { busy(btn, false); toast(errMsg(e), 'err'); });
      };
    }
  }

  /* ---------------- settings pages ---------------- */
  var TEXT_GROUPS = [
    ['الهوية', [['brand_name', 'اسم العيادات'], ['brand_name_en', 'الاسم بالإنجليزي'], ['site_title', 'عنوان الصفحة في جوجل والمتصفح'], ['meta_description', 'وصف الموقع في جوجل', 'textarea']]],
    ['الواجهة الرئيسية (أول الصفحة)', [['hero_eyebrow', 'السطر الصغير فوق العنوان'], ['hero_title', 'العنوان الرئيسي'], ['hero_subtitle', 'العنوان الفرعي (باللون الأحمر)'], ['hero_text', 'الفقرة التعريفية', 'textarea'], ['hero_cta', 'نص زر الحجز'], ['hero_point_1', 'ميزة 1'], ['hero_point_2', 'ميزة 2'], ['hero_point_3', 'ميزة 3'], ['hero_card1_title', 'البطاقة العائمة 1 – عنوان'], ['hero_card1_text', 'البطاقة العائمة 1 – نص'], ['hero_card2_title', 'البطاقة العائمة 2 – عنوان'], ['hero_card2_text', 'البطاقة العائمة 2 – نص'], ['hero_card3_title', 'البطاقة العائمة 3']]],
    ['الأرقام', [['stat_1_value', 'رقم 1'], ['stat_1_label', 'وصف رقم 1'], ['stat_2_value', 'رقم 2'], ['stat_2_label', 'وصف رقم 2'], ['stat_3_value', 'رقم 3'], ['stat_3_label', 'وصف رقم 3'], ['stat_4_value', 'رقم 4'], ['stat_4_label', 'وصف رقم 4']]],
    ['العروض', [['offers_eyebrow', 'السطر الصغير'], ['offers_title', 'العنوان'], ['offers_text', 'الوصف', 'textarea']]],
    ['من نحن', [['about_eyebrow', 'السطر الصغير'], ['about_title', 'العنوان'], ['about_text', 'الفقرة', 'textarea'], ['about_point_1', 'نقطة 1'], ['about_point_2', 'نقطة 2'], ['about_point_3', 'نقطة 3'], ['about_point_4', 'نقطة 4'], ['about_button', 'نص الزر'], ['about_box1_title', 'مربع 1 – عنوان'], ['about_box1_text', 'مربع 1 – نص'], ['about_box2_title', 'مربع 2 – عنوان'], ['about_box2_text', 'مربع 2 – نص'], ['about_box3_title', 'مربع 3 – عنوان'], ['about_box3_text', 'مربع 3 – نص'], ['about_box4_title', 'مربع 4 – عنوان'], ['about_box4_text', 'مربع 4 – نص'], ['about_badge_value', 'الشارة – الرقم'], ['about_badge_text', 'الشارة – النص']]],
    ['التخصصات', [['specialties_eyebrow', 'السطر الصغير'], ['specialties_title', 'العنوان'], ['specialties_text', 'الوصف', 'textarea']]],
    ['الأطباء', [['doctors_eyebrow', 'السطر الصغير'], ['doctors_title', 'العنوان'], ['doctors_text', 'الوصف', 'textarea'], ['doctors_button', 'نص الزر']]],
    ['المميزات', [['features_eyebrow', 'السطر الصغير'], ['features_title', 'العنوان']]],
    ['الحجز', [['booking_eyebrow', 'السطر الصغير'], ['booking_title', 'العنوان'], ['step_1_title', 'خطوة 1 – عنوان'], ['step_1_text', 'خطوة 1 – نص'], ['step_2_title', 'خطوة 2 – عنوان'], ['step_2_text', 'خطوة 2 – نص'], ['step_3_title', 'خطوة 3 – عنوان'], ['step_3_text', 'خطوة 3 – نص'], ['step_4_title', 'خطوة 4 – عنوان'], ['step_4_text', 'خطوة 4 – نص'], ['booking_form_title', 'عنوان فورم الحجز'], ['booking_form_text', 'وصف فورم الحجز'], ['booking_cta', 'نص زر الحجز على واتساب']]],
    ['آراء المرضى', [['testimonials_eyebrow', 'السطر الصغير'], ['testimonials_title', 'العنوان'], ['testimonials_button', 'نص الزر']]],
    ['اتصل بنا', [['contact_eyebrow', 'السطر الصغير'], ['contact_title', 'العنوان'], ['contact_text', 'الوصف'], ['contact_phone_label', 'عنوان كارت الهاتف'], ['contact_whatsapp_label', 'عنوان كارت واتساب'], ['contact_whatsapp_text', 'نص كارت واتساب'], ['contact_address_label', 'عنوان كارت العنوان'], ['contact_form_title', 'عنوان فورم الاستفسار']]],
    ['الفوتر (آخر الصفحة)', [['footer_cta_title', 'العنوان'], ['footer_cta_text', 'النص'], ['footer_about', 'نبذة عن العيادات', 'textarea']]]
  ];
  var CONTACT_FIELDS = [
    ['أرقام التواصل', [['phone', 'رقم التليفون الظاهر على الموقع', 'tel', 'ltr', 'مثال: 01096977079'], ['whatsapp', 'رقم الواتساب', 'tel', 'ltr', 'مثال: 01096977079 أو 201096977079'], ['whatsapp_message', 'رسالة الواتساب الافتراضية', 'textarea']]],
    ['العنوان والخريطة', [['address', 'العنوان'], ['map_query', 'العنوان على خريطة جوجل', null, null, 'اكتب العنوان أو اسم المكان كما يظهر في خرائط جوجل']]],
    ['الحجز أونلاين (CAPTCHA)', [['turnstile_site_key', 'Cloudflare Turnstile – Site Key', null, 'ltr', 'المفتاح العام فقط (Site Key). المفتاح السري بيتحط في Supabase مش هنا.']]],
    ['مواعيد العمل', [['hours_days', 'أيام العمل', null, null, 'مثال: السبت – الخميس'], ['hours_time', 'ساعات العمل', null, null, 'مثال: من 12 ظهرًا حتى 11 مساءً'], ['hours_off_days', 'يوم الإجازة'], ['hours_off_time', 'ملاحظة يوم الإجازة']]]
  ];
  var SOCIAL_FIELDS = [['السوشيال ميديا', [['social_facebook', 'فيسبوك', 'url', 'ltr', 'https://facebook.com/...'], ['social_instagram', 'إنستجرام', 'url', 'ltr', 'https://instagram.com/...'], ['social_tiktok', 'تيك توك', 'url', 'ltr', 'https://tiktok.com/@...'], ['social_youtube', 'يوتيوب', 'url', 'ltr'], ['social_x', 'إكس (تويتر)', 'url', 'ltr'], ['social_linkedin', 'لينكد إن', 'url', 'ltr']]]];

  function settingsPage(groups, intro, validate) {
    view.innerHTML = '<div class="spinner" style="margin:2rem auto"></div>';
    loadSettings(true).then(function (S) {
      var fields = [];
      var html = (intro ? '<p class="muted" style="margin-top:0">' + intro + '</p>' : '') + '<form id="sf">' + groups.map(function (g) {
        return '<div class="card"><h3>' + esc(g[0]) + '</h3><div class="grid g2">' + g[1].map(function (x) {
          var f = { k: x[0], l: x[1], t: x[2] || 'text', dir: x[3], hint: x[4], full: x[2] === 'textarea' };
          if (f.t === 'url') { f.ph = x[4]; f.hint = null; }
          fields.push(f); return fieldHTML(f, S[x[0]]);
        }).join('') + '</div></div>';
      }).join('') + '<div class="save-bar"><button class="btn primary" type="submit">💾 حفظ التعديلات</button><span class="muted" id="dirty"></span></div></form>';
      view.innerHTML = html;
      var form = $('#sf'); wireForm(form);
      form.addEventListener('input', function () { $('#dirty').textContent = 'فيه تعديلات لسه ماتحفظتش'; });
      form.onsubmit = function (e) {
        e.preventDefault(); var data = readForm(form, fields), changed = {};
        Object.keys(data).forEach(function (k) { if ((S[k] || '') !== (data[k] || '')) changed[k] = data[k]; });
        if (validate) { var err = validate(data); if (err) return toast(err, 'err'); }
        if (!Object.keys(changed).length) return toast('مفيش تعديلات جديدة');
        var b = $('button[type=submit]', form); busy(b, true);
        saveSettings(changed).then(function () { busy(b, false); $('#dirty').textContent = ''; toast('تم الحفظ ✔ التعديل ظاهر على الموقع دلوقتي.', 'ok'); }).catch(function (e) { busy(b, false); toast(errMsg(e), 'err'); });
      };
    }).catch(function (e) { view.innerHTML = '<div class="msg err">' + esc(errMsg(e)) + '</div>'; });
  }

  function imagesPage() {
    view.innerHTML = '<div class="spinner" style="margin:2rem auto"></div>';
    loadSettings(true).then(function (S) {
      var fields = [{ k: 'logo_url', l: 'اللوجو (الهيدر والفوتر وأيقونة المتصفح)', t: 'image', folder: 'site', hint: 'يفضل صورة مربعة بخلفية شفافة (PNG). لو شلت الصورة، بيرجع اللوجو الأصلي.' },
        { k: 'hero_image_url', l: 'الصورة الرئيسية (الدائرة الكبيرة في أول الصفحة)', t: 'image', folder: 'site', hint: 'لو شلت الصورة، بيرجع اللوجو الأصلي في المكان ده.' }];
      view.innerHTML = '<form id="imf"><div class="card"><h3>اللوجو والصور الرئيسية</h3><div class="grid">' + fields.map(function (f) { return fieldHTML(f, S[f.k]); }).join('') + '</div></div><div class="save-bar"><button class="btn primary" type="submit">💾 حفظ</button><span class="muted">صور الأطباء والعروض بتترفع من صفحاتها.</span></div></form>';
      var form = $('#imf'); wireForm(form);
      form.onsubmit = function (e) {
        e.preventDefault(); var b = $('button[type=submit]', form); busy(b, true);
        saveSettings(readForm(form, fields)).then(function () { busy(b, false); toast('تم الحفظ ✔', 'ok'); }).catch(function (e) { busy(b, false); toast(errMsg(e), 'err'); });
      };
    });
  }

  function sectionsPage() {
    var items = [['show_topbar', 'الشريط العلوي (التليفون والعنوان والمواعيد)'], ['show_hero', 'الواجهة الرئيسية'], ['show_stats', 'الإحصائيات (الأرقام تحت الواجهة)', 'مخفية لحد ما تتأكد من الأرقام من صفحة نصوص الموقع ← الأرقام'], ['show_offers', 'العروض والإعلانات', 'بيظهر بس لو فيه عروض سارية'], ['show_about', 'من نحن'], ['show_specialties', 'التخصصات'], ['show_doctors', 'الأطباء', 'بيظهر بس لو فيه أطباء ظاهرين'], ['show_features', 'المميزات'], ['show_booking', 'خطوات الحجز'], ['show_booking_form', 'فورم الحجز أونلاين', 'بيشتغل بس بعد إضافة مفتاح CAPTCHA في صفحة التواصل'], ['show_testimonials', 'آراء المرضى', 'بيظهر بس لو فيه آراء ظاهرة'], ['show_contact', 'اتصل بنا'], ['show_map', 'الخريطة'], ['show_floating_buttons', 'أزرار الاتصال والواتساب العائمة (كمبيوتر)']];
    loadSettings(true).then(function (S) {
      view.innerHTML = '<p class="muted" style="margin-top:0">اقفل أي قسم عشان يختفي من الموقع فورًا، وافتحه عشان يرجع. التغيير بيتحفظ تلقائيًا.</p><div class="card">' + items.map(function (x) {
        return '<div class="switch"><span>' + esc(x[1]) + (x[2] ? '<small>' + esc(x[2]) + '</small>' : '') + '</span><label class="toggle"><input type="checkbox" data-k="' + x[0] + '"' + (S[x[0]] !== 'false' ? ' checked' : '') + '><span></span></label></div>';
      }).join('') + '</div>';
      $$('[data-k]').forEach(function (cb) {
        cb.onchange = function () {
          var o = {}; o[cb.getAttribute('data-k')] = cb.checked ? 'true' : 'false';
          saveSettings(o).then(function () { toast(cb.checked ? 'القسم ظاهر ✔' : 'القسم اتخفى', 'ok'); }).catch(function (e) { cb.checked = !cb.checked; toast(errMsg(e), 'err'); });
        };
      });
    });
  }

  /* ---------------- bookings ---------------- */
  var bkState = { status: 'new', q: '', from: '', to: '', doctor: '', archived: false };
  function bookingsPage() {
    view.innerHTML = '<div class="spinner" style="margin:2rem auto"></div>';
    Promise.all([loadList('doctors'), loadList('specialties')]).then(drawFilters).catch(function (e) { view.innerHTML = '<div class="msg err">' + esc(errMsg(e)) + '</div>'; });
    function drawFilters() {
      view.innerHTML = '<div class="tabs" id="st">' + [['new', 'جديد'], ['confirmed', 'مؤكد'], ['done', 'تم الكشف'], ['cancelled', 'ملغي'], ['', 'الكل'], ['archived', 'المؤرشف']].map(function (s) {
        var act = s[0] === 'archived' ? bkState.archived : (!bkState.archived && bkState.status === s[0]);
        return '<button data-s="' + s[0] + '" class="' + (act ? 'active' : '') + '">' + s[1] + '</button>';
      }).join('') + '</div>' +
        '<div class="toolbar"><div class="grow"><input id="bq" placeholder="🔎 بحث بالاسم أو الرقم أو رقم الحجز" value="' + esc(bkState.q) + '"></div>' +
        '<select id="bd"><option value="">كل الأطباء</option>' + cache.doctors.filter(function (d) { return !d.archived; }).map(function (d) { return '<option value="' + d.id + '"' + (String(d.id) === bkState.doctor ? ' selected' : '') + '>' + esc(d.name) + '</option>'; }).join('') + '</select>' +
        '<input type="date" id="bf" value="' + bkState.from + '" title="من تاريخ"><input type="date" id="bt" value="' + bkState.to + '" title="إلى تاريخ">' +
        '<button class="btn primary" id="badd">＋ حجز جديد</button><button class="btn ghost" id="bcsv">⬇️ تصدير Excel</button><button class="btn ghost" id="bref" title="تحديث">🔄</button></div><div id="bl" class="bk"></div>';
      $$('#st button').forEach(function (b) { b.onclick = function () { var s = b.getAttribute('data-s'); bkState.archived = s === 'archived'; if (!bkState.archived) bkState.status = s; drawFilters(); }; });
      var t; $('#bq').oninput = function () { clearTimeout(t); var v = this.value; t = setTimeout(function () { bkState.q = v.trim(); fetchB(); }, 300); };
      $('#bd').onchange = function () { bkState.doctor = this.value; fetchB(); };
      $('#bf').onchange = function () { bkState.from = this.value; fetchB(); };
      $('#bt').onchange = function () { bkState.to = this.value; fetchB(); };
      $('#badd').onclick = function () { editBooking(null); };
      $('#bref').onclick = fetchB;
      $('#bcsv').onclick = exportCSV;
      fetchB();
    }
    var last = [];
    function query() {
      var q = sb.from('bookings').select('*').order('created_at', { ascending: false }).limit(300).eq('archived', bkState.archived);
      if (!bkState.archived && bkState.status) q = q.eq('status', bkState.status);
      if (bkState.doctor) q = q.eq('doctor_id', Number(bkState.doctor));
      if (bkState.from) q = q.gte('preferred_date', bkState.from);
      if (bkState.to) q = q.lte('preferred_date', bkState.to);
      var s = bkState.q.replace(/[,()*%]/g, ' ').trim();
      if (s) { if (/^\d{3,6}$/.test(s) && Number(s) < 1000000) q = q.or('id.eq.' + s + ',phone.ilike.*' + s + '*'); else q = q.or('patient_name.ilike.*' + s + '*,phone.ilike.*' + s.replace(/\D/g, '') + '*'); }
      return q;
    }
    function fetchB() {
      var box = $('#bl'); if (!box) return; box.innerHTML = '<div class="spinner" style="margin:1rem auto"></div>';
      query().then(check).then(function (rows) { last = rows; draw(rows); refreshBadge(); }).catch(function (e) { box.innerHTML = '<div class="msg err">' + esc(errMsg(e)) + '</div>'; });
    }
    function name(list, id) { var x = (cache[list] || []).filter(function (r) { return r.id === id; })[0]; return x ? x.name : ''; }
    function draw(rows) {
      var box = $('#bl');
      if (!rows.length) { box.innerHTML = '<div class="card empty">مفيش حجوزات هنا.</div>'; return; }
      box.innerHTML = rows.map(function (r) {
        return '<div class="bk-card ' + r.status + '" data-id="' + r.id + '"><div class="bk-head"><b>#' + r.id + ' · ' + esc(r.patient_name) + '</b><span><span class="badge ' + r.status + '">' + STATUS[r.status] + '</span> <span class="badge">' + (SOURCE[r.source] || r.source) + '</span></span></div>' +
          '<div class="bk-meta"><span><b>الموبايل:</b> <a href="tel:' + esc(r.phone) + '" dir="ltr">' + esc(r.phone) + '</a></span>' +
          (r.specialty_id ? '<span><b>التخصص:</b> ' + esc(name('specialties', r.specialty_id)) + '</span>' : '') +
          '<span><b>الطبيب:</b> ' + esc(r.doctor_id ? name('doctors', r.doctor_id) : 'أي طبيب') + '</span>' +
          '<span><b>اليوم المطلوب:</b> ' + esc(r.preferred_date ? fmtDate(r.preferred_date) : 'غير محدد') + (r.preferred_time ? ' – ' + esc(r.preferred_time) : '') + '</span>' +
          '<span><b>وقت الطلب:</b> ' + esc(fmtDT(r.created_at)) + '</span></div>' +
          (r.notes ? '<div class="item-sub">📝 ' + esc(r.notes) + '</div>' : '') +
          '<div class="bk-notes"><textarea placeholder="ملاحظات داخلية (مش بتظهر للمريض)" data-note="' + r.id + '">' + esc(r.admin_notes) + '</textarea></div>' +
          '<div class="bk-actions" style="margin-top:.5rem"><select data-status="' + r.id + '">' + Object.keys(STATUS).map(function (s) { return '<option value="' + s + '"' + (s === r.status ? ' selected' : '') + '>' + STATUS[s] + '</option>'; }).join('') + '</select>' +
          '<a class="btn ok sm" target="_blank" rel="noopener" href="https://wa.me/' + waNum(r.phone) + '?text=' + encodeURIComponent('مرحبًا ' + r.patient_name + '، بخصوص حجزك رقم ' + r.id + ' في عيادات الفؤاد التخصصية') + '">واتساب</a>' +
          '<a class="btn ghost sm" href="tel:' + esc(r.phone) + '">📞 اتصال</a><button class="btn ghost sm" data-bedit="' + r.id + '">✏️ تعديل</button>' +
          '<button class="btn ghost sm" data-bsave="' + r.id + '">💾 حفظ الملاحظة</button>' +
          (r.archived ? '<button class="btn ghost sm" data-bunarch="' + r.id + '">↩️ استرجاع</button>' : '<button class="btn danger sm" data-barch="' + r.id + '">🗄️ أرشفة</button>') + '</div></div>';
      }).join('');
      $$('[data-status]').forEach(function (s) { s.onchange = function () { patch(s.getAttribute('data-status'), { status: s.value }, 'الحالة: ' + STATUS[s.value]); }; });
      $$('[data-bsave]').forEach(function (b) { b.onclick = function () { var id = b.getAttribute('data-bsave'); patch(id, { admin_notes: $('[data-note="' + id + '"]').value }, 'الملاحظة اتحفظت', true); }; });
      $$('[data-barch]').forEach(function (b) { b.onclick = function () { confirmBox('أرشفة الحجز؟ هيتنقل لتبويب "المؤرشف" ومش هيتمسح.', 'أرشفة', true).then(function (ok) { if (ok) patch(b.getAttribute('data-barch'), { archived: true }, 'اتأرشف'); }); }; });
      $$('[data-bunarch]').forEach(function (b) { b.onclick = function () { patch(b.getAttribute('data-bunarch'), { archived: false }, 'اترجّع'); }; });
      $$('[data-bedit]').forEach(function (b) { b.onclick = function () { editBooking(rows.filter(function (r) { return String(r.id) === b.getAttribute('data-bedit'); })[0]); }; });
    }
    function patch(id, p, msg, noReload) {
      sb.from('bookings').update(p).eq('id', Number(id)).then(check).then(function () { toast(msg || 'تم الحفظ', 'ok'); if (!noReload) fetchB(); }).catch(function (e) { toast(errMsg(e), 'err'); });
    }
    function editBooking(r) {
      var fields = [
        { k: 'patient_name', l: 'اسم المريض', req: true }, { k: 'phone', l: 'الموبايل', req: true, dir: 'ltr', t: 'tel' },
        { k: 'specialty_id', l: 'التخصص', t: 'select', nullable: true, opts: function () { return [['', '—']].concat(cache.specialties.filter(function (s) { return !s.archived; }).map(function (s) { return [s.id, s.name]; })); } },
        { k: 'doctor_id', l: 'الطبيب', t: 'select', nullable: true, opts: function () { return [['', 'أي طبيب']].concat(cache.doctors.filter(function (d) { return !d.archived; }).map(function (d) { return [d.id, d.name]; })); } },
        { k: 'preferred_date', l: 'اليوم', t: 'date', nullable: true }, { k: 'preferred_time', l: 'الوقت', ph: 'مثال: 7 مساءً' },
        { k: 'status', l: 'الحالة', t: 'select', def: 'confirmed', opts: function () { return Object.keys(STATUS).map(function (s) { return [s, STATUS[s]]; }); } },
        { k: 'source', l: 'مصدر الحجز', t: 'select', def: 'phone', opts: function () { return Object.keys(SOURCE).map(function (s) { return [s, SOURCE[s]]; }); } },
        { k: 'notes', l: 'ملاحظات المريض', t: 'textarea', full: true, rows: 2 }, { k: 'admin_notes', l: 'ملاحظات داخلية', t: 'textarea', full: true, rows: 2 }
      ];
      var b = openModal(r ? 'تعديل حجز #' + r.id : 'إضافة حجز (تليفون/واتساب/حضور)', '<form class="grid g2" id="bf2">' + fields.map(function (f) { return fieldHTML(f, r ? r[f.k] : undefined); }).join('') + '<div class="modal-foot full"><button class="btn primary" type="submit">حفظ</button><button class="btn ghost" type="button" id="bf2c">إلغاء</button></div></form>');
      var form = $('#bf2', b); $('#bf2c', b).onclick = closeModal;
      form.onsubmit = function (e) {
        e.preventDefault(); var d = readForm(form, fields);
        if (!d.patient_name || d.patient_name.length < 2) return toast('اكتب اسم المريض', 'err');
        d.phone = String(d.phone || '').replace(/[^\d+]/g, ''); if (d.phone.length < 8) return toast('اكتب رقم موبايل صحيح', 'err');
        if (d.specialty_id) d.specialty_id = Number(d.specialty_id); if (d.doctor_id) d.doctor_id = Number(d.doctor_id);
        var btn = $('button[type=submit]', form); busy(btn, true);
        (r ? sb.from('bookings').update(d).eq('id', r.id) : sb.from('bookings').insert(d)).then(check).then(function () { closeModal(); toast('تم الحفظ ✔', 'ok'); fetchB(); }).catch(function (e) { busy(btn, false); toast(errMsg(e), 'err'); });
      };
    }
    function exportCSV() {
      if (!last.length) return toast('مفيش بيانات للتصدير');
      var head = ['رقم الحجز', 'الاسم', 'الموبايل', 'التخصص', 'الطبيب', 'اليوم', 'الوقت', 'الحالة', 'المصدر', 'ملاحظات المريض', 'ملاحظات داخلية', 'وقت الطلب'];
      var lines = [head].concat(last.map(function (r) { return [r.id, r.patient_name, r.phone, name('specialties', r.specialty_id), name('doctors', r.doctor_id), r.preferred_date || '', r.preferred_time, STATUS[r.status], SOURCE[r.source], r.notes, r.admin_notes, fmtDT(r.created_at)]; }));
      var csv = '﻿' + lines.map(function (l) { return l.map(function (v) { v = String(v == null ? '' : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'bookings-' + today() + '.csv'; a.click();
    }
  }
  function refreshBadge() {
    sb.from('bookings').select('id', { count: 'exact', head: true }).eq('status', 'new').eq('archived', false).then(function (r) {
      var p = $('#nav-new'); if (r.error) return; p.textContent = r.count; p.hidden = !r.count;
    });
  }

  /* ---------------- dashboard ---------------- */
  function dashboard() {
    view.innerHTML = '<div class="spinner" style="margin:2rem auto"></div>';
    var t = today(), monthStart = t.slice(0, 8) + '01';
    function cnt(q) { return q.then(function (r) { if (r.error) throw r.error; return r.count || 0; }); }
    Promise.all([
      cnt(sb.from('bookings').select('id', { count: 'exact', head: true }).eq('status', 'new').eq('archived', false)),
      cnt(sb.from('bookings').select('id', { count: 'exact', head: true }).eq('preferred_date', t).neq('status', 'cancelled').eq('archived', false)),
      cnt(sb.from('bookings').select('id', { count: 'exact', head: true }).gte('created_at', monthStart)),
      loadList('doctors', true), loadList('specialties', true), loadList('offers', true), loadList('testimonials', true),
      sb.from('bookings').select('*').eq('status', 'new').eq('archived', false).order('created_at', { ascending: false }).limit(5).then(check)
    ]).then(function (r) {
      var docs = r[3].filter(function (d) { return !d.archived; }), visDocs = docs.filter(function (d) { return d.is_visible; });
      var activeOffers = r[5].filter(function (o) { return !o.archived && o.is_visible && (!o.starts_on || o.starts_on <= t) && (!o.ends_on || o.ends_on >= t); });
      var hiddenT = r[6].filter(function (x) { return !x.archived && !x.is_visible; }).length;
      var todo = [];
      if (docs.length - visDocs.length) todo.push('<li>فيه <b>' + (docs.length - visDocs.length) + '</b> طبيب مخفي من الموقع. <a href="#doctors">راجع بياناتهم وفعّلهم</a>.</li>');
      if (hiddenT) todo.push('<li>فيه <b>' + hiddenT + '</b> رأي مريض مخفي. <a href="#testimonials">راجعها</a> وانشر الحقيقي بس.</li>');
      view.innerHTML = '<div class="grid g4"><a class="card stat red" href="#bookings" style="text-decoration:none"><small>حجوزات جديدة</small><b>' + r[0] + '</b></a><div class="card stat"><small>حجوزات النهارده</small><b>' + r[1] + '</b></div><div class="card stat"><small>طلبات الشهر ده</small><b>' + r[2] + '</b></div><div class="card stat"><small>أطباء ظاهرين / عروض سارية</small><b>' + visDocs.length + ' / ' + activeOffers.length + '</b></div></div>' +
        (todo.length ? '<div class="card" style="margin-top:1rem"><h3>📌 محتاج مراجعتك</h3><ul style="margin:0;padding-inline-start:1.2rem">' + todo.join('') + '</ul></div>' : '') +
        '<div class="card" style="margin-top:1rem"><h3>أحدث الحجوزات الجديدة</h3>' + (r[7].length ? '<table class="simple"><tr><th>#</th><th>الاسم</th><th>الموبايل</th><th>اليوم</th><th>الطبيب</th></tr>' + r[7].map(function (b) {
          var d = r[3].filter(function (x) { return x.id === b.doctor_id; })[0];
          return '<tr><td>' + b.id + '</td><td>' + esc(b.patient_name) + '</td><td dir="ltr" style="text-align:right">' + esc(b.phone) + '</td><td>' + esc(b.preferred_date ? fmtDate(b.preferred_date) : '—') + '</td><td>' + esc(d ? d.name : 'أي طبيب') + '</td></tr>';
        }).join('') + '</table><div style="margin-top:.8rem"><a class="btn navy sm" href="#bookings">كل الحجوزات ←</a></div>' : '<p class="muted">مفيش حجوزات جديدة دلوقتي.</p>') + '</div>' +
        '<div class="grid g3" style="margin-top:1rem">' + [['#doctors', '👨‍⚕️', 'إضافة/تعديل طبيب'], ['#offers', '🏷️', 'إضافة عرض'], ['#contact', '☎️', 'تعديل التليفون والمواعيد'], ['#texts', '✏️', 'تعديل النصوص'], ['#images', '🖼️', 'تغيير اللوجو والصور'], ['#sections', '👁️', 'إظهار/إخفاء الأقسام']].map(function (x) { return '<a class="card" style="text-decoration:none;display:flex;gap:.7rem;align-items:center;margin:0" href="' + x[0] + '"><span style="font-size:1.6rem">' + x[1] + '</span><b>' + x[2] + '</b></a>'; }).join('') + '</div>';
      refreshBadge();
    }).catch(function (e) { view.innerHTML = '<div class="msg err">' + esc(errMsg(e)) + '</div>'; });
  }

  /* ---------------- admins ---------------- */
  function adminsPage() {
    view.innerHTML = '<div class="spinner" style="margin:2rem auto"></div>';
    sb.rpc('list_admins').then(check).then(function (rows) {
      view.innerHTML = '<div class="card"><h3>المسؤولين</h3><p class="muted">لإضافة مسؤول جديد: اعمل كود دعوة وابعته له، وهو يعمل حساب من صفحة لوحة التحكم ويكتب الكود. الكود صالح 7 أيام ولمرة واحدة.</p><button class="btn primary" id="inv">＋ إنشاء كود دعوة</button></div>' +
        '<div class="card"><table class="simple"><tr><th>البريد</th><th>الحالة</th><th></th></tr>' + rows.map(function (a) {
          var self = me && a.user_id === me.id;
          return '<tr><td dir="ltr" style="text-align:right">' + esc(a.email) + (self ? ' <span class="badge">أنت</span>' : '') + '</td><td><span class="badge ' + (a.active ? 'shown' : 'hidden') + '">' + (a.active ? 'نشط' : 'موقوف') + '</span></td><td>' + (self ? '' : '<button class="btn ' + (a.active ? 'danger' : 'ghost') + ' sm" data-adm="' + a.user_id + '" data-act="' + (a.active ? '0' : '1') + '">' + (a.active ? 'إيقاف الصلاحية' : 'تفعيل') + '</button>') + '</td></tr>';
        }).join('') + '</table></div><div class="card"><h3>كلمة السر</h3><form id="pw" class="grid g2"><label>كلمة سر جديدة<input type="password" name="p" minlength="8" required autocomplete="new-password" dir="ltr"></label><div style="align-self:end"><button class="btn navy" type="submit">تغيير كلمة السر</button></div></form></div>';
      $('#inv').onclick = function () {
        sb.rpc('create_admin_invite').then(check).then(function (c) {
          openModal('كود الدعوة', '<p>ابعت الكود ده للشخص اللي عايز تضيفه (صالح 7 أيام ولمرة واحدة). مش هيظهر تاني.</p><div class="code-box">' + esc(c.match(/.{1,5}/g).join('-')) + '</div><p class="muted">ورابط لوحة التحكم: <span dir="ltr">' + esc(location.origin + location.pathname) + '</span></p>');
        }).catch(function (e) { toast(errMsg(e), 'err'); });
      };
      $$('[data-adm]').forEach(function (b) {
        b.onclick = function () {
          var on = b.getAttribute('data-act') === '1';
          confirmBox(on ? 'تفعيل صلاحية المسؤول ده؟' : 'إيقاف صلاحية المسؤول ده؟ مش هيقدر يدخل لوحة التحكم.', on ? 'تفعيل' : 'إيقاف', !on).then(function (ok) {
            if (ok) sb.rpc('set_admin_active', { target: b.getAttribute('data-adm'), is_active: on }).then(check).then(function () { toast('تم', 'ok'); adminsPage(); }).catch(function (e) { toast(errMsg(e), 'err'); });
          });
        };
      });
      $('#pw').onsubmit = function (e) { e.preventDefault(); var f = this; sb.auth.updateUser({ password: f.p.value }).then(function (r) { if (r.error) return toast(errMsg(r.error), 'err'); f.reset(); toast('تم تغيير كلمة السر ✔', 'ok'); }); };
    }).catch(function (e) { view.innerHTML = '<div class="msg err">' + esc(errMsg(e)) + '</div>'; });
  }

  function helpPage() {
    view.innerHTML = '<div class="card help"><h3 style="margin-top:0">طريقة استخدام لوحة التحكم</h3><ul>' +
      '<li>أي تعديل بتحفظه بيظهر على الموقع فورًا، من غير رفع ملفات على GitHub. لو مش ظاهر، اعمل تحديث للصفحة (Refresh).</li>' +
      '<li><b>الحجوزات:</b> الحجوزات اللي جاية من الموقع بتظهر في تبويب "جديد". غيّر الحالة لـ"مؤكد" بعد ما تكلم المريض، ولـ"تم الكشف" بعد الزيارة. تقدر تضيف حجوزات التليفون والواتساب بنفسك من "＋ حجز جديد"، وتصدّر القائمة لـExcel.</li>' +
      '<li><b>الأطباء:</b> "＋ إضافة طبيب" ← املأ البيانات وارفع الصورة ← حفظ. "إخفاء" بيشيله من الموقع مؤقتًا، و"حذف" بينقله للمؤرشفة وتقدر ترجّعه. الأسهم ▲▼ بتغيّر الترتيب.</li>' +
      '<li><b>التخصصات:</b> بنفس الطريقة، واختار أيقونة لكل تخصص.</li>' +
      '<li><b>العروض:</b> حدد تاريخ البداية والنهاية والعرض هيظهر ويختفي لوحده. قسم العروض مش بيظهر إلا لو فيه عرض ساري.</li>' +
      '<li><b>التواصل ومواعيد العمل:</b> التليفون والواتساب والعنوان والخريطة ومواعيد العمل. بتتغير في كل أماكنها في الموقع مرة واحدة.</li>' +
      '<li><b>السوشيال ميديا:</b> حط الروابط، وأيقوناتها هتظهر في آخر الصفحة. الرابط الفاضي مش بيظهر.</li>' +
      '<li><b>اللوجو والصور:</b> ارفع الصورة ثم اضغط حفظ. لو شلتها، الصورة الأصلية بترجع.</li>' +
      '<li><b>نصوص الموقع:</b> كل العناوين والفقرات مقسمة حسب أقسام الصفحة.</li>' +
      '<li><b>إظهار وإخفاء الأقسام:</b> زرار لكل قسم، والتغيير بيتحفظ لوحده.</li>' +
      '<li><b>المسؤولين:</b> إضافة مسؤول بكود دعوة، وإيقاف صلاحية أي مسؤول، وتغيير كلمة السر.</li></ul>' +
      '<h3>الأمان</h3><ul><li>بيانات المرضى والحجوزات بتظهر للمسؤولين بس.</li><li>مفيش حاجة بتتمسح نهائيًا: الحذف = أرشفة تقدر ترجّعها.</li><li>متشاركش كلمة السر. ولو حد محتاج يدخل، اعمله كود دعوة باسمه.</li></ul></div>';
  }

  /* ---------------- router ---------------- */
  var ROUTES = {
    dashboard: ['الرئيسية', dashboard], bookings: ['الحجوزات', bookingsPage],
    doctors: ['الأطباء', function () { renderList('doctors'); }], specialties: ['التخصصات والخدمات', function () { renderList('specialties'); }],
    offers: ['العروض والإعلانات', function () { renderList('offers'); }], features: ['المميزات', function () { renderList('features'); }],
    testimonials: ['آراء المرضى', function () { renderList('testimonials'); }],
    contact: ['التواصل ومواعيد العمل', function () {
      settingsPage(CONTACT_FIELDS, 'التليفون والواتساب والعنوان بيتغيروا في كل أماكنهم في الموقع (الشريط العلوي، الأزرار، الفوتر، الخريطة).', function (d) {
        if (d.phone && String(d.phone).replace(/\D/g, '').length < 8) return 'رقم التليفون غير صحيح';
        if (d.whatsapp && String(d.whatsapp).replace(/\D/g, '').length < 10) return 'رقم الواتساب غير صحيح';
      });
    }],
    social: ['السوشيال ميديا', function () {
      settingsPage(SOCIAL_FIELDS, 'حط رابط كل صفحة، وأيقونتها هتظهر في آخر الموقع. سيب الخانة فاضية عشان الأيقونة تختفي.', function (d) {
        for (var k in d) if (d[k] && !/^https?:\/\/\S+\.\S+/.test(d[k])) return 'الرابط لازم يبدأ بـ https:// (' + k.replace('social_', '') + ')';
      });
    }],
    images: ['اللوجو والصور', imagesPage], texts: ['نصوص الموقع', function () { settingsPage(TEXT_GROUPS, 'عدّل أي نص على الموقع. لو سبت خانة فاضية، العنصر بتاعها بيختفي.'); }],
    sections: ['إظهار وإخفاء الأقسام', sectionsPage], admins: ['المسؤولين', adminsPage], help: ['طريقة الاستخدام', helpPage]
  };
  function route() {
    if (!me) return;
    var r = (location.hash || '#dashboard').slice(1); if (!ROUTES[r]) r = 'dashboard';
    $('#page-title').textContent = ROUTES[r][0]; document.title = ROUTES[r][0] + ' | لوحة التحكم';
    $$('#nav a').forEach(function (a) { a.classList.toggle('active', a.getAttribute('data-route') === r); });
    $('#sidebar').classList.remove('open'); $('#overlay').classList.remove('show');
    window.scrollTo(0, 0); closeModal();
    ROUTES[r][1]();
  }
  window.addEventListener('hashchange', route);
  $('#menu-btn').onclick = function () { $('#sidebar').classList.add('open'); $('#overlay').classList.add('show'); };
  $('#overlay').onclick = function () { $('#sidebar').classList.remove('open'); $('#overlay').classList.remove('show'); };
  setInterval(function () { if (me && !document.hidden) refreshBadge(); }, 60000);

  // recovery links arrive as #access_token=...&type=recovery (implicit flow)
  if (/type=recovery/.test(location.hash)) recovering = true;
  setTimeout(start, 50);
})();
