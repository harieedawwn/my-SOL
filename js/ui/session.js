/* My SOL session manager: the first window, like HeidiSQL's. Press Open to
 * connect to the practice server running in this browser. */
(function (SOL) {
  'use strict';
  var D = SOL.dom;

  /* the same mark as the title bar (one logo everywhere) */
  function mark() {
    var m = D.$('.brand__mark');
    return m ? m.outerHTML.replace('class="brand__mark"', 'class="sm__mark"') : '';
  }
  function open(app) {
    var el = D.h('<div class="session" role="dialog" aria-modal="true" aria-labelledby="smT"><div class="sm">' +
      '<div class="sm__head">' + mark() +
      '<div><h1 id="smT">Session manager</h1><p>Connect to the practice server, the same first step as in HeidiSQL.</p></div></div>' +
      '<div class="sm__body"><div class="sm__list"><button class="sm__session" type="button">' + SOL.icon('server', 18) + '<span><b>Local practice</b><small>127.0.0.1, root</small></span></button></div>' +
      '<div class="sm__form"><div class="sm__grid">' +
      '<label for="smNet">Network type</label><select class="select" id="smNet" disabled><option>MariaDB or MySQL (TCP/IP)</option></select>' +
      '<label for="smHost">Hostname / IP</label><input class="input" id="smHost" value="127.0.0.1" readonly>' +
      '<label for="smUser">User</label><input class="input" id="smUser" value="root" readonly>' +
      '<label for="smPw">Password</label><input class="input" id="smPw" type="password" value="" placeholder="No password" disabled>' +
      '<label for="smPort">Port</label><input class="input num" id="smPort" value="3306" readonly style="max-width:110px">' +
      '</div><p class="sm__note">My SOL runs in this browser and keeps your databases here, so it works without a network. In the computer lab, HeidiSQL asks for these same settings.</p></div></div>' +
      '<div class="sm__foot"><div class="left"><button class="btn btn--sm" type="button" disabled>New</button><button class="btn btn--sm" type="button" disabled>Save</button><button class="btn btn--sm" type="button" disabled>Delete</button></div>' +
      '<button class="btn btn--primary" type="button" data-open>' + SOL.icon('log-in', 16) + 'Open</button></div></div></div>');
    document.body.appendChild(el);
    var btn = el.querySelector('[data-open]');
    setTimeout(function () { btn.focus({ preventScroll: true }); }, 60);
    function go() {
      el.classList.add('is-leaving');
      app.connect();
      setTimeout(function () { el.remove(); }, D.reducedMotion() ? 0 : 340);
    }
    btn.addEventListener('click', go);
    el.querySelector('.sm__session').addEventListener('dblclick', go);
    el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  }

  SOL.ui = SOL.ui || {};
  SOL.ui.session = { open: open };
})(window.SOL = window.SOL || {});
