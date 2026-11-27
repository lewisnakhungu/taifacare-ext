import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { resolve } from 'path';

const root = process.cwd();
const dist = resolve(root, 'dist');
const distChrome = resolve(root, 'dist-chrome');
const iconPath = resolve(root, 'public/icon.png');

// Firefox build (dist/) keeps browser_specific_settings.gecko
copyFileSync(resolve(root, 'manifest.json'), resolve(dist, 'manifest.json'));
if (existsSync(iconPath)) copyFileSync(iconPath, resolve(dist, 'icon.png'));

// Chrome / Edge build (dist-chrome/) strips the Firefox-only key
rmSync(distChrome, { recursive: true, force: true });
mkdirSync(distChrome, { recursive: true });
const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'));
delete manifest.browser_specific_settings;
writeFileSync(resolve(distChrome, 'manifest.json'), JSON.stringify(manifest, null, 2));
copyFileSync(resolve(dist, 'content.js'), resolve(distChrome, 'content.js'));
if (existsSync(iconPath)) copyFileSync(iconPath, resolve(distChrome, 'icon.png'));

console.log('✓ dist/ (Firefox) and dist-chrome/ (Chrome/Edge) ready');
