(() => {
  const $ = selector => document.querySelector(selector);
  let mode = 'login', csrfToken = null;
  const status = (message, isError = false) => { $('#status').textContent = message; $('#status').classList.toggle('error', isError); };
  async function api(path, options = {}) {
    const { method = 'GET', body, csrf = false } = options;
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (csrf && csrfToken) headers['X-CSRF-Token'] = csrfToken;
    let response;
    try { response = await fetch(path, { method, headers, credentials:'same-origin', ...(body !== undefined ? { body:JSON.stringify(body) } : {}) }); }
    catch { throw new Error('Could not connect to the account service. Please try again.'); }
    const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The account service is unavailable.');
    return data;
  }
  function showSignedOut() { $('#signed-out').hidden = false; $('#signed-in').hidden = true; csrfToken = null; }
  function setMode(next) {
    mode = next; const register = mode === 'register';
    $('#register-tab').classList.toggle('selected', register); $('#login-tab').classList.toggle('selected', !register);
    $('#register-tab').setAttribute('aria-pressed', String(register)); $('#login-tab').setAttribute('aria-pressed', String(!register));
    $('#name-label').hidden = !register; $('#auth-form').elements.displayName.required = register;
    $('#auth-form').elements.password.autocomplete = register ? 'new-password' : 'current-password';
    $('#auth-title').textContent = register ? 'Join Kert.' : 'Welcome back.';
    $('#auth-subtitle').textContent = register ? 'Create your buyer account to get started.' : 'Sign in to continue to Kert.';
    $('#auth-submit').firstChild.textContent = register ? 'Create account ' : 'Sign in ';
    status('');
  }
  async function showUser(user) {
    $('#signed-out').hidden = true; $('#signed-in').hidden = false;
    $('#welcome').textContent = `Hello, ${user.displayName}.`;
    $('#role-label').textContent = `Account role: ${user.role}`;
    $('#application-area').hidden = user.role !== 'buyer'; $('#seller-area').hidden = user.role !== 'seller';
    $('#staff-area').hidden = !['administrator','superadmin'].includes(user.role);
    if (user.role === 'buyer') await loadOwnApplication();
    if (['administrator','superadmin'].includes(user.role)) await loadApplications();
  }
  async function loadOwnApplication() {
    const { application } = await api('/api/seller-applications/me');
    $('#application-form').hidden = !!application; $('#application-summary').hidden = !application;
    if (application) $('#application-summary').textContent = `Application for ${application.store_name} (${application.market}): ${application.status}${application.decision_reason ? `. Reason: ${application.decision_reason}` : ''}.`;
  }
  async function loadApplications() {
    const { applications } = await api('/api/admin/seller-applications');
    const list = $('#applications-list'); list.replaceChildren();
    if (!applications.length) { list.textContent = 'No pending applications.'; return; }
    applications.forEach(application => {
      const card = document.createElement('article'); card.className = 'application-card';
      const name = document.createElement('h4'); name.textContent = application.store_name;
      const market = document.createElement('p'); market.textContent = `Market: ${application.market}`;
      const description = document.createElement('p'); description.textContent = application.description;
      const label = document.createElement('label'); label.textContent = 'Decision reason';
      const reason = document.createElement('textarea'); reason.rows=2; reason.maxLength=500; reason.placeholder='Explain your decision'; label.append(reason);
      const approve = document.createElement('button'); approve.type='button'; approve.className='approve'; approve.textContent='Approve';
      const reject = document.createElement('button'); reject.type='button'; reject.textContent='Reject';
      async function decide(decision) {
        if (reason.value.trim().length < 3) { status('Please provide a reason of at least 3 characters.', true); reason.focus(); return; }
        approve.disabled = reject.disabled = true;
        try { await api(`/api/admin/seller-applications/${encodeURIComponent(application.id)}/decision`, { method:'POST', csrf:true, body:{decision, reason:reason.value.trim()} }); await loadApplications(); status(`Application ${decision}.`); }
        catch (error) { status(error.message, true); approve.disabled = reject.disabled = false; }
      }
      approve.addEventListener('click', () => decide('approved')); reject.addEventListener('click', () => decide('rejected'));
      card.append(name,market,description,label,approve,reject); list.append(card);
    });
  }
  $('#login-tab').addEventListener('click', () => setMode('login'));
  $('#register-tab').addEventListener('click', () => setMode('register'));
  $('#auth-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget, data = Object.fromEntries(new FormData(form));
    if (mode === 'login') delete data.displayName;
    $('#auth-submit').disabled = true; status('');
    try { const result = await api(`/api/auth/${mode}`, {method:'POST',body:data}); csrfToken=result.csrfToken; form.reset(); await showUser(result.user); status('You are signed in.'); }
    catch (error) { status(error.message, true); } finally { $('#auth-submit').disabled=false; }
  });
  $('#logout').addEventListener('click', async () => { try { await api('/api/auth/logout',{method:'POST',csrf:true}); showSignedOut(); status('You have signed out.'); } catch(error) { status(error.message,true); } });
  $('#logout-all').addEventListener('click', async () => {
    if (!window.confirm('Sign out of Kert on all devices?')) return;
    try { await api('/api/auth/logout-all',{method:'POST',csrf:true}); showSignedOut(); status('All devices have been signed out.'); }
    catch(error) { status(error.message,true); }
  });
  $('#application-form').addEventListener('submit', async event => {
    event.preventDefault(); const button=event.currentTarget.querySelector('button'); button.disabled=true;
    try { await api('/api/seller-applications',{method:'POST',csrf:true,body:Object.fromEntries(new FormData(event.currentTarget))}); await loadOwnApplication(); status('Your application has been submitted.'); }
    catch(error) { status(error.message,true); } finally { button.disabled=false; }
  });
  $('#refresh-applications').addEventListener('click', async () => { try { await loadApplications(); status('Applications refreshed.'); } catch(error) { status(error.message,true); } });
  async function init() {
    try { const { user } = await api('/api/auth/me'); csrfToken=(await api('/api/auth/csrf')).csrfToken; await showUser(user); }
    catch(error) { showSignedOut(); if (error.message !== 'Authentication required') status(error.message,true); }
  }
  init();
})();
