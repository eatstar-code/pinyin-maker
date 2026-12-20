(function() {
  if (window.__pinyinMaker) {
    window.__pinyinMaker.enable();
    return;
  }

  if (typeof window.pinyinPro === 'undefined' || typeof window.pinyinPro.pinyin !== 'function') {
    return;
  }

  const { pinyin } = window.pinyinPro;

  const RUBY_ATTR = 'data-pinyin-maker';
  const STYLE_ID = 'pinyin-maker-style';
  const BATCH_TIME_BUDGET_MS = 12;
  const OBSERVER_DEBOUNCE_MS = 150;

  // CJK Unified Ideographs (Basic + Ext A + Compatibility + 〇 + Ext B~F)
  const HANZI_TEST_REGEX = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3007\u{20000}-\u{2CEAF}]/u;
  const HANZI_RUN_REGEX = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3007\u{20000}-\u{2CEAF}]+/gu;

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'RUBY', 'RT', 'RP',
    'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION',
    'OPTGROUP', 'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED',
    'SVG', 'MATH', 'CANVAS', 'TEMPLATE', 'KBD', 'SAMP', 'VAR',
    'HEAD', 'TITLE', 'AUDIO', 'VIDEO', 'MAP', 'AREA'
  ]);

  let active = false;
  let runId = 0;
  let observer = null;
  let flushTimer = null;
  let batchTimer = null;
  let workQueue = [];
  let queueIndex = 0;
  let isDraining = false;
  const pendingRoots = new Set();

  function isExcludedElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (SKIP_TAGS.has(tag)) return true;
    if (el.isContentEditable) return true;
    if (el.hasAttribute(RUBY_ATTR)) return true;
    if (el.getAttribute('role') === 'log') return true;
    return false;
  }

  function hasExcludedAncestor(node) {
    let cur = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode;
    while (cur && cur !== document.documentElement) {
      if (isExcludedElement(cur)) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent =
      `ruby[${RUBY_ATTR}="1"] { ruby-position: over; }\n` +
      `ruby[${RUBY_ATTR}="1"] > rt {\n` +
      `  user-select: none;\n` +
      `  -webkit-user-select: none;\n` +
      `  font-size: 0.65em;\n` +
      `  line-height: 1.1;\n` +
      `  font-weight: normal;\n` +
      `}`;
    const target = document.head || document.documentElement;
    if (target) {
      target.appendChild(style);
    }
  }

  function removeStyle() {
    const style = document.getElementById(STYLE_ID);
    if (style && style.parentNode) {
      style.parentNode.removeChild(style);
    }
  }

  function collectTextNodes(root) {
    const nodes = [];
    if (!root) return nodes;

    if (root.nodeType === Node.TEXT_NODE) {
      if (
        root.nodeValue &&
        HANZI_TEST_REGEX.test(root.nodeValue) &&
        !hasExcludedAncestor(root)
      ) {
        nodes.push(root);
      }
      return nodes;
    }

    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
      return nodes;
    }

    if (root.nodeType === Node.ELEMENT_NODE && hasExcludedAncestor(root)) {
      return nodes;
    }

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            return isExcludedElement(node)
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_SKIP;
          }
          return node.nodeValue && HANZI_TEST_REGEX.test(node.nodeValue)
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_SKIP;
        }
      }
    );

    let current;
    while ((current = walker.nextNode())) {
      nodes.push(current);
    }
    return nodes;
  }

  function annotateTextNode(textNode) {
    if (!textNode.isConnected || !textNode.parentNode) return;
    if (isExcludedElement(textNode.parentNode)) return;

    const text = textNode.nodeValue;
    if (!text) return;

    HANZI_RUN_REGEX.lastIndex = 0;
    let match;
    let lastIndex = 0;
    let plainBuffer = '';
    let hasReplacement = false;
    const fragment = document.createDocumentFragment();

    const flushPlain = () => {
      if (plainBuffer) {
        fragment.appendChild(document.createTextNode(plainBuffer));
        plainBuffer = '';
      }
    };

    while ((match = HANZI_RUN_REGEX.exec(text)) !== null) {
      if (match.index > lastIndex) {
        plainBuffer += text.slice(lastIndex, match.index);
      }

      const chunk = match[0];
      const chars = Array.from(chunk);
      const pinyins = pinyin(chunk, { type: 'array' });

      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        const py = pinyins[i];
        if (py && py !== ch) {
          flushPlain();
          const ruby = document.createElement('ruby');
          ruby.setAttribute(RUBY_ATTR, '1');
          ruby.appendChild(document.createTextNode(ch));
          const rt = document.createElement('rt');
          rt.textContent = py;
          ruby.appendChild(rt);
          fragment.appendChild(ruby);
          hasReplacement = true;
        } else {
          plainBuffer += ch;
        }
      }

      lastIndex = match.index + chunk.length;
    }

    if (!hasReplacement) return;

    if (lastIndex < text.length) {
      plainBuffer += text.slice(lastIndex);
    }
    flushPlain();

    textNode.parentNode.replaceChild(fragment, textNode);
  }

  function drainQueue(currentRunId) {
    if (!active || currentRunId !== runId) {
      workQueue = [];
      queueIndex = 0;
      isDraining = false;
      return;
    }

    isDraining = true;
    const startTime = performance.now();

    while (queueIndex < workQueue.length) {
      annotateTextNode(workQueue[queueIndex++]);
      if (performance.now() - startTime >= BATCH_TIME_BUDGET_MS) {
        break;
      }
    }

    // Discard MutationObserver records caused by our own DOM edits
    if (observer) {
      observer.takeRecords();
    }

    if (queueIndex < workQueue.length) {
      batchTimer = setTimeout(() => {
        batchTimer = null;
        drainQueue(currentRunId);
      }, 0);
    } else {
      workQueue = [];
      queueIndex = 0;
      isDraining = false;
    }
  }

  function enqueueNodes(nodes, currentRunId) {
    if (!nodes.length || !active || currentRunId !== runId) return;
    for (let i = 0; i < nodes.length; i++) {
      workQueue.push(nodes[i]);
    }
    if (!isDraining) {
      drainQueue(currentRunId);
    }
  }

  function startObserver(currentRunId) {
    if (!document.body || observer) return;

    observer = new MutationObserver((mutations) => {
      if (!active || currentRunId !== runId) return;

      for (let i = 0; i < mutations.length; i++) {
        const added = mutations[i].addedNodes;
        for (let j = 0; j < added.length; j++) {
          const node = added[j];
          if (
            node.nodeType === Node.ELEMENT_NODE &&
            node.hasAttribute(RUBY_ATTR)
          ) {
            continue;
          }
          pendingRoots.add(node);
        }
      }

      if (pendingRoots.size > 0 && flushTimer === null) {
        flushTimer = setTimeout(() => {
          flushTimer = null;
          if (!active || currentRunId !== runId) {
            pendingRoots.clear();
            return;
          }

          const roots = Array.from(pendingRoots);
          pendingRoots.clear();

          const textNodes = [];
          const seen = new Set();
          for (let i = 0; i < roots.length; i++) {
            const root = roots[i];
            if (!root.isConnected) continue;
            const found = collectTextNodes(root);
            for (let k = 0; k < found.length; k++) {
              if (!seen.has(found[k])) {
                seen.add(found[k]);
                textNodes.push(found[k]);
              }
            }
          }

          enqueueNodes(textNodes, currentRunId);
        }, OBSERVER_DEBOUNCE_MS);
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  function enable() {
    if (active || !document.body || document.body.isContentEditable) return;
    active = true;
    const currentRunId = ++runId;

    injectStyle();
    const textNodes = collectTextNodes(document.body);
    enqueueNodes(textNodes, currentRunId);
    startObserver(currentRunId);
  }

  function disable() {
    if (!active) return;
    active = false;
    runId++;

    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (batchTimer !== null) {
      clearTimeout(batchTimer);
      batchTimer = null;
    }

    workQueue = [];
    queueIndex = 0;
    isDraining = false;
    pendingRoots.clear();

    const rubies = document.querySelectorAll(`ruby[${RUBY_ATTR}="1"]`);
    const touchedParents = new Set();

    for (let i = 0; i < rubies.length; i++) {
      const ruby = rubies[i];
      const parent = ruby.parentNode;
      if (!parent) continue;

      let originalText = '';
      for (let j = 0; j < ruby.childNodes.length; j++) {
        const child = ruby.childNodes[j];
        if (child.nodeType === Node.TEXT_NODE) {
          originalText += child.nodeValue;
        }
      }

      parent.replaceChild(document.createTextNode(originalText), ruby);
      touchedParents.add(parent);
    }

    touchedParents.forEach((parent) => {
      if (parent.isConnected) {
        parent.normalize();
      }
    });

    removeStyle();
  }

  window.__pinyinMaker = {
    enable,
    disable,
    isActive: () => active
  };

  enable();
})();
