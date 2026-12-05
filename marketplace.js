(() => {
  const $ = selector => document.querySelector(selector);
  let user = null, csrf = null, offset = 0, shown = 0, browseSequence = 0, searchQuery = ''; 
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
    const params=new URLSearchParams({market, limit:String(limit), offset:String(offset)}); if(kind) params.set('kind',kind); if(searchQuery) params.set('q',searchQuery);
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
      if(!user || (user.verificationRequired && !user.emailVerified)) box.append(el('p','Sign in and verify your email on the account page to request a quote.'));
      else {
        const form=document.createElement('form'); field(form,'Describe your project (no sensitive personal information)','requirements','textarea',{required:true,minLength:10,maxLength:2000,rows:3});
        const submit=el('button','Request a custom quote'); submit.type='submit'; form.append(submit);
        form.addEventListener('submit',event=>{event.preventDefault();run(submit,async()=>{await api('/api/quote-requests',{method:'POST',body:{listingId:id,market,requirements:form.elements.requirements.value.trim()}});form.reset();message('Quote request submitted.');await loadBuyerQuotes();});}); box.append(form);
      }
    } else if(user && !(user.verificationRequired && !user.emailVerified)) {
      const form=document.createElement('form'), select=document.createElement('select');select.name='variant';select.required=true;
      const label=el('label','Choose a variant');const empty=el('option','Select a variant');empty.value='';select.append(empty);
      listing.variants.forEach(v=>{const option=el('option',`${v.name} · ${v.size} · ${v.color} · ${money(v.price_minor,listing.currency)} · ${v.stock} available`);option.value=v.id;option.disabled=v.stock<1;select.append(option);});label.append(select);form.append(label);
      field(form,'Quantity','quantity','number',{required:true,min:1,max:100,step:1,value:1});countryField(form);
      const submit=el('button','Create test order');submit.type='submit';form.append(submit);let key=crypto.randomUUID();
      form.addEventListener('submit',event=>{event.preventDefault();run(submit,async()=>{if(!confirm('Create a test order? No payment or delivery will occur.')) return;const f=form.elements;await api('/api/test-orders',{method:'POST',body:{kind:'product',listingId:id,variantId:f.variant.value,quantity:Number(f.quantity.value),country:f.country.value,requestKey:key}});key=crypto.randomUUID();await Promise.all([loadBuyerOrders(),browse()]);message('Test order created; no payment or delivery will occur.');});});box.append(form);
    } else box.append(el('p','Sign in to create a test order. No payment or delivery will occur.'));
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
    if(!seller && r.quote_status==='accepted') {
      const form=document.createElement('form');countryField(form);const submit=el('button','Create test order from accepted quote');submit.type='submit';form.append(submit);let key=crypto.randomUUID();
      form.addEventListener('submit',event=>{event.preventDefault();run(submit,async()=>{if(!confirm('Create a test order? No payment or delivery will occur.')) return;await api('/api/test-orders',{method:'POST',body:{kind:'quote',quoteId:r.quote_id,country:form.elements.country.value,requestKey:key}});key=crypto.randomUUID();await loadBuyerOrders();message('Test order created; no payment or delivery will occur.');});});card.append(form);
    }
    return card;
  }
  function countryField(form) {
    const label=el('label','Declare your country for this test order'), select=document.createElement('select');select.name='country';select.required=true;
    for(const [value,name] of [['','Select a country'],['US','United States'],['UK','United Kingdom']]) {const option=el('option',name);option.value=value;select.append(option);} label.append(select);form.append(label);
  }
  function orderCard(order,seller) {
    const card=el('article',undefined,'workspace-card quote-card');card.append(el('h3',order.title),el('p',`${order.kind==='product'?'Product':'Custom quote'} · ${order.market} · ${order.status} · TEST ONLY`),el('p',`${order.seller_name} · ${money(Number(order.total_minor),order.currency)} · Quantity ${order.quantity}`));
    const terms=order.terms || {};card.append(el('p',order.kind==='product'?`${terms.variantName} · ${terms.size} · ${terms.color}`:`${terms.scope} · ${terms.deliveryDays} days · ${terms.revisions} revisions`));
    if(order.status==='pending') card.append(button(seller?'Decline test order':'Cancel test order',async()=>{if(!confirm(`${seller?'Decline':'Cancel'} this test order?`)) return;const path=seller?`/api/seller/test-orders/${encodeURIComponent(order.id)}/decline`:`/api/test-orders/${encodeURIComponent(order.id)}/cancel`;await api(path,{method:'POST'});await Promise.all([loadBuyerOrders(),...(user?.role==='seller'?[loadSellerOrders()]:[]),browse()]);message('Test order closed.');}));return card;
  }
  async function loadBuyerOrders() {const box=$('#buyer-orders');box.replaceChildren();if(!user || (user.verificationRequired && !user.emailVerified)){box.append(el('p','Sign in and verify your email to view test orders.'));return;}const {orders}=await api('/api/test-orders/mine');if(!orders.length)box.append(el('p','No test orders yet.'));orders.forEach(o=>box.append(orderCard(o,false)));}
  async function loadSellerOrders() {const {orders}=await api('/api/seller/test-orders');const box=$('#seller-orders');box.replaceChildren();if(!orders.length)box.append(el('p','No incoming test orders.'));orders.forEach(o=>box.append(orderCard(o,true)));}
  async function loadBuyerQuotes() {
    const box=$('#buyer-quotes'); box.replaceChildren();
    if(!user || (user.verificationRequired && !user.emailVerified)) { box.append(el('p','Sign in and verify your email to see quote requests.')); return; }
    const {requests}=await api('/api/quote-requests/mine'); if(!requests.length) box.append(el('p','No quote requests yet.'));
    requests.forEach(r=>box.append(quoteCard(r,false)));
  }
  async function loadSellerListings() {
    const {listings}=await api('/api/seller/listings'); const box=$('#seller-listings'); box.replaceChildren();
    if(!listings.length) box.append(el('p','No listings yet.'));
    listings.forEach(item=>{
      const card=el('article',undefined,'workspace-card quote-card');card.append(el('h3',item.title),el('p',`${item.kind} · ${item.market} · ${item.status}`));
      if(item.status==='draft') card.append(button('Publish listing',async()=>{await api(`/api/seller/listings/${encodeURIComponent(item.id)}/publish`,{method:'POST'});await Promise.all([loadSellerListings(),browse()]);message('Listing published.');}));
      else card.append(button('Unpublish listing',async()=>{if(!confirm('Unpublish this listing? Existing quotes will remain available.')) return;await api(`/api/seller/listings/${encodeURIComponent(item.id)}/unpublish`,{method:'POST'});await Promise.all([loadSellerListings(),browse()]);message('Listing unpublished.');}));
      card.append(button('Manage listing',()=>manageListing(item.id,card)));box.append(card);
    });
  }
  async function manageListing(id,card) {
    const {listing}=await api(`/api/seller/listings/${encodeURIComponent(id)}`);
    card.querySelector('.listing-edit')?.remove();
    const area=el('div',undefined,'listing-edit'), form=document.createElement('form');
    field(form,'Title','title','text',{required:true,minLength:3,maxLength:120,value:listing.title});
    field(form,'Category','category','text',{required:true,minLength:2,maxLength:80,value:listing.category});
    field(form,'Description','description','textarea',{required:true,minLength:10,maxLength:2000,rows:3,value:listing.description});
    const save=el('button','Save listing details');save.type='submit';form.append(save);
    form.addEventListener('submit',event=>{event.preventDefault();run(save,async()=>{const f=form.elements;await api(`/api/seller/listings/${encodeURIComponent(id)}/update`,{method:'POST',body:{title:f.title.value.trim(),category:f.category.value.trim(),description:f.description.value.trim()}});await Promise.all([loadSellerListings(),browse()]);message('Listing details updated.');});});
    area.append(form,el('h3',listing.kind==='product'?'Variants':'Packages'));
    (listing.variants || listing.packages).forEach(item=>area.append(optionEditor(listing,item)));
    const add=el('details');add.append(el('summary',listing.kind==='product'?'Add a variant':'Add a package'),optionEditor(listing,null));area.append(add);card.append(area);
  }
  function optionEditor(listing,item) {
    const form=el('form',undefined,'option-form'), product=listing.kind==='product';
    if(item) form.append(el('p',item.name));
    field(form,product?'Variant name':'Package name','name','text',{required:true,maxLength:80,value:item?.name || ''});
    if(product) {
      field(form,'Size','size','text',{required:true,maxLength:40,value:item?.size || ''});
      field(form,'Color','color','text',{required:true,maxLength:40,value:item?.color || ''});
      field(form,'Available stock (excludes test reservations)','stock','number',{required:true,min:0,max:1000000,step:1,value:item?.stock ?? 0});
    } else {
      field(form,'Package description','description','textarea',{required:true,minLength:10,maxLength:1000,rows:3,value:item?.description || ''});
      field(form,'Delivery days','deliveryDays','number',{required:true,min:1,max:365,step:1,value:item?.delivery_days ?? 7});
      field(form,'Revisions','revisions','number',{required:true,min:0,max:100,step:1,value:item?.revisions ?? 1});
    }
    field(form,'Price in minor units (cents or pence)','priceMinor','number',{required:true,min:0,max:100000000,step:1,value:item?.price_minor ?? ''});
    const submit=el('button',item?'Update option':'Add option');submit.type='submit';form.append(submit);
    form.addEventListener('submit',event=>{event.preventDefault();run(submit,async()=>{
      const f=form.elements, body={kind:listing.kind,name:f.name.value.trim(),priceMinor:Number(f.priceMinor.value)};
      if(product) { Object.assign(body,{size:f.size.value.trim(),color:f.color.value.trim(),stock:Number(f.stock.value)}); if(item) body.expectedRevision=item.revision; }
      else Object.assign(body,{description:f.description.value.trim(),deliveryDays:Number(f.deliveryDays.value),revisions:Number(f.revisions.value)});
      const suffix=item?`/${encodeURIComponent(item.id)}`:'';
      await api(`/api/seller/listings/${encodeURIComponent(listing.id)}/options${suffix}`,{method:'POST',body});
      await Promise.all([loadSellerListings(),browse()]);message(item?'Option updated.':'Option added.');
    });});return form;
  }
  async function loadSellerQuotes() { const {requests}=await api('/api/seller/quote-requests');const box=$('#seller-quotes');box.replaceChildren();if(!requests.length) box.append(el('p','No incoming quote requests.'));requests.forEach(r=>box.append(quoteCard(r,true))); }
  function toggleKind() { const service=$('#listing-kind').value==='service';$('#product-fields').hidden=service;$('#service-fields').hidden=!service;const f=$('#listing-form').elements;f.size.required=f.color.required=f.stock.required=!service;f.packageDescription.required=f.deliveryDays.required=f.revisions.required=service;$('#item-name-label').firstChild.textContent=service?'Package name':'Variant name'; }
  $('#listing-kind').addEventListener('change',toggleKind); toggleKind();
  $('#listing-form').addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget, f=form.elements, submit=form.querySelector('button');run(submit,async()=>{const data={kind:f.kind.value,title:f.title.value.trim(),category:f.category.value.trim(),description:f.description.value.trim()};if(data.kind==='product') data.variants=[{name:f.itemName.value.trim(),size:f.size.value.trim(),color:f.color.value.trim(),stock:Number(f.stock.value),priceMinor:Number(f.priceMinor.value)}];else data.packages=[{name:f.itemName.value.trim(),description:f.packageDescription.value.trim(),priceMinor:Number(f.priceMinor.value),deliveryDays:Number(f.deliveryDays.value),revisions:Number(f.revisions.value)}];await api('/api/seller/listings',{method:'POST',body:data});form.reset();toggleKind();await loadSellerListings();message('Draft saved. Publish it when ready.');});});
  $('#browse-search').addEventListener('submit',event=>{event.preventDefault();searchQuery=$('#search-query').value.trim();offset=0;run(event.currentTarget.querySelector('button'),browse);});
  $('#market').addEventListener('change',()=>{offset=0;run($('#market'),browse);});$('#kind').addEventListener('change',()=>{offset=0;run($('#kind'),browse);});
  $('#previous').addEventListener('click',()=>{offset=Math.max(0,offset-limit);run($('#previous'),browse);});$('#next').addEventListener('click',()=>{offset+=limit;run($('#next'),browse);});
  $('#refresh-quotes').addEventListener('click',()=>run($('#refresh-quotes'),loadBuyerQuotes));
  $('#refresh-orders').addEventListener('click',()=>run($('#refresh-orders'),loadBuyerOrders));
  $('#refresh-seller').addEventListener('click',()=>run($('#refresh-seller'),async()=>{if(user?.role==='seller' && !(user.verificationRequired && !user.emailVerified)) await Promise.all([loadSellerListings(),loadSellerQuotes(),loadSellerOrders()]);}));
  async function init() {
    try { const result=await api('/api/auth/me');user=result.user;csrf=(await api('/api/auth/csrf')).csrfToken;$('#identity').textContent=`Signed in as ${user.displayName} · ${user.role}`; }
    catch { $('#identity').textContent='Browsing as a guest · Sign in via Account'; }
    const blocked=user?.verificationRequired && !user.emailVerified;
    if(blocked) $('#identity').textContent='Email verification required · Visit Account';
    if(user?.role==='seller' && !blocked) {$('#seller-gate').hidden=true;$('#seller-content').hidden=false;}
    const tasks=[browse(),loadBuyerQuotes(),loadBuyerOrders()];if(user?.role==='seller' && !blocked) tasks.push(loadSellerListings(),loadSellerQuotes(),loadSellerOrders());
    const results=await Promise.allSettled(tasks);const failed=results.find(r=>r.status==='rejected');if(failed) message(failed.reason.message,true);
  }
  init();
})();
