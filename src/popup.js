function inspectFrame() {
  const isActive = Boolean(
    window.__pinyinMaker && window.__pinyinMaker.isActive()
  );
  const hasPinyinPro = typeof window.pinyinPro !== 'undefined';
  const hasController = Boolean(window.__pinyinMaker);

  if (!document.body || document.body.isContentEditable) {
    return {
      isActive,
      hasPinyinPro,
      hasController,
      hanziCount: 0,
      kanaCount: 0
    };
  }

  if (isActive) {
    return {
      isActive: true,
      hasPinyinPro,
      hasController,
      hanziCount: 1,
      kanaCount: 0
    };
  }

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'RUBY', 'RT', 'RP',
    'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION',
    'OPTGROUP', 'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED',
    'SVG', 'MATH', 'CANVAS', 'TEMPLATE', 'KBD', 'SAMP', 'VAR',
    'HEAD', 'TITLE', 'AUDIO', 'VIDEO', 'MAP', 'AREA'
  ]);

  const HANZI_TEST = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3007\u{20000}-\u{2CEAF}]/u;
  const HANZI_CHAR = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3007\u{20000}-\u{2CEAF}]/gu;
  const KANA_CHAR = /[\u3040-\u309F\u30A0-\u30FF]/gu;

  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const tag = node.tagName ? node.tagName.toUpperCase() : '';
          if (
            SKIP_TAGS.has(tag) ||
            node.isContentEditable ||
            node.getAttribute('role') === 'log'
          ) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    }
  );

  let hanziCount = 0;
  let kanaCount = 0;
  let scannedChars = 0;
  const MAX_SCAN_CHARS = 30000;
  const EARLY_EXIT_HANZI = 50;

  let current;
  while ((current = walker.nextNode())) {
    const val = current.nodeValue;
    if (!val) continue;

    if (scannedChars >= MAX_SCAN_CHARS) {
      if (hanziCount > 0) break;
      if (HANZI_TEST.test(val)) {
        hanziCount = 1;
        break;
      }
      continue;
    }

    scannedChars += val.length;

    const hMatches = val.match(HANZI_CHAR);
    if (hMatches) hanziCount += hMatches.length;

    const kMatches = val.match(KANA_CHAR);
    if (kMatches) kanaCount += kMatches.length;

    if (hanziCount >= EARLY_EXIT_HANZI && scannedChars >= 2000) {
      break;
    }
  }

  return {
    isActive,
    hasPinyinPro,
    hasController,
    hanziCount,
    kanaCount
  };
}

document.addEventListener('DOMContentLoaded', async () => {
  const titleElement = document.getElementById('popupTitle');
  const versionElement = document.getElementById('popupVersion');
  const toggleBtn = document.getElementById('toggleBtn');
  const statusText = document.getElementById('statusText');

  const msg = (key) => chrome.i18n.getMessage(key);

  titleElement.textContent = msg('popupTitle');
  const version = chrome.runtime.getManifest().version;
  if (versionElement && version) {
    versionElement.textContent = `v${version}`;
  }
  toggleBtn.textContent = msg('popupBtnLoading');
  toggleBtn.disabled = true;

  let activeTab = null;
  let frameStates = [];
  let isPinyinActive = false;
  let isProcessing = false;

  function setStatus(text, isWarning = false) {
    statusText.textContent = text;
    statusText.classList.toggle('warning', isWarning);
  }

  function showRestricted() {
    toggleBtn.classList.remove('active', 'unavailable');
    toggleBtn.textContent = msg('popupBtnUnavailable');
    toggleBtn.disabled = true;
    setStatus(msg('popupStatusRestricted'));
  }

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tabs && tabs[0];

    if (!activeTab || typeof activeTab.id !== 'number') {
      showRestricted();
      return;
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id, allFrames: true },
      func: inspectFrame
    });

    frameStates = (results || [])
      .filter((r) => r && r.result)
      .map((r) => ({ frameId: r.frameId, ...r.result }));

    if (frameStates.length === 0) {
      showRestricted();
      return;
    }

    isPinyinActive = frameStates.some((f) => f.isActive);
    const totalHanzi = frameStates.reduce((sum, f) => sum + f.hanziCount, 0);
    const totalKana = frameStates.reduce((sum, f) => sum + f.kanaCount, 0);
    const isLikelyJapanese = totalKana >= 10 && totalKana > totalHanzi;

    if (isPinyinActive) {
      toggleBtn.classList.remove('unavailable');
      toggleBtn.classList.add('active');
      toggleBtn.textContent = msg('popupBtnOff');
      toggleBtn.disabled = false;
      setStatus(msg('popupStatusActive'));
    } else if (totalHanzi === 0) {
      toggleBtn.classList.remove('active');
      toggleBtn.classList.add('unavailable');
      toggleBtn.textContent = msg('popupBtnNoHanzi');
      toggleBtn.disabled = true;
      setStatus(msg('popupStatusNoHanzi'));
    } else {
      toggleBtn.classList.remove('active', 'unavailable');
      toggleBtn.textContent = msg('popupBtnOn');
      toggleBtn.disabled = false;
      setStatus(isLikelyJapanese ? msg('popupStatusJapanese') : '', isLikelyJapanese);
    }
  } catch (err) {
    showRestricted();
    return;
  }

  toggleBtn.addEventListener('click', async () => {
    if (!activeTab || isProcessing) return;
    isProcessing = true;
    toggleBtn.disabled = true;

    try {
      if (isPinyinActive) {
        const activeFrameIds = frameStates
          .filter((f) => f.isActive || f.hasController)
          .map((f) => f.frameId);

        if (activeFrameIds.length > 0) {
          await chrome.scripting.executeScript({
            target: { tabId: activeTab.id, frameIds: activeFrameIds },
            func: () => {
              if (window.__pinyinMaker) {
                window.__pinyinMaker.disable();
              }
            }
          });
        }
      } else {
        const targetFrames = frameStates.filter((f) => f.hanziCount > 0);
        const needBoth = targetFrames
          .filter((f) => !f.hasPinyinPro)
          .map((f) => f.frameId);
        const needContent = targetFrames
          .filter((f) => f.hasPinyinPro && !f.hasController)
          .map((f) => f.frameId);
        const needEnable = targetFrames
          .filter((f) => f.hasPinyinPro && f.hasController)
          .map((f) => f.frameId);

        const tasks = [];

        if (needBoth.length > 0) {
          tasks.push(
            chrome.scripting.executeScript({
              target: { tabId: activeTab.id, frameIds: needBoth },
              files: ['pinyin-pro.js', 'content.js']
            })
          );
        }

        if (needContent.length > 0) {
          tasks.push(
            chrome.scripting.executeScript({
              target: { tabId: activeTab.id, frameIds: needContent },
              files: ['content.js']
            })
          );
        }

        if (needEnable.length > 0) {
          tasks.push(
            chrome.scripting.executeScript({
              target: { tabId: activeTab.id, frameIds: needEnable },
              func: () => {
                if (window.__pinyinMaker) {
                  window.__pinyinMaker.enable();
                }
              }
            })
          );
        }

        await Promise.all(tasks);
      }

      window.close();
    } catch (err) {
      isProcessing = false;
      showRestricted();
    }
  });
});
