document.addEventListener('DOMContentLoaded', () => {
  const titleElement = document.getElementById('popupTitle');
  const toggleBtn = document.getElementById('toggleBtn');
  let isPinyinActive = false;
  let activeTab;

  // 1. 팝업 제목 설정 (수정 없음)
  titleElement.textContent = chrome.i18n.getMessage("popupTitle");

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    activeTab = tabs[0];
    
    // ⭐️ [수정된 부분] ⭐️
    // 한자가 '의미 있게' 많은지 검사하는 새 로직
    chrome.scripting.executeScript(
      {
        target: { tabId: activeTab.id },
        func: () => {
          const hanziRegex = /[\u4E00-\u9FFF]/g; // 'g' 플래그로 전체 검색
          const text = document.body.innerText || "";
          
          if (text.length < 100) return false; // 텍스트가 너무 적으면 무시

          const hanziMatches = text.match(hanziRegex);
          if (!hanziMatches) return false; // 한자가 없으면 false

          const hanziCount = hanziMatches.length;
          const totalLength = text.length;
          
          // 1. 한자가 20자 이상 있거나
          // 2. 전체 텍스트의 2% 이상이 한자인 경우에만 활성화
          return (hanziCount > 20) || (hanziCount / totalLength > 0.02);
        },
      },
      (hanziCheckResults) => {
        
        // 4. 스크립트 주입 실패 시 (수정 없음)
        if (chrome.runtime.lastError || !hanziCheckResults || !hanziCheckResults[0]) {
          toggleBtn.textContent = chrome.i18n.getMessage("popupBtnUnavailable");
          toggleBtn.disabled = true; 
          return;
        }

        const hasHanzi = hanziCheckResults[0].result;

        // 5. 한자가 (의미 있게) 없는 경우
        if (!hasHanzi) {
          toggleBtn.textContent = chrome.i18n.getMessage("popupBtnUnavailable");
          toggleBtn.classList.add("unavailable"); // 빨간색 스타일
          toggleBtn.disabled = true;
          return;
        }
        
        // 6. (기존 로직) 한자가 있을 때, 병음 활성화 상태 확인
        chrome.scripting.executeScript(
          {
            target: { tabId: activeTab.id },
            func: () => window.hasPinyinMakerRun,
          },
          (pinyinCheckResults) => {
            if (!pinyinCheckResults || !pinyinCheckResults[0]) return; 
            isPinyinActive = pinyinCheckResults[0].result || false;
            
            if (isPinyinActive) {
              toggleBtn.textContent = chrome.i18n.getMessage("popupBtnOff");
            } else {
              toggleBtn.textContent = chrome.i18n.getMessage("popupBtnOn");
            }
            toggleBtn.disabled = false;
          }
        );
      }
    );
  });

  // 8. 버튼 클릭 이벤트 (수정 없음)
  toggleBtn.addEventListener('click', () => {
    if (isPinyinActive) {
      chrome.tabs.reload(activeTab.id);
    } else {
      chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ['pinyin-pro.js']
      }, () => {
        chrome.scripting.executeScript({
          target: { tabId: activeTab.id },
          files: ['content.js']
        });
      });
    }
    window.close();
  });
});