/* Small progressive enhancements. Every page still works with this switched off. */
(function () {
  var root = document.documentElement;

  function store(key, value) { try { localStorage.setItem(key, value); } catch (e) {} }
  function load(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }

  // Theme
  var themeBtn = document.getElementById('theme-toggle-btn');
  var themeLabel = document.getElementById('theme-toggle-label');
  function syncTheme() {
    var dark = root.classList.contains('dark');
    if (themeLabel) themeLabel.textContent = dark ? 'Light mode' : 'Dark mode';
    if (themeBtn) {
      var ico = themeBtn.querySelector('.material-symbols-outlined');
      if (ico) ico.textContent = dark ? 'light_mode' : 'dark_mode';
    }
  }
  if (themeBtn) themeBtn.addEventListener('click', function () {
    root.classList.toggle('dark');
    store('theme', root.classList.contains('dark') ? 'dark' : 'light');
    syncTheme();
  });
  syncTheme();

  // Hide amounts (blur every .amount on screen)
  var hideBtn = document.getElementById('hide-amounts-btn');
  function setHidden(on) {
    document.body.classList.toggle('hide-amounts', on);
    if (hideBtn) {
      hideBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      var l = document.getElementById('hide-amounts-label');
      if (l) l.textContent = on ? 'Show amounts' : 'Hide amounts';
    }
  }
  if (hideBtn) hideBtn.addEventListener('click', function () {
    var on = !document.body.classList.contains('hide-amounts');
    setHidden(on); store('hideAmounts', on ? '1' : '0');
  });
  setHidden(load('hideAmounts') === '1');

  // Sidebar collapse
  var side = document.getElementById('app-sidebar');
  var collapseBtn = document.getElementById('sidebar-collapse-btn');
  function setCollapsed(on) {
    if (!side) return;
    side.classList.toggle('w-60', !on);
    side.classList.toggle('w-16', on);
    side.querySelectorAll('.nav-label').forEach(function (el) { el.hidden = on; });
    if (collapseBtn) {
      collapseBtn.setAttribute('aria-label', on ? 'Expand sidebar' : 'Collapse sidebar');
      var ico = collapseBtn.querySelector('.material-symbols-outlined');
      if (ico) ico.textContent = on ? 'left_panel_open' : 'left_panel_close';
    }
  }
  if (collapseBtn) collapseBtn.addEventListener('click', function () {
    var on = !side.classList.contains('w-16');
    setCollapsed(on); store('sidebarCollapsed', on ? '1' : '0');
  });
  setCollapsed(load('sidebarCollapsed') === '1');

  // Import: drag and drop, show the chosen file name
  var drop = document.getElementById('dropzone');
  var fileInput = document.getElementById('statement-file');
  var fileName = document.getElementById('file-name');
  function showName() {
    if (fileName && fileInput && fileInput.files && fileInput.files.length) {
      fileName.textContent = fileInput.files[0].name;
      fileName.hidden = false;
    }
  }
  if (drop && fileInput) {
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('ring-2', 'ring-light-primary'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('ring-2', 'ring-light-primary'); });
    });
    drop.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files.length) { fileInput.files = e.dataTransfer.files; showName(); }
    });
    fileInput.addEventListener('change', showName);
  }

  // Import: remind about the password when the account is flagged
  var acct = document.getElementById('import-account');
  var pwNote = document.getElementById('password-note');
  function syncAccount() {
    if (!acct || !pwNote) return;
    var opt = acct.options[acct.selectedIndex];
    var flagged = opt && opt.getAttribute('data-password') === '1';
    pwNote.textContent = flagged
      ? 'This account is marked password protected. Enter the password. It is not stored.'
      : 'Not stored. Used only to open this file.';
  }
  if (acct) { acct.addEventListener('change', syncAccount); syncAccount(); }

  // Accounts: the linked-bank field only applies to credit cards
  var typeSel = document.getElementById('account-type');
  var linkedWrap = document.getElementById('linked-wrap');
  function syncType() { if (typeSel && linkedWrap) linkedWrap.hidden = typeSel.value !== 'credit_card'; }
  if (typeSel) { typeSel.addEventListener('change', syncType); syncType(); }
})();
