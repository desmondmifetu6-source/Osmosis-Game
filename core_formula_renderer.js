/**
 * =====================================================================
 * CORE FORMULA & SCIENTIFIC NOTATION RENDERER (Osmosis STEM Engine)
 * =====================================================================
 * Transforms raw text, scientific notation, chemical formulas, and 
 * mathematical expressions into crisp, beautiful, accessible typography.
 * 
 * Features:
 * - Seamless KaTeX LaTeX math rendering (with dynamic auto-loader)
 * - Protected LaTeX delimiters ($...$ and $$...$$) to prevent HTML corruption
 * - Automatic chemical compound parsing (H2O -> H₂O) in plain text
 * - Physics units and power normalization (m/s^2, kg m^-3, x 10^8)
 * - Standalone formula callout cards with copy actions
 * - Resilient fallback rendering when offline or without CDN
 */

(function () {
  'use strict';

  // Configuration & KaTeX sources (local bundle first, CDN as fallback)
  const KATEX_VERSION = '0.16.9';
  const LOCAL_KATEX_CSS = 'assets/katex/katex.min.css';
  const LOCAL_KATEX_JS = 'assets/katex/katex.min.js';
  const LOCAL_KATEX_AUTO_RENDER = 'assets/katex/auto-render.min.js';

  const CDN_KATEX_CSS = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.css`;
  const CDN_KATEX_JS = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.js`;
  const CDN_KATEX_AUTO_RENDER = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/contrib/auto-render.min.js`;

  let katexLoaded = false;
  let katexLoadingPromise = null;

  // Load KaTeX dynamically if not already present in the DOM
  function loadKaTeX() {
    if (window.katex && window.renderMathInElement) {
      katexLoaded = true;
      return Promise.resolve(window.katex);
    }

    if (katexLoadingPromise) {
      return katexLoadingPromise;
    }

    katexLoadingPromise = new Promise((resolve) => {
      // 1. Inject KaTeX CSS
      if (!document.querySelector(`link[href*="katex"]`)) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = LOCAL_KATEX_CSS;
        link.onerror = () => { link.href = CDN_KATEX_CSS; };
        document.head.appendChild(link);
      }

      // Helper to inject a script
      function injectScript(primarySrc, fallbackSrc, next) {
        const s = document.createElement('script');
        s.src = primarySrc;
        s.onload = () => next(true);
        s.onerror = () => {
          if (fallbackSrc) {
            const fb = document.createElement('script');
            fb.src = fallbackSrc;
            fb.onload = () => next(true);
            fb.onerror = () => next(false);
            document.head.appendChild(fb);
          } else {
            next(false);
          }
        };
        document.head.appendChild(s);
      }

      // 2. Load KaTeX JS
      if (!window.katex) {
        injectScript(LOCAL_KATEX_JS, CDN_KATEX_JS, (ok) => {
          if (!ok) {
            console.warn('[FormulaRenderer] KaTeX core could not be loaded. Using semantic typography fallback.');
            katexLoaded = false;
            return resolve(null);
          }
          // 3. Load Auto-render contrib
          injectScript(LOCAL_KATEX_AUTO_RENDER, CDN_KATEX_AUTO_RENDER, (autoOk) => {
            katexLoaded = true;
            resolve(window.katex);
          });
        });
      } else if (!window.renderMathInElement) {
        injectScript(LOCAL_KATEX_AUTO_RENDER, CDN_KATEX_AUTO_RENDER, (autoOk) => {
          katexLoaded = true;
          resolve(window.katex);
        });
      } else {
        katexLoaded = true;
        resolve(window.katex);
      }
    });

    return katexLoadingPromise;
  }

  // Preload KaTeX early
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', loadKaTeX);
    } else {
      loadKaTeX();
    }
  }

  // Common Chemical Formulas & Ions Lookup
  const COMMON_CHEMICALS = [
    'H2O', 'CO2', 'CO', 'CH4', 'NH3', 'O2', 'N2', 'H2', 'Cl2', 'NaCl',
    'CaCO3', 'H2SO4', 'HCl', 'HNO3', 'NaOH', 'KOH', 'C6H12O6', 'C2H5OH',
    'CH3COOH', 'SO2', 'SO3', 'NO2', 'N2O', 'KMnO4', 'Fe2O3', 'CuSO4',
    'Al2O3', 'MgO', 'CaO', 'Ca(OH)2', 'BaSO4', 'AgNO3', 'NH4Cl', 'NaHCO3',
    'Na2CO3', 'H3PO4', 'ATP', 'ADP', 'DNA', 'RNA',
    'Fe2+', 'Fe3+', 'Cu2+', 'Ca2+', 'Mg2+', 'Zn2+', 'Al3+', 'Pb2+', 'Sn2+',
    'Mn2+', 'Ba2+', 'Na+', 'K+', 'H+', 'Ag+', 'H3O+', 'NH4+',
    'Cl-', 'Br-', 'I-', 'F-', 'OH-', 'CN-', 'HCO3-', 'NO2-', 'NO3-',
    'SO4^2-', 'CO3^2-', 'PO4^3-', 'O2-', 'S2-', 'CH3COO-'
  ];

  /**
   * Transforms raw chemical compound/ion strings into clean HTML sub/sup notation.
   * Handles ionic charges (Fe2+, Cu2+, Ca2+, SO4^2-, PO4^3-, NO3-) BEFORE atom subscripts
   * so Fe2+ renders as Fe²⁺ (NOT Fe₂⁺).
   */
  function formatChemicalFormula(chem) {
    let s = chem;
    let chargeHtml = '';

    // 1. Explicit caret charge, e.g. SO4^2-, CO3^2-, PO4^3-
    const caretCharge = s.match(/\^(\d*[+-])$/);
    if (caretCharge) {
      chargeHtml = `<sup>${caretCharge[1]}</sup>`;
      s = s.slice(0, -caretCharge[0].length);
    } else if (/^(?:Fe|Cu|Ca|Mg|Zn|Al|Pb|Sn|Mn|Ba|Ni|Co|Cr|O|S)\d+[+-]$/.test(s)) {
      // Single-element monatomic ion with numeric charge, e.g. Fe2+, Fe3+, Cu2+, Al3+, O2-, S2-
      const m = s.match(/(\d+)([+-])$/);
      if (m) {
        chargeHtml = `<sup>${m[1]}${m[2]}</sup>`;
        s = s.slice(0, -m[0].length);
      }
    } else {
      // Trailing single charge sign on neutral/polyatomic ion, e.g. Na+, K+, Cl-, OH-, NO3-, NH4+, H3O+, HCO3-
      const signMatch = s.match(/([+-])$/);
      if (signMatch) {
        chargeHtml = `<sup>${signMatch[1]}</sup>`;
        s = s.slice(0, -1);
      }
    }

    // 2. Convert remaining element/group atom counts into subscripts
    const body = s.replace(/([A-Z][a-z]?|\))(\d+)/g, '$1<sub>$2</sub>');
    return `<span class="stem-chem-badge" title="Chemical Formula">${body}${chargeHtml}</span>`;
  }

  /**
   * Formats scientific units, negative/positive exponents, and scientific notation in plain text.
   */
  function formatScientificUnits(text) {
    if (!text) return '';

    // 1. Scientific notation with ^ or space-separated negative exponent:
    //    e.g. 3.00 x 10^8, 6.626 × 10^-34, 6.626 × 10 -34, 3.3356 x 10 -10
    text = text.replace(/(\d+(?:\.\d+)?)\s*(?:x|×|\*)\s*10\s*(?:\^\s*(-?\d+)|\s+(-\d+))\b/gi, (m, num, expCaret, expSpace) => {
      const exp = expCaret !== undefined ? expCaret : expSpace;
      return `<span class="stem-sci-notation">${num} &times; 10<sup>${exp}</sup></span>`;
    });

    // 2. Standalone 10^-N / 10^N (including spaced negative like "10 -8 J" or "10 -12 F")
    text = text.replace(/\b10\s*\^\s*(-?\d+)\b/g, '10<sup>$1</sup>');
    text = text.replace(/\b10\s+(-\d+)(?=\s*(?:[a-zA-ZµμΩ°]|$|[.,;)]))/g, '10<sup>$1</sup>');

    // 3. Unicode superscripts to HTML superscripts (preserve clean baseline)
    text = text.replace(/([a-zA-Z\)0-9])([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)/g, (m, base, sup) => {
      const charMap = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-' };
      const norm = Array.from(sup).map(c => charMap[c] || c).join('');
      return `${base}<sup>${norm}</sup>`;
    });

    // 4. Unicode subscripts to HTML subscripts
    text = text.replace(/([a-zA-Z\)])([₀₁₂₃₄₅₆₇₈₉₊₋]+)/g, (m, base, sub) => {
      const charMap = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', '₊': '+', '₋': '-' };
      const norm = Array.from(sub).map(c => charMap[c] || c).join('');
      return `${base}<sub>${norm}</sub>`;
    });

    // 5. Explicit caret exponents on SI/compound units and math variables:
    //    e.g. m^-1, s^-2, cm^-3, gmol^-1, kgmol^-1, kjmol^-1, Wm^-2, kWm^-2, Jkg^-1, ms^-1, mL^-1, sec^-1, sr^-1, nm^-1, ohm^-1, x^-2, x^2, y^-1
    text = text.replace(/\b(mol|kg|mg|cm|dm|mm|nm|km|sec|min|hr|mL|sr|Hz|rad|eV|cal|kcal|kJ|kW|MW|mW|ohm|gmol|kgmol|kjmol|kcalmol|gcm|kgm|Jkg|Wm|kWm|Km|Wnm|ms|m|g|s|A|K|N|J|W|Pa|V|C|T|L|x|y|z|f|n|r|t|e|p|q|d)\s*\^\s*(-?\d+|[a-zA-Z])\b/gi, (m, base, exp) => {
      // Avoid matching words that shouldn't get exponent tags inside HTML tags
      return `${base}<sup>${exp}</sup>`;
    });

    // 6. Standard metric compound units with hyphen-number: mol dm-3, kg m-3, m s-1, g cm-3
    text = text.replace(/\b(mol\s*dm|kg\s*m|m\s*s|g\s*cm)\s*-\s*(\d+)\b/gi, '$1<sup>-$2</sup>');

    // 7. Plain-text digit-suffix SI area/volume/accel units: g/cm3, kg/m3, m/s2, m3 kg, m2 s, cm3, dm3, mm3, cm2, dm2, mm2
    text = text.replace(/\b(g\/cm|kg\/m|kg\/dm|mol\/dm|g\/dm|m\/s|cm\/s|km\/h)(2|3)\b/g, '$1<sup>$2</sup>');
    text = text.replace(/\b(cm|dm|mm|km|nm)(2|3)\b/g, '$1<sup>$2</sup>');
    text = text.replace(/\b(m)(2|3)(?=\s*(?:kg|s|·|\.|,|;|\)|\/|K|J|W|N|Pa|mol|sec|hr|min|per|is|of|and|or|$))/g, '$1<sup>$2</sup>');

    return text;
  }

  /**
   * Escape HTML special characters safely in plain text (outside math blocks).
   */
  function escapePlainHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /**
   * Pre-processes raw dictionary definition text to beautify chemistry, math symbols, units, and arrows.
   * IMPORTANT: Protects all LaTeX math blocks ($$...$$ and $...$) from plain text regex tampering.
   */
  function preprocessScienceText(text) {
    if (!text) return '';

    // Step 1: Protect LaTeX blocks with unique safe tokens
    const mathTokens = [];
    let tokenizedText = String(text);

    // First protect display math $$ ... $$
    tokenizedText = tokenizedText.replace(/\$\$([\s\S]+?)\$\$/g, (match) => {
      const id = `___STEM_DISPLAY_MATH_${mathTokens.length}___`;
      mathTokens.push({ id, content: match });
      return id;
    });

    // Then protect inline math $ ... $ (ignore pure currency like $9 million / $93 billion)
    tokenizedText = tokenizedText.replace(/\$([^\$\n]+?)\$/g, (match, inner) => {
      // Skip if this looks like currency prose spanning two dollar amounts
      if (/^\d[\d.,]*\s+(?:million|billion|trillion|thousand|USD|dollars?)/i.test(inner.trim())) {
        return match;
      }
      const id = `___STEM_INLINE_MATH_${mathTokens.length}___`;
      mathTokens.push({ id, content: match });
      return id;
    });

    // Step 2: Escape raw HTML in plain text (prevents stray "<" / ">" math inequalities from breaking DOM)
    let res = escapePlainHtml(tokenizedText);

    // Normalize arrows in chemical reactions and processes (handle escaped &gt; from step 2)
    res = res.replace(/\s*(?:-&gt;|--&gt;|→)\s*/g, ' &rarr; ');
    res = res.replace(/\s*(?:&lt;-&gt;|&lt;--&gt;|⇄|⇌)\s*/g, ' &#8652; ');

    // Normalize simple plain-text superscripts on tokens before HTML badges are inserted
    // (Skip inside token placeholders ___STEM_...___)
    res = res.replace(/\b(?!___STEM_)([a-zA-Z0-9]+)\s*(\^)\s*(-?\d+)\b/g, (match, base, op, exp) => {
      // Leave known chemical caret ions for COMMON_CHEMICALS pass (e.g. SO4^2-, CO3^2-, PO4^3-)
      if (/^(?:SO4|CO3|PO4)$/.test(base) && /^[23]$/.test(exp)) return match;
      return `${base}<sup>${exp}</sup>`;
    });

    // Format recognized standalone chemical compounds & ions (longest first so H3O+/SO4^2- match before H+/O2-)
    const sortedChems = COMMON_CHEMICALS.slice().sort((a, b) => b.length - a.length);
    sortedChems.forEach(chem => {
      const escaped = chem.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
      const regex = new RegExp(`(?<=[\\s(,]|^)${escaped}(?=[\\s).,;:]|$)`, 'g');
      res = res.replace(regex, (m, offset, str) => {
        // Avoid double-wrapping inside an existing HTML tag or badge
        const before = str.slice(Math.max(0, offset - 35), offset);
        if (before.lastIndexOf('<') > before.lastIndexOf('>')) return m;
        return formatChemicalFormula(chem);
      });
    });

    // Format scientific units & powers (avoid touching inside HTML tags)
    const parts = res.split(/(<[^>]+>)/g);
    for (let i = 0; i < parts.length; i += 2) {
      if (!parts[i] || parts[i].includes('___STEM_')) {
        // Still allow formatting text around placeholders
        if (parts[i]) {
          parts[i] = parts[i].split(/(___STEM_(?:DISPLAY|INLINE)_MATH_\d+___)/g)
            .map((seg, idx) => (idx % 2 === 0 ? formatScientificUnits(seg) : seg))
            .join('');
        }
        continue;
      }
      parts[i] = formatScientificUnits(parts[i]);
    }
    res = parts.join('');

    // Convert explicit newlines around blocks gently when not in KaTeX display math
    res = res.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>');

    // Step 3: Restore protected LaTeX math blocks exactly as original
    mathTokens.forEach(t => {
      res = res.replace(t.id, () => t.content);
    });

    return res;
  }

  /**
   * Copies text to clipboard with feedback
   */
  function copyToClipboard(text, btnElement) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        if (btnElement) {
          const orig = btnElement.innerHTML;
          btnElement.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg> Copied!`;
          btnElement.classList.add('copied');
          setTimeout(() => {
            btnElement.innerHTML = orig;
            btnElement.classList.remove('copied');
          }, 1800);
        }
      });
    }
  }

  /**
   * Main Public API: Formats string or renders into DOM container
   */
  function renderScienceText(target, options = {}) {
    if (typeof target === 'string') {
      return preprocessScienceText(target);
    }

    if (!target || !(target instanceof HTMLElement)) {
      return '';
    }

    const rawText = target.getAttribute('data-raw-content') || target.textContent || '';
    if (!target.hasAttribute('data-raw-content')) {
      target.setAttribute('data-raw-content', rawText);
    }

    // Step 1: Preprocess plain-text while protecting LaTeX blocks
    let processedHtml = preprocessScienceText(rawText);
    target.innerHTML = processedHtml;

    function readBraceGroup(str, startIdx) {
      if (str[startIdx] !== '{') return null;
      let depth = 0;
      for (let i = startIdx; i < str.length; i++) {
        if (str[i] === '{') depth++;
        else if (str[i] === '}') {
          depth--;
          if (depth === 0) return { content: str.slice(startIdx + 1, i), end: i + 1 };
        }
      }
      return null;
    }

    function cleanLatexForPlainDisplay(tex) {
      if (!tex) return '';
      let out = String(tex);

      // Handle nested \frac / \dfrac / \tfrac
      let guard = 0;
      while (/\\[dt]?frac\{/.test(out) && guard++ < 25) {
        const m = out.match(/\\[dt]?frac\{/);
        const start = m.index;
        const g1 = readBraceGroup(out, start + m[0].length - 1);
        if (!g1) break;
        let nextIdx = g1.end;
        while (out[nextIdx] === ' ') nextIdx++;
        const g2 = readBraceGroup(out, nextIdx);
        if (!g2) break;
        out = out.slice(0, start) + '(' + g1.content + ' / ' + g2.content + ')' + out.slice(g2.end);
      }

      // Handle nested \sqrt{...}
      guard = 0;
      while (/\\sqrt\{/.test(out) && guard++ < 25) {
        const m = out.match(/\\sqrt\{/);
        const start = m.index;
        const g = readBraceGroup(out, start + m[0].length - 1);
        if (!g) break;
        out = out.slice(0, start) + '√(' + g.content + ')' + out.slice(g.end);
      }

      // Unwrap text/font commands
      out = out.replace(/\\(?:text|mathbf|mathrm|mathbb|operatorname|boldsymbol|mathcal)\{([^{}]*)\}/g, '$1');

      out = out
        .replace(/\\left|\\right/g, '')
        .replace(/\\times/g, '×')
        .replace(/\\cdot/g, '·')
        .replace(/\\approx/g, '≈')
        .replace(/\\equiv/g, '≡')
        .replace(/\\propto/g, '∝')
        .replace(/\\pm/g, '±')
        .replace(/\\leq|\\le\b/g, '≤')
        .replace(/\\geq|\\ge\b/g, '≥')
        .replace(/\\neq/g, '≠')
        .replace(/\\infty/g, '∞')
        .replace(/\\to|\\rightarrow|\\longrightarrow/g, '→')
        .replace(/\\rightleftharpoons/g, '⇌')
        .replace(/\\implies/g, '⇒')
        .replace(/\\iff/g, '⇔')
        .replace(/\\pi/g, 'π')
        .replace(/\\theta/g, 'θ')
        .replace(/\\alpha/g, 'α')
        .replace(/\\beta/g, 'β')
        .replace(/\\gamma/g, 'γ')
        .replace(/\\delta/g, 'δ')
        .replace(/\\lambda/g, 'λ')
        .replace(/\\mu/g, 'μ')
        .replace(/\\nu/g, 'ν')
        .replace(/\\rho/g, 'ρ')
        .replace(/\\omega/g, 'ω')
        .replace(/\\eta/g, 'η')
        .replace(/\\sigma/g, 'σ')
        .replace(/\\varepsilon|\\epsilon/g, 'ε')
        .replace(/\\Delta/g, 'Δ')
        .replace(/\\Phi/g, 'Φ')
        .replace(/\\Omega/g, 'Ω')
        .replace(/\\sum/g, '∑')
        .replace(/\\prod/g, '∏')
        .replace(/\\int/g, '∫')
        .replace(/\\iint/g, '∬')
        .replace(/\\iiint/g, '∭')
        .replace(/\\partial/g, '∂')
        .replace(/\\nabla/g, '∇')
        .replace(/\\quad|\\qquad/g, ' ')
        .replace(/\\,|\\;|\\:|\\!/g, ' ')
        .replace(/\\\\/g, '<br>')
        .replace(/\\([a-zA-Z]+)/g, '$1')
        // Braced sup/sub first, then strictly single-char unbraced sup/sub (so x^2y -> x²y, NOT x^(2y))
        .replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>')
        .replace(/\^([0-9a-zA-Z+\-])/g, '<sup>$1</sup>')
        .replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>')
        .replace(/_([0-9a-zA-Z+\-])/g, '<sub>$1</sub>');

      return out;
    }

    function fallbackRender() {
      if (!target.innerHTML.includes('$')) return;
      target.innerHTML = target.innerHTML
        .replace(/\$\$([\s\S]+?)\$\$/g, (m, math) => {
          return `<div class="stem-formula-card"><div class="stem-formula-header"><span class="stem-formula-badge">Formula</span></div><div class="stem-math-fallback" style="text-align:center; font-style:italic; padding:0.6rem; font-family:'Roboto',serif; font-size:1.1rem;">${cleanLatexForPlainDisplay(math)}</div></div>`;
        })
        .replace(/\$([^\$\n]+?)\$/g, (m, math) => {
          if (/^\d[\d.,]*\s+(?:million|billion|trillion|thousand|USD|dollars?)/i.test(math.trim())) return m;
          return `<span class="stem-inline-math" style="font-style:italic; font-family:'Roboto',serif;">${cleanLatexForPlainDisplay(math)}</span>`;
        });
    }

    // Step 2: Render LaTeX math in element using KaTeX
    function applyKaTeX() {
      if (typeof window.renderMathInElement === 'function') {
        try {
          window.renderMathInElement(target, {
            delimiters: [
              { left: '$$', right: '$$', display: true },
              { left: '$', right: '$', display: false },
              { left: '\\(', right: '\\)', display: false },
              { left: '\\[', right: '\\]', display: true }
            ],
            preProcess: function (math) {
              // Automatically sanitize thin-spaces immediately preceding subscripts or superscripts (which KaTeX rejects)
              return math.replace(/\\,\s*([_\^])/g, '$1');
            },
            ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code", "option"],
            throwOnError: false
          });

          // Enhance block math with interactive formula cards
          const blockMathElements = target.querySelectorAll('.katex-display');
          blockMathElements.forEach((mathEl) => {
            if (!mathEl.parentElement.classList.contains('stem-formula-card')) {
              const card = document.createElement('div');
              card.className = 'stem-formula-card';
              
              const header = document.createElement('div');
              header.className = 'stem-formula-header';
              header.innerHTML = `
                <span class="stem-formula-badge"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg> Equation</span>
                <button type="button" class="stem-formula-copy-btn" title="Copy Formula">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg> Copy
                </button>
              `;

              const copyBtn = header.querySelector('.stem-formula-copy-btn');
              copyBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const mathText = mathEl.innerText || '';
                copyToClipboard(mathText.trim(), copyBtn);
              });

              mathEl.parentNode.insertBefore(card, mathEl);
              card.appendChild(header);
              card.appendChild(mathEl);
            }
          });
        } catch (e) {
          console.warn('[FormulaRenderer] Math rendering error:', e);
          fallbackRender();
        }
      } else {
        fallbackRender();
      }
    }

    if (processedHtml.includes('$')) {
      if (window.renderMathInElement) {
        applyKaTeX();
      } else {
        loadKaTeX().then(() => {
          if (window.renderMathInElement) {
            applyKaTeX();
          } else {
            fallbackRender();
          }
        });
      }
    }

    return target.innerHTML;
  }

  // Export global helpers
  window.FormulaRenderer = {
    render: renderScienceText,
    format: preprocessScienceText,
    loadKaTeX: loadKaTeX,
    formatChemical: formatChemicalFormula,
    formatUnits: formatScientificUnits
  };

  window.renderScienceText = renderScienceText;
  window.formatScienceText = preprocessScienceText;

})();
