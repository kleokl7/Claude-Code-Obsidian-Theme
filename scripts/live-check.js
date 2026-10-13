/* live-check.js — runs INSIDE Obsidian through `obsidian eval`.
   scripts/lib-obsidian.sh sends this whole file plus one call, e.g.
     ccCheck.open({ note: 'Tasks.md', view: 'reading', scheme: 'light' })
   and every call resolves to a JSON string. Plain ES2017 and block
   comments only. Each check returns { name, ok, detail } and encodes a
   bug that once shipped or nearly shipped:
     tasks         custom states with the Tasks plugin's reading-view
                   markup: no strike, no tick on / and >   (2026-09-09)
     links         unresolved links dotted, resolved ones plain */
var ccCheck = (function () {
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* The leaf on screen: the active one when it is markdown. (A hidden
     markdown leaf can survive a mobile-emulation reload; opening notes
     there passed the path check while the screen showed the old note.) */
  function leaf() {
    var a = app.workspace.activeLeaf;
    if (a && a.view && a.view.getViewType() === 'markdown') return a;
    return app.workspace.getLeavesOfType('markdown')[0] || app.workspace.getLeaf(false);
  }
  function res(name, ok, detail) { return { name: name, ok: !!ok, detail: detail }; }

  async function open(o) {
    /* When another app covers this window, Chromium stops rendering it:
       reading view renders nothing and timers crawl. Keep it live so the
       check can run in the background. */
    try { require('@electron/remote').getCurrentWebContents().setBackgroundThrottling(false); } catch (e) { /* not desktop */ }
    app.changeTheme(o.scheme === 'dark' ? 'obsidian' : 'moonstone');
    var lf = leaf();
    app.workspace.getLeavesOfType('markdown').forEach(function (l) { if (l !== lf) l.detach(); });
    await lf.setViewState({
      type: 'markdown', active: true,
      state: { file: o.note, mode: o.view === 'reading' ? 'preview' : 'source', source: false }
    });
    app.workspace.setActiveLeaf(lf, { focus: true });
    if (!app.isMobile) { app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); }
    await sleep(1200);   /* render */
    var v = lf.view, shown = v && v.containerEl.offsetParent !== null;
    var ok = shown && v.file && v.file.path === o.note &&
      v.getMode() === (o.view === 'reading' ? 'preview' : 'source');
    return JSON.stringify([res('open', ok, ok ? '' : 'on screen: ' +
      (v && v.file ? v.file.path + ' (' + v.getMode() + ')' : 'nothing') + (shown ? '' : ', leaf hidden'))]);
  }

  /* README storefront: the demo note in Live Preview with the cursor parked
     on the last (empty) line, so every block renders as a widget. */
  async function demo(o) {
    await open({ note: o.note, view: 'live', scheme: o.scheme });
    var ed = leaf().view.editor;
    ed.setCursor(ed.lastLine(), 0);
    ed.blur();
    /* the cursor line would carry the active-line tint as a stray band */
    document.body.classList.remove('cc-active-line');
    await sleep(600);
    return JSON.stringify([]);
  }

  var checks = {
    tasks: function (v) {
      /* Reading view: <li data-task> (the Tasks plugin leaves the <input>
         bare). Live Preview: .HyperMD-task-line[data-task]. */
      var items = [].slice.call(v.containerEl.querySelectorAll(
        v.getMode() === 'preview' ? 'li.task-list-item' : '.HyperMD-task-line[data-task]'));
      var want = {
        ' ': { strike: false },
        '/': { strike: false, gradient: true, tick: false },
        '>': { strike: false, chevron: true },
        'x': { strike: true },
        '-': { strike: true, gradient: true }
      };
      var bad = [], seen = 0;
      items.forEach(function (el) {
        var state = el.dataset.task || ' ', w = want[state], cb = el.querySelector('input');
        if (!w || !cb) return;
        seen++;
        var after = getComputedStyle(cb, '::after');
        var got = {
          strike: getComputedStyle(el).textDecorationLine.indexOf('line-through') >= 0,
          gradient: getComputedStyle(cb).backgroundImage.indexOf('linear-gradient') >= 0,
          tick: after.display !== 'none',
          chevron: after.display !== 'none' && (after.maskImage || after.webkitMaskImage || '').indexOf('url(') >= 0
        };
        Object.keys(w).forEach(function (k) {
          if (got[k] !== w[k]) bad.push('[' + state + '] ' + k + '=' + got[k]);
        });
      });
      return res('tasks', seen === 5 && bad.length === 0,
        seen !== 5 ? 'found ' + seen + ' of 5 task items' : bad.join('; '));
    },
    links: function (v) {
      var root = v.containerEl, un, ok;
      if (v.getMode() === 'preview') {
        un = root.querySelector('a.internal-link.is-unresolved');
        ok = root.querySelector('a.internal-link:not(.is-unresolved)');
      } else {
        un = root.querySelector('.cm-hmd-internal-link .is-unresolved .cm-underline');
        ok = [].slice.call(root.querySelectorAll('.cm-hmd-internal-link .cm-underline'))
          .filter(function (e) { return !e.closest('.is-unresolved'); })[0];
      }
      if (!un || !ok) return res('links', false, 'link elements not found');
      var u = getComputedStyle(un), r = getComputedStyle(ok);
      return res('links',
        u.textDecorationLine.indexOf('underline') >= 0 && u.textDecorationStyle === 'dotted' &&
        r.textDecorationLine === 'none',
        'unresolved: ' + u.textDecorationLine + ' ' + u.textDecorationStyle +
        '; resolved: ' + r.textDecorationLine);
    }
  };

  /* Without Style Settings its class-toggles never reach <body>, yet the
     options must keep their documented defaults: active line tinted,
     loud (blue) code blocks. Disables the plugin for the
     check and restores it (without saving either change). */
  async function noStyleSettings(o) {
    var id = 'obsidian-style-settings', had = app.plugins.enabledPlugins.has(id);
    if (had) await app.plugins.disablePlugin(id);
    await open({ note: o.note, view: 'live', scheme: 'light' });
    var v = leaf().view;
    v.editor.setCursor(0, 0);
    await sleep(300);
    var line = v.containerEl.querySelector('.cm-active.cm-line');
    var lineBg = line ? getComputedStyle(line).backgroundColor : 'no active line';
    var code = getComputedStyle(document.body).getPropertyValue('--cc-code-bg').trim();
    var out = [
      res('no-ss-line', lineBg !== 'rgba(0, 0, 0, 0)' && lineBg !== 'no active line', 'active line bg = ' + lineBg),
      res('no-ss-code', code === '#eaf1fd', '--cc-code-bg = ' + code + ' (loud light = #eaf1fd)')
    ];
    if (had) { await app.plugins.enablePlugin(id); await sleep(800); }
    return JSON.stringify(out);
  }

  function measure(names) {
    var v = leaf().view;
    return JSON.stringify(names.map(function (n) { return checks[n](v); }));
  }

  return { open: open, measure: measure, demo: demo, noStyleSettings: noStyleSettings };
})();
