(() => {
  const $ = selector => document.querySelector(selector);
  let user = null, csrf = null, offset = 0, shown = 0, browseSequence = 0;
  const limit = 12;
  const message = (text, error = false) => { $('#message').textContent = text; $('#message').classList.toggle('error', error); };
  async function api(path, { method='GET', body } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf;
    let response;
    try { response = await fetch(path, {method, headers, credentials:'same-origin', ...(body !== undefined ? {body:JSON.stringify(body)} : {})}); }
    catch { throw new Error('Cannot reach the marketplace service. Please try again.'); }
    const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Marketplace service unavailable in this environment.');
    return data;
  }
  const el = (tag, text, className) => { const node=document.createElement(tag); if (text !== undefined) node.textContent=text; if (className) node.className=className; return node; };
  const money = (minor, currency) => new Intl.NumberFormat(currency === 'USD' ? 'en-US' : 'en-GB', {style:'currency',currency}).format(minor / 100);
  function button(text, fn, className) { const b=el('button',text,className); b.type='button'; b.addEventListener('click', () => run(b, fn)); return b; }
  async function run(control, fn) { control.disabled=true; message(''); try { await fn(); } catch(e) { message(e.message,true); } finally { control.disabled=control.id === 'previous' ? offset === 0 : control.id === 'next' ? shown < limit || offset + limit > 10000 : false; } }
  function field(form, label, name, type, attrs={}) { const wrap=el('label',label); const input=document.createElement(type==='textarea'?'textarea':'input'); if(type!=='textarea') input.type=type; input.name=name; Object.assign(input,attrs); wrap.append(input); form.append(wrap); return input; }
  async function browse() {
    const sequence=++browseSequence, market=$('#market').value, kind=$('#kind').value;
    const params=new URLSearchParams({market, limit:String(limit), offset:String(offset)}); if(kind) params.set('kind',kind);
    const {listings}=await api(`/api/listings?${params}`); if(sequence!==browseSequence) return;
    shown=listings.length; const grid=$('#listings'); grid.replaceChildren(); $('#detail').hidden=true;
    if(!shown) grid.append(el('p','No published listings found in this market.','empty-state'));
    listings.forEach(item => {
      const card=el('article',undefined,'workspace-card'); card.append(el('p',`${item.kind === 'service' ? 'CUSTOM SERVICE' : 'READY-MADE'} · ${item.category}`,'eyebrow'),el('h3',item.title),el('p',item.store_name),el('p',`From ${money(item.starting_price_minor,item.currency)}`));
      card.append(button('View details →',()=>details(item.id,market))); grid.append(card);
    });
    $('#page').textContent=`Page ${Math.floor(offset/limit)+1}`; $('#previous').disabled=offset===0; $('#next').disabled=shown<limit || offset+limit>10000;
  }
  async function details(id,market) {
    const {listing}=await api(`/api/listings/${encodeURIComponent(id)}?market=${encodeURIComponent(market)}`);
    if(market!==$('#market').value) return;
    const box=$('#detail'); box.replaceChildren(); box.hidden=false;
    box.append(el('p',`${listing.store_name} · ${listing.market}`,'eyebrow'),el('h3',listing.title),el('p',listing.description));
    (listing.variants || listing.packages).forEach(item => {
      const info=listing.kind==='product' ? `${item.name} · ${item.size} · ${item.color} · ${money(item.price_minor,listing.currency)} · ${item.stock} in stock` : `${item.name} · ${money(item.price_minor,listing.currency)} · ${item.delivery_days} days · ${item.revisions} revisions\n${item.description}`;
      box.append(el('p',info));
    });
    if(listing.kind==='service') {
      if(!user) box.append(el('p','Sign in on the account page to request a quote.'));
      else {
        const form=document.createElement('form'); field(form,'Describe your project (no sensitive personal information)','requirements','textarea',{required:true,minLength:10,maxLength:2000,rows:3});
        const submit=el('button','Request a custom quote'); submit.type='submit'; form.append(submit);
        form.addEventListener('submit',event=>{event.preventDefault();run(submit,async()=>{await api('/api/quote-requests',{method:'POST',body:{listingId:id,market,requirements:form.elements.requirements.value.trim()}});form.reset();message('Quote request submitted.');await loadBuyerQuotes();});}); box.append(form);
      }
    } else box.append(el('p','Checkout and ordering are not available in this preview.'));
    box.scrollIntoView({behavior:'smooth',block:'nearest'});
  }
  function quoteCard(r, seller) {
    const card=el('article',undefined,'workspace-card quote-card'); card.append(el('h3',r.title),el('p',`Market: ${r.market} · Status: ${r.status}`),el('p',`Request: ${r.requirements}`));
    if(r.quote_id) {
      const expiry=new Date(r.expires_at); const expired=expiry.getTime()<=Date.now();
      card.append(el('p',`Offer: ${r.scope}\n${money(r.price_minor,r.currency)} · ${r.delivery_days} days · ${r.revisions} revisions\nExpires: ${expiry.toLocaleString()}${expired?' (expired)':''} · ${r.quote_status}`));
      if(!seller && r.quote_status==='offered' && !expired) for(const decision of ['accepted','declined']) card.append(button(decision==='accepted'?'Accept quote':'Decline quote',async()=>{if(!confirm(`${decision==='accepted'?'Accept':'Decline'} this quote? No order or payment will be created.`)) return; await api(`/api/quotes/${encodeURIComponent(r.quote_id)}/respond`,{method:'POST',body:{decision}});await loadBuyerQuotes();message(`Quote ${decision}.`);}));
    } else if(seller && r.status==='open') {
      const form=el('form',undefined,'offer-fields');
      field(form,'Scope of work','scope','textarea',{required:true,minLength:10,maxLength:2000,rows:3});
      field(form,'Price in minor units (cents or pence)','priceMinor','number',{required:true,min:0,max:100000000,step:1});
      field(form,'Delivery days','deliveryDays','number',{required:true,min:1,max:365,step:1,value:7});
      field(form,'Revisions','revisions','number',{required:true,min:0,max:100,step:1,value:1});
      field(form,'Offer expires in days (1–89)','expiryDays','number',{required:true,min:1,max:89,step:1,value:7});
      const submit=el('button','Send offer'); submit.type='submit'; form.append(submit);
      form.addEventListener('submit',event=>{event.preventDefault();run(submit,async()=>{const f=form.elements;await api(`/api/seller/quote-requests/${encodeURIComponent(r.id)}/quote`,{method:'POST',body:{scope:f.scope.value.trim(),priceMinor:Number(f.priceMinor.value),deliveryDays:Number(f.deliveryDays.value),revisions:Number(f.revisions.value),expiresAt:new Date(Date.now()+Number(f.expiryDays.value)*86400000).toISOString()}});await loadSellerQuotes();message('Offer sent.');});}); card.append(form);
    }
    return card;
  }
  async function loadBuyerQuotes() {
    const box=$('#buyer-quotes'); box.replaceChildren();
    if(!user) { box.append(el('p','Sign in to see your quote requests.')); return; }
    const {requests}=await api('/api/quote-requests/mine'); if(!requests.length) box.append(el('p','No quote requests yet.'));
    requests.forEach(r=>box.append(quoteCard(r,false)));
  }
  async function loadSellerListings() {
    const {listings}=await api('/api/seller/listings'); const box=$('#seller-listings'); box.replaceChildren();
    if(!listings.length) box.append(el('p','No listings yet.'));
    listings.forEach(item=>{const card=el('article',undefined,'workspace-card quote-card');card.append(el('h3',item.title),el('p',`${item.kind} · ${item.market} · ${item.status}`));if(item.status==='draft') card.append(button('Publish listing',async()=>{await api(`/api/seller/listings/${encodeURIComponent(item.id)}/publish`,{method:'POST'});await Promise.all([loadSellerListings(),browse()]);message('Listing published.');}));box.append(card);});
  }
  async function loadSellerQuotes() { const {requests}=await api('/api/seller/quote-requests');const box=$('#seller-quotes');box.replaceChildren();if(!requests.length) box.append(el('p','No incoming quote requests.'));requests.forEach(r=>box.append(quoteCard(r,true))); }
  function toggleKind() { const service=$('#listing-kind').value==='service';$('#product-fields').hidden=service;$('#service-fields').hidden=!service;const f=$('#listing-form').elements;f.size.required=f.color.required=f.stock.required=!service;f.packageDescription.required=f.deliveryDays.required=f.revisions.required=service;$('#item-name-label').firstChild.textContent=service?'Package name':'Variant name'; }
  $('#listing-kind').addEventListener('change',toggleKind); toggleKind();
  $('#listing-form').addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget, f=form.elements, submit=form.querySelector('button');run(submit,async()=>{const data={kind:f.kind.value,title:f.title.value.trim(),category:f.category.value.trim(),description:f.description.value.trim()};if(data.kind==='product') data.variants=[{name:f.itemName.value.trim(),size:f.size.value.trim(),color:f.color.value.trim(),stock:Number(f.stock.value),priceMinor:Number(f.priceMinor.value)}];else data.packages=[{name:f.itemName.value.trim(),description:f.packageDescription.value.trim(),priceMinor:Number(f.priceMinor.value),deliveryDays:Number(f.deliveryDays.value),revisions:Number(f.revisions.value)}];await api('/api/seller/listings',{method:'POST',body:data});form.reset();toggleKind();await loadSellerListings();message('Draft saved. Publish it when ready.');});});
  $('#market').addEventListener('change',()=>{offset=0;run($('#market'),browse);});$('#kind').addEventListener('change',()=>{offset=0;run($('#kind'),browse);});
  $('#previous').addEventListener('click',()=>{offset=Math.max(0,offset-limit);run($('#previous'),browse);});$('#next').addEventListener('click',()=>{offset+=limit;run($('#next'),browse);});
  $('#refresh-quotes').addEventListener('click',()=>run($('#refresh-quotes'),loadBuyerQuotes));
  $('#refresh-seller').addEventListener('click',()=>run($('#refresh-seller'),async()=>{if(user?.role==='seller') await Promise.all([loadSellerListings(),loadSellerQuotes()]);}));
  async function init() {
    try { const result=await api('/api/auth/me');user=result.user;csrf=(await api('/api/auth/csrf')).csrfToken;$('#identity').textContent=`Signed in as ${user.displayName} · ${user.role}`; }
    catch { $('#identity').textContent='Browsing as a guest · Sign in via Account'; }
    if(user?.role==='seller') {$('#seller-gate').hidden=true;$('#seller-content').hidden=false;}
    const tasks=[browse(),loadBuyerQuotes()];if(user?.role==='seller') tasks.push(loadSellerListings(),loadSellerQuotes());
    const results=await Promise.allSettled(tasks);const failed=results.find(r=>r.status==='rejected');if(failed) message(failed.reason.message,true);
  }
  init();
})();
