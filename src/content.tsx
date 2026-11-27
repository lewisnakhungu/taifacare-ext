import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import stylesCss from './index.css?inline';

const HOST_ID = 'taifacare-nurse-suite-host';

function mountNurseSuite() {
  if (document.getElementById(HOST_ID)) return;

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.position = 'fixed';
  host.style.zIndex = '2147483647';
  host.style.top = '0';
  host.style.left = '0';
  host.style.width = '0';
  host.style.height = '0';
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });

  // Chromium ignores @property rules inside ShadowRoot; register --tw-* @property rules in document.head
  // (namespaced strictly to --tw-* with zero visual effect on OpenMRS's Carbon UI).
  if (!document.getElementById('taifacare-nurse-suite-tw-props')) {
    const propertyRules = stylesCss.match(/@property\s+--tw-[^{]+\{[^}]*\}/g);
    if (propertyRules && propertyRules.length > 0) {
      const propStyle = document.createElement('style');
      propStyle.id = 'taifacare-nurse-suite-tw-props';
      propStyle.textContent = propertyRules.join('\n');
      document.head.appendChild(propStyle);
    }
  }

  // Mirror :root custom properties onto :host so Tailwind v4 tokens resolve inside Shadow DOM
  const styleEl = document.createElement('style');
  styleEl.textContent = stylesCss.replace(/:root\b/g, ':root, :host');
  shadow.appendChild(styleEl);

  const mountNode = document.createElement('div');
  shadow.appendChild(mountNode);

  createRoot(mountNode).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountNurseSuite, { once: true });
} else {
  mountNurseSuite();
}
