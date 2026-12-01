const categories = [
  { name: 'Women', image: 'photo-1483985988355-763728e1935b' },
  { name: 'Men', image: 'photo-1617127365659-c47fa864d8bc' },
  { name: 'Dresses', image: 'photo-1515372039744-b8f02a3ae446' },
  { name: 'Essentials', image: 'photo-1489987707025-afc232f7ea0f' },
  { name: 'Custom made', image: 'photo-1558618666-fcd25c85cd64' },
];
const listings = [
  { name: 'The Everyday Linen Shirt', seller: 'Studio Rowan', category: 'Essentials', market: 'US', price: 68, image: 'photo-1598033129183-c4f50c736f10', tag: 'BESTSELLER' },
  { name: 'The Weekend Dress', seller: 'Olive & June Studio', category: 'Dresses', market: 'US', price: 112, image: 'photo-1515372039744-b8f02a3ae446', tag: 'NEW IN' },
  { name: 'Relaxed Cotton Blazer', seller: 'The Common Thread', category: 'Men', market: 'US', price: 145, image: 'photo-1591047139829-d91aecb6caea', tag: '' },
  { name: 'Made-to-Measure Tailoring', seller: 'Atelier North', category: 'Custom made', market: 'US', price: 180, image: 'photo-1558618666-fcd25c85cd64', tag: 'CUSTOM MADE' },
  { name: 'The Everyday Linen Shirt', seller: 'Studio Rowan', category: 'Essentials', market: 'UK', price: 54, image: 'photo-1598033129183-c4f50c736f10', tag: 'BESTSELLER' },
  { name: 'The Weekend Dress', seller: 'Olive & June Studio', category: 'Dresses', market: 'UK', price: 89, image: 'photo-1515372039744-b8f02a3ae446', tag: 'NEW IN' },
  { name: 'Relaxed Cotton Blazer', seller: 'The Common Thread', category: 'Men', market: 'UK', price: 120, image: 'photo-1591047139829-d91aecb6caea', tag: '' },
  { name: 'Made-to-Measure Tailoring', seller: 'Atelier North', category: 'Custom made', market: 'UK', price: 150, image: 'photo-1558618666-fcd25c85cd64', tag: 'CUSTOM MADE' },
];
const image = (id, width = 600) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${width}&q=80`;
let active = 'All';
const grid = document.querySelector('#product-grid');
const filters = document.querySelector('#filters');
const market = document.querySelector('#market');
const search = document.querySelector('#search');
function renderFilters() {
  filters.replaceChildren();
  ['All', ...categories.map(c => c.name)].forEach(name => {
    const button = document.createElement('button');
    button.textContent = name; button.className = active === name ? 'active' : '';
    button.setAttribute('aria-pressed', String(active === name));
    button.addEventListener('click', () => { active = name; render(); });
    filters.append(button);
  });
}
function render() {
  renderFilters();
  const query = search.value.trim().toLowerCase();
  const items = listings.filter(item => item.market === market.value && (active === 'All' || item.category === active || (active === 'Women' && item.category === 'Dresses')) && `${item.name} ${item.seller} ${item.category}`.toLowerCase().includes(query));
  grid.replaceChildren();
  items.forEach(item => {
    const card = document.createElement('article'); card.className = 'product-card';
    const formatted = new Intl.NumberFormat(item.market === 'US' ? 'en-US' : 'en-GB', { style: 'currency', currency: item.market === 'US' ? 'USD' : 'GBP', maximumFractionDigits: 0 }).format(item.price);
    card.innerHTML = `<div class="product-image"><img src="${image(item.image)}" alt="" loading="lazy">${item.tag ? `<span class="tag">${item.tag}</span>` : ''}</div><div class="product-meta"><span>${item.seller}</span><span>↗</span></div><h3>${item.name}</h3><p>${item.category === 'Custom made' ? 'From ' : ''}${formatted}</p>`;
    grid.append(card);
  });
  document.querySelector('#empty').hidden = items.length > 0;
  document.querySelector('#results-label').textContent = `${items.length} ${items.length === 1 ? 'piece' : 'pieces'} · ${market.value} preview`;
}
categories.forEach(cat => {
  const button = document.createElement('button'); button.className = 'category-card';
  button.innerHTML = `<img src="${image(cat.image, 500)}" alt="" loading="lazy"><span>${cat.name} <b>↗</b></span>`;
  button.addEventListener('click', () => { active = cat.name; search.value = ''; render(); document.querySelector('#discover').scrollIntoView({ behavior: 'smooth' }); });
  document.querySelector('#category-grid').append(button);
});
document.querySelector('#search-form').addEventListener('submit', event => { event.preventDefault(); active = 'All'; render(); document.querySelector('#discover').scrollIntoView({ behavior: 'smooth' }); });
market.addEventListener('change', render);
document.querySelector('#explore-custom').addEventListener('click', () => { active = 'Custom made'; search.value = ''; render(); });
render();
