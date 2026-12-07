// AroFlo jobs for the TV's api (21/11). Runs on every AroFlo page a job lands on, after jobs/lib.js.
// Never opens admin or settings areas (lib and the TV both block them).
//
//   aroflo.check                          signed in? which page?
//   aroflo.search   {term, field}         task search. field: JobNo, CustOn (PO or claim), Location, Client, Desc
//   aroflo.task     {jn}                  a task's header, upcoming schedules and notes
//   aroflo.calendar {weeks, from}         bookings, one line a visit (from: YYYY-MM-DD, default today)
//   aroflo.run      {js, url}             runs a bit of code on an AroFlo page and hands back what it returns. For
//                                         looking at a page and fixing a job from anywhere (ec is there to use)
// Writes (every one has a dry run that does all the checks and saves nothing, and re-reads after saving):
//   aroflo.note.add      {jn, note}               Internal Only HTML note. note: one line, or lines with "## " headings
//                                                 and "- " dot points ("  - " one in). Skips it if it's already there.
//                                                 https:// addresses become clickable links (note.edit too).
//   aroflo.note.edit     {jn, match, note, author} rewrites the one note containing match (15+ chars), only if author
//                                                 wrote it. Saves with the notes area's Save Note, checks no stray note.
//   aroflo.siteinfo.add  {jn, line}               one line on top of the task description (open tasks only), checks
//                                                 the old text and every other header field are untouched.
//   aroflo.schedule.add  {jn, staff, date, start, end, note}   new booking (staff full name, date YYYY-MM-DD, times
//                                                 like 7:30am in 15 min steps). Stops if they're already on it that day.
//   aroflo.schedule.move {jn, staff, from, to, start, end, note} moves that one booking to another day.
//                                                 Never deletes a schedule. Send Event Messages is never ticked.
//   aroflo.quote.optiongroup {jn, name, options: [{name, lines: [[item, partNo, qty, costEx], ...]}], removeOld, single}
//                                                 a pick-one option group on the quote, each option a folder with its
//                                                 lines, optionally taking out old top lines by name (removeOld). Stops
//                                                 on Approved or locked quotes. Reads every line back before Save Quote.
//   aroflo.doc.copy      {from, to, n | name | photos | docs | all}  copies documents or photos from one task to
//                                                 another (by JN) through the target's Upload New Document. Skips files
//                                                 already there (same name), checks the target's list grew. 8 a job tops.
ec.run(async function () {
  var A = ec.args, S = ec.state, what = ec.job.do;
  var HOME = '/ims/Site/Home/index.cfm', CAL = '/ims/Site/Calendar/index.cfm?viewfullcalendar=1&tid=IMS.CAL';

  // ---- AroFlo's own pages first: signed out, or the User Session Limit page.
  // Ethan's PC and phone stay signed in when the TV takes the spot (21/11), so the TV just presses Continue.
  var t = ec.text();
  if (/User Session Limit/i.test(t)) {
    S.continues = (S.continues || 0) + 1; ec.save();
    if (S.continues > 3) return ec.fail('AroFlo kept showing the User Session Limit page after 3 Continues');
    ec.log('User Session Limit page, pressing Continue');
    await ec.press({ text: 'continue', exact: false }, { expect: function () { return !/User Session Limit/i.test(ec.text()); }, what: 'AroFlo to let the TV in', timeout: 20000 });
    return; // the page moves on and the job runs again there
  }
  // 26/11: AroFlo's sign in page moved to login.aroflo.com. It draws its boxes a beat after the page loads, so give
  // the password box a few seconds. (The Runner only runs this code there from the build after 110.)
  var pwShown = function () { return [].slice.call(document.querySelectorAll('input[type=password]')).some(ec.visible); };
  var afSignIn = /^login\.aroflo\.com$/i.test(location.host);
  if (afSignIn) await ec.waitFor(pwShown, 8000);
  // After the saved login AroFlo can ask for the authenticator code (Verify Your Account). That one's Ethan's.
  if (afSignIn && /Verify Your Account|authenticator app/i.test(ec.text())) return ec.fail('AroFlo wants the authenticator code. Send web.open for AroFlo home with keep 15 and ask Ethan to type the code on the phone page');
  if (afSignIn && !pwShown()) return ec.fail('AroFlo is on its sign-in site with no password box showing, look at it with web.open');
  if (pwShown() || /\/login/i.test(location.pathname)) {
    // signed out: the TV fills its saved login itself (never seen by this code), at most twice in 30 min
    S.logins = (S.logins || 0) + 1; ec.save();
    if (S.logins > 2) return ec.fail('AroFlo still wants a sign-in after 2 goes with the saved login');
    var r0 = window.ecApi.login('__TOKEN__');
    if (r0 != 'ok') return ec.fail('AroFlo is signed out on the TV and it can\'t sign in: ' + r0);
    ec.log('AroFlo sign-in page, the TV is entering the saved login');
    ec.leaving = true;
    await ec.sleep(25000); // the page moves on and the job runs again there
    if (!ec.finished) ec.fail('AroFlo didn\'t move on after the sign-in (still on ' + location.pathname + ')');
    return;
  }

  var search = async function (term, field) {
    var fd = new URLSearchParams({ taskString: term, SearchParam: field, searchtasks: 'Search', searchtasks_btn: 'Search' });
    var d = await ec.doc(HOME + '?tid=IMS.STK.CUR', { method: 'POST', body: fd, credentials: 'include' });
    return [].slice.call(d.querySelectorAll('tr')).filter(function (tr) { return tr.querySelectorAll('td').length >= 6; }).map(function (tr) {
      var c = [].slice.call(tr.querySelectorAll('td')).map(function (x) { return (x.textContent || '').replace(/\s+/g, ' ').trim(); }).filter(Boolean);
      var a = [].slice.call(tr.querySelectorAll('a')).find(function (a) { var h = a.getAttribute('href') || ''; return /workrequest/.test(h) && !/printview/.test(h); });
      return { ref: c[0], jn: c[1], req: c[2], task: c[4], status: c[c.length - 1], href: a ? a.getAttribute('href') : '' };
    });
  };
  var guessField = function (term) {
    if (/^\d{4,5}$/.test(term)) return 'JobNo';
    if (/^\d{6,}[\w-]*$/.test(term)) return 'CustOn';
    return 'Location';
  };
  var clean = function (s) {
    return String(s || '').replace(/\b(sticky_note_2|Send SMS|Create Task Schedule|Capture Signature|Save Task|View Schedule|Edit Note)\b/g, ' ')
      .replace(/View \d+ Previous Notes( \.\.\.)?/g, ' ').replace(/\s+Reply\s+/g, ': ').replace(/\s+/g, ' ').replace(/ :/g, ':').trim();
  };

  if (what == 'aroflo.check') {
    return { ok: true, signedIn: true, title: document.title.slice(0, 80), page: location.pathname };
  }

  if (what == 'aroflo.search') {
    if (!A.term) return ec.fail('search needs a term');
    var field = A.field || guessField(String(A.term));
    var res = await search(String(A.term), field);
    if (field == 'JobNo') res = res.filter(function (x) { return x.jn == String(A.term); });
    ec.log(field + ' "' + A.term + '": ' + res.length + ' found');
    return { ok: true, field: field, term: A.term, count: res.length, results: res.slice(0, 40).map(function (x) { return { jn: x.jn, ref: x.ref, task: x.task, status: x.status, req: x.req }; }) };
  }

  if (what == 'aroflo.task') {
    var jn = String(A.jn || '');
    if (!/^\d{4,5}$/.test(jn)) return ec.fail('task needs a jn (4 or 5 digits)');
    if (!new RegExp('\\bJN ' + jn + '\\b').test(document.title)) {
      if (S.opened) return ec.fail('opened JN ' + jn + ' but landed on "' + document.title.slice(0, 60) + '"');
      var r = (await search(jn, 'JobNo')).find(function (x) { return x.jn == jn; });
      if (!r || !r.href) return ec.fail('JN ' + jn + ' isn\'t in AroFlo');
      S.opened = true; S.status = r.status; S.task = r.task;
      return ec.go(r.href);
    }
    // notes load after the page does
    await ec.waitFor(function () { return ec.text().indexOf('Add Note (Text)') >= 0; }, 15000, 400);
    await ec.sleep(1200);
    var pt = ec.text(), a1 = pt.indexOf('Task Notes'), b1 = pt.indexOf('Add Note (Text)'), u = pt.indexOf('Upcoming Schedules');
    var notesTxt = a1 < 0 ? '' : clean(pt.slice(a1 + 10, b1 > a1 ? b1 : a1 + 4000));
    var notes = notesTxt ? notesTxt.split(/ (?=\d{1,2} [A-Z][a-z]+ 20\d\d \d{1,2}:\d\d[ap]m)/).map(function (s) { return s.trim(); }).filter(Boolean) : [];
    var sched = u < 0 ? '' : clean(pt.slice(u + 18, u + 400).replace(/\s+All Task Schedules[\s\S]*$/, ''));
    var head = clean(pt.slice(0, a1 > 0 ? Math.min(a1, 2500) : 2500));
    return { ok: true, jn: jn, title: document.title.replace(/ - Task - AroFlo.*$/, '').slice(0, 120), status: S.status || '', task: S.task || '',
      upcoming: sched, notes: notes.slice(-40), header: head };
  }

  if (what == 'aroflo.calendar') {
    if (location.pathname.indexOf('/Calendar/') < 0) {
      if (S.cal) return ec.fail('the calendar page didn\'t open');
      S.cal = true; return ec.go(CAL);
    }
    var ok = await ec.waitFor(function () { return window.jQuery && jQuery('.fc').length && jQuery('.fc').first().fullCalendar('clientEvents').length; }, 25000, 300);
    if (!ok) return ec.fail('the AroFlo calendar showed no bookings after 25 sec');
    var $c = jQuery('.fc').first(), fc = function () { return $c.fullCalendar('clientEvents'); }, idx = new Map();
    var grab = function () {
      fc().filter(function (e) { return e.type == 'task'; }).forEach(function (e) {
        var key = e.wrid + '|' + (e.resourcename || e.resourceid || '') + '|' + new Date(e.start).getTime(); // staff in the key (7/12: two staff starting the same job at the same time showed as one)
        if (!idx.has(key)) idx.set(key, { wrid: e.wrid, staff: e.resourcename || '', start: new Date(e.start), end: e.end ? new Date(e.end) : null,
          h: (e.headers || []).map(function (h) { return h.headerText; }).filter(Boolean),
          t: (e.title || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) });
      });
    };
    var from = new Date(); from.setHours(0, 0, 0, 0);
    var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(A.from || '');
    if (m) from = new Date(+m[1], +m[2] - 1, +m[3]);
    var weeks = Math.min(10, Math.max(1, A.weeks || 2));
    for (var w = 0; w < weeks; w++) {
      $c.fullCalendar('gotoDate', new Date(from.getTime() + w * 7 * 864e5));
      var last = -1, same = 0;
      for (var n = 0; n < 20 && same < 3; n++) { await ec.sleep(400); var cnt = fc().length; if (n >= 2 && cnt == last) same++; else same = 0; last = cnt; }
      grab();
    }
    var pad = function (x) { return (x < 10 ? '0' : '') + x; };
    var iso = function (d) { return d ? d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : ''; };
    var visits = Array.from(idx.values()).filter(function (v) { return v.start >= from; }).sort(function (a, b) { return a.start - b.start; }).map(function (v) {
      return { start: iso(v.start), end: iso(v.end), staff: v.staff, jn: v.h[0] || '', status: v.h[1] || '', sub: v.h[2] || '', note: v.h.slice(3).join(' / '), info: v.t, wrid: v.wrid };
    });
    return { ok: true, from: iso(from).slice(0, 10), weeks: weeks, count: visits.length, visits: visits };
  }

  // ---- documents and photos on a task (21/11). Same list AroFlo's Documents tab shows.
  // aroflo.files {jn}: every photo and document with who, when, caption and its n (and its path for web.upload)
  // aroflo.file {jn, n: [1,3] | name | all, max: 1600}: sends them to Claude as files on the remote (photos shrunk to
  // max px so they're quick to look at, documents as they are). 8 at a time tops.
  var taskCode = async function (jn) {
    var hit = (await search(String(jn), 'JobNo')).filter(function (x) { return x.jn == String(jn); })[0];
    var m = hit && /wrCoded=([^&]+)/i.exec(hit.href || '');
    if (!m) throw new Error('JN ' + jn + ' not found in AroFlo');
    return m[1];
  };
  var taskFiles = async function (code) {
    var q = 'searchdocumenttype=task&idcoded=' + code + '&customfield_id=0&columns=document,comment,uploadedby,imgdatetimetaken,datetimeinserted' +
      '&category_id=0&searchTaskBUs=childbus&_search=true&nd=' + Date.now() + '&rows=500&page=1&sidx=sortOrder&sord=asc';
    var r = await fetch('/ims/Site/Documents/AJAX_JSON_search_documents.cfm?' + q, { credentials: 'include' });
    var j; try { j = JSON.parse(await r.text()); } catch (e) { throw new Error('AroFlo didn\'t send the document list'); }
    var txt = function (x) { return String(x == null ? '' : x).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); };
    return (j.rows || []).map(function (x, i) {
      var name = txt(x.documentname);
      return { n: i + 1, name: name, photo: /\.(jpe?g|png|heic|heif|webp|gif)$/i.test(name), by: txt(x.uploadedby),
        when: txt(x.imgdatetimetaken) || txt(x.datetimeinserted), caption: txt(new DOMParser().parseFromString(String(x.comment || ''), 'text/html').body.textContent).slice(0, 200),
        path: String(x.timedlinkoriginal || ''), kb: Math.round((+x.filesizebytes || 0) / 1024) };
    }).filter(function (x) { return x.path; });
  };
  if (what == 'aroflo.files') {
    if (!A.jn) return ec.fail('files needs jn');
    var fl = await taskFiles(await taskCode(A.jn));
    var docs = fl.filter(function (x) { return !x.photo; }), pics = fl.filter(function (x) { return x.photo; });
    return { ok: true, jn: A.jn, photos: pics.length, documents: docs.length,
      files: fl.map(function (x) { return x.n + ' ' + (x.photo ? 'photo' : 'doc') + ' ' + x.name + ' | ' + x.when + ' | ' + x.by + (x.caption ? ' | ' + x.caption : ''); }),
      paths: A.paths ? fl.map(function (x) { return x.path; }) : undefined };
  }
  if (what == 'aroflo.file') {
    if (!A.jn) return ec.fail('file needs jn');
    var fl2 = await taskFiles(await taskCode(A.jn)), want;
    if (A.all) want = fl2;
    else if (A.n) { var ns = [].concat(A.n).map(Number); want = fl2.filter(function (x) { return ns.indexOf(x.n) >= 0; }); }
    else if (A.name) want = fl2.filter(function (x) { return x.name.toLowerCase().indexOf(String(A.name).toLowerCase()) >= 0; });
    else return ec.fail('say which: n, name or all');
    if (!want.length) return ec.fail('nothing matched');
    var sent = [];
    for (var i = 0; i < want.length && sent.length < 8; i++) {
      var f = want[i];
      var rr = await fetch(f.path, { credentials: 'include' });
      if (!rr.ok) { ec.log('AroFlo said ' + rr.status + ' for ' + f.name); continue; }
      var blob = await rr.blob(), file = new File([blob], f.name, { type: blob.type });
      if (f.photo && A.max !== 0) file = await ec.shrink(file, Number(A.max) || 1600);
      ec.file(file.name, await ec.b64(file), file.type);
      sent.push(f.n + ' ' + f.name + ' (' + Math.round(file.size / 1024) + ' KB)');
    }
    return { ok: true, jn: A.jn, sent: sent, more: Math.max(0, want.length - sent.length) };
  }

  if (what == 'aroflo.run') {
    if (!A.js) return ec.fail('run needs js');
    ec.log('run: ' + String(A.js).slice(0, 400));
    var out;
    if (typeof window.__ecRun == 'function') out = await window.__ecRun(ec, A, S);
    else { var AsyncFn = Object.getPrototypeOf(async function () {}).constructor; out = await new AsyncFn('ec', 'A', 'S', A.js)(ec, A, S); }
    if (ec.finished || ec.leaving) return; // the code went to another page or answered itself
    return { ok: true, result: out === undefined ? null : out };
  }


  // ================================================================ writes (21/11)
  var notesPart = function () { var t = ec.text(), i = t.indexOf('Task Notes'), j = t.indexOf('Add Note (Text)'); return i < 0 ? '' : t.slice(i, j > i ? j : i + 400); };
  var flat = function (x) { return String(x || '').replace(/\s+/g, ' ').trim(); };
  var esc = function (x) { return String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  // https:// addresses in a note become clickable links that open in a new tab (Ethan, 7/12). Runs on escaped text,
  // so nothing else in the note can turn into a tag. Trailing full stops, commas and brackets stay outside the link.
  var linkify = function (h) { return String(h).replace(/https:\/\/(?:(?!&quot;|&lt;|&gt;)[^\s<>"'])+/g, function (u) {
    var tail = (u.match(/[.,;:!?)\]]+$/) || [''])[0]; u = u.slice(0, u.length - tail.length);
    return '<a href="' + u + '" target="_blank">' + u + '</a>' + tail; }); };
  var escL = function (x) { return linkify(esc(x)); };
  // "## " lines bold, "- " lines dot points ("  - " one in), anything else a plain line. Same as the filer's queue.
  var noteHtml = function (src) {
    var h = '', lvl = 0, close = function (to) { while (lvl > to) { h += '</li></ul>'; lvl--; } };
    String(src || '').replace(/\r/g, '').split('\n').forEach(function (raw) {
      if (!raw.trim()) return;
      var m = raw.match(/^(\s*)[-•]\s+(.*)$/);
      if (m) { var dep = m[1].length >= 2 ? 2 : 1; if (dep > lvl) { while (lvl < dep) { h += '<ul><li>'; lvl++; } h += escL(m[2].trim()); } else { close(dep); h += '</li><li>' + escL(m[2].trim()); } return; }
      close(0); var hd = raw.match(/^\s*##\s+(.*)$/); h += hd ? '<p><b>' + escL(hd[1].trim()) + '</b></p>' : '<p>' + escL(raw.trim()) + '</p>';
    });
    close(0); return h;
  };
  var notePlain = function (src) { return flat(String(src || '').replace(/\r/g, '').split('\n').map(function (l) { return l.replace(/^\s*(##|[-•])\s+/, '').trim(); }).filter(Boolean).join(' ')); };
  // On the task page for jn? If not, off there (true means wait for the next page).
  var toTask = async function (jn, openOnly) {
    if (!/^\d{4,5}$/.test(String(jn || ''))) { ec.fail('needs a jn (4 or 5 digits)'); return true; }
    if (new RegExp('\\bJN ' + jn + '\\b').test(document.title) && !/^Edit - /.test(document.title) && await ec.waitFor(function () { return document.getElementById('btnAddNoteHTML'); }, 10000)) return false;
    if (S.taskOpened) { ec.fail('opened JN ' + jn + ' but landed on "' + document.title.slice(0, 60) + '"'); return true; }
    var r = (await search(String(jn), 'JobNo')).find(function (x) { return x.jn == String(jn); });
    if (!r || !r.href) { ec.fail('JN ' + jn + ' isn\'t in AroFlo'); return true; }
    if (/Archived/i.test(r.status)) { ec.fail('JN ' + jn + ' is archived, AroFlo won\'t take changes on it'); return true; }
    if (openOnly && /Completed|Archived|Cancel|^Quote/i.test(r.status)) { ec.fail('JN ' + jn + ' is ' + r.status + ', this only goes on open tasks'); return true; }
    S.taskOpened = true; S.status = r.status; S.href = r.href;
    var m = r.href.match(/wrCoded=([^&]+)/i); if (m) S.wrcoded = m[1];
    ec.go(r.href); return true;
  };
  var waitNotes = async function () { await ec.waitFor(function () { return ec.text().indexOf('Add Note (Text)') >= 0; }, 15000, 400); await ec.sleep(1000); };

  if (what == 'aroflo.note.add') {
    if (!A.note && !A.text) return ec.fail('note.add needs a note');
    var src = A.note || A.text, multi = /\n/.test(src);
    var html = multi ? noteHtml(src) : '<p>' + escL(src) + '</p>', plain = multi ? notePlain(src) : flat(src);
    if (await toTask(A.jn)) return;
    await waitNotes();
    if (notesPart().indexOf(plain.slice(0, 80)) >= 0 && notesPart().indexOf(plain.slice(-60)) >= 0) return { ok: true, jn: A.jn, already: true };
    var b = document.getElementById('btnAddNoteHTML'); if (!b) return ec.fail('no Add Note (HTML) button on JN ' + A.jn);
    await ec.press(b, { jq: true, expect: function () { return window.CKEDITOR && CKEDITOR.instances.thisnote && CKEDITOR.instances.thisnote.status == 'ready'; }, what: 'the note editor to open' });
    var ed = CKEDITOR.instances.thisnote; ed.setData(html); await ec.sleep(500);
    var f = document.querySelector('select[name=NoteFilter]'), st = document.querySelector('input[name=NoteSticky]'), btn = document.getElementById('btnAddNote');
    var filt = f ? f.options[f.selectedIndex].text : '?';
    if (filt != 'Internal Only' || (st && st.checked) || !btn) { ed.setData(''); return ec.fail('note settings not right (filter ' + filt + ', sticky ' + !!(st && st.checked) + '), nothing saved'); }
    if (ec.dry) { var filled = flat(ed.getData()).length > 0; ed.setData(''); return { ok: true, dry: true, jn: A.jn, checks: 'editor opened, filled ' + filled + ', Internal Only, not sticky, Save Note found, nothing saved' }; }
    await ec.press(btn, { script: true, expect: function () { return notesPart().indexOf(plain.slice(0, 80)) >= 0; }, what: 'the note to show on the task', timeout: 15000 });
    return { ok: true, jn: A.jn, saved: true };
  }

  if (what == 'aroflo.note.edit') {
    var want = flat(A.match).toLowerCase();
    if (want.length < 15) return ec.fail('note.edit needs a match of 15 or more characters');
    if (!A.note) return ec.fail('note.edit needs the new note');
    if (!A.author) return ec.fail('note.edit needs author (whose note it has to be)');
    var src2 = A.note, multi2 = /\n/.test(src2), html2 = multi2 ? noteHtml(src2) : '<p>' + escL(src2) + '</p>', plain2 = multi2 ? notePlain(src2) : flat(src2);
    var linkSel = 'a.editNote, .editNote a, a[class*="editNote"]';
    if (S.fired) { // back after the save reloaded the page
      await waitNotes();
      if (notesPart().indexOf(plain2) < 0) return ec.fail('pressed Save Note but the new text didn\'t show, check the note by hand');
      var n2 = document.querySelectorAll(linkSel).length;
      if (S.count && n2 != S.count) return ec.fail('edit went in but the number of notes went from ' + S.count + ' to ' + n2 + ', check for a stray note');
      return { ok: true, jn: A.jn, edited: true };
    }
    if (await toTask(A.jn)) return;
    await waitNotes();
    if (notesPart().indexOf(plain2) >= 0) return { ok: true, jn: A.jn, already: true };
    var links = [].slice.call(document.querySelectorAll(linkSel)).filter(function (x, i, all) { return all.indexOf(x) == i; });
    if (!links.length) return ec.fail('no edit links on the notes, nothing changed');
    var blockOf = function (a) { var bb = a, k = 0; while (k++ < 8 && bb.parentElement && bb.parentElement != document.body && bb.parentElement.querySelectorAll(linkSel).length <= 1) bb = bb.parentElement; return bb; };
    var hits = links.map(function (a) { return { a: a, b: blockOf(a) }; }).filter(function (x) { return flat(x.b.innerText).toLowerCase().indexOf(want) >= 0; });
    if (hits.length != 1) return ec.fail((hits.length ? hits.length + ' notes' : 'no note') + ' matched "' + A.match.slice(0, 40) + '", nothing changed');
    var a = hits[0].a, blk = hits[0].b;
    if (blk.innerText.indexOf(A.author) < 0) return ec.fail('that note isn\'t ' + A.author + '\'s (or the page doesn\'t show who wrote it), nothing changed');
    var before = Object.keys(window.CKEDITOR ? CKEDITOR.instances : {});
    await ec.press(a, { jq: true, expect: function () { return Object.keys(CKEDITOR.instances).some(function (k) { return /^myeditorNotes/.test(k) && CKEDITOR.instances[k].status == 'ready'; }); }, what: 'the note\'s editor to open' });
    var eds = Object.keys(CKEDITOR.instances).filter(function (k) { return /^myeditorNotes/.test(k) && CKEDITOR.instances[k].status == 'ready'; }).map(function (k) { return CKEDITOR.instances[k]; });
    var inB = eds.filter(function (e) { return e.element && blk.contains(e.element.$); }), ed2 = inB.length == 1 ? inB[0] : eds.length == 1 ? eds[0] : null;
    if (!ed2) return ec.fail('the note\'s editor didn\'t open (or more than one did), nothing changed');
    var old = ed2.getData();
    var unhtml = function (h) { var d = document.createElement('div'); d.innerHTML = String(h).replace(/<\/(p|li|div)>/g, ' </$1>'); return flat(d.textContent); };
    if (unhtml(old).toLowerCase().indexOf(want) < 0) { ed2.setData(old); ed2.resetDirty(); return ec.fail('the editor that opened isn\'t that note, nothing changed'); }
    var tn = CKEDITOR.instances.thisnote;
    if (tn && flat(tn.getData())) { ed2.setData(old); ed2.resetDirty(); return ec.fail('the add note box has text in it, not saving over it'); }
    var save = document.getElementById('btnAddNote');
    if (!save) { ed2.setData(old); ed2.resetDirty(); return ec.fail('no Save Note button, nothing changed'); }
    ed2.setData(html2); await ec.sleep(600);
    var took = unhtml(ed2.getData()).indexOf(plain2.slice(0, 60)) >= 0;
    if (ec.dry) { ed2.setData(old); ed2.resetDirty(); return { ok: true, dry: true, jn: A.jn, checks: 'found the one note, author ok, editor ' + ed2.name + ' opened, new text ' + (took ? 'went in' : 'did NOT go in') + ', Save Note found, old text put back, nothing saved' }; }
    if (!took) { ed2.setData(old); ed2.resetDirty(); return ec.fail('the new text didn\'t take in the editor, nothing changed'); }
    S.fired = true; S.count = links.length; ec.save();
    ec.log('saving the edit with Save Note'); await ec.shot('before save');
    save.click();
    var ok2 = await ec.waitFor(function () { return notesPart().indexOf(plain2) >= 0; }, 15000, 400);
    if (!ok2) { await ec.sleep(5000); if (ec.leaving) return; return ec.fail('pressed Save Note but the new text didn\'t show, check the note by hand'); }
    if (document.querySelectorAll(linkSel).length != S.count) return ec.fail('edit went in but the number of notes changed, check for a stray note');
    return { ok: true, jn: A.jn, edited: true };
  }

  if (what == 'aroflo.siteinfo.add') {
    var line = flat(A.line);
    if (!line) return ec.fail('siteinfo.add needs a line');
    var plainH = function (x) { return flat(String(x).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"')); };
    var hdrFields = function () { var f = document.forms.editwr; return f ? [].slice.call(f.elements).filter(function (e) { return e.name && !/^(hidden|button|submit)$/.test(e.type) && !/^(description|thisnote)$/.test(e.name); }).map(function (e) { return e.name + '=' + (/radio|checkbox/.test(e.type) ? e.checked : e.value); }).join('|') : ''; };
    if (/^Edit - JN/.test(document.title)) await ec.waitFor(function () { return window.CKEDITOR && CKEDITOR.instances.description; }, 10000);
    var onHeader = /^Edit - JN/.test(document.title) && window.CKEDITOR && CKEDITOR.instances.description && document.forms.editwr;
    if (S.step == 'saved') { // back on a page after Save: open the header again to check it
      if (!onHeader) { if (S.rechecked) return ec.fail('couldn\'t get back to the header page to check the save'); S.rechecked = true; return ec.go(S.headerHref); }
      await ec.waitFor(function () { return CKEDITOR.instances.description.status == 'ready'; }, 10000);
      var d2 = plainH(CKEDITOR.instances.description.getData());
      var res2 = { lineOnTop: d2.indexOf(plainH(line)) == 0, oldKept: d2.slice(-Math.min(200, S.old.length)) == S.old.slice(-Math.min(200, S.old.length)), otherFieldsSame: hdrFields() == S.f0 };
      if (!res2.lineOnTop || !res2.oldKept || !res2.otherFieldsSame) return ec.fail('saved, but the check after isn\'t right: ' + JSON.stringify(res2) + '. Check JN ' + A.jn + ' by hand', res2);
      return { ok: true, jn: A.jn, saved: true, checks: res2 };
    }
    if (!onHeader) {
      if (S.step == 'header') return ec.fail('the Edit Task Header page didn\'t open');
      if (await toTask(A.jn, true)) return;
      var hl = [].slice.call(document.querySelectorAll('a')).find(function (e) { return /^\s*Edit Task Header\s*$/i.test(e.textContent || ''); });
      if (!hl) return ec.fail('no Edit Task Header link on JN ' + A.jn);
      S.step = 'header'; S.headerHref = hl.getAttribute('href'); return ec.go(S.headerHref);
    }
    var ed3 = CKEDITOR.instances.description, upd = document.getElementById('updateheader__btn');
    await ec.waitFor(function () { return ed3.status == 'ready'; }, 10000);
    if (!upd) return ec.fail('no Save on the header page');
    var old3 = ed3.getData();
    if (plainH(old3).toLowerCase().indexOf(plainH(line).slice(0, 40).toLowerCase()) >= 0) return { ok: true, jn: A.jn, already: true };
    var f0 = hdrFields(), lineHtml = '<p>' + esc(line) + '</p>';
    ed3.setData(lineHtml + old3); await ec.sleep(1200);
    var now3 = plainH(ed3.getData()), top3 = now3.indexOf(plainH(line)) == 0, kept3 = now3.slice(-Math.min(200, plainH(old3).length)) == plainH(old3).slice(-Math.min(200, plainH(old3).length)), same3 = hdrFields() == f0;
    if (!top3 || !kept3 || !same3) { ed3.setData(old3); ed3.resetDirty(); return ec.fail('checks failed, nothing saved: line on top ' + top3 + ', old text kept ' + kept3 + ', other fields unchanged ' + same3); }
    if (ec.dry) { ed3.setData(old3); await ec.sleep(800); ed3.resetDirty(); return { ok: true, dry: true, jn: A.jn, checks: 'line went on top, old text kept, other fields unchanged, put back, nothing saved' }; }
    S.step = 'saved'; S.f0 = f0; S.old = plainH(old3); ec.save();
    ed3.updateElement();
    ec.log('saving the header'); await ec.shot('before header save');
    ec.leaving = true; jQuery(upd).trigger('click');
    await ec.sleep(20000);
    if (!ec.finished) return ec.fail('pressed Save on the header but the page didn\'t move on');
    return;
  }

  // ---- calendar bookings (same steps as the house rules' _schedule and _move, which were proven in Chrome)
  var schedEvents = function (jn, staff, day) { return jQuery('.fc').first().fullCalendar('clientEvents').filter(function (e) { return e.type == 'task' && (e.headers || []).map(function (h) { return h.headerText; }).filter(Boolean)[0] == String(jn) && (e.resourcename || '') == staff && new Date(e.start).toDateString() == day.toDateString(); }); };
  var tfmt = function (t) { var h = t.getHours(), m = t.getMinutes(); return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? 'am' : 'pm'); };
  var ymdDate = function (x) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(x || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  var setv = function (el, v) { el.focus(); el.value = v; ['input', 'keyup', 'change'].forEach(function (t) { el.dispatchEvent(new Event(t, { bubbles: true })); }); jQuery(el).trigger('change'); el.blur(); };

  if (what == 'aroflo.schedule.add') {
    var day = ymdDate(A.date);
    if (!day || !A.staff || !A.jn) return ec.fail('schedule.add needs jn, staff (full name) and date (YYYY-MM-DD)');
    if (!/newtasksched=1/.test(location.search)) {
      if (S.sched) return ec.fail('the new schedule window didn\'t open');
      var r5 = (await search(String(A.jn), 'JobNo')).find(function (x) { return x.jn == String(A.jn); });
      if (!r5 || !r5.href) return ec.fail('JN ' + A.jn + ' isn\'t in AroFlo');
      if (/Completed|Archived|Cancel|Quote/i.test(r5.status)) return ec.fail('JN ' + A.jn + ' is ' + r5.status + ', not booking it');
      var mm = r5.href.match(/wrCoded=([^&]+)/i); if (!mm) return ec.fail('no task code for JN ' + A.jn);
      S.sched = true;
      return ec.go('/ims/Site/Calendar/index.cfm?viewfullcalendar=1&tid=IMS.CAL&wrcoded=' + mm[1] + '&initdate=' + day.getDate() + '/' + (day.getMonth() + 1) + '/' + day.getFullYear() + '&newtasksched=1');
    }
    if (S.fired) return ec.fail('the page reloaded after Done, check the booking by hand');
    var dm = day.getDate() + '/' + (day.getMonth() + 1), dlg = null;
    await ec.waitFor(function () { dlg = [].slice.call(document.querySelectorAll('.ui-dialog')).find(function (x) { return x.offsetParent && /Task Schedules/.test(x.innerText); }); return dlg; }, 15000);
    if (!dlg) return ec.fail('schedule window didn\'t open');
    if (!new RegExp('Ref / JN: [^:]*?/ ' + A.jn + ' ').test(dlg.innerText.replace(/\s+/g, ' '))) return ec.fail('the window isn\'t for JN ' + A.jn);
    var res = function (g) { return +((g.innerText.match(/Resources:\s*(\d+)/) || [0, -1])[1]); };
    var gs = [].slice.call(dlg.querySelectorAll('.imsMultiSchedule__schedule')).filter(function (x) { return x.offsetParent; });
    var empty = gs.filter(function (g) { return res(g) == 0 && !g.querySelector('input.schedStartTime'); });
    if (empty.length != 1) return ec.fail('expected one new empty schedule group, found ' + empty.length);
    var others = gs.filter(function (x) { return x !== empty[0]; });
    var snap = function () { return others.map(function (x) { return [].slice.call(x.querySelectorAll('input')).map(function (i) { return i.type == 'checkbox' ? i.checked : i.value; }).join('|') + x.innerText.replace(/\s+/g, ' '); }).join('#'); }, snap0 = snap();
    var g = empty[0], dates = function () { return ((g.innerText.match(/Dates:\s*([^|\n]*)/) || [0, ''])[1]).trim(); };
    if (dates() != dm) return ec.fail('window date is ' + dates() + ', wanted ' + dm);
    var cbx = [].slice.call(g.querySelectorAll('input[id^=cbxEvent],input[id^=cbxHidden]'));
    if (cbx.some(function (c) { return c.checked; })) return ec.fail('Send Event Messages or Hidden is ticked, stopped');
    await ec.waitFor(function () { return jQuery('.fc').first().fullCalendar('clientEvents').some(function (e) { return new Date(e.start).toDateString() == day.toDateString(); }); }, 6000);
    var before5 = schedEvents(A.jn, A.staff, day).length;
    if (before5) return ec.fail(A.staff + ' is already on JN ' + A.jn + ' on ' + dm);
    g.querySelector('button[title="Add resources to schedule"]').click(); await ec.sleep(400);
    var us = g.querySelector('span[title="Users"]'); if (!us) return ec.fail('no Users option in the window');
    us.click();
    var parts = String(A.staff).split(' '), fn = parts[0], ln = parts.slice(1).join(' '), ud = null, row = null;
    await ec.waitFor(function () { ud = [].slice.call(document.querySelectorAll('.ui-dialog')).find(function (x) { return x.offsetParent && /Search Users/.test(x.innerText); }); row = ud && [].slice.call(ud.querySelectorAll('tr')).find(function (t) { var c = [].slice.call(t.querySelectorAll('td')).map(function (x) { return x.innerText.trim(); }); return c.indexOf(fn) >= 0 && c.indexOf(ln) >= 0; }); return row; }, 9000);
    var closeUd = function () { var c = ud && [].slice.call(ud.querySelectorAll('a,button,span')).find(function (e) { return /^\s*close\s*$/i.test(e.innerText || '') || /titlebar-close/.test(e.className); }); if (c) c.click(); };
    if (!row) { closeUd(); return ec.fail(A.staff + ' isn\'t in the user list, nothing saved'); }
    jQuery(row.closest('table')).jqGrid('setSelection', row.id, true);
    await ec.waitFor(function () { return res(g) == 1 && g.querySelectorAll('input.schedStartTime').length == 1; }, 4000);
    closeUd(); await ec.sleep(400);
    if (res(g) != 1 || g.innerText.indexOf(A.staff) < 0) return ec.fail(A.staff + ' didn\'t go on the booking, nothing saved');
    var tr = g.querySelector('input.schedStartTime').closest('tr'), Sx = tr.querySelector('input.schedStartTime'), Ex = tr.querySelector('input.schedEndTime'), Nx = tr.querySelector('input.schedNote');
    if (A.start) { setv(Sx, A.start); await ec.sleep(300); } if (A.end) { setv(Ex, A.end); await ec.sleep(300); } if (A.note) { setv(Nx, A.note); await ec.sleep(200); }
    document.querySelectorAll('.ui-timepicker-wrapper').forEach(function (x) { x.style.display = 'none'; });
    var got = { staff: A.staff, date: dates(), start: Sx.value, end: Ex.value, note: Nx.value, othersSame: snap() == snap0 };
    var good = got.date == dm && (!A.start || Sx.value == A.start) && (!A.end || Ex.value == A.end) && Nx.value == (A.note || '') && res(g) == 1 && !cbx.some(function (c) { return c.checked; }) && got.othersSame;
    await ec.shot('booking filled');
    if (!good) return ec.fail('checks failed, nothing saved: ' + JSON.stringify(got));
    if (ec.dry) return { ok: true, dry: true, jn: A.jn, filled: got, checks: 'window right, staff on, times and note in, ticks off, other groups untouched, nothing saved' };
    var done5 = [].slice.call(dlg.querySelectorAll('button,a')).find(function (b) { return /^\s*(save\s*)?Done\s*$/i.test(b.innerText || ''); });
    if (!done5) return ec.fail('no Done button, nothing saved');
    S.fired = true; ec.save();
    done5.click();
    await ec.waitFor(function () { return !dlg.offsetParent; }, 8000);
    var $c5 = jQuery('.fc').first(); $c5.fullCalendar('gotoDate', day); $c5.fullCalendar('refetchEvents'); await ec.sleep(3500);
    var hit5 = schedEvents(A.jn, A.staff, day), last5 = hit5[hit5.length - 1];
    var chk = { count: hit5.length, start: last5 ? tfmt(new Date(last5.start)) : '', end: last5 && last5.end ? tfmt(new Date(last5.end)) : '', header: last5 ? (last5.headers || []).map(function (x) { return x.headerText; }).filter(Boolean).join(' / ').slice(0, 80) : '' };
    await ec.shot('after booking');
    var ok5 = hit5.length == before5 + 1 && (!A.start || chk.start == A.start) && (!A.end || chk.end == A.end) && (!A.note || chk.header.indexOf(A.note) >= 0);
    if (!ok5) return ec.fail('Done pressed but the calendar check isn\'t right: ' + JSON.stringify(chk) + '. Check it by hand');
    return { ok: true, jn: A.jn, booked: chk };
  }

  if (what == 'aroflo.schedule.move') {
    var from = ymdDate(A.from), to = ymdDate(A.to);
    if (!from || !to || !A.staff || !A.jn) return ec.fail('schedule.move needs jn, staff, from and to (YYYY-MM-DD)');
    if (location.pathname.indexOf('/Calendar/') < 0) { if (S.cal) return ec.fail('the calendar didn\'t open'); S.cal = true; return ec.go(CAL); }
    if (S.fired) return ec.fail('the page reloaded after Done, check the booking by hand');
    var $c6 = jQuery('#calBox'); if (!$c6.length || !window.fullcalEventClick) return ec.fail('not the calendar page');
    $c6.fullCalendar('gotoDate', new Date(from.getFullYear(), from.getMonth(), from.getDate(), 8)); $c6.fullCalendar('refetchEvents'); await ec.sleep(3500);
    var hit6 = schedEvents(A.jn, A.staff, from);
    if (hit6.length != 1) return ec.fail('found ' + hit6.length + ' bookings for ' + A.staff + ' on JN ' + A.jn + ' on ' + from.getDate() + '/' + (from.getMonth() + 1));
    var e6 = hit6[0]; if (e6.TotalNumInGroup > 1) return ec.fail('that booking is in a group of ' + e6.TotalNumInGroup + ', not moving it');
    var before6 = { start: tfmt(new Date(e6.start)), end: e6.end ? tfmt(new Date(e6.end)) : '', h: (e6.headers || []).map(function (x) { return x.headerText; }).filter(Boolean).join(' / ').slice(0, 80) };
    fullcalEventClick(e6);
    var dlg6 = null; await ec.waitFor(function () { dlg6 = [].slice.call(document.querySelectorAll('.ui-dialog')).find(function (x) { return x.offsetParent && /Task Schedules/.test(x.innerText); }); return dlg6; }, 10000);
    if (!dlg6) return ec.fail('schedule window didn\'t open');
    await ec.sleep(800);
    var close6 = function () { var c = dlg6.querySelector('.ui-dialog-titlebar-close'); if (c) c.click(); };
    if (!new RegExp('Ref / JN: [^:]*?/ ' + A.jn + ' ').test(dlg6.innerText.replace(/\s+/g, ' '))) { close6(); return ec.fail('window isn\'t for JN ' + A.jn); }
    var dates6 = function (x) { return ((x.innerText.match(/Dates:\s*([^|\n]*)/) || [0, ''])[1]).trim(); };
    var gs6 = [].slice.call(dlg6.querySelectorAll('.imsMultiSchedule__schedule')).filter(function (x) { return x.offsetParent; });
    var mine = gs6.filter(function (x) { return dates6(x) == from.getDate() + '/' + (from.getMonth() + 1) && x.innerText.indexOf(A.staff) >= 0; });
    if (mine.length != 1) { close6(); return ec.fail('expected one group for ' + A.staff + ' on that day, found ' + mine.length); }
    var g6 = mine[0], oth6 = gs6.filter(function (x) { return x !== g6; });
    var snap6 = function () { return oth6.map(function (x) { return [].slice.call(x.querySelectorAll('input')).map(function (i) { return i.type == 'checkbox' ? i.checked : i.value; }).join('|') + dates6(x); }).join('#'); }, snap60 = snap6();
    var pick = g6.querySelector('[title="Show/Hide Calendar"]'); if (!pick) { close6(); return ec.fail('no date picker'); }
    if (!g6.querySelector('table.ui-datepicker-calendar')) pick.click(); await ec.sleep(800);
    var MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var want6 = MN[to.getMonth()] + ' ' + to.getFullYear(), mIdx = function (x) { var p = x.split(' '); return +p[1] * 12 + MN.indexOf(p[0]); };
    var titles = function () { return [].slice.call(g6.querySelectorAll('.ui-datepicker-title')).map(function (x) { return x.textContent.replace(/\s+/g, ' ').trim(); }); };
    for (var i6 = 0; i6 < 14 && titles().indexOf(want6) < 0; i6++) { var t6 = titles(); if (!t6.length) break; var nav = g6.querySelector(mIdx(want6) > mIdx(t6[0]) ? '.ui-datepicker-next' : '.ui-datepicker-prev'); if (!nav) break; jQuery(nav).trigger('click'); await ec.sleep(400); }
    var k6 = titles().indexOf(want6); if (k6 < 0) { close6(); return ec.fail('the date picker wouldn\'t show ' + want6); }
    var cell = [].slice.call(g6.querySelectorAll('table.ui-datepicker-calendar')[k6].querySelectorAll('td')).find(function (x) { return x.textContent.trim() == String(to.getDate()) && x.querySelector('.dpday'); });
    if (!cell) { close6(); return ec.fail('no date cell for ' + to.getDate() + '/' + (to.getMonth() + 1)); }
    // several staff on one group (7/12): a same-day time change goes on that person's row only; a day move would move them all, so it stops
    var sameDay6 = from.toDateString() == to.toDateString();
    var rowsAll6 = [].slice.call(g6.querySelectorAll('input.schedStartTime')).map(function (x) { return x.closest('tr'); });
    var mineRows6 = rowsAll6.filter(function (r) { return r.innerText.indexOf(A.staff) >= 0; });
    if (rowsAll6.length > 1 && !sameDay6) { close6(); return ec.fail(rowsAll6.length + ' staff on that booking, moving the day would move them all, nothing saved'); }
    if (mineRows6.length != 1) { close6(); return ec.fail('expected one row for ' + A.staff + ' on the booking, found ' + mineRows6.length + ', nothing saved'); }
    var otherRows6 = rowsAll6.filter(function (r) { return r !== mineRows6[0]; });
    var snapR6 = function () { return otherRows6.map(function (r) { return [].slice.call(r.querySelectorAll('input')).map(function (i) { return i.type == 'checkbox' ? i.checked : i.value; }).join('|'); }).join('#'); }, snapR60 = snapR6();
    // the date cells only take a real tap (jQuery UI selectable); same day and already showing it: no tap
    if (!(sameDay6 && dates6(g6) == to.getDate() + '/' + (to.getMonth() + 1)))
      await ec.press(cell, { expect: function () { return dates6(g6) == to.getDate() + '/' + (to.getMonth() + 1); }, what: 'Dates to show ' + to.getDate() + '/' + (to.getMonth() + 1) + ' only' });
    var rows6 = [mineRows6[0].querySelector('input.schedStartTime')];
    if (g6.innerText.indexOf(A.staff) < 0) { close6(); return ec.fail(A.staff + ' isn\'t on the group, nothing saved'); }
    if ([].slice.call(g6.querySelectorAll('input[type=checkbox]')).some(function (c) { return c.checked; })) { close6(); return ec.fail('a tick box is ticked (Hidden, Send Event Messages or Single), nothing saved'); }
    var tr6 = rows6[0].closest('tr'), S6 = tr6.querySelector('input.schedStartTime'), E6 = tr6.querySelector('input.schedEndTime'), N6 = tr6.querySelector('input.schedNote');
    if (A.start) { setv(S6, A.start); await ec.sleep(300); } if (A.end) { setv(E6, A.end); await ec.sleep(300); } if (A.note != null) { setv(N6, A.note); await ec.sleep(200); }
    document.querySelectorAll('.ui-timepicker-wrapper').forEach(function (x) { x.style.display = 'none'; });
    var got6 = { date: dates6(g6), start: S6.value, end: E6.value, note: N6.value, othersSame: snap6() == snap60 && snapR6() == snapR60, otherStaff: otherRows6.length, before: before6 };
    await ec.shot('move filled');
    var good6 = (!A.start || S6.value == A.start) && (!A.end || E6.value == A.end) && (A.note == null || N6.value == A.note) && got6.othersSame;
    if (!good6) { close6(); return ec.fail('checks failed, nothing saved (window closed): ' + JSON.stringify(got6)); }
    if (ec.dry) { close6(); return { ok: true, dry: true, jn: A.jn, filled: got6, checks: 'found the one booking, date picked, times and note in, ticks off, other groups untouched, window closed, nothing saved' }; }
    var done6 = [].slice.call(dlg6.querySelectorAll('button,a')).find(function (b) { return /^\s*(save\s*)?Done\s*$/i.test(b.innerText || ''); });
    if (!done6) { close6(); return ec.fail('no Done button, nothing saved'); }
    S.fired = true; ec.save();
    done6.click();
    await ec.waitFor(function () { return !dlg6.offsetParent; }, 8000);
    $c6.fullCalendar('gotoDate', from); $c6.fullCalendar('refetchEvents'); await ec.sleep(3500);
    var left6 = schedEvents(A.jn, A.staff, from).length;
    $c6.fullCalendar('gotoDate', to); $c6.fullCalendar('refetchEvents'); await ec.sleep(3500);
    var hitTo = schedEvents(A.jn, A.staff, to), eT = hitTo[0];
    var chk6 = { onNewDay: hitTo.length, leftOnOldDay: left6, start: eT ? tfmt(new Date(eT.start)) : '', end: eT && eT.end ? tfmt(new Date(eT.end)) : '' };
    await ec.shot('after move');
    var ok6 = hitTo.length == 1 && (from.toDateString() == to.toDateString() || left6 == 0) && (!A.start || chk6.start == A.start) && (!A.end || chk6.end == A.end);
    if (!ok6) return ec.fail('Done pressed but the calendar check isn\'t right: ' + JSON.stringify(chk6) + '. Check it by hand');
    return { ok: true, jn: A.jn, moved: chk6 };
  }

  // ---- quote option group (7/12, the Hub's afx-quoteOptionGroup, proven in Chrome on a quote that day).
  // aroflo.quote.optiongroup {jn, name, options: [{name, lines: [[item, partNo, qty, costEx], ...]}], removeOld: [names],
  // single: true}. AroFlo has no drag into a group, so the lines are built inside it: the quote level Add Option Group
  // (button.addog), its name box, its dots menu > "Only one item can be selected" (group_type 2), the group's own Add
  // Line Item for each option, the option's expandFolder to make it a folder, then the folder's own Add Line Item for
  // each line. Old top lines go through AroFlo's own .removeLineItem. Every line is read back before anything is saved.
  // While it builds, the page can't send anything (a post would mean the build saves something by itself, so it stops).
  // Save Quote only on a real run with every check passed, then the saved quote is read back.
  var unloadOff = function () {
    try { window.onbeforeunload = null; if (window.jQuery) jQuery(window).off('beforeunload'); } catch (e) {}
    if (!window.__ecNoUnload) { window.__ecNoUnload = 1; window.addEventListener('beforeunload', function (e) { e.stopImmediatePropagation(); }, true); }
  };
  // Holds every send from the page (anything but GET and HEAD, and form submits) while it's on. Notes what tried.
  var holdSends = function () {
    if (window.__ecHold) { window.__ecHold.on = true; return window.__ecHold; }
    var h = window.__ecHold = { on: true, hits: [] }, cut = function (u) { return String(u || '').replace(/[?#].*$/, '').slice(0, 120); };
    var X = XMLHttpRequest.prototype, oOpen = X.open, oSend = X.send;
    X.open = function (m, u) { this.__ecM = String(m || 'GET').toUpperCase(); this.__ecU = u; return oOpen.apply(this, arguments); };
    X.send = function () { if (h.on && !/^(GET|HEAD)$/.test(this.__ecM || 'GET')) { h.hits.push(this.__ecM + ' ' + cut(this.__ecU)); return; } return oSend.apply(this, arguments); };
    var oFetch = window.fetch;
    window.fetch = function (u, o) {
      var m = String((o && o.method) || (u && u.method) || 'GET').toUpperCase();
      if (h.on && !/^(GET|HEAD)$/.test(m)) { h.hits.push(m + ' ' + cut(u && u.url || u)); return Promise.reject(new Error('held by the TV job')); }
      return oFetch.apply(this, arguments);
    };
    if (navigator.sendBeacon) { var oB = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = function (u) { if (h.on) { h.hits.push('BEACON ' + cut(u)); return false; } return oB.apply(null, arguments); }; }
    var oSub = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function () { if (h.on) { h.hits.push('FORM ' + cut(this.getAttribute('action'))); return; } return oSub.apply(this, arguments); };
    document.addEventListener('submit', function (e) { if (h.on) { h.hits.push('FORM ' + cut(e.target && e.target.getAttribute('action'))); e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    return h;
  };
  var cfApi = async function (p) {
    var r = await fetch('/cf-api' + p, { credentials: 'include', headers: { accept: 'application/json' } }), t = await r.text();
    try { return JSON.parse(t); } catch (e) { throw new Error('AroFlo\'s API said ' + r.status + ' for ' + p.split('?')[0]); }
  };
  // JN -> the quote (id, status, name, office link). Quote ids kept in this site's localStorage, checked each time.
  var quoteFor = async function (jn) {
    var KEY = 'ecTvQuoteIds', ix = {};
    try { ix = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) {}
    var one = async function (id) { var q = await cfApi('/quotes/' + id); return q && String(q.jobNumber) == jn && q._links && q._links.office ? q : null; };
    var q = null;
    if (ix[jn]) { try { q = await one(ix[jn]); } catch (e) {} }
    if (!q) {
      var take = function (j) { ((j && j.items) || []).forEach(function (x) { if (x.jobNumber) ix[String(x.jobNumber)] = x.id; }); };
      var p1 = await cfApi('/quotes?limit=100&page=1'), pages = Math.min((p1.page && p1.page.count) || 1, 30);
      take(p1);
      for (var p = 2; p <= pages && !ix[jn]; p += 6) {
        var got = await Promise.all([0, 1, 2, 3, 4, 5].map(function (k) { return p + k <= pages ? cfApi('/quotes?limit=100&page=' + (p + k)).catch(function () { return {}; }) : {}; }));
        got.forEach(take);
      }
      try { localStorage.setItem(KEY, JSON.stringify(ix)); } catch (e) {}
      if (!ix[jn]) throw new Error('no quote with JN ' + jn + ' in AroFlo');
      q = await one(ix[jn]);
      if (!q) throw new Error('AroFlo\'s API didn\'t give the quote page for JN ' + jn);
    }
    return { id: q.id, status: String(q.status || ''), name: flat(q.name), url: String(q._links.office).replace(/&amp;/g, '&') };
  };
  var qteCode = function (u) { var m = /qteCoded=([^&#]+)/i.exec(String(u || '')); if (!m) return ''; try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } };

  if (what == 'aroflo.quote.optiongroup') {
    var qjn = String(A.jn || '').replace(/\D/g, '');
    if (!/^\d{4,5}$/.test(qjn)) return ec.fail('quote.optiongroup needs the quote\'s jn (4 or 5 digits)');
    var gName = flat(A.name);
    if (!gName) return ec.fail('quote.optiongroup needs name (the option group\'s heading)');
    var num = function (v) { var n = Number(String(v == null ? '' : v).replace(/[$,\s]/g, '')); return isFinite(n) && String(v == null ? '' : v).trim() !== '' ? n : null; };
    var opts = [].concat(A.options || []).map(function (o) {
      return { name: flat(o && o.name), lines: [].concat((o && o.lines) || []).map(function (l) {
        var a = Array.isArray(l) ? l : [l && l.item, l && l.partNo, l && l.qty, l && (l.costEx != null ? l.costEx : l.cost)];
        return { item: flat(a[0]), partNo: flat(a[1]), qty: num(a[2]), cost: num(a[3]) };
      }) };
    });
    if (!opts.length) return ec.fail('quote.optiongroup needs options: [{name, lines: [[item, partNo, qty, costEx], ...]}]');
    var badIn = [];
    opts.forEach(function (o, i) {
      if (!o.name) badIn.push('option ' + (i + 1) + ' has no name');
      if (!o.lines.length) badIn.push((o.name || 'option ' + (i + 1)) + ' has no lines');
      o.lines.forEach(function (l, k) { if (!l.item || l.qty == null || l.qty <= 0 || l.cost == null || l.cost < 0) badIn.push((o.name || 'option ' + (i + 1)) + ' line ' + (k + 1) + ' needs item, qty over 0 and costEx'); });
    });
    if (opts.length > 12 || opts.some(function (o) { return o.lines.length > 40; })) badIn.push('12 options and 40 lines an option tops');
    if (badIn.length) return ec.fail('nothing changed: ' + badIn.slice(0, 6).join('; '));
    var removeOld = [].concat(A.removeOld || []).map(flat).filter(Boolean);
    var lc = function (x) { return flat(x).toLowerCase(); };

    // the quote page's parts
    var qTop = function () { return document.getElementById('topLevel'); };
    var qf = function (li, n) { return li.querySelector(':scope > table [name=' + n + ']'); };
    var qv = function (li, n) { var e = qf(li, n); return e ? String(e.value || '') : ''; };
    var kidsOf = function (li) { return [].slice.call(li.querySelectorAll(':scope > ul > li.qteLnItem')); };
    var topLines = function () { return [].slice.call(qTop().children).filter(function (li) { return li.matches('li.qteLnItem'); }); };
    var groupName = function (og) { var t = og.querySelector('.optionGroup textarea') || og.querySelector('textarea'); return t ? flat(t.value) : ''; };
    var groupsNamed = function () { return [].slice.call(qTop().querySelectorAll(':scope > li.optGrp')).filter(function (og) { return lc(groupName(og)) == lc(gName); }); };
    var shownEl = function (e) { return !!(e && e.offsetParent); };
    var lineOk = function (li, l) { return flat(qv(li, 'item')) == l.item && flat(qv(li, 'partNo')) == l.partNo && num(qv(li, 'qty')) === l.qty && Math.abs(num(qv(li, 'costex')) - l.cost) < 0.00005; };
    // reads a group off the page: is it pick one, and does each option and line match what was asked
    var readGroup = function (og) {
      var ul = og.querySelector('ul.optionGroupItems'), items = ul ? [].slice.call(ul.querySelectorAll(':scope > li.qteLnItem')) : [];
      var r = { single: (og.querySelector('[name=group_type]') || {}).value == '2', options: [], bad: [] };
      if (items.length != opts.length) r.bad.push(items.length + ' options in the group, wanted ' + opts.length);
      opts.forEach(function (o) {
        var li = items.filter(function (x) { return flat(qv(x, 'item')) == o.name; });
        if (li.length != 1) { r.bad.push(o.name + ': found ' + li.length); return; }
        var k = kidsOf(li[0]), wrong = o.lines.filter(function (l, i) { return !k[i] || !lineOk(k[i], l); }).map(function (l) { return l.item; });
        if (k.length != o.lines.length) wrong.push(k.length + ' lines, wanted ' + o.lines.length);
        var cost = o.lines.reduce(function (s, l) { return s + l.qty * l.cost; }, 0);
        r.options.push({ name: o.name, lines: k.length, costEx: Math.round(cost * 100) / 100, bad: wrong.length ? wrong : undefined });
        if (wrong.length) r.bad.push(o.name + ': ' + wrong.slice(0, 4).join(', '));
      });
      if (A.single !== false && !r.single) r.bad.push('the group isn\'t pick one');
      return r;
    };

    var onQuote = function () { return !!qTop() && (/- Quote - AroFlo/i.test(document.title) || /\/Quotes\//i.test(location.pathname)) && !!(S.qurl && qteCode(location.href) && qteCode(location.href) == qteCode(S.qurl)); };
    if (!S.qurl) {
      var qq = await quoteFor(qjn);
      if (/approved|accepted|rejected|archived/i.test(qq.status)) return ec.fail('the quote for JN ' + qjn + ' is ' + qq.status + ', not changing its lines');
      S.qurl = qq.url; S.qname = qq.name; S.qstatus = qq.status; ec.save();
      if (!qteCode(S.qurl)) return ec.fail('AroFlo\'s quote link for JN ' + qjn + ' has no quote code, can\'t check the page is the right one');
    }
    if (!onQuote()) {
      if (S.fired && !S.rechecked) { S.rechecked = true; ec.save(); unloadOff(); return ec.go(S.qurl); }
      if (S.qopened && !S.fired) return ec.fail('opened the quote for JN ' + qjn + ' but landed on "' + document.title.slice(0, 60) + '"');
      if (S.fired) return ec.fail('pressed Save Quote but couldn\'t get back to the quote to check it. Check JN ' + qjn + ' by hand');
      S.qopened = true; ec.save(); return ec.go(S.qurl);
    }
    await ec.waitFor(function () { return window.jQuery && window.q && qTop(); }, 15000, 300);
    await ec.sleep(1500); // a beat for the quote's own scripts to wire the lines up

    if (S.fired) { // back after Save Quote: read the saved quote off the page
      var gs = groupsNamed();
      if (gs.length != 1) return ec.fail('after Save Quote there ' + (gs.length == 1 ? 'is' : 'are') + ' ' + gs.length + ' option groups called "' + gName + '", check JN ' + qjn + ' by hand');
      var rb = readGroup(gs[0]);
      var tops2 = topLines().map(function (li) { return lc(qv(li, 'item')); });
      var stillOld = removeOld.filter(function (n) { return tops2.indexOf(lc(n)) >= 0; });
      var lost = (S.keepTops || []).filter(function (n) { return tops2.indexOf(n) < 0; });
      if (stillOld.length) rb.bad.push('old lines still there: ' + stillOld.join(', '));
      if (lost.length) rb.bad.push('other top lines gone: ' + lost.join(', '));
      await ec.shot('quote after save');
      if (rb.bad.length) return ec.fail('saved, but the read back isn\'t right: ' + rb.bad.slice(0, 6).join('; ') + '. Check JN ' + qjn + ' by hand', { readBack: rb });
      return { ok: true, jn: qjn, saved: true, group: gName, single: rb.single, options: rb.options, removed: removeOld, checks: 'read back after Save Quote: every option and line right, old lines gone, other top lines still there' };
    }

    // status: the status list's shown text (7/12: an Approved quote's quoteStatus is a number)
    var ss = document.getElementById('selectedQuoteStatus');
    var qst = ss && ss.selectedIndex >= 0 ? flat(ss.options[ss.selectedIndex].text) : String(window.q.quoteStatus || '');
    var save = document.getElementById('savequote');
    if (/approved|accepted|rejected/i.test(qst) || window.q.addeditdisabled == '1' || (!save && document.getElementById('saveQuoteStatus')))
      return ec.fail('this quote is ' + (qst || 'locked') + ', not changing its lines');
    if (!save) return ec.fail('no Save Quote on the quote page, nothing changed');

    // already there? (a second go after a save that went through)
    var have = groupsNamed();
    if (have.length) {
      var rh = readGroup(have[0]);
      if (have.length == 1 && !rh.bad.length) return { ok: true, jn: qjn, already: true, group: gName, options: rh.options };
      return ec.fail('there\'s already an option group called "' + gName + '" on the quote that doesn\'t match, nothing changed', { found: rh });
    }
    var old = removeOld.map(function (n) { var m = topLines().filter(function (li) { return lc(qv(li, 'item')) == lc(n); }); return { n: n, li: m.length == 1 ? m[0] : null, count: m.length }; });
    var missOld = old.filter(function (x) { return !x.li; });
    if (missOld.length) return ec.fail('nothing changed: old lines to take out not found once on the quote: ' + missOld.map(function (x) { return x.n + ' (' + x.count + ')'; }).join(', '));
    var keepTops = topLines().map(function (li) { return lc(qv(li, 'item')); }).filter(function (n) { return n && removeOld.map(lc).indexOf(n) < 0; });

    var foot = [].slice.call(qTop().children).filter(function (li) { return li.matches('li.footerLine'); })[0];
    var addog = foot && [].slice.call(foot.querySelectorAll('button.addog')).filter(shownEl)[0];
    if (!addog) return ec.fail('no quote level Add Option Group button, nothing changed');

    var hold = holdSends(); hold.hits = [];
    unloadOff();
    var setq = async function (el, v) {
      if (!el) throw new Error('a line box is missing on the quote');
      el.focus(); el.value = String(v);
      ['input', 'keyup', 'change'].forEach(function (t) { el.dispatchEvent(new Event(t, { bubbles: true })); });
      jQuery(el).trigger('change'); el.blur(); jQuery(el).trigger('blur');
      await ec.sleep(120);
    };
    var out = { group: gName, options: [], removed: [] }, stop = '';
    try {
      var n0 = qTop().querySelectorAll(':scope > li.optGrp').length, og = null;
      ec.log('Add Option Group'); jQuery(addog).trigger('click');
      await ec.waitFor(function () { var a = qTop().querySelectorAll(':scope > li.optGrp'); og = a.length > n0 ? a[a.length - 1] : null; return og; }, 6000, 200);
      if (!og) throw new Error('the option group didn\'t appear');
      await setq(og.querySelector('.optionGroup textarea') || og.querySelector('textarea'), gName);
      if (A.single !== false) {
        var dots = [].slice.call(og.querySelectorAll('span[id^=lineOptionMenu_]')).filter(function (x) { return !x.closest('li.qteLnItem'); })[0];
        if (!dots) throw new Error('no menu on the option group to make it pick one');
        jQuery(dots).trigger('click'); await ec.sleep(500);
        var it = [].slice.call(document.querySelectorAll('.cogSetOGType')).filter(shownEl).filter(function (e) { return /only one item can be selected/i.test(e.textContent); })[0];
        if (!it) throw new Error('no "Only one item can be selected" in the group\'s menu');
        jQuery(it).trigger('click'); await ec.sleep(400);
        document.body.click();
        out.single = (og.querySelector('[name=group_type]') || {}).value == '2';
        if (!out.single) throw new Error('the group type didn\'t go to pick one (group_type isn\'t 2)');
      }
      var gul = og.querySelector('ul.optionGroupItems');
      var ogAdd = [].slice.call(og.querySelectorAll('button.addline')).filter(function (b) { return !b.closest('li.qteLnItem') && /Add Line Item/i.test(b.textContent); })[0];
      if (!gul || !ogAdd) throw new Error('no Add Line Item on the option group');
      for (var oi = 0; oi < opts.length; oi++) {
        var op = opts[oi], c0 = gul.querySelectorAll(':scope > li.qteLnItem').length;
        ogAdd.click();
        await ec.waitFor(function () { return gul.querySelectorAll(':scope > li.qteLnItem').length > c0; }, 5000, 200);
        var oli = [].slice.call(gul.querySelectorAll(':scope > li.qteLnItem')).pop();
        if (!oli || gul.querySelectorAll(':scope > li.qteLnItem').length <= c0) throw new Error(op.name + ': the option line didn\'t appear');
        await setq(qf(oli, 'item'), op.name); await setq(qf(oli, 'qty'), 1);
        var ex = oli.querySelector(':scope > table span.expandFolder');
        if (ex && !oli.querySelector(':scope > ul')) { jQuery(ex).trigger('click'); await ec.sleep(600); }
        var addIn = function () { return [].slice.call(oli.querySelectorAll('button.addline')).filter(function (b) { return /Add Line Item/i.test(b.textContent) && b.closest('li.qteLnItem') === oli; })[0]; };
        for (var t = 0; t < op.lines.length + 3 && kidsOf(oli).length < op.lines.length; t++) { var b = addIn(); if (!b) break; b.click(); await ec.sleep(450); }
        var k = kidsOf(oli);
        if (k.length != op.lines.length) throw new Error(op.name + ': ' + k.length + ' lines in its folder, wanted ' + op.lines.length);
        for (var li2 = 0; li2 < k.length; li2++) {
          var L = op.lines[li2];
          await setq(qf(k[li2], 'item'), L.item); if (L.partNo) await setq(qf(k[li2], 'partNo'), L.partNo);
          await setq(qf(k[li2], 'qty'), L.qty); await setq(qf(k[li2], 'costex'), L.cost);
        }
        await ec.sleep(300);
      }
      var rd = readGroup(og);
      out.single = rd.single; out.options = rd.options;
      if (rd.bad.length) throw new Error('lines didn\'t read back: ' + rd.bad.slice(0, 6).join('; '));
      for (var r = 0; r < old.length; r++) {
        var rm = old[r].li.querySelector(':scope > table .removeLineItem');
        if (!rm) throw new Error('no remove on the old line ' + old[r].n);
        jQuery(rm).trigger('click'); await ec.sleep(500);
        var gone = !document.body.contains(old[r].li) || !topLines().some(function (x) { return x === old[r].li; });
        out.removed.push(old[r].n + ': ' + (gone ? 'out' : 'STILL THERE'));
        if (!gone) throw new Error('the old line ' + old[r].n + ' didn\'t come out');
      }
      var lostNow = keepTops.filter(function (n) { return topLines().map(function (li) { return lc(qv(li, 'item')); }).indexOf(n) < 0; });
      if (lostNow.length) throw new Error('other top lines went missing: ' + lostNow.join(', '));
      if (hold.hits.length) throw new Error('the page tried to send while building (' + hold.hits.slice(0, 3).join(', ') + '), held');
    } catch (e) { stop = e.message || String(e); }
    await ec.shot('option group built');
    if (stop) return ec.fail('nothing saved: ' + stop + '. The page is thrown away when the job ends', { built: out, held: hold.hits.length ? hold.hits : undefined });
    if (ec.dry) return { ok: true, dry: true, jn: qjn, quote: S.qname, status: qst, group: gName, single: out.single, options: out.options, removed: out.removed,
      checks: 'built on the page, every line read back, old lines out, other top lines still there, the page sent nothing, nothing saved (thrown away when the job ends)' };
    // every check passed: Save Quote, then read it back on the page it comes back to
    S.fired = true; S.keepTops = keepTops; ec.save();
    hold.on = false;
    ec.log('saving the quote with Save Quote'); await ec.shot('before Save Quote');
    ec.leaving = true;
    save.click();
    await ec.sleep(30000);
    if (ec.finished) return;
    // still here: the save didn't move the page, so open the quote again and read it there
    S.rechecked = true; ec.save(); unloadOff();
    return ec.go(S.qurl);
  }

  // ---- copy documents and photos between tasks (7/12, the Hub's afx-docCopy). aroflo.doc.copy {from, to, n: [1, 3] |
  // name: 'part' or ['a', 'b'] | photos: true | docs: true | all: true}. Plans on the first page (both tasks open, the
  // files, sizes, what's on the target already by name), then on the target task: Documents tab, Upload New Document, the
  // originals in one at a time, Done, and the target's list has to grow by the files sent. Dry: the plan, plus a check
  // the target's Upload New Document is there (not pressed). 8 files a job, 16 MB each.
  if (what == 'aroflo.doc.copy') {
    var dFrom = String(A.from || '').replace(/\D/g, ''), dTo = String(A.to || '').replace(/\D/g, '');
    if (!/^\d{4,5}$/.test(dFrom) || !/^\d{4,5}$/.test(dTo)) return ec.fail('doc.copy needs from and to (the two JNs)');
    if (dFrom == dTo) return ec.fail('from and to are the same task');
    var baseOf = function (n) { return flat(n).toLowerCase().replace(/\.[a-z0-9]{2,5}$/, ''); };
    var docsTab = function () { return document.getElementById('documents_tab') || [].slice.call(document.querySelectorAll('a')).filter(function (a) { return /Documents (&|and) Photos/i.test(a.textContent || ''); })[0]; };
    var upBtn = function () { var b = document.getElementById('btnUploadNew'); return b && ec.visible(b) ? b : null; };

    if (!S.plan) {
      var rf = (await search(dFrom, 'JobNo')).filter(function (x) { return x.jn == dFrom; })[0];
      var rt = (await search(dTo, 'JobNo')).filter(function (x) { return x.jn == dTo; })[0];
      var cf = rf && /wrCoded=([^&]+)/i.exec(rf.href || ''), ct = rt && /wrCoded=([^&]+)/i.exec(rt.href || '');
      if (!cf) return ec.fail('JN ' + dFrom + ' isn\'t in AroFlo');
      if (!ct) return ec.fail('JN ' + dTo + ' isn\'t in AroFlo');
      if (/Archived|Cancel/i.test(rt.status)) return ec.fail('JN ' + dTo + ' is ' + rt.status + ', files go on an open task');
      var src = await taskFiles(cf[1]), dst = await taskFiles(ct[1]), pick;
      if (A.all) pick = src;
      else if (A.photos) pick = src.filter(function (x) { return x.photo; });
      else if (A.docs) pick = src.filter(function (x) { return !x.photo; });
      else if (A.n) { var ns2 = [].concat(A.n).map(Number); pick = src.filter(function (x) { return ns2.indexOf(x.n) >= 0; }); if (pick.length != ns2.length) return ec.fail('not every n is on JN ' + dFrom + ' (it has ' + src.length + ' files, aroflo.files lists them)'); }
      else if (A.name) { var parts = [].concat(A.name).map(function (x) { return flat(x).toLowerCase(); }).filter(Boolean); pick = src.filter(function (x) { return parts.some(function (p) { return x.name.toLowerCase().indexOf(p) >= 0; }); }); }
      else return ec.fail('say which files: n (numbers from aroflo.files), name, photos: true, docs: true or all: true');
      if (!pick.length) return ec.fail('no files on JN ' + dFrom + ' matched');
      if (pick.length > 8) return ec.fail(pick.length + ' files matched, 8 a job tops: send them in lots with n (aroflo.files gives the numbers)');
      var onTo = dst.map(function (x) { return baseOf(x.name); });
      var plan = pick.map(function (x) { return { n: x.n, name: x.name, kb: x.kb, photo: x.photo || undefined, already: onTo.indexOf(baseOf(x.name)) >= 0 || undefined, path: x.path }; });
      var send = plan.filter(function (x) { return !x.already; }), big = send.filter(function (x) { return x.kb > 16384; });
      if (big.length) return ec.fail('over 16 MB, too big to copy: ' + big.map(function (x) { return x.name; }).join(', '));
      var summary = { from: dFrom, to: dTo, toStatus: rt.status, targetHas: dst.length,
        files: plan.map(function (x) { return x.n + ' ' + (x.photo ? 'photo' : 'doc') + ' ' + x.name + ' (' + x.kb + ' KB)' + (x.already ? ' already on JN ' + dTo : ''); }),
        send: send.length, skip: plan.length - send.length };
      if (!send.length) return Object.assign({ ok: true, already: true, note: 'every file is on JN ' + dTo + ' already (same name), nothing to copy' }, summary);
      S.plan = { send: send, summary: summary, toCode: ct[1], before: dst.length }; ec.save();
      return ec.go(rt.href);
    }

    // on the target task page
    if (!new RegExp('\\bJN ' + dTo + '\\b').test(document.title)) return ec.fail('went to JN ' + dTo + ' but landed on "' + document.title.slice(0, 60) + '"' + (S.sent ? '. Files may have gone up: check JN ' + dTo + ' by hand' : ''));
    var P2 = S.plan;
    var countNow = async function () { return (await taskFiles(P2.toCode)).length; };
    if (S.sent) { // the page moved after the upload started: never upload again, just check
      var nowN = await countNow();
      return ec.fail('the page moved during the upload. JN ' + dTo + ' had ' + P2.before + ' files, has ' + nowN + ' now (' + P2.send.length + ' sent). Check it by hand');
    }
    var tab = await ec.waitFor(docsTab, 15000, 300);
    if (!tab) return ec.fail('no Documents & Photos tab on JN ' + dTo);
    for (var ti = 0; ti < 3 && !upBtn(); ti++) { jQuery(tab).trigger('click'); await ec.waitFor(upBtn, 4000, 250); }
    if (!upBtn()) return ec.fail('the Documents tab on JN ' + dTo + ' didn\'t show Upload New Document');
    await ec.sleep(800);
    // look again right before sending: a file that turned up since the plan is skipped
    var live = (await taskFiles(P2.toCode)).map(function (x) { return baseOf(x.name); });
    var send2 = P2.send.filter(function (x) { return live.indexOf(baseOf(x.name)) < 0; });
    if (ec.dry) return Object.assign({ ok: true, dry: true, checks: 'both tasks found, files listed, the target\'s Documents tab shows Upload New Document (not pressed), nothing uploaded' }, P2.summary, { send: send2.length });
    if (!send2.length) return Object.assign({ ok: true, already: true, note: 'they turned up on JN ' + dTo + ' since the plan, nothing copied' }, P2.summary);
    var before2 = live.length;

    // the files themselves, before anything opens: AroFlo's originals (phone photos can be PNG under a .jpg name)
    var kind = function (u8) {
      if (u8[0] == 0x89 && u8[1] == 0x50 && u8[2] == 0x4e && u8[3] == 0x47) return ['image/png', 'png'];
      if (u8[0] == 0xff && u8[1] == 0xd8 && u8[2] == 0xff) return ['image/jpeg', 'jpg'];
      if (u8[0] == 0x25 && u8[1] == 0x50 && u8[2] == 0x44 && u8[3] == 0x46) return ['application/pdf', 'pdf'];
      return null;
    };
    var files = [];
    for (var fi = 0; fi < send2.length; fi++) {
      var x = send2[fi], blob = null;
      try { var rr2 = await fetch(x.path, { credentials: 'include' }); if (rr2.ok) blob = await rr2.blob(); } catch (e) {}
      if (!blob || /text\/html/i.test(blob.type)) { try { blob = await ec.grab(x.path, x.name); } catch (e) { return ec.fail('couldn\'t get ' + x.name + ' off JN ' + dFrom + ': ' + e.message + '. Nothing uploaded'); } }
      if (blob.size > 16 * 1024 * 1024) return ec.fail(x.name + ' is over 16 MB, nothing uploaded');
      var u8 = new Uint8Array(await blob.slice(0, 8).arrayBuffer()), kd = kind(u8), nm = x.name;
      if (kd && kd[0].indexOf('image/') == 0 && !new RegExp('\\.' + (kd[1] == 'jpg' ? 'jpe?g' : kd[1]) + '$', 'i').test(nm)) nm = nm.replace(/\.[a-z0-9]{2,5}$/i, '') + '.' + kd[1];
      files.push(new File([blob], nm, { type: kd ? kd[0] : (blob.type || 'application/octet-stream') }));
    }

    jQuery(upBtn()).trigger('click');
    var inpBox = await ec.waitFor(function () { return document.getElementById('s3FileUpload'); }, 8000, 250);
    if (!inpBox) return ec.fail('Upload New Document didn\'t open its upload box, nothing uploaded');
    var dlg = function () { return [].slice.call(document.querySelectorAll('.ui-dialog')).filter(function (d) { return ec.visible(d) && /Upload New Document/i.test(d.innerText); })[0]; };
    if (!await ec.waitFor(dlg, 5000, 250)) return ec.fail('no Upload New Document box showing, nothing uploaded');
    var size = document.querySelector('select[name=uploadImageSize]'), sizeWas = size && size.selectedIndex >= 0 ? flat(size.options[size.selectedIndex].text) : '';
    if (size) {
      var want = A.size ? new RegExp(String(A.size).replace(/[^\w ]/g, ''), 'i') : /original/i;
      var so = [].slice.call(size.options).filter(function (o) { return want.test(o.text); })[0];
      if (so && size.value != so.value) { ec.fill(size, so.value); }
    }
    var sizeNow = size && size.selectedIndex >= 0 ? flat(size.options[size.selectedIndex].text) : '';
    S.sent = true; ec.save();
    var each = [], busy = function () { var d = dlg(); return !!d && /UPLOADING|PROCESSING/i.test(d.innerText); };
    var completes = function () { var d = dlg(); return d ? (d.innerText.match(/COMPLETE/gi) || []).length : 0; };
    for (var ui = 0; ui < files.length; ui++) {
      var inp = document.getElementById('s3FileUpload');
      if (!inp) { each.push(files[ui].name + ': the upload box went away'); break; }
      var c0 = completes(), dt = new DataTransfer();
      dt.items.add(files[ui]); inp.files = dt.files;
      inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
      ec.log('upload ' + files[ui].name + ' (' + Math.round(files[ui].size / 1024) + ' KB)');
      await ec.sleep(1500);
      var base = baseOf(files[ui].name), sawBusy = busy(), seen = await ec.waitFor(function () { if (busy()) sawBusy = true; var d = dlg(); return d && d.innerText.toLowerCase().indexOf(base) >= 0; }, 10000, 300);
      // finished: one more COMPLETE than before, or it was busy and has stopped on COMPLETE (a box that shows one status)
      var t1 = Date.now(), fin = await ec.waitFor(function () {
        if (busy()) { sawBusy = true; return false; }
        return completes() > c0 || ((sawBusy || (seen && Date.now() - t1 > 8000)) && completes() > 0);
      }, 120000, 500);
      each.push(files[ui].name + ': ' + (fin ? 'complete' : 'NOT finished') + (seen ? '' : ' (name not seen in the box)'));
      if (!fin) break;
    }
    await ec.shot('upload box');
    for (var di = 0; di < 3 && dlg(); di++) {
      var done = [].slice.call(dlg().querySelectorAll('button')).filter(function (b) { return /^\s*Done\s*$/i.test(b.innerText || ''); })[0];
      if (done) jQuery(done).trigger('click');
      await ec.waitFor(function () { return !dlg(); }, 4000, 250);
    }
    var after2 = await countNow();
    for (var ci = 0; ci < 10 && after2 < before2 + files.length; ci++) { await ec.sleep(1500); after2 = await countNow(); }
    var listNow = (await taskFiles(P2.toCode)).map(function (x) { return baseOf(x.name); });
    var onList = files.map(function (f) { var b = baseOf(f.name); return f.name + ': ' + listNow.filter(function (n) { return n == b; }).length + ' on the list'; });
    var res2 = { from: dFrom, to: dTo, before: before2, after: after2, sent: files.length, each: each, onList: onList, imageSize: size ? (sizeWas == sizeNow ? sizeNow : sizeWas + ' -> ' + sizeNow) : undefined, skipped: P2.summary.skip || undefined };
    if (after2 < before2 + files.length) return ec.fail('JN ' + dTo + '\'s list went from ' + before2 + ' to ' + after2 + ', wanted ' + (before2 + files.length) + '. Check it by hand', res2);
    return Object.assign({ ok: true, copied: true }, res2);
  }

  return ec.fail('unknown aroflo job ' + what + ' (check, search, task, calendar, files, file, run, note.add, note.edit, siteinfo.add, schedule.add, schedule.move, quote.optiongroup, doc.copy)');
});
