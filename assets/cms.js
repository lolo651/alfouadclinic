/* Al Fouad clinics – live content from Supabase (managed from /admin) */
(function () {
  'use strict';
  var C = window.CMS_CONFIG || {}, I = window.CMS_ICONS || {};
  if (!C.url || !C.key) return;
  var CACHE_KEY = 'alfouad-cms-v1';
  var HEAD = { apikey: C.key, Authorization: 'Bearer ' + C.key };
  var DEFAULT_WA_MSG = 'مرحبًا، أود حجز موعد في عيادات الفؤاد التخصصية';
  var state = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icon(svg, cls) { return (svg || '').replace('__C__', cls); }
  function safeUrl(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (/^(https?:|mailto:|tel:|#|\/)/i.test(u)) return u;
    if (/^[\w.-]+\.[a-z]{2,}/i.test(u)) return 'https://' + u;
    return '';
  }
  function arNum(n) { return String(Number(n) || 0); }
  function doctorsLabel(n) { n = Number(n) || 0; return n === 1 ? 'طبيب واحد' : n === 2 ? 'طبيبان' : n <= 10 ? n + ' أطباء' : n + ' طبيبًا'; }
  function digits(s) { return String(s || '').replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }).replace(/[^\d+]/g, ''); }
  function telHref(phone) {
    var d = digits(phone);
    if (!d) return '';
    if (d[0] === '+') return 'tel:' + d;
    if (d.indexOf('00') === 0) return 'tel:+' + d.slice(2);
    if (d[0] === '0') return 'tel:+20' + d.slice(1);
    return 'tel:+' + d;
  }
  function waNumber(s) {
    var d = digits(s).replace('+', '');
    if (d.indexOf('00') === 0) d = d.slice(2);
    if (d[0] === '0') d = '20' + d.slice(1);
    return d;
  }
  function waLink(S, msg) {
    return 'https://wa.me/' + waNumber(S.whatsapp || S.phone || '201096977079') + '?text=' + encodeURIComponent(msg || S.whatsapp_message || DEFAULT_WA_MSG);
  }
  function isOn(S, k) { return S[k] !== 'false'; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  /* ---------------- renderers ---------------- */
  function specialtyCard(s, count, S) {
    var ic = I.spec && (I.spec[s.icon] || I.spec.stethoscope);
    return '<article class="card group relative flex flex-col overflow-hidden p-6 transition duration-300 hover:-translate-y-1 hover:border-brand-200 hover:shadow-soft"><div class="absolute -top-16 -left-16 h-40 w-40 rounded-full bg-linear-to-br from-brand-100 to-red-50 opacity-0 transition group-hover:opacity-100"></div><div class="relative flex items-start justify-between gap-4"><span class="flex h-16 w-16 items-center justify-center rounded-2xl bg-linear-to-br from-brand-700 to-brand-950 text-white shadow-lg shadow-brand-600/20 transition group-hover:scale-105">' + icon(ic, 'lucide h-8 w-8') + '</span>' +
      (count ? '<span class="flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700">' + icon(I.users, 'lucide h-3.5 w-3.5') + ' ' + doctorsLabel(count) + '</span>' : '') +
      '</div><h3 class="relative mt-5 text-xl font-bold">' + esc(s.name) + '</h3><p class="relative mt-2 text-sm leading-7 text-slate-600 line-clamp-2">' + esc(s.description) + '</p><div class="relative mt-auto flex gap-2 pt-6"><a class="btn-outline flex-1 px-3 py-2.5" href="#doctors">الأطباء ' + icon(I.arrow, 'lucide h-4 w-4') + '</a><a class="btn-primary flex-1 px-3 py-2.5" href="' + esc(waLink(S, 'مرحبًا، أود حجز موعد في تخصص ' + s.name + ' بعيادات الفؤاد التخصصية')) + '" target="_blank" rel="noopener noreferrer">' + icon(I.cal, 'lucide h-4 w-4') + ' احجز</a></div></article>';
  }

  function doctorCard(d, spec, S) {
    var link = esc(waLink(S, 'مرحبًا، أود حجز موعد مع ' + d.name + (spec ? ' (' + spec + ')' : '') + ' في عيادات الفؤاد التخصصية'));
    var photo = safeUrl(d.photo_url);
    var media = photo
      ? '<img class="cms-doc-photo" src="' + esc(photo) + '" alt="' + esc(d.name) + '" loading="lazy">'
      : '<div class="relative flex items-center justify-center overflow-hidden bg-linear-to-br from-brand-100 via-brand-50 to-red-50 h-full w-full transition duration-500 group-hover:scale-105" role="img" aria-label="' + esc(d.name) + '"><div class="absolute inset-0 bg-grid opacity-60"></div>' + icon(I.user, 'lucide relative h-1/2 w-1/2 text-brand-300') + '</div>';
    var when = [d.days, d.hours].filter(Boolean).join(' – ');
    var rows = '';
    if (d.qualifications) rows += '<li class="flex gap-2">' + icon(I.grad, 'lucide mt-0.5 h-4 w-4 shrink-0 text-brand-500') + '<span class="line-clamp-2">' + esc(d.qualifications) + '</span></li>';
    if (when) rows += '<li class="flex gap-2">' + icon(I.clock, 'lucide mt-0.5 h-4 w-4 shrink-0 text-brand-500') + '<span>' + esc(when) + '</span></li>';
    if (d.price) rows += '<li class="flex gap-2">' + icon(I.wallet, 'lucide mt-0.5 h-4 w-4 shrink-0 text-brand-500') + '<span>سعر الكشف: <b class="text-ink">' + esc(d.price) + '</b></span></li>';
    return '<article class="card group flex flex-col overflow-hidden transition duration-300 hover:-translate-y-1 hover:shadow-soft"><a class="relative block aspect-4/3 overflow-hidden" aria-label="عرض ملف ' + esc(d.name) + '" href="' + link + '" target="_blank" rel="noopener noreferrer">' + media +
      (d.title ? '<span class="absolute top-3 right-3 flex items-center gap-1 rounded-full bg-white/95 px-3 py-1 text-xs font-bold text-brand-700 shadow-sm backdrop-blur">' + icon(I.badge, 'lucide h-4 w-4 text-accent') + ' ' + esc(d.title) + '</span>' : '') +
      '</a><div class="flex flex-1 flex-col p-5"><p class="text-xs font-bold text-accent">' + esc([d.title, spec].filter(Boolean).join(' ')) + '</p><h3 class="mt-1 text-lg font-bold"><a class="hover:text-brand-700" href="' + link + '" target="_blank" rel="noopener noreferrer">' + esc(d.name) + '</a></h3>' +
      (d.bio ? '<p class="mt-2 text-sm leading-7 text-slate-600 line-clamp-3">' + esc(d.bio) + '</p>' : '') +
      '<ul class="mt-4 space-y-2 text-sm text-slate-600">' + rows + '</ul><div class="mt-auto flex gap-2 pt-5"><a class="btn-outline flex-1 px-3 py-2.5" href="' + link + '" target="_blank" rel="noopener noreferrer">الملف الكامل</a><a class="btn-primary flex-1 px-3 py-2.5" href="' + link + '" target="_blank" rel="noopener noreferrer">' + icon(I.cal, 'lucide h-4 w-4') + ' احجز</a></div></div></article>';
  }

  function featureCard(f, i) {
    var ic = (I.features || [])[i % ((I.features || []).length || 1)];
    return '<div class="group rounded-2xl bg-white/5 p-6 ring-1 ring-white/10 transition hover:bg-white/10"><span class="flex h-12 w-12 items-center justify-center rounded-xl bg-linear-to-br from-brand-700 to-brand-950">' + icon(ic, 'lucide h-6 w-6 text-white') + '</span><h3 class="mt-5 text-lg font-bold text-white">' + esc(f.title) + '</h3><p class="mt-2 text-sm leading-7 text-brand-200">' + esc(f.description) + '</p></div>';
  }

  function testimonialCard(t) {
    var r = Math.max(1, Math.min(5, t.rating || 5)), stars = '';
    for (var i = 1; i <= 5; i++) stars += icon(I.star, 'lucide h-4 w-4 ' + (i <= r ? 'fill-gold text-gold' : 'fill-slate-200 text-slate-200'));
    return '<figure class="card relative flex h-full flex-col p-6">' + icon(I.quote, 'lucide absolute top-5 left-5 h-10 w-10 text-brand-100') + '<div class="flex gap-0.5" aria-label="التقييم ' + r + ' من 5">' + stars + '</div><blockquote class="mt-4 flex-1 text-[15px] leading-8 text-slate-700">«' + esc(t.text) + '»</blockquote><figcaption class="mt-5 flex items-center gap-3 border-t border-slate-100 pt-4"><span class="flex h-11 w-11 items-center justify-center rounded-full bg-linear-to-br from-brand-700 to-brand-950 font-display text-lg font-bold text-white">' + esc((t.name || '؟').trim().charAt(0)) + '</span><span><span class="block font-bold text-ink">' + esc(t.name) + '</span><span class="text-xs text-slate-500">مريض بعيادات الفؤاد</span></span></figcaption></figure>';
  }

  function offerCard(o) {
    var img = safeUrl(o.image_url), url = safeUrl(o.link_url);
    var dates = '';
    if (o.ends_on) dates = 'العرض ساري حتى ' + new Date(o.ends_on + 'T00:00:00').toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' });
    return '<article class="card group relative flex flex-col overflow-hidden transition duration-300 hover:-translate-y-1 hover:shadow-soft">' +
      (img ? '<div class="relative overflow-hidden"><img class="cms-offer-img" src="' + esc(img) + '" alt="' + esc(o.title) + '" loading="lazy">' + (o.badge ? '<span class="cms-offer-badge">' + esc(o.badge) + '</span>' : '') + '</div>' : '') +
      '<div class="flex flex-1 flex-col p-6">' + (!img && o.badge ? '<span class="mb-3 self-start rounded-full bg-red-50 px-3 py-1 text-xs font-bold text-accent">' + esc(o.badge) + '</span>' : '') +
      '<h3 class="text-xl font-bold">' + esc(o.title) + '</h3>' + (o.description ? '<p class="mt-2 text-sm leading-7 text-slate-600">' + esc(o.description) + '</p>' : '') +
      (dates ? '<p class="cms-offer-dates">' + esc(dates) + '</p>' : '') +
      '<div class="mt-auto pt-5"><a class="btn-primary w-full" href="' + esc(url || waLink(state.S, 'مرحبًا، أود الاستفسار عن عرض: ' + o.title)) + '"' + (url && url[0] === '#' ? '' : ' target="_blank" rel="noopener noreferrer"') + '>' + esc(o.link_text || 'احجز العرض') + '</a></div></div></article>';
  }

  var SOCIAL = {
    social_facebook: ['فيسبوك', '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 8.5V6.8c0-.8.5-1 .9-1H17V2.1L14.1 2C10.9 2 10.2 4.4 10.2 5.9v2.6H8v3.8h2.2V22H14v-9.7h2.8l.4-3.8H14z"/></svg>'],
    social_instagram: ['إنستجرام', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>'],
    social_tiktok: ['تيك توك', '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.6 5.8A4.3 4.3 0 0 1 15.5 3h-3.1v12.4a2.6 2.6 0 1 1-2.6-2.6c.3 0 .5 0 .8.1V9.7a5.8 5.8 0 1 0 5 5.7V9.1a7.4 7.4 0 0 0 4.3 1.4V7.4a4.3 4.3 0 0 1-3.3-1.6z"/></svg>'],
    social_youtube: ['يوتيوب', '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M23 7.2a3 3 0 0 0-2.1-2.1C19 4.6 12 4.6 12 4.6s-7 0-8.9.5A3 3 0 0 0 1 7.2 31 31 0 0 0 .5 12a31 31 0 0 0 .5 4.8 3 3 0 0 0 2.1 2.1c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.1 31 31 0 0 0 .5-4.8 31 31 0 0 0-.5-4.8zM9.7 15.1V8.9L15.5 12l-5.8 3.1z"/></svg>'],
    social_x: ['إكس (تويتر)', '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.3L5.3 21H2.2l7.3-8.3L1.9 3h6.4l4.4 5.8L17.8 3zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5z"/></svg>'],
    social_linkedin: ['لينكد إن', '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9h4v12H3zM9 9h3.8v1.7h.1c.5-1 1.8-2 3.8-2 4 0 4.8 2.7 4.8 6.1V21h-4v-5.5c0-1.3 0-3-1.8-3s-2.1 1.4-2.1 2.9V21H9z"/></svg>']
  };

  /* ---------------- apply ---------------- */
  function apply(d) {
    state = d;
    var S = d.S, doc = document;

    // texts
    doc.querySelectorAll('[data-cms]').forEach(function (el) {
      var k = el.getAttribute('data-cms');
      if (!(k in S)) return;
      var v = S[k];
      el.textContent = v;
      var li = el.parentElement && el.parentElement.tagName === 'LI' ? el.parentElement : null;
      var box = li || el;
      box.hidden = v === '' && el.getAttribute('data-cms') !== 'phone';
    });
    doc.querySelectorAll('[data-cms-fn="hours_line"]').forEach(function (el) {
      if (S.hours_days != null) el.textContent = (S.hours_days || '') + (S.hours_time ? ': ' + S.hours_time : '');
    });
    doc.querySelectorAll('[data-cms-year]').forEach(function (el) { el.textContent = new Date().getFullYear(); });

    // phone / whatsapp links
    var tel = telHref(S.phone);
    if (tel) doc.querySelectorAll('a[href^="tel:"]').forEach(function (a) {
      a.setAttribute('href', tel);
      if (a.hasAttribute('aria-label')) a.setAttribute('aria-label', 'اتصل بنا ' + S.phone);
    });
    window.CMS_WA = waNumber(S.whatsapp || S.phone || '');
    doc.querySelectorAll('a[href^="https://wa.me/"]:not([data-cms-keep])').forEach(function (a) {
      if (a.closest('[data-cms-list]')) return;
      a.setAttribute('href', waLink(S));
    });

    // images
    doc.querySelectorAll('[data-cms-img]').forEach(function (img) {
      var u = safeUrl(S[img.getAttribute('data-cms-img')]);
      if (!img.dataset.cmsOrig) img.dataset.cmsOrig = img.getAttribute('src');
      img.setAttribute('src', u || img.dataset.cmsOrig);
    });
    var fav = doc.querySelector('[data-cms-favicon]');
    if (fav && safeUrl(S.logo_url)) fav.setAttribute('href', safeUrl(S.logo_url));

    // map
    var q = S.map_query || S.address;
    if (q) {
      var ifr = doc.querySelector('[data-cms-map]');
      var src = 'https://maps.google.com/maps?q=' + encodeURIComponent(q) + '&hl=ar&z=15&output=embed';
      if (ifr && ifr.getAttribute('src') !== src) ifr.setAttribute('src', src);
      var ml = doc.querySelector('[data-cms-maplink]');
      if (ml) ml.setAttribute('href', 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q));
    }

    // lists
    var specs = d.specialties || [], docs = d.doctors || [];
    var specName = {}; specs.forEach(function (s) { specName[s.id] = s.name; });
    var count = {}; docs.forEach(function (x) { if (x.specialty_id) count[x.specialty_id] = (count[x.specialty_id] || 0) + 1; });
    setList('specialties', specs.map(function (s) { return specialtyCard(s, count[s.id], S); }).join(''));
    setList('doctors', docs.map(function (x) { return doctorCard(x, specName[x.specialty_id] || '', S); }).join(''));
    setList('features', (d.features || []).map(featureCard).join(''));
    setList('testimonials', (d.testimonials || []).map(testimonialCard).join(''));
    setList('footer_specialties', specs.slice(0, 7).map(function (s) { return '<li><a class="hover:text-red-400" href="#doctors">' + esc(s.name) + '</a></li>'; }).join('') + '<li><a class="font-semibold text-red-400 hover:text-red-300" href="#specialties">كل التخصصات ←</a></li>');
    document.querySelectorAll('[data-cms-fn="spec_count"]').forEach(function (el) { el.textContent = 'عرض جميع التخصصات (' + arNum(specs.length) + ')'; });
    var t = today();
    var offers = (d.offers || []).filter(function (o) { return (!o.starts_on || o.starts_on <= t) && (!o.ends_on || o.ends_on >= t); });
    setList('offers', offers.map(offerCard).join(''));

    // social
    var soc = doc.querySelector('[data-cms-social]');
    if (soc) {
      var h = '';
      Object.keys(SOCIAL).forEach(function (k) {
        var u = safeUrl(S[k]);
        if (u) h += '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer" aria-label="' + SOCIAL[k][0] + '" title="' + SOCIAL[k][0] + '">' + SOCIAL[k][1] + '</a>';
      });
      soc.innerHTML = h; soc.hidden = !h;
    }

    // sections visibility
    var vis = {
      topbar: isOn(S, 'show_topbar'), hero: isOn(S, 'show_hero'), about: isOn(S, 'show_about'),
      specialties: isOn(S, 'show_specialties') && specs.length > 0, doctors: isOn(S, 'show_doctors') && docs.length > 0,
      features: isOn(S, 'show_features') && (d.features || []).length > 0, booking: isOn(S, 'show_booking'),
      booking_form: isOn(S, 'show_booking_form') && !!(S.turnstile_site_key || C.turnstileSiteKey),
      stats: S.show_stats === 'true', testimonials: isOn(S, 'show_testimonials') && (d.testimonials || []).length > 0,
      contact: isOn(S, 'show_contact'), map: isOn(S, 'show_map'), floating: isOn(S, 'show_floating_buttons'),
      offers: isOn(S, 'show_offers') && offers.length > 0
    };
    Object.keys(vis).forEach(function (k) {
      doc.querySelectorAll('[data-cms-section="' + k + '"]').forEach(function (el) { el.hidden = !vis[k]; });
      if (['about', 'specialties', 'doctors', 'testimonials', 'contact', 'booking'].indexOf(k) > -1)
        doc.querySelectorAll('header nav a[href="#' + k + '"], aside nav a[href="#' + k + '"], footer a[href="#' + k + '"]').forEach(function (a) {
          var li = a.parentElement.tagName === 'LI' ? a.parentElement : a; li.hidden = !vis[k];
        });
    });
    // "Doctors" buttons on specialty cards only make sense while the doctors section is shown
    doc.querySelectorAll('[data-cms-list="specialties"] a[href="#doctors"]').forEach(function (a) { a.hidden = !vis.doctors; });
    var mapBox = doc.querySelector('[data-cms-section="map"]');
    if (mapBox && mapBox.parentElement) mapBox.parentElement.hidden = !vis.map;

    // title / meta
    if (S.site_title) doc.title = S.site_title;
    if (S.meta_description) { var md = doc.querySelector('meta[name="description"]'); if (md) md.setAttribute('content', S.meta_description); }

    fillBookingSelects();
    setupCaptcha();
  }

  function setList(name, html) {
    document.querySelectorAll('[data-cms-list="' + name + '"]').forEach(function (el) { el.innerHTML = html; });
  }

  /* ---------------- booking form ---------------- */
  function fillBookingSelects() {
    var form = document.querySelector('form[data-cms-booking]');
    if (!form || !state) return;
    var sp = form.querySelector('[name=specialty]'), dc = form.querySelector('[name=doctor]');
    var cur = sp.value;
    sp.innerHTML = '<option value="">اختر التخصص</option>' + (state.specialties || []).map(function (s) { return '<option value="' + s.id + '">' + esc(s.name) + '</option>'; }).join('');
    sp.value = cur;
    fillDoctors();
  }
  function fillDoctors() {
    var form = document.querySelector('form[data-cms-booking]');
    if (!form || !state) return;
    var sp = form.querySelector('[name=specialty]').value, dc = form.querySelector('[name=doctor]'), cur = dc.value;
    var list = (state.doctors || []).filter(function (x) { return !sp || String(x.specialty_id) === sp; });
    dc.innerHTML = '<option value="">أي طبيب متاح</option>' + list.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + (x.price ? ' – ' + esc(x.price) : '') + '</option>'; }).join('');
    if (list.some(function (x) { return String(x.id) === cur; })) dc.value = cur;
  }
  /* CAPTCHA (Cloudflare Turnstile) – verified on the server by the create-booking Edge Function */
  var captchaId = null, captchaLoading = false;
  function siteKey() { return (state && state.S && state.S.turnstile_site_key) || C.turnstileSiteKey || ''; }
  function setupCaptcha() {
    var form = document.querySelector('form[data-cms-booking]');
    if (!form || !siteKey() || captchaLoading) return;
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (en) { if (en[0].isIntersecting) { io.disconnect(); loadCaptcha(form); } }, { rootMargin: '400px' });
      io.observe(form);
    } else loadCaptcha(form);
  }
  function loadCaptcha(form) {
    if (!siteKey() || captchaLoading) return;
    captchaLoading = true;
    var box = form.querySelector('[data-cms-captcha]');
    window.__cmsCaptchaReady = function () {
      captchaId = window.turnstile.render(box, { sitekey: siteKey(), action: 'booking', language: 'ar', theme: 'light' });
    };
    var sc = document.createElement('script');
    sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__cmsCaptchaReady';
    sc.async = true; sc.defer = true; document.head.appendChild(sc);
  }
  function initBooking() {
    var form = document.querySelector('form[data-cms-booking]');
    if (!form) return;

    var msg = form.querySelector('[data-cms-booking-msg]');
    var dateInput = form.querySelector('[name=date]');
    if (dateInput) dateInput.min = today();
    form.querySelector('[name=specialty]').addEventListener('change', fillDoctors);
    form.querySelector('[name=doctor]').addEventListener('change', function () {
      var id = this.value; if (!id || !state) return;
      var d = (state.doctors || []).filter(function (x) { return String(x.id) === id; })[0];
      if (d && d.specialty_id) { var sp = form.querySelector('[name=specialty]'); if (sp.value !== String(d.specialty_id)) { sp.value = String(d.specialty_id); fillDoctors(); this.value = id; } }
    });
    function show(ok, html) { msg.hidden = false; msg.className = 'sm:col-span-2 cms-msg ' + (ok ? 'ok' : 'err'); msg.innerHTML = html; }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = new FormData(form);
      var name = String(f.get('name') || '').trim(), phone = String(f.get('phone') || '').trim();
      if (name.length < 2) return show(false, 'من فضلك اكتب الاسم بالكامل.');
      if (digits(phone).length < 8) return show(false, 'من فضلك اكتب رقم موبايل صحيح.');
      var captcha = window.turnstile && captchaId !== null ? window.turnstile.getResponse(captchaId) : '';
      if (!captcha) return show(false, 'من فضلك أكّد إنك مش روبوت (المربع اللي فوق زر التأكيد).');
      var body = {
        captcha: captcha, website: String(f.get('website') || ''),
        name: name, phone: digits(phone),
        specialty_id: f.get('specialty') ? Number(f.get('specialty')) : null,
        doctor_id: f.get('doctor') ? Number(f.get('doctor')) : null,
        date: f.get('date') || null, time: f.get('time') || '', notes: String(f.get('notes') || '')
      };
      var btn = form.querySelector('button[type=submit]'); btn.disabled = true; var old = btn.textContent; btn.textContent = 'جاري الإرسال...';
      fetch(C.url + '/functions/v1/create-booking', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: C.key }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.id) throw { message: j.error || 'failed' }; return j.id; }); })
        .then(function (id) {
          var sel = function (n) { var o = form.querySelector('[name=' + n + ']'); return o.value ? o.options[o.selectedIndex].text : ''; };
          var wa = 'مرحبًا، قمت بالحجز من الموقع.\nرقم الحجز: ' + id + '\nالاسم: ' + name + '\nالموبايل: ' + phone +
            (sel('specialty') ? '\nالتخصص: ' + sel('specialty') : '') + (sel('doctor') && body.doctor_id ? '\nالطبيب: ' + sel('doctor') : '') +
            (body.date ? '\nاليوم: ' + body.date : '') + (body.time ? '\nالوقت: ' + body.time : '');
          form.reset(); fillDoctors();
          show(true, 'تم استلام طلب الحجز بنجاح ✔ رقم الحجز: <b>' + esc(id) + '</b><br>هنتواصل معاك قريب لتأكيد الموعد. ممكن كمان <a href="' + esc(waLink(state ? state.S : {}, wa)) + '" target="_blank" rel="noopener noreferrer">تأكد الحجز على واتساب</a>.');
        })
        .catch(function (err) {
          var m = (err && err.message) || '';
          show(false, /too many/.test(m) ? 'تم استلام أكثر من حجز بنفس الرقم اليوم. للتعديل كلمنا على الواتساب.' :
            /duplicate/.test(m) ? 'الحجز ده متسجل عندنا بالفعل بنفس الرقم والميعاد. هنتواصل معاك قريب.' :
            /invalid phone/.test(m) ? 'من فضلك اكتب رقم موبايل مصري صحيح (مثال: 01012345678).' :
            /invalid name/.test(m) ? 'من فضلك اكتب الاسم بالحروف فقط.' :
            /invalid date/.test(m) ? 'من فضلك اختر تاريخ من النهارده لحد 3 شهور قدام.' :
            /captcha/.test(m) ? 'التحقق من إنك مش روبوت فشل أو انتهى. أكّده تاني واضغط تأكيد الحجز.' :
            'حصلت مشكلة في الإرسال. جرّب تاني أو احجز على <a href="' + esc(waLink(state ? state.S : {})) + '" target="_blank" rel="noopener noreferrer">واتساب</a>.');
        })
        .then(function () { btn.disabled = false; btn.textContent = old; if (window.turnstile && captchaId !== null) window.turnstile.reset(captchaId); });
    });
  }

  /* ---------------- load ---------------- */
  function get(path) {
    return fetch(C.url + '/rest/v1/' + path, { headers: HEAD, cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  }
  function load() {
    return Promise.all([
      get('site_settings?select=key,value'),
      get('specialties?select=id,name,description,icon&is_visible=eq.true&order=sort_order,id'),
      get('doctors?select=id,name,title,specialty_id,qualifications,bio,days,hours,price,photo_url&is_visible=eq.true&order=sort_order,id'),
      get('offers?select=id,title,description,badge,image_url,link_text,link_url,starts_on,ends_on&is_visible=eq.true&order=sort_order,id'),
      get('features?select=id,title,description&is_visible=eq.true&order=sort_order,id'),
      get('testimonials?select=id,name,text,rating&is_visible=eq.true&order=sort_order,id')
    ]).then(function (r) {
      var S = {}; r[0].forEach(function (x) { S[x.key] = x.value; });
      var d = { S: S, specialties: r[1], doctors: r[2], offers: r[3], features: r[4], testimonials: r[5] };
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(d)); } catch (e) {}
      return d;
    });
  }

  initBooking();
  try { var cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (cached && cached.S) apply(cached); } catch (e) {}
  load().then(apply).catch(function (e) { if (window.console) console.warn('CMS load failed, showing built-in content', e); });
})();
