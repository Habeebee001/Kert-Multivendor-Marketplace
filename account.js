(() => {
  const $ = selector => document.querySelector(selector);
  let mode = 'login', csrfToken = null, currentUser = null;
  const linkParams = new URLSearchParams(location.hash.slice(1));
  let linkAction = linkParams.get('action'), linkToken = linkParams.get('token');
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  if (!['verify_email','reset_password'].includes(linkAction) || !/^[A-Za-z0-9_-]{43}$/.test(linkToken || '')) { linkAction=null; linkToken=null; }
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
    currentUser=user;
    $('#role-label').textContent = `Account role: ${user.role}`;
    $('#verification-label').textContent=user.emailVerified ? 'Email verified' : 'Email not verified';
    $('#send-verification').hidden=!!user.emailVerified;
    const blocked=user.verificationRequired && !user.emailVerified;
    $('#verification-guidance').hidden=!blocked;
    $('#application-area').hidden = blocked || user.role !== 'buyer'; $('#seller-area').hidden = blocked || user.role !== 'seller';
    $('#staff-area').hidden = blocked || !['administrator','superadmin'].includes(user.role);
    if (!blocked && user.role === 'buyer') await loadOwnApplication();
    if (!blocked && ['administrator','superadmin'].includes(user.role)) await loadApplications();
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
  $('#send-verification').addEventListener('click', async event => {
    const button=event.currentTarget; button.disabled=true;
    try { const result=await api('/api/auth/email-verification/request',{method:'POST',csrf:true}); status(result.message); }
    catch(error) { status(error.message,true); } finally { button.disabled=false; }
  });
  $('#reset-request-form').addEventListener('submit', async event => {
    event.preventDefault(); const form=event.currentTarget, button=form.querySelector('button');button.disabled=true;
    try { const result=await api('/api/auth/password-reset/request',{method:'POST',body:{email:form.elements.email.value}}); status(result.message);form.reset(); }
    catch(error) { status(error.message,true); } finally { button.disabled=false; }
  });
  $('#cancel-link').addEventListener('click',()=>{linkToken=null;linkAction=null;$('#link-action').hidden=true; if(currentUser) showUser(currentUser).catch(error=>status(error.message,true));else showSignedOut();});
  $('#link-form').addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget, button=$('#link-submit');button.disabled=true;
    try {
      const isReset=linkAction==='reset_password';
      const result=await api(isReset?'/api/auth/password-reset/confirm':'/api/auth/email-verification/confirm',{method:'POST',body:isReset?{token:linkToken,password:form.elements.password.value}:{token:linkToken}});
      linkToken=null;linkAction=null;form.reset();$('#link-action').hidden=true;
      if(isReset) { currentUser=null;showSignedOut(); } else if(currentUser) { currentUser=(await api('/api/auth/me')).user;await showUser(currentUser); } else showSignedOut();
      status(result.message);
    } catch(error) { status(error.message,true); } finally { button.disabled=false; }
  });
  async function init() {
    try { const { user } = await api('/api/auth/me'); csrfToken=(await api('/api/auth/csrf')).csrfToken; currentUser=user; if(!linkAction) await showUser(user); }
    catch(error) { if(!linkAction) showSignedOut(); if (error.message !== 'Authentication required') status(error.message,true); }
    if(linkAction) {
      $('#signed-out').hidden=true;$('#signed-in').hidden=true;$('#link-action').hidden=false;
      const reset=linkAction==='reset_password';$('#link-title').textContent=reset?'Set a new password':'Verify your email';
      $('#link-copy').textContent=reset?'Choose a password of at least 12 characters. All existing sessions will be signed out.':'Confirm that you want to verify this email address.';
      $('#new-password-label').hidden=!reset;$('#link-form').elements.password.required=reset;$('#link-submit').textContent=reset?'Update password':'Verify email';
    }
  }
  init();
})();
