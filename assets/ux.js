/* Small UX helpers that do not depend on the CMS */
(function () {
  'use strict';
  var list = document.getElementById('specialties-list');
  var btn = document.querySelector('[data-ux-showall]');
  if (!list || !btn) return;
  var mq = window.matchMedia('(max-width: 39.99rem)');
  function limit() { return mq.matches ? 4 : 8; }
  function sync() {
    btn.hidden = list.classList.contains('ux-expanded') || list.children.length <= limit();
  }
  btn.addEventListener('click', function (e) {
    e.preventDefault();
    var first = list.children[limit()];
    list.classList.add('ux-expanded');
    btn.setAttribute('aria-expanded', 'true');
    sync();
    var link = first && first.querySelector('a');
    if (link) link.focus({ preventScroll: true });
  });
  if (window.MutationObserver) new MutationObserver(sync).observe(list, { childList: true });
  if (mq.addEventListener) mq.addEventListener('change', sync);
  sync();
})();
