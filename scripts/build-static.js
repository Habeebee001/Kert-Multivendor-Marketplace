const fs = require('node:fs');
const path = require('node:path');
// Only publish public assets; never copy source, configuration, SQL, or .env files.
const out = path.join(__dirname, '..', 'public-build');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
for (const file of ['index.html','styles.css','app.js','account.html','account.css','account.js','marketplace.html','marketplace.css','marketplace.js','assets/kert-editorial.jpg','assets/favicon.svg']) {
  fs.copyFileSync(path.join(__dirname,'..',file), path.join(out,file));
}
console.log('Public storefront built');
